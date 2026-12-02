"""Comprehensive unit & integration tests for ml/ink_detector microservice."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Sequence

import numpy as np
import pytest
from sklearn.metrics import roc_auc_score

from ml.ink_detector.app import (
    InkServiceCore,
    create_fastapi_app,
    create_stdlib_server,
)
from ml.ink_detector.detectors import HAS_FASTAPI
from ml.ink_detector.calibration import (
    PlattScaler,
    TemperatureScaler,
    compute_auroc,
    compute_ece,
    compute_f1_metrics,
    compute_nll,
    compute_tpr_at_fpr,
    evaluate_dialect_fairness,
    find_optimal_f1_threshold,
    logit,
    sigmoid,
)
from ml.ink_detector.detectors import (
    BinocularsDetector,
    FastDetectGPTDetector,
    InkDetectorEnsemble,
    NeuralSequenceClassifier,
    StatisticalCalibrationFallback,
    audit_adversarial_integrity,
    compute_binoculars_from_arrays,
    compute_entropy_features,
    compute_fast_detectgpt_from_arrays,
    compute_perturbation_saliency,
    compute_zlib_features,
    get_runtime_capabilities,
)


# ---------------------------------------------------------------------------
# Held-out evaluation texts (completely distinct from bootstrap_corpus.py)
# ---------------------------------------------------------------------------

HELD_OUT_SAMPLES: list[tuple[int, str, str]] = [
    (
        0,
        "academic",
        "Our field crew logged 148 soil moisture readings across three terraced orchards outside "
        "Shimla between March and June. Two tensiometers failed during April hailstorms, so we "
        "interpolated missing gaps from adjacent pit gauges rather than dropping those rows. "
        "Honestly, clay compaction near the tractor path distorted infiltration far more than "
        "slope aspect did.",
    ),
    (
        0,
        "academic",
        "Empirical estimates of wage dispersion across manufacturing plants depend sensitively on "
        "how multi-establishment firms report bonus pools. Unlike administrative tax filings, "
        "annual survey schedules aggregate shift differentials into base payroll, attenuating "
        "apparent within-firm inequality by roughly four percentage points. Subsequent robustness "
        "checks using plant-level energy expenditure confirm that size-wage premia persist even "
        "after controlling for local union density.",
    ),
    (
        0,
        "esl",
        "Nowadays many engineering undergraduates watch recorded lecture videos at double speed "
        "before semester examination. However, when complex circuit diagrams appear quickly on "
        "small phone screen, students often miss subtle ground-connection symbols. In my hostel "
        "block survey of 36 juniors, 24 students said solving two old question papers on ruled "
        "notebook paper helped far more than passive video playback.",
    ),
    (
        0,
        "esl",
        "Nowadays public buses remain main transport for office workers in many tier-two cities. "
        "Moreover, peak morning routes often face heavy crowding because frequency is not matching "
        "demand. In addition, ticket counters near old junctions create long queue during rain "
        "season. Therefore, municipal depot managers need simpler timetable boards and extra "
        "spare vehicles during monsoon months.",
    ),
    (
        0,
        "hinglish",
        "Bhai aaj compiler design ka lab test literally dimaag ghuma diya. Left-recursion remove "
        "karte time ek production rule ulta likh diya tha, toh poora LL(1) parsing table clash "
        "kar gaya! End mein invigilator ne bola ki pehle FIRST aur FOLLOW sets re-check karo, "
        "tab jaake 15 minute mein bug mila.",
    ),
    (
        0,
        "casual",
        "Booked the 6:15 a.m. Shatabdi seat by mistake instead of evening train, and didn't notice "
        "until packing my backpack at midnight! Had to sprint out with wet hair and half a peanut "
        "butter sandwich. At least the tea vendor near coach C4 remembered extra ginger without asking.",
    ),
    (
        1,
        "academic",
        "Artificial intelligence continues to reshape contemporary healthcare delivery by "
        "enhancing diagnostic precision and streamlining clinical workflows. Furthermore, machine "
        "learning algorithms can analyze vast quantities of medical imaging data to detect subtle "
        "pathological anomalies early. Moreover, predictive analytics empower clinicians to "
        "personalize treatment plans and optimize hospital resource allocation. Ultimately, "
        "responsible governance and transparent validation remain essential to ensure equitable "
        "patient outcomes.",
    ),
    (
        1,
        "technical",
        "Distributed caching plays a pivotal role in optimizing latency-sensitive web "
        "applications under high concurrency workloads. By storing frequently accessed database "
        "results in memory, engineering teams can significantly reduce backend query bottlenecks "
        "and improve overall system throughput. Additionally, intelligent eviction policies and "
        "consistent hashing facilitate seamless horizontal scaling across clustered nodes. "
        "Consequently, well-architected caching layers serve as a cornerstone of resilient cloud "
        "infrastructure.",
    ),
    (
        1,
        "general",
        "Regular physical movement supports long-term cardiovascular strength and steadier daily "
        "energy levels. Even brief thirty-minute walks after lunch can improve blood sugar "
        "regulation and reduce afternoon fatigue. Over several weeks, consistent moderate activity "
        "helps lower resting heart rate while promoting deeper nighttime rest. Building an "
        "enjoyable routine with realistic weekly goals makes staying active far easier to sustain.",
    ),
    (
        1,
        "academic",
        "Renewable desalination technologies offer a sustainable pathway toward mitigating "
        "freshwater scarcity across arid coastal municipalities. By coupling reverse osmosis "
        "membranes with solar thermal storage, desalination plants can stabilize energy demand "
        "while minimizing reliance on fossil-fuel generators. Furthermore, careful brine "
        "management practices protect sensitive marine habitats and ensure environmentally "
        "responsible water security.",
    ),
]


# ---------------------------------------------------------------------------
# 1. Calibration, Evaluation Metrics & Dialect Fairness Tests
# ---------------------------------------------------------------------------


def test_auroc_matches_sklearn_including_ties() -> None:
    rng = np.random.default_rng(7)
    y = rng.integers(0, 2, size=80)
    scores = np.round(rng.uniform(0, 1, size=80), 1)  # deliberate ties
    assert compute_auroc(y, scores) == pytest.approx(roc_auc_score(y, scores), abs=1e-9)
    assert compute_auroc([0, 0, 1, 1], [0.1, 0.2, 0.8, 0.9]) == pytest.approx(1.0)
    assert compute_auroc([0, 0, 1, 1], [0.5, 0.5, 0.5, 0.5]) == pytest.approx(0.5)


def test_f1_and_optimal_threshold() -> None:
    y = np.array([0, 0, 0, 0, 1, 1, 1, 1])
    scores = np.array([0.1, 0.2, 0.45, 0.6, 0.55, 0.7, 0.85, 0.95])
    m = compute_f1_metrics(y, scores, threshold=0.5)
    # TP=4 (0.55,0.7,0.85,0.95), FP=1 (0.6), FN=0, TN=3
    assert m["tp"] == 4 and m["fp"] == 1 and m["fn"] == 0 and m["tn"] == 3
    assert m["precision"] == pytest.approx(0.8)
    assert m["recall"] == pytest.approx(1.0)
    assert m["f1"] == pytest.approx(2 * 0.8 * 1.0 / 1.8)

    opt = find_optimal_f1_threshold(y, scores)
    assert opt["f1"] >= m["f1"]


def test_tpr_at_1pct_fpr() -> None:
    # 200 negatives cleanly distributed 0.00..0.79, 100 positives mostly 0.82..0.99 plus 20 lower
    neg = np.linspace(0.01, 0.80, 200)
    pos = np.concatenate([np.linspace(0.50, 0.75, 20), np.linspace(0.82, 0.99, 80)])
    y = np.concatenate([np.zeros(200, dtype=int), np.ones(100, dtype=int)])
    scores = np.concatenate([neg, pos])

    res = compute_tpr_at_fpr(y, scores, target_fpr=0.01)
    assert res["actual_fpr"] <= 0.01 + 1e-12
    assert res["strict_tpr"] >= 0.80
    assert res["tpr"] >= res["strict_tpr"]


def test_ece_10_bins_structure_and_calibration_reduction() -> None:
    rng = np.random.default_rng(123)
    true_logits = rng.normal(0.0, 1.8, size=600)
    true_probs = np.asarray(sigmoid(true_logits))
    y = rng.binomial(1, true_probs)

    # Deliberately overconfident logits scaled by 3.0
    overconf_logits = true_logits * 3.0
    overconf_probs = np.asarray(sigmoid(overconf_logits))

    before = compute_ece(y, overconf_probs, n_bins=10)
    assert before.n_bins == 10
    assert len(before.bins) == 10
    assert sum(b.count for b in before.bins) == 600
    assert before.bins[0].lower == 0.0 and before.bins[-1].upper == 1.0

    scaler = TemperatureScaler().fit(overconf_logits, y, is_logits=True)
    assert scaler.temperature > 1.8  # recovers ~3.0 inflation
    cal_probs = np.asarray(scaler.predict_proba(overconf_logits, is_logits=True))
    after = compute_ece(y, cal_probs, n_bins=10)

    assert after.ece < before.ece * 0.5
    assert after.nll < before.nll
    assert compute_auroc(y, cal_probs) == pytest.approx(compute_auroc(y, overconf_probs), abs=1e-4)

    # Serialization roundtrip
    restored = TemperatureScaler.from_dict(scaler.to_dict())
    assert restored.temperature == pytest.approx(scaler.temperature, abs=1e-5)


def test_platt_scaler_fixes_shifted_probabilities() -> None:
    rng = np.random.default_rng(99)
    z = rng.normal(0.0, 1.5, size=300)
    y = rng.binomial(1, np.asarray(sigmoid(z)))
    shifted_logits = 0.5 * z + 1.8  # positively biased

    nll_before = compute_nll(y, sigmoid(shifted_logits))
    platt = PlattScaler().fit(shifted_logits, y, is_logits=True)
    cal = np.asarray(platt.predict_proba(shifted_logits, is_logits=True))
    assert compute_nll(y, cal) < nll_before
    restored = PlattScaler.from_dict(platt.to_dict())
    assert restored.coef == pytest.approx(platt.coef, abs=1e-5)
    assert restored.intercept == pytest.approx(platt.intercept, abs=1e-5)


def test_dialect_fairness_subgroups_and_recommendations() -> None:
    y = np.array([0, 0, 0, 0, 1, 1] * 4)
    dialects = (
        ["esl"] * 6
        + ["Hindi/Hinglish"] * 6
        + ["academic"] * 6
        + ["casual"] * 6
    )
    # Inject elevated false positives on ESL human texts (scores 0.72, 0.68 vs 0.15 elsewhere)
    probs = np.array([
        0.72, 0.68, 0.20, 0.18, 0.88, 0.90,  # esl: 2/4 FP = 0.50
        0.15, 0.12, 0.22, 0.10, 0.85, 0.92,  # hinglish: 0/4 FP
        0.14, 0.19, 0.21, 0.11, 0.86, 0.91,  # academic: 0/4 FP
        0.10, 0.18, 0.12, 0.15, 0.84, 0.89,  # casual: 0/4 FP
    ])

    fairness = evaluate_dialect_fairness(y, probs, dialects, threshold=0.5)
    assert set(fairness["subgroups"].keys()) == {"esl", "hinglish", "academic", "casual"}
    assert fairness["subgroups"]["esl"]["fpr"] == pytest.approx(0.5)
    assert fairness["subgroups"]["hinglish"]["fpr"] == pytest.approx(0.0)
    assert fairness["max_fpr_gap"] == pytest.approx(0.5)
    assert fairness["fairness_pass"] is False
    assert any("esl" in rec.lower() for rec in fairness["recommendations"])


# ---------------------------------------------------------------------------
# 2. Statistical Fallback, Features, Persistence & Adversarial Integrity Tests
# ---------------------------------------------------------------------------


def test_zlib_and_entropy_variance_features() -> None:
    repetitive_text = ("This standardized system facilitates seamless automation. " * 8).strip()
    varied_text = (
        "Yesterday morning the coolant valve stuck shut at 42 psi! We tapped the brass collar, "
        "swapped two nitrile gaskets, and watched pressure drop cleanly to 18.4 psi before noon."
    )
    z_rep = compute_zlib_features(repetitive_text)
    z_var = compute_zlib_features(varied_text)
    assert z_rep["zlib_ratio"] < z_var["zlib_ratio"]

    e_rep = compute_entropy_features(repetitive_text)
    e_var = compute_entropy_features(varied_text)
    assert e_rep["window_char_entropy_var"] < e_var["window_char_entropy_var"] or (
        e_rep["trigram_repetition"] > e_var["trigram_repetition"]
    )


def test_statistical_fallback_fit_persistence_and_heldout_accuracy(tmp_path: Path) -> None:
    detector = StatisticalCalibrationFallback()
    assert detector.is_fitted

    # Persistence roundtrip via joblib
    ckpt = tmp_path / "stat_model.joblib"
    detector.save(ckpt)
    assert ckpt.exists()
    reloaded = StatisticalCalibrationFallback(model_path=ckpt, auto_fit=False)
    assert reloaded.is_fitted

    labels = [row[0] for row in HELD_OUT_SAMPLES]
    probs: list[float] = []
    for _, dialect, text in HELD_OUT_SAMPLES:
        res_a = detector.score(text, dialect=dialect)
        res_b = reloaded.score(text, dialect=dialect)
        assert res_a.ai_probability is not None
        assert 0.0 <= res_a.ai_probability <= 1.0
        assert res_a.ai_probability == pytest.approx(res_b.ai_probability, abs=1e-6)
        assert len(res_a.sentence_scores) >= 2
        assert len(res_a.token_attributions) >= 10
        probs.append(res_a.ai_probability)

    auroc = compute_auroc(labels, probs)
    assert auroc >= 0.95

    # Check human ESL & Hinglish aren't misclassified as AI-likely
    for (lbl, dialect, _), p in zip(HELD_OUT_SAMPLES, probs):
        if lbl == 0:
            assert p < 0.5, f"False positive on human {dialect} sample: p={p}"
        else:
            assert p > 0.5, f"False negative on AI {dialect} sample: p={p}"

    # Token attribution directionality check on AI text with formulaic words
    ai_out = detector.score(HELD_OUT_SAMPLES[6][2])
    token_weights = {t["text"].lower(): t["weight"] for t in ai_out.token_attributions}
    assert token_weights.get("furthermore", 0.0) > 0.0
    assert token_weights.get("moreover", 0.0) > 0.0


def test_adversarial_unicode_integrity_audit() -> None:
    # Cyrillic 'а' (\u0430) & 'і' (\u0456) embedded in Latin words + zero-width space + bidi
    attacked = "Art\u0456ficial intell\u200bigence f\u0430cilitates \u202eautomated analysis."
    audit = audit_adversarial_integrity(attacked)
    assert audit["zero_width_count"] == 1
    assert audit["bidi_count"] == 1
    assert audit["mixed_script_words"] == 2
    assert audit["risk_score"] > 30.0
    codes = {f["code"] for f in audit["flags"]}
    assert {"zero-width-characters", "bidi-controls", "mixed-script-homoglyphs"}.issubset(codes)

    # Legitimate Devanagari ZWJ should NOT trigger invisible char flag
    hindi_clean = "आज सुबह कॉलेज में प्र\u200dयोगात्मक कार्य पूरा किया गया।"
    clean_audit = audit_adversarial_integrity(hindi_clean)
    assert clean_audit["zero_width_count"] == 0


# ---------------------------------------------------------------------------
# 3. Graceful Fallback & Neural Math / Injected Model Tests
# ---------------------------------------------------------------------------


def test_graceful_fallback_when_torch_transformers_absent() -> None:
    caps = get_runtime_capabilities(disable_neural=True)
    assert caps["neural_libs_ready"] is False

    bino = BinocularsDetector(disable_neural=True)
    fdgpt = FastDetectGPTDetector(disable_neural=True)
    ncls = NeuralSequenceClassifier(disable_neural=True)

    for det in (bino, fdgpt, ncls):
        assert det.available is False
        out = det.score("This is a sample paragraph for graceful fallback verification.")
        assert out.available is False
        assert out.status == "unavailable"
        assert out.ai_probability is None

    ensemble = InkDetectorEnsemble(disable_neural=True)
    health = ensemble.health_snapshot()
    assert health["active_backend"] == "statistical-fallback"
    assert health["fallback_active"] is True
    res = ensemble.detect(HELD_OUT_SAMPLES[0][2])
    assert res["detector_tier"] == "statistical-stylometry"
    assert res["band"] == "human-likely"


def test_binoculars_and_fast_detectgpt_exact_math_and_stubs() -> None:
    # Construct logits for T=6 positions, V=5 tokens
    # AI case: observer puts massive logit on target token while performer spreads slightly wider
    target_ids = np.array([1, 2, 0, 3, 4, 1], dtype=np.int64)
    obs_ai = np.full((6, 5), -2.0)
    perf_ai = np.full((6, 5), -1.0)
    for t, tid in enumerate(target_ids):
        obs_ai[t, tid] = 4.5
        perf_ai[t, tid] = 2.0

    b_ai = compute_binoculars_from_arrays(obs_ai, perf_ai, target_ids)
    # Human case: observer surprised on observed tokens (low logit on target)
    obs_hu = np.full((6, 5), 0.5)
    for t, tid in enumerate(target_ids):
        obs_hu[t, tid] = -2.5
    b_hu = compute_binoculars_from_arrays(obs_hu, perf_ai, target_ids)

    assert b_ai["binoculars_ratio"] < b_hu["binoculars_ratio"]
    assert b_ai["ai_probability"] > 0.85
    assert b_hu["ai_probability"] < 0.25

    # Fast-DetectGPT conditional probability curvature
    fd_ai = compute_fast_detectgpt_from_arrays(obs_ai, target_ids)
    fd_hu = compute_fast_detectgpt_from_arrays(obs_hu, target_ids)
    assert fd_ai["curvature"] > 0.0
    assert fd_hu["curvature"] < 0.0
    assert fd_ai["ai_probability"] > fd_hu["ai_probability"]

    # Direct FastDetectGPTDetector.score_from_logprobs() path
    fd_det = FastDetectGPTDetector(disable_neural=True)
    lp_out = fd_det.score_from_logprobs(
        observed_logprobs=[-0.2, -0.15, -0.25, -0.1],
        expected_means=[-2.1, -2.0, -2.3, -1.9],
        expected_vars=[1.2, 1.1, 1.3, 1.0],
    )
    assert lp_out.status == "active"
    assert lp_out.metrics["curvature"] > 3.0
    assert lp_out.ai_probability is not None and lp_out.ai_probability > 0.8

    # Injected Binoculars stub detector
    class _StubTok:
        def encode_with_offsets(self, text: str) -> tuple[list[int], list[tuple[int, int]]]:
            words = text.split()
            ids = [i % 5 for i in range(len(words))]
            offsets = []
            cur = 0
            for w in words:
                idx = text.find(w, cur)
                offsets.append((idx, idx + len(w)))
                cur = idx + len(w)
            return ids, offsets

    class _StubModel:
        def __init__(self, target_boost: float) -> None:
            self.target_boost = target_boost

        def logits(self, ids: list[int]) -> np.ndarray:
            arr = np.full((len(ids), 5), -1.5)
            for t in range(len(ids) - 1):
                arr[t, ids[t + 1]] = self.target_boost
            return arr

    if not get_runtime_capabilities()["torch"]:
        stub_bino = BinocularsDetector(
            observer_model=_StubModel(4.5),
            performer_model=_StubModel(1.5),
            tokenizer=_StubTok(),
        )
        b_out = stub_bino.score("alpha beta gamma delta epsilon zeta eta")
        assert b_out.status == "active"
        assert b_out.ai_probability is not None and b_out.ai_probability > 0.8

        stub_fd = FastDetectGPTDetector(
            scoring_model=_StubModel(4.5),
            tokenizer=_StubTok(),
        )
        fd_out = stub_fd.score("alpha beta gamma delta epsilon zeta eta")
        assert fd_out.status == "active"
        assert fd_out.metrics["curvature"] > 0.0

        class _StubClsModel:
            def predict_text_prob(self, words: list[str]) -> float:
                return 0.85 if "furthermore" in words else 0.25

        stub_cls = NeuralSequenceClassifier(
            model=_StubClsModel(),
            tokenizer=_StubTok(),
        )
        cls_out = stub_cls.score("This analysis furthermore confirms trends.")
        assert cls_out.status == "active"
        assert cls_out.ai_probability == pytest.approx(0.85)
        assert any(t["text"] == "furthermore" and t["weight"] > 0.5 for t in cls_out.token_attributions)


def test_perturbation_saliency_attribution() -> None:
    tokens = ["The", "analysis", "furthermore", "utilizes", "notes"]

    def mock_predict(toks: Sequence[str]) -> float:
        score = 0.25
        if "furthermore" in toks:
            score += 0.45
        if "utilizes" in toks:
            score += 0.20
        if "notes" in toks:
            score -= 0.15
        return float(np.clip(score, 0.0, 1.0))

    weights = compute_perturbation_saliency(tokens, mock_predict)
    assert len(weights) == len(tokens)
    assert weights[2] == pytest.approx(1.0)  # 'furthermore' strongest AI driver
    assert weights[3] > 0.0  # 'utilizes' AI driver
    assert weights[4] < 0.0  # 'notes' human driver


# ---------------------------------------------------------------------------
# 4. Live HTTP Endpoint Roundtrip Integration Tests
# ---------------------------------------------------------------------------


def _http_json(url: str, method: str = "GET", payload: Any = None) -> tuple[int, dict[str, Any]]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read().decode("utf-8"))


@pytest.fixture()
def live_http_server():
    core = InkServiceCore(ensemble=InkDetectorEnsemble(disable_neural=True))
    server = create_stdlib_server("127.0.0.1", 0, service=core)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_http_health_detect_batch_and_calibrate_roundtrip(live_http_server: str) -> None:
    base = live_http_server

    # 1. GET /v1/health
    status, health = _http_json(f"{base}/v1/health")
    assert status == 200
    assert health["status"] == "ok"
    assert health["active_backend"] == "statistical-fallback"
    assert health["device"] == "cpu"
    assert set(health["models"].keys()) == {
        "cross-perplexity-binoculars",
        "probability-curvature",
        "neural-classifier",
        "stylometry-statistical",
    }

    # 2. POST /v1/detect (human Hinglish vs AI academic vs short insufficient)
    status_h, det_h = _http_json(
        f"{base}/v1/detect",
        method="POST",
        payload={"text": HELD_OUT_SAMPLES[4][2], "dialect": "auto"},
    )
    assert status_h == 200
    assert det_h["band"] == "human-likely"
    assert det_h["dialect_detected"] == "hinglish"
    assert det_h["dialect_requested"] == "auto"
    ci_lo, ci_hi = det_h["confidence_interval"]
    assert 0.0 <= ci_lo <= det_h["score"] <= ci_hi <= 100.0
    assert len(det_h["sentences"]) >= 2
    assert len(det_h["tokens"]) >= 10

    status_ai, det_ai = _http_json(
        f"{base}/v1/detect",
        method="POST",
        payload={"text": HELD_OUT_SAMPLES[6][2], "dialect": "academic"},
    )
    assert status_ai == 200
    assert det_ai["band"] == "ai-likely"
    assert det_ai["score"] >= 65.0
    assert any(s["id"] == "stylometry-statistical" and s["status"] == "active" for s in det_ai["signals"])

    status_short, det_short = _http_json(
        f"{base}/v1/detect",
        method="POST",
        payload={"text": "Too short snippet."},
    )
    assert status_short == 200
    assert det_short["band"] == "insufficient"

    # 3. POST /v1/detect/batch
    status_b, batch = _http_json(
        f"{base}/v1/detect/batch",
        method="POST",
        payload={
            "items": [
                {"id": "doc-esl", "text": HELD_OUT_SAMPLES[2][2], "dialect": "esl"},
                {"id": "doc-ai", "text": HELD_OUT_SAMPLES[7][2], "dialect": "technical"},
            ]
        },
    )
    assert status_b == 200
    assert batch["count"] == 2
    assert batch["results"][0]["id"] == "doc-esl"
    assert batch["results"][0]["band"] == "human-likely"
    assert batch["results"][1]["id"] == "doc-ai"
    assert batch["results"][1]["band"] == "ai-likely"
    assert batch["summary"]["band_counts"]["human-likely"] == 1
    assert batch["summary"]["band_counts"]["ai-likely"] == 1

    # 4. POST /v1/calibrate
    rng = np.random.default_rng(2026)
    true_z = rng.normal(0.0, 1.6, size=120)
    y_cal = rng.binomial(1, np.asarray(sigmoid(true_z))).tolist()
    raw_logits = (true_z * 2.6).tolist()
    dialects = (["esl", "hinglish", "academic", "casual"] * 30)[:120]

    status_c, cal_res = _http_json(
        f"{base}/v1/calibrate",
        method="POST",
        payload={
            "labels": y_cal,
            "logits": raw_logits,
            "dialects": dialects,
            "method": "temperature",
            "n_bins": 10,
            "target_fpr": 0.01,
            "apply_to_service": True,
        },
    )
    assert status_c == 200
    assert cal_res["applied_to_service"] is True
    assert cal_res["scalers"]["temperature"]["temperature"] > 1.5
    assert cal_res["after"]["calibration"]["ece"] < cal_res["before"]["calibration"]["ece"]
    assert "auroc" in cal_res["after"]
    assert "tpr_at_fpr" in cal_res["after"]
    assert len(cal_res["after"]["calibration"]["bins"]) == 10
    assert set(cal_res["dialect_fairness_after"]["subgroups"].keys()) == {
        "esl",
        "hinglish",
        "academic",
        "casual",
    }

    # Verify live health reflects updated temperature scaler
    _, health_after = _http_json(f"{base}/v1/health")
    assert health_after["temperature_scaler"]["fitted"] is True
    assert health_after["temperature_scaler"]["temperature"] > 1.5

    # 5. Error paths (400 malformed JSON, 422 validation error, 404 unknown route)
    req_bad = urllib.request.Request(
        f"{base}/v1/detect",
        data=b"{not-valid-json",
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with pytest.raises(urllib.error.HTTPError) as bad_exc:
        urllib.request.urlopen(req_bad, timeout=5)
    assert bad_exc.value.code == 400

    status_err, err_body = _http_json(
        f"{base}/v1/detect", method="POST", payload={"text": "   "}
    )
    assert status_err == 422
    assert "detail" in err_body

    status_cal_err, _ = _http_json(
        f"{base}/v1/calibrate",
        method="POST",
        payload={"labels": [0, 1], "scores": [0.2]},
    )
    assert status_cal_err == 422

    status_both, cal_both = _http_json(
        f"{base}/v1/calibrate",
        method="POST",
        payload={
            "labels": y_cal,
            "scores": np.asarray(sigmoid(raw_logits)).tolist(),
            "method": "both",
            "apply_to_service": False,
        },
    )
    assert status_both == 200
    assert "temperature" in cal_both["scalers"]
    assert "platt" in cal_both["scalers"]

    status_404, _ = _http_json(f"{base}/v1/does-not-exist")
    assert status_404 == 404

    if not HAS_FASTAPI:
        with pytest.raises(RuntimeError):
            create_fastapi_app()
