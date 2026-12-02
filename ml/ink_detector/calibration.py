"""Calibration, evaluation metrics, and dialect-fairness auditing for AI Ink."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Iterable, Sequence

import numpy as np
from scipy import optimize, stats

EPS = 1e-6

DIALECT_ALIASES: dict[str, str] = {
    "esl": "esl",
    "non-native": "esl",
    "non_native": "esl",
    "l2": "esl",
    "hindi": "hinglish",
    "hinglish": "hinglish",
    "hindi/hinglish": "hinglish",
    "hindi_hinglish": "hinglish",
    "hi-en": "hinglish",
    "code-switched": "hinglish",
    "academic": "academic",
    "scholarly": "academic",
    "formal": "academic",
    "casual": "casual",
    "conversational": "casual",
    "informal": "casual",
    "native": "native",
    "native-english": "native",
    "technical": "technical",
    "general": "general",
    "auto": "general",
}


def normalize_dialect_name(dialect: str | None) -> str:
    """Normalize dialect labels into canonical subgroup names."""
    if not dialect:
        return "general"
    key = dialect.strip().lower()
    return DIALECT_ALIASES.get(key, key)


def sigmoid(x: np.ndarray | Sequence[float] | float) -> np.ndarray | float:
    """Numerically stable logistic sigmoid."""
    arr = np.asarray(x, dtype=np.float64)
    pos_mask = arr >= 0
    out = np.empty_like(arr, dtype=np.float64)
    out[pos_mask] = 1.0 / (1.0 + np.exp(-np.clip(arr[pos_mask], -500.0, 500.0)))
    exp_neg = np.exp(np.clip(arr[~pos_mask], -500.0, 500.0))
    out[~pos_mask] = exp_neg / (1.0 + exp_neg)
    if np.ndim(x) == 0:
        return float(out)
    return out


def logit(p: np.ndarray | Sequence[float] | float, eps: float = EPS) -> np.ndarray | float:
    """Safe inverse sigmoid (log-odds) for probabilities in [0, 1]."""
    arr = np.asarray(p, dtype=np.float64)
    clipped = np.clip(arr, eps, 1.0 - eps)
    out = np.log(clipped / (1.0 - clipped))
    if np.ndim(p) == 0:
        return float(out)
    return out


def _validate_binary_inputs(
    y_true: Sequence[int | float] | np.ndarray,
    values: Sequence[float] | np.ndarray,
    *,
    require_both_classes: bool = False,
) -> tuple[np.ndarray, np.ndarray]:
    y = np.asarray(y_true, dtype=np.int64).ravel()
    v = np.asarray(values, dtype=np.float64).ravel()
    if y.size == 0 or v.size == 0:
        raise ValueError("Inputs must not be empty.")
    if y.size != v.size:
        raise ValueError(f"Length mismatch: y_true ({y.size}) vs values ({v.size}).")
    if not np.all(np.isfinite(v)):
        raise ValueError("Input scores/logits contain NaN or Inf.")
    unique = set(np.unique(y).tolist())
    if not unique.issubset({0, 1}):
        raise ValueError(f"y_true must contain only binary labels 0 and 1; got {sorted(unique)}.")
    if require_both_classes and len(unique) < 2:
        raise ValueError("Both negative (0) and positive (1) classes are required.")
    return y, v


def compute_nll(y_true: Sequence[int] | np.ndarray, y_prob: Sequence[float] | np.ndarray) -> float:
    """Compute binary negative log-likelihood (log-loss)."""
    y, p = _validate_binary_inputs(y_true, y_prob)
    p_clip = np.clip(p, EPS, 1.0 - EPS)
    loss = -(y * np.log(p_clip) + (1 - y) * np.log(1.0 - p_clip))
    return float(np.mean(loss))


def compute_brier_score(y_true: Sequence[int] | np.ndarray, y_prob: Sequence[float] | np.ndarray) -> float:
    """Compute Brier score (mean squared error of predicted probabilities)."""
    y, p = _validate_binary_inputs(y_true, y_prob)
    p_clip = np.clip(p, 0.0, 1.0)
    return float(np.mean((p_clip - y) ** 2))


@dataclass(frozen=True)
class ReliabilityBin:
    bin_index: int
    lower: float
    upper: float
    count: int
    avg_confidence: float | None
    empirical_accuracy: float | None
    abs_gap: float | None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class CalibrationMetrics:
    ece: float
    confidence_ece: float
    mce: float
    brier_score: float
    nll: float
    n_bins: int
    total_samples: int
    bins: list[ReliabilityBin]

    def to_dict(self) -> dict[str, Any]:
        return {
            "ece": round(self.ece, 6),
            "confidence_ece": round(self.confidence_ece, 6),
            "mce": round(self.mce, 6),
            "brier_score": round(self.brier_score, 6),
            "nll": round(self.nll, 6),
            "n_bins": self.n_bins,
            "total_samples": self.total_samples,
            "bins": [b.to_dict() for b in self.bins],
        }


def compute_ece(
    y_true: Sequence[int] | np.ndarray,
    y_prob: Sequence[float] | np.ndarray,
    n_bins: int = 10,
) -> CalibrationMetrics:
    """Compute Expected Calibration Error (ECE) and full reliability bin breakdown.

    Uses `n_bins` equal-width bins across [0.0, 1.0] over positive-class probability
    P(AI), comparing bin mean predicted probability against empirical positive rate.
    Also reports `confidence_ece` using max(p, 1 - p) against classification accuracy.
    """
    if n_bins < 2:
        raise ValueError("n_bins must be at least 2.")
    y, p_raw = _validate_binary_inputs(y_true, y_prob)
    p = np.clip(p_raw, 0.0, 1.0)
    n = float(y.size)

    edges = np.linspace(0.0, 1.0, n_bins + 1)
    bins: list[ReliabilityBin] = []
    ece = 0.0
    mce = 0.0

    for idx in range(n_bins):
        lo = float(edges[idx])
        hi = float(edges[idx + 1])
        if idx < n_bins - 1:
            mask = (p >= lo) & (p < hi)
        else:
            mask = (p >= lo) & (p <= hi)

        count = int(np.sum(mask))
        if count == 0:
            bins.append(
                ReliabilityBin(
                    bin_index=idx,
                    lower=round(lo, 4),
                    upper=round(hi, 4),
                    count=0,
                    avg_confidence=None,
                    empirical_accuracy=None,
                    abs_gap=None,
                )
            )
            continue

        avg_conf = float(np.mean(p[mask]))
        emp_acc = float(np.mean(y[mask]))
        gap = abs(emp_acc - avg_conf)
        ece += (count / n) * gap
        mce = max(mce, gap)

        bins.append(
            ReliabilityBin(
                bin_index=idx,
                lower=round(lo, 4),
                upper=round(hi, 4),
                count=count,
                avg_confidence=round(avg_conf, 6),
                empirical_accuracy=round(emp_acc, 6),
                abs_gap=round(gap, 6),
            )
        )

    # Confidence-based ECE (top-class confidence vs accuracy)
    conf = np.maximum(p, 1.0 - p)
    acc = ((p >= 0.5).astype(np.int64) == y).astype(np.float64)
    conf_ece = 0.0
    for idx in range(n_bins):
        lo = float(edges[idx])
        hi = float(edges[idx + 1])
        mask = (conf >= lo) & (conf < hi) if idx < n_bins - 1 else (conf >= lo) & (conf <= hi)
        c_count = int(np.sum(mask))
        if c_count > 0:
            conf_ece += (c_count / n) * abs(float(np.mean(acc[mask])) - float(np.mean(conf[mask])))

    return CalibrationMetrics(
        ece=float(ece),
        confidence_ece=float(conf_ece),
        mce=float(mce),
        brier_score=compute_brier_score(y, p),
        nll=compute_nll(y, p),
        n_bins=n_bins,
        total_samples=int(n),
        bins=bins,
    )


def compute_auroc(
    y_true: Sequence[int] | np.ndarray,
    y_score: Sequence[float] | np.ndarray,
) -> float:
    """Compute exact AUROC using average-rank Mann-Whitney U statistic (handles ties)."""
    y, scores = _validate_binary_inputs(y_true, y_score, require_both_classes=True)
    ranks = stats.rankdata(scores, method="average")
    pos_mask = y == 1
    n_pos = int(np.sum(pos_mask))
    n_neg = int(y.size - n_pos)
    u_stat = float(np.sum(ranks[pos_mask])) - (n_pos * (n_pos + 1)) / 2.0
    return float(np.clip(u_stat / (n_pos * n_neg), 0.0, 1.0))


def compute_f1_metrics(
    y_true: Sequence[int] | np.ndarray,
    y_score: Sequence[float] | np.ndarray,
    threshold: float = 0.5,
) -> dict[str, Any]:
    """Compute precision, recall, F1, FPR, and confusion counts at a given threshold."""
    y, scores = _validate_binary_inputs(y_true, y_score)
    preds = (scores >= threshold).astype(np.int64)
    tp = int(np.sum((preds == 1) & (y == 1)))
    fp = int(np.sum((preds == 1) & (y == 0)))
    tn = int(np.sum((preds == 0) & (y == 0)))
    fn = int(np.sum((preds == 0) & (y == 1)))

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2.0 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    accuracy = (tp + tn) / y.size
    fpr = fp / (fp + tn) if (fp + tn) > 0 else 0.0
    fnr = fn / (fn + tp) if (fn + tp) > 0 else 0.0

    return {
        "threshold": float(threshold),
        "f1": float(f1),
        "precision": float(precision),
        "recall": float(recall),
        "accuracy": float(accuracy),
        "fpr": float(fpr),
        "fnr": float(fnr),
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
    }


def find_optimal_f1_threshold(
    y_true: Sequence[int] | np.ndarray,
    y_score: Sequence[float] | np.ndarray,
) -> dict[str, Any]:
    """Find the threshold maximizing F1 across all unique candidate scores."""
    y, scores = _validate_binary_inputs(y_true, y_score, require_both_classes=True)
    candidates = np.unique(scores)
    best: dict[str, Any] | None = None
    for thr in candidates:
        metrics = compute_f1_metrics(y, scores, threshold=float(thr))
        if best is None or metrics["f1"] > best["f1"]:
            best = metrics
    assert best is not None
    return best


def compute_roc_curve(
    y_true: Sequence[int] | np.ndarray,
    y_score: Sequence[float] | np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute ROC curve (fpr, tpr, thresholds) sorted by ascending FPR."""
    y, scores = _validate_binary_inputs(y_true, y_score, require_both_classes=True)
    order = np.argsort(-scores, kind="mergesort")
    y_sorted = y[order]
    s_sorted = scores[order]

    distinct_indices = np.where(np.diff(s_sorted))[0]
    threshold_idxs = np.r_[distinct_indices, y_sorted.size - 1]

    tps = np.cumsum(y_sorted)[threshold_idxs].astype(np.float64)
    fps = (1 + threshold_idxs - tps).astype(np.float64)

    n_pos = float(tps[-1])
    n_neg = float(fps[-1])

    fpr = np.r_[0.0, fps / n_neg]
    tpr = np.r_[0.0, tps / n_pos]
    thresholds = np.r_[np.inf, s_sorted[threshold_idxs]]
    return fpr, tpr, thresholds


def compute_tpr_at_fpr(
    y_true: Sequence[int] | np.ndarray,
    y_score: Sequence[float] | np.ndarray,
    target_fpr: float = 0.01,
) -> dict[str, Any]:
    """Compute TPR at a target false positive rate (default 1% FPR).

    Returns both `tpr` (ROC linear interpolation at `target_fpr`) and
    `strict_tpr` (highest TPR achieved at a discrete threshold with FPR <= target_fpr).
    """
    if not (0.0 <= target_fpr <= 1.0):
        raise ValueError("target_fpr must be in [0, 1].")
    fpr, tpr, thresholds = compute_roc_curve(y_true, y_score)

    valid = np.where(fpr <= target_fpr + 1e-12)[0]
    best_idx = int(valid[-1]) if valid.size > 0 else 0
    strict_tpr = float(tpr[best_idx])
    actual_fpr = float(fpr[best_idx])
    strict_thr = float(thresholds[best_idx])

    # Collapse duplicate FPRs keeping maximum TPR for clean linear ROC interpolation
    unique_fprs, inv = np.unique(fpr, return_inverse=True)
    max_tprs = np.zeros_like(unique_fprs)
    for i in range(unique_fprs.size):
        max_tprs[i] = np.max(tpr[inv == i])
    interp_tpr = float(np.interp(target_fpr, unique_fprs, max_tprs))

    return {
        "target_fpr": float(target_fpr),
        "tpr": float(np.clip(interp_tpr, 0.0, 1.0)),
        "strict_tpr": float(np.clip(strict_tpr, 0.0, 1.0)),
        "actual_fpr": float(actual_fpr),
        "threshold": None if np.isinf(strict_thr) else strict_thr,
    }


class TemperatureScaler:
    """Post-hoc temperature scaling for probability calibration: p = sigmoid(logit / T)."""

    def __init__(self, temperature: float = 1.0, reg: float = 1e-5) -> None:
        if temperature <= 0:
            raise ValueError("Temperature must be positive.")
        self.temperature = float(temperature)
        self.reg = float(reg)
        self.fitted = False
        self.nll_before: float | None = None
        self.nll_after: float | None = None

    def fit(
        self,
        scores_or_logits: Sequence[float] | np.ndarray,
        y_true: Sequence[int] | np.ndarray,
        *,
        is_logits: bool = True,
        min_temp: float = 0.05,
        max_temp: float = 20.0,
    ) -> "TemperatureScaler":
        y, vals = _validate_binary_inputs(y_true, scores_or_logits, require_both_classes=True)
        logits = vals if is_logits else np.asarray(logit(vals), dtype=np.float64)

        self.nll_before = compute_nll(y, sigmoid(logits))

        def objective(params: np.ndarray) -> float:
            temp = float(params[0])
            probs = sigmoid(logits / temp)
            nll = compute_nll(y, probs)
            penalty = self.reg * (np.log(temp) ** 2)
            return float(nll + penalty)

        res = optimize.minimize(
            objective,
            x0=np.array([1.0], dtype=np.float64),
            method="L-BFGS-B",
            bounds=[(min_temp, max_temp)],
        )
        self.temperature = float(np.clip(res.x[0], min_temp, max_temp))
        self.fitted = True
        self.nll_after = compute_nll(y, self.predict_proba(logits, is_logits=True))
        return self

    def predict_proba(
        self,
        scores_or_logits: Sequence[float] | np.ndarray | float,
        *,
        is_logits: bool = True,
    ) -> np.ndarray | float:
        scalar = np.ndim(scores_or_logits) == 0
        vals = np.asarray(scores_or_logits, dtype=np.float64)
        logits = vals if is_logits else np.asarray(logit(vals), dtype=np.float64)
        probs = sigmoid(logits / self.temperature)
        return float(probs) if scalar else np.asarray(probs, dtype=np.float64)

    def to_dict(self) -> dict[str, Any]:
        return {
            "method": "temperature_scaling",
            "temperature": round(self.temperature, 6),
            "fitted": self.fitted,
            "nll_before": round(self.nll_before, 6) if self.nll_before is not None else None,
            "nll_after": round(self.nll_after, 6) if self.nll_after is not None else None,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "TemperatureScaler":
        scaler = cls(temperature=float(data.get("temperature", 1.0)))
        scaler.fitted = bool(data.get("fitted", True))
        scaler.nll_before = data.get("nll_before")
        scaler.nll_after = data.get("nll_after")
        return scaler


class PlattScaler:
    """Platt logistic scaling: p = sigmoid(a * z + b)."""

    def __init__(self, coef: float = 1.0, intercept: float = 0.0, reg: float = 1e-4) -> None:
        self.coef = float(coef)
        self.intercept = float(intercept)
        self.reg = float(reg)
        self.fitted = False
        self.nll_before: float | None = None
        self.nll_after: float | None = None

    def fit(
        self,
        scores_or_logits: Sequence[float] | np.ndarray,
        y_true: Sequence[int] | np.ndarray,
        *,
        is_logits: bool = True,
    ) -> "PlattScaler":
        y, vals = _validate_binary_inputs(y_true, scores_or_logits, require_both_classes=True)
        z = vals if is_logits else np.asarray(logit(vals), dtype=np.float64)
        self.nll_before = compute_nll(y, sigmoid(z))

        def objective(params: np.ndarray) -> float:
            a, b = float(params[0]), float(params[1])
            probs = sigmoid(a * z + b)
            nll = compute_nll(y, probs)
            penalty = self.reg * ((a - 1.0) ** 2 + b**2)
            return float(nll + penalty)

        res = optimize.minimize(
            objective,
            x0=np.array([1.0, 0.0], dtype=np.float64),
            method="BFGS",
        )
        self.coef = float(res.x[0])
        self.intercept = float(res.x[1])
        self.fitted = True
        self.nll_after = compute_nll(y, self.predict_proba(z, is_logits=True))
        return self

    def predict_proba(
        self,
        scores_or_logits: Sequence[float] | np.ndarray | float,
        *,
        is_logits: bool = True,
    ) -> np.ndarray | float:
        scalar = np.ndim(scores_or_logits) == 0
        vals = np.asarray(scores_or_logits, dtype=np.float64)
        z = vals if is_logits else np.asarray(logit(vals), dtype=np.float64)
        probs = sigmoid(self.coef * z + self.intercept)
        return float(probs) if scalar else np.asarray(probs, dtype=np.float64)

    def to_dict(self) -> dict[str, Any]:
        return {
            "method": "platt_scaling",
            "coef": round(self.coef, 6),
            "intercept": round(self.intercept, 6),
            "fitted": self.fitted,
            "nll_before": round(self.nll_before, 6) if self.nll_before is not None else None,
            "nll_after": round(self.nll_after, 6) if self.nll_after is not None else None,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "PlattScaler":
        scaler = cls(
            coef=float(data.get("coef", 1.0)),
            intercept=float(data.get("intercept", 0.0)),
        )
        scaler.fitted = bool(data.get("fitted", True))
        scaler.nll_before = data.get("nll_before")
        scaler.nll_after = data.get("nll_after")
        return scaler


def evaluate_calibration_suite(
    y_true: Sequence[int] | np.ndarray,
    y_prob: Sequence[float] | np.ndarray,
    *,
    n_bins: int = 10,
    target_fpr: float = 0.01,
    threshold: float = 0.5,
) -> dict[str, Any]:
    """Run complete discrimination + calibration metric suite on binary predictions."""
    y, p = _validate_binary_inputs(y_true, y_prob)
    p = np.clip(p, 0.0, 1.0)
    cal = compute_ece(y, p, n_bins=n_bins)
    f1_at_thr = compute_f1_metrics(y, p, threshold=threshold)

    has_both = len(np.unique(y)) == 2
    auroc = compute_auroc(y, p) if has_both else None
    opt_f1 = find_optimal_f1_threshold(y, p) if has_both else None
    tpr_at_fpr = compute_tpr_at_fpr(y, p, target_fpr=target_fpr) if has_both else None

    return {
        "total_samples": int(y.size),
        "positive_count": int(np.sum(y == 1)),
        "negative_count": int(np.sum(y == 0)),
        "auroc": round(auroc, 6) if auroc is not None else None,
        "f1": round(f1_at_thr["f1"], 6),
        "precision": round(f1_at_thr["precision"], 6),
        "recall": round(f1_at_thr["recall"], 6),
        "accuracy": round(f1_at_thr["accuracy"], 6),
        "fpr": round(f1_at_thr["fpr"], 6),
        "optimal_f1": {
            "f1": round(opt_f1["f1"], 6),
            "threshold": round(opt_f1["threshold"], 6),
            "precision": round(opt_f1["precision"], 6),
            "recall": round(opt_f1["recall"], 6),
        }
        if opt_f1 is not None
        else None,
        "tpr_at_fpr": tpr_at_fpr,
        "calibration": cal.to_dict(),
    }


def evaluate_dialect_fairness(
    y_true: Sequence[int] | np.ndarray,
    y_prob: Sequence[float] | np.ndarray,
    dialects: Sequence[str],
    *,
    threshold: float = 0.5,
    target_fpr: float = 0.01,
    n_bins: int = 10,
) -> dict[str, Any]:
    """Evaluate subgroup calibration and false-positive/true-positive parity across dialects.

    Specifically audits high-risk subgroups such as `esl`, `hinglish`, `academic`, `casual`.
    """
    y, p = _validate_binary_inputs(y_true, y_prob)
    p = np.clip(p, 0.0, 1.0)
    if len(dialects) != y.size:
        raise ValueError(f"dialects length ({len(dialects)}) must match y_true ({y.size}).")

    norm_dialects = np.array([normalize_dialect_name(d) for d in dialects], dtype=object)
    overall_f1 = compute_f1_metrics(y, p, threshold=threshold)
    overall_fpr = overall_f1["fpr"]
    overall_tpr = overall_f1["recall"]

    subgroups: dict[str, dict[str, Any]] = {}
    fprs: list[float] = []
    tprs: list[float] = []
    recommendations: list[str] = []

    for group in sorted(set(norm_dialects.tolist())):
        mask = norm_dialects == group
        yg = y[mask]
        pg = p[mask]

        human_mask = yg == 0
        ai_mask = yg == 1
        human_count = int(np.sum(human_mask))
        ai_count = int(np.sum(ai_mask))

        metrics = compute_f1_metrics(yg, pg, threshold=threshold)
        ece_report = compute_ece(yg, pg, n_bins=n_bins)

        has_both = human_count > 0 and ai_count > 0
        auroc = round(compute_auroc(yg, pg), 6) if has_both else None
        tpr_fpr = compute_tpr_at_fpr(yg, pg, target_fpr=target_fpr) if has_both else None

        fpr_val = float(metrics["fpr"]) if human_count > 0 else None
        tpr_val = float(metrics["recall"]) if ai_count > 0 else None
        fnr_val = float(metrics["fnr"]) if ai_count > 0 else None

        if fpr_val is not None:
            fprs.append(fpr_val)
        if tpr_val is not None:
            tprs.append(tpr_val)

        fpr_delta = round(fpr_val - overall_fpr, 6) if fpr_val is not None else None
        tpr_delta = round(tpr_val - overall_tpr, 6) if tpr_val is not None else None

        subgroups[group] = {
            "count": int(yg.size),
            "human_count": human_count,
            "ai_count": ai_count,
            "fpr": round(fpr_val, 6) if fpr_val is not None else None,
            "tpr": round(tpr_val, 6) if tpr_val is not None else None,
            "fnr": round(fnr_val, 6) if fnr_val is not None else None,
            "f1": round(metrics["f1"], 6) if has_both else None,
            "auroc": auroc,
            "ece": round(ece_report.ece, 6),
            "brier_score": round(ece_report.brier_score, 6),
            "tpr_at_target_fpr": tpr_fpr["tpr"] if tpr_fpr is not None else None,
            "mean_human_score": round(float(np.mean(pg[human_mask])), 6) if human_count > 0 else None,
            "mean_ai_score": round(float(np.mean(pg[ai_mask])), 6) if ai_count > 0 else None,
            "fpr_delta_vs_overall": fpr_delta,
            "tpr_delta_vs_overall": tpr_delta,
        }

        if group in {"esl", "hinglish"} and fpr_val is not None and fpr_val > max(0.05, overall_fpr + 0.03):
            recommendations.append(
                f"Subgroup '{group}' shows elevated FPR ({fpr_val:.3f} vs overall {overall_fpr:.3f}); "
                "apply dialect-aware uncertain band widening or subgroup Platt/temperature calibration."
            )
        if fpr_delta is not None and fpr_delta > 0.08 and group not in {"esl", "hinglish"}:
            recommendations.append(
                f"Subgroup '{group}' FPR exceeds overall rate by {fpr_delta:.3f}; review subgroup threshold."
            )

    max_fpr_gap = float(max(fprs) - min(fprs)) if len(fprs) >= 2 else 0.0
    max_tpr_gap = float(max(tprs) - min(tprs)) if len(tprs) >= 2 else 0.0
    equalized_odds_gap = float(max(max_fpr_gap, max_tpr_gap))

    if not recommendations:
        recommendations.append(
            "Subgroup false-positive and true-positive parity within acceptable tolerance (<= 0.05 gap)."
            if equalized_odds_gap <= 0.05
            else f"Equalized-odds gap across dialects is {equalized_odds_gap:.3f}; inspect subgroup thresholds."
        )

    return {
        "threshold": float(threshold),
        "target_fpr": float(target_fpr),
        "overall_fpr": round(float(overall_fpr), 6),
        "overall_tpr": round(float(overall_tpr), 6),
        "max_fpr_gap": round(max_fpr_gap, 6),
        "max_tpr_gap": round(max_tpr_gap, 6),
        "equalized_odds_gap": round(equalized_odds_gap, 6),
        "fairness_pass": bool(max_fpr_gap <= 0.05 and equalized_odds_gap <= 0.10),
        "subgroups": subgroups,
        "recommendations": recommendations,
    }


def summarize_calibration_comparison(
    y_true: Sequence[int] | np.ndarray,
    scores_or_logits: Sequence[float] | np.ndarray,
    *,
    is_logits: bool = True,
    method: str = "temperature",
    dialects: Sequence[str] | None = None,
    n_bins: int = 10,
    target_fpr: float = 0.01,
    threshold: float = 0.5,
) -> dict[str, Any]:
    """Fit calibration scaler(s) and return full before/after metrics + dialect fairness."""
    y, vals = _validate_binary_inputs(y_true, scores_or_logits, require_both_classes=True)
    raw_probs = sigmoid(vals) if is_logits else np.clip(vals, 0.0, 1.0)
    before = evaluate_calibration_suite(
        y, raw_probs, n_bins=n_bins, target_fpr=target_fpr, threshold=threshold
    )

    method_norm = method.strip().lower()
    if method_norm not in {"temperature", "platt", "both"}:
        raise ValueError(f"Unsupported calibration method '{method}'; use temperature, platt, or both.")

    fitted_scalers: dict[str, Any] = {}
    after_probs = raw_probs

    if method_norm in {"temperature", "both"}:
        temp_scaler = TemperatureScaler().fit(vals, y, is_logits=is_logits)
        fitted_scalers["temperature"] = temp_scaler.to_dict()
        if method_norm == "temperature":
            after_probs = np.asarray(temp_scaler.predict_proba(vals, is_logits=is_logits), dtype=np.float64)

    if method_norm in {"platt", "both"}:
        platt_scaler = PlattScaler().fit(vals, y, is_logits=is_logits)
        fitted_scalers["platt"] = platt_scaler.to_dict()
        if method_norm == "platt":
            after_probs = np.asarray(platt_scaler.predict_proba(vals, is_logits=is_logits), dtype=np.float64)
        else:
            # When 'both', pick whichever achieves lower NLL on validation set
            temp_probs = np.asarray(
                TemperatureScaler.from_dict(fitted_scalers["temperature"]).predict_proba(vals, is_logits=is_logits),
                dtype=np.float64,
            )
            platt_probs = np.asarray(platt_scaler.predict_proba(vals, is_logits=is_logits), dtype=np.float64)
            after_probs = platt_probs if compute_nll(y, platt_probs) <= compute_nll(y, temp_probs) else temp_probs

    after = evaluate_calibration_suite(
        y, after_probs, n_bins=n_bins, target_fpr=target_fpr, threshold=threshold
    )

    out: dict[str, Any] = {
        "method": method_norm,
        "scalers": fitted_scalers,
        "before": before,
        "after": after,
        "calibrated_probabilities": [round(float(p), 6) for p in after_probs],
    }

    if dialects is not None:
        out["dialect_fairness_before"] = evaluate_dialect_fairness(
            y, raw_probs, dialects, threshold=threshold, target_fpr=target_fpr, n_bins=n_bins
        )
        out["dialect_fairness_after"] = evaluate_dialect_fairness(
            y, after_probs, dialects, threshold=threshold, target_fpr=target_fpr, n_bins=n_bins
        )

    return out
