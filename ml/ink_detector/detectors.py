"""Multi-tier AI text detectors, stylometric/compression fallback, and ensemble orchestrator."""

from __future__ import annotations

import importlib.util
import math
import os
import random
import re
import time
import zlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Sequence

import joblib
import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .bootstrap_corpus import BOOTSTRAP_SAMPLES
from .calibration import (
    TemperatureScaler,
    logit,
    normalize_dialect_name,
    sigmoid,
)

SERVICE_VERSION = "3.0.0"

# Graceful optional dependency detection
HAS_TORCH = importlib.util.find_spec("torch") is not None
HAS_TRANSFORMERS = importlib.util.find_spec("transformers") is not None
HAS_ACCELERATE = importlib.util.find_spec("accelerate") is not None
HAS_SENTENCEPIECE = importlib.util.find_spec("sentencepiece") is not None
HAS_DATASETS = importlib.util.find_spec("datasets") is not None
HAS_FASTAPI = importlib.util.find_spec("fastapi") is not None
HAS_UVICORN = importlib.util.find_spec("uvicorn") is not None

if HAS_TORCH:
    try:
        import torch  # type: ignore
        import torch.nn.functional as F  # type: ignore
    except Exception:  # pragma: no cover - broken torch binary safety
        HAS_TORCH = False
        torch = None  # type: ignore
        F = None  # type: ignore
else:  # pragma: no cover
    torch = None  # type: ignore
    F = None  # type: ignore

if HAS_TRANSFORMERS:
    try:
        from transformers import (  # type: ignore
            AutoModelForCausalLM,
            AutoModelForSequenceClassification,
            AutoTokenizer,
        )
    except Exception:  # pragma: no cover
        HAS_TRANSFORMERS = False
        AutoModelForCausalLM = None  # type: ignore
        AutoModelForSequenceClassification = None  # type: ignore
        AutoTokenizer = None  # type: ignore
else:  # pragma: no cover
    AutoModelForCausalLM = None  # type: ignore
    AutoModelForSequenceClassification = None  # type: ignore
    AutoTokenizer = None  # type: ignore


def _env_truthy(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def resolve_device(preferred: str | None = None) -> str:
    """Resolve compute device ('cuda', 'mps', or 'cpu')."""
    if preferred and preferred.lower() != "auto":
        return preferred.lower()
    env_dev = os.environ.get("INK_ML_DEVICE")
    if env_dev and env_dev.lower() != "auto":
        return env_dev.lower()
    if HAS_TORCH and torch is not None:
        try:
            if torch.cuda.is_available():
                return "cuda"
            if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
                return "mps"
        except Exception:
            pass
    return "cpu"


def get_runtime_capabilities(disable_neural: bool | None = None) -> dict[str, Any]:
    """Inspect installed ML/web packages and active neural runtime readiness."""
    neural_disabled = _env_truthy("INK_DISABLE_NEURAL", False) if disable_neural is None else disable_neural
    neural_libs_ready = bool(HAS_TORCH and HAS_TRANSFORMERS and not neural_disabled)
    return {
        "torch": HAS_TORCH,
        "transformers": HAS_TRANSFORMERS,
        "accelerate": HAS_ACCELERATE,
        "sentencepiece": HAS_SENTENCEPIECE,
        "datasets": HAS_DATASETS,
        "fastapi": HAS_FASTAPI,
        "uvicorn": HAS_UVICORN,
        "scikit_learn": True,
        "numpy": True,
        "scipy": True,
        "joblib": True,
        "pydantic": True,
        "neural_disabled": neural_disabled,
        "neural_libs_ready": neural_libs_ready,
        "device": resolve_device(),
    }


# ---------------------------------------------------------------------------
# Text segmentation, dialect detection, and adversarial integrity helpers
# ---------------------------------------------------------------------------

_WORD_RE = re.compile(r"[A-Za-z0-9\u0900-\u097F]+(?:['’-][A-Za-z0-9\u0900-\u097F]+)*")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?।])\s+(?=[A-Z0-9\"'“(\u0900-\u097F])|\n{2,}")
_ABBREV_END_RE = re.compile(r"\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|vs|etc|Fig|Eq|Ref|No|Vol|pp|al|e\.g|i\.e)\.$", re.I)

FUNCTION_WORDS: tuple[str, ...] = (
    "the", "a", "an", "of", "in", "to", "for", "with", "on", "at", "by", "from", "as",
    "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does",
    "did", "will", "would", "could", "should", "may", "might", "must", "can", "that",
    "which", "who", "whom", "whose", "this", "these", "those", "it", "its", "they",
    "their", "them", "we", "our", "you", "your", "i", "my", "me", "he", "she", "his",
    "her", "and", "or", "but", "yet", "so", "if", "because", "although", "though",
    "while", "whereas", "however", "therefore", "furthermore", "moreover", "additionally",
    "consequently", "nevertheless", "thus", "hence", "indeed", "notably", "ultimately",
    "overall",
)

FORMULAIC_PHRASES: tuple[str, ...] = (
    "it is important to note",
    "it is worth noting",
    "it should be noted",
    "in today's world",
    "in today's fast-paced",
    "plays a crucial role",
    "plays a vital role",
    "plays a significant role",
    "plays a pivotal role",
    "a wide range of",
    "a significant impact",
    "it is essential to",
    "it is crucial to",
    "in essence",
    "in short",
    "delve into",
    "tapestry of",
    "navigate the complexities",
    "in the realm of",
    "serves as a testament",
    "a testament to",
    "serves as a cornerstone",
    "unlock the potential",
    "harness the power",
    "at the forefront of",
    "paradigm shift",
    "multifaceted",
    "underscores the importance",
    "furthermore",
    "moreover",
    "additionally",
    "consequently",
    "nevertheless",
    "ultimately",
    "seamless",
    "robust",
    "leverage",
    "utilize",
    "facilitate",
    "comprehensive",
    "ever-evolving",
    "cutting-edge",
    "transformative",
    "foster",
    "pivotal",
)

_FORMULAIC_PATTERNS = [re.compile(r"\b" + re.escape(p) + r"\b", re.I) for p in FORMULAIC_PHRASES]

FLAT_AFFECT_PHRASES: tuple[str, ...] = (
    "very important",
    "highly significant",
    "extremely useful",
    "greatly enhances",
    "significantly improves",
    "substantially enhance",
    "profound influence",
    "truly remarkable",
    "unprecedented",
    "indispensable",
)
_FLAT_AFFECT_PATTERNS = [re.compile(r"\b" + re.escape(p) + r"\b", re.I) for p in FLAT_AFFECT_PHRASES]

_FORMULAIC_TOKEN_SET: set[str] = {
    "furthermore", "moreover", "additionally", "consequently", "nevertheless", "ultimately",
    "overall", "essential", "crucial", "pivotal", "vital", "seamless", "robust", "leverage",
    "utilize", "facilitate", "comprehensive", "multifaceted", "delve", "tapestry",
    "testament", "cornerstone", "paradigm", "transformative", "foster", "notably",
    "unprecedented", "indispensable", "significantly", "substantially", "resilient",
    "ecosystem", "ecosystems", "landscape", "empower", "empowers", "align", "alignment",
}

_HUMAN_MARKER_TOKENS: set[str] = {
    "i", "me", "my", "mine", "myself", "we", "our", "us", "didn't", "don't", "wasn't",
    "weren't", "isn't", "aren't", "haven't", "hasn't", "wouldn't", "couldn't", "shouldn't",
    "i'm", "i've", "we've", "they'd", "it's", "that's", "nope", "honestly", "yaar", "bhai",
    "matlab", "lekin", "kyunki", "aur", "hai", "hain", "nahi", "toh", "mein", "bhi", "kal",
    "abhi", "par", "tha", "thi", "the", "ki", "ko", "ka", "se", "pe",
}

_HINGLISH_MARKERS: set[str] = {
    "yaar", "bhai", "matlab", "lekin", "kyunki", "aur", "nahi", "toh", "mein", "bhi",
    "kal", "abhi", "acha", "accha", "bahut", "samajh", "padh", "karna", "gaya", "gayi",
    "raha", "rahi", "tha", "thi", "poochhe", "poochha", "bol", "bola", "liya", "diya",
    "dekh", "dekho", "apna", "hum", "maine", "unhone", "khud", "bilkul", "sirf", "phir",
    "wahi", "waise", "waqt", "asli", "faayda", "ratta", "zyada", "thoda", "chhuta",
}

_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_CONTRACTIONS_RE = re.compile(r"\b[A-Za-z]+(?:'|’)(?:t|re|ve|ll|m|d|s)\b", re.I)
_ACADEMIC_RE = re.compile(
    r"\b(?:et al\.|doi:|hypothesis|methodology|empirical|regression|residuals|corpus|appendix|"
    r"abstract|variance|significant|p\s*[<=>]\s*0\.\d+|\d{4}\))\b",
    re.I,
)
_TECHNICAL_RE = re.compile(
    r"(?:`[^`]+`|\b(?:api|sql|postgres|python|pytorch|docker|cpu|gpu|latency|throughput|"
    r"throughput|p99|oom|rss|websocket|http|tls|quantization|embedding|microservice|index)\b)",
    re.I,
)
_ESL_MARKERS_RE = re.compile(
    r"\b(?:nowadays|first of all|last but not least|heavy burden|mental load|"
    r"second language|spelling mistake|bus commute|final exam week)\b",
    re.I,
)


@dataclass
class SentenceSpan:
    index: int
    paragraph_index: int
    start: int
    end: int
    text: str
    words: int


def normalize_text(text: str) -> str:
    """Normalize line endings and curly punctuation while preserving paragraph structure."""
    return (
        text.replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\u00a0", " ")
        .strip()
    )


def tokenize_with_spans(text: str) -> list[tuple[int, int, str]]:
    """Return [(start, end, token_text)] for words in text."""
    return [(m.start(), m.end(), m.group(0)) for m in _WORD_RE.finditer(text)]


def segment_sentences(text: str) -> list[SentenceSpan]:
    """Segment text into sentences with exact character offsets and paragraph indices."""
    if not text:
        return []
    paragraphs: list[tuple[int, int]] = []
    pos = 0
    for block in re.split(r"\n{2,}", text):
        idx = text.find(block, pos)
        if idx == -1:
            idx = pos
        paragraphs.append((idx, idx + len(block)))
        pos = idx + len(block)

    def _para_for(offset: int) -> int:
        for p_idx, (p_start, p_end) in enumerate(paragraphs):
            if p_start <= offset < p_end:
                return p_idx
        return max(0, len(paragraphs) - 1)

    spans: list[SentenceSpan] = []
    cursor = 0
    raw_chunks = _SENTENCE_SPLIT_RE.split(text)
    merged: list[str] = []
    for chunk in raw_chunks:
        chunk_s = chunk.strip()
        if not chunk_s:
            continue
        if merged and _ABBREV_END_RE.search(merged[-1]):
            merged[-1] = f"{merged[-1]} {chunk_s}"
        else:
            merged.append(chunk_s)

    for s_idx, piece in enumerate(merged):
        found = text.find(piece, cursor)
        if found == -1:
            found = cursor
        end = found + len(piece)
        cursor = end
        words = len(_WORD_RE.findall(piece))
        if words > 0 or len(piece) > 0:
            spans.append(
                SentenceSpan(
                    index=s_idx,
                    paragraph_index=_para_for(found),
                    start=found,
                    end=end,
                    text=piece,
                    words=words,
                )
            )
    return spans


def detect_dialect(text: str, requested: str = "auto") -> str:
    """Detect dialect profile or honor an explicit non-auto dialect request."""
    req = normalize_dialect_name(requested)
    if requested and requested.strip().lower() != "auto":
        return req

    dev_chars = len(_DEVANAGARI_RE.findall(text))
    tokens = [w.lower() for _, _, w in tokenize_with_spans(text)]
    hinglish_hits = sum(1 for t in tokens if t in _HINGLISH_MARKERS)
    if dev_chars >= 4 or hinglish_hits >= 2:
        return "hinglish"

    if _ESL_MARKERS_RE.search(text):
        return "esl"

    if len(_TECHNICAL_RE.findall(text)) >= 3:
        return "technical"

    if len(_ACADEMIC_RE.findall(text)) >= 2:
        return "academic"

    contractions = len(_CONTRACTIONS_RE.findall(text))
    first_person = sum(1 for t in tokens if t in {"i", "me", "my", "i'm", "i've", "yaar"})
    if contractions >= 2 or first_person >= 2:
        return "casual"

    return "general"


def audit_adversarial_integrity(text: str) -> dict[str, Any]:
    """Audit text for invisible Unicode, bidi overrides, mixed-script homoglyphs, and jitter."""
    zero_width_matches = re.findall(r"[\u200b\u2060\ufeff]", text)
    # Flag ZWJ/ZWNJ only when adjacent to ASCII/Latin (legitimate in Indic/Arabic scripts)
    suspicious_joiners = re.findall(r"(?<=[A-Za-z])[\u200c\u200d]|[\u200c\u200d](?=[A-Za-z])", text)
    zero_width_count = len(zero_width_matches) + len(suspicious_joiners)

    bidi_count = len(re.findall(r"[\u202a-\u202e\u2066-\u2069]", text))

    words = re.findall(r"[^\s]+", text)
    mixed_script_words = 0
    homoglyph_samples: list[str] = []
    for w in words:
        has_latin = bool(re.search(r"[A-Za-z]", w))
        has_confusable = bool(re.search(r"[\u0400-\u052F\u0370-\u03FF\U0001D400-\U0001D7FF]", w))
        if has_latin and has_confusable:
            mixed_script_words += 1
            if len(homoglyph_samples) < 5:
                homoglyph_samples.append(w)

    # Punctuation / whitespace jitter (multiple spaces before punctuation or irregular spacing)
    jitter_hits = len(re.findall(r"[A-Za-z]\s{2,}[A-Za-z]|[,.;:!?]{2,}|[A-Za-z]\s+[,.;:](?!\s*\d)", text))
    word_count = max(1, len(_WORD_RE.findall(text)))
    jitter_score = min(100.0, (jitter_hits / word_count) * 400.0)

    flags: list[dict[str, Any]] = []
    if zero_width_count > 0:
        flags.append({
            "code": "zero-width-characters",
            "label": "Invisible zero-width characters",
            "severity": "high" if zero_width_count >= 5 else "medium",
            "count": zero_width_count,
            "detail": f"Detected {zero_width_count} invisible zero-width character(s) near prose tokens.",
        })
    if bidi_count > 0:
        flags.append({
            "code": "bidi-controls",
            "label": "Bidirectional override characters",
            "severity": "high",
            "count": bidi_count,
            "detail": f"Detected {bidi_count} Unicode bidi control character(s).",
        })
    if mixed_script_words > 0:
        flags.append({
            "code": "mixed-script-homoglyphs",
            "label": "Mixed-script homoglyph words",
            "severity": "high" if mixed_script_words >= 3 else "medium",
            "count": mixed_script_words,
            "detail": f"Detected {mixed_script_words} token(s) mixing Latin with Cyrillic/Greek/math lookalikes.",
            "samples": homoglyph_samples,
        })
    if jitter_score >= 25.0:
        flags.append({
            "code": "punctuation-spacing-jitter",
            "label": "Spacing or punctuation jitter",
            "severity": "low" if jitter_score < 50.0 else "medium",
            "count": jitter_hits,
            "detail": "Irregular spacing or repeated punctuation patterns consistent with obfuscation.",
        })

    risk_score = min(
        100.0,
        zero_width_count * 12.0 + bidi_count * 20.0 + mixed_script_words * 18.0 + jitter_score * 0.35,
    )
    return {
        "risk_score": round(risk_score, 2),
        "zero_width_count": zero_width_count,
        "bidi_count": bidi_count,
        "mixed_script_words": mixed_script_words,
        "punctuation_jitter_score": round(jitter_score, 2),
        "flags": flags,
    }


def _shannon_entropy(items: Sequence[str]) -> float:
    if not items:
        return 0.0
    counts: dict[str, int] = {}
    for x in items:
        counts[x] = counts.get(x, 0) + 1
    total = float(len(items))
    ent = 0.0
    for c in counts.values():
        p = c / total
        ent -= p * math.log2(p)
    return ent


def compute_zlib_features(text: str) -> dict[str, float]:
    """Compute zlib compression ratio, shuffled-order delta, and chunk-wise variance."""
    cleaned = re.sub(r"\s+", " ", text.strip())
    raw_bytes = cleaned.encode("utf-8", errors="ignore")
    if len(raw_bytes) < 16:
        return {
            "zlib_ratio": 1.0,
            "zlib_shuffled_ratio": 1.0,
            "zlib_structure_delta": 0.0,
            "zlib_chunk_cv": 0.0,
        }

    comp_ratio = len(zlib.compress(raw_bytes, level=9)) / float(len(raw_bytes))

    words = cleaned.split(" ")
    rng = random.Random(42)
    shuffled_words = list(words)
    rng.shuffle(shuffled_words)
    shuf_bytes = " ".join(shuffled_words).encode("utf-8", errors="ignore")
    shuf_ratio = len(zlib.compress(shuf_bytes, level=9)) / float(max(1, len(shuf_bytes)))
    structure_delta = shuf_ratio - comp_ratio

    # Split into 3 chunks for local compression stability
    chunk_ratios: list[float] = []
    if len(raw_bytes) >= 90:
        step = len(raw_bytes) // 3
        for idx in range(3):
            chunk = raw_bytes[idx * step : (idx + 1) * step if idx < 2 else len(raw_bytes)]
            if len(chunk) >= 20:
                chunk_ratios.append(len(zlib.compress(chunk, level=9)) / float(len(chunk)))
    if len(chunk_ratios) >= 2:
        mean_cr = float(np.mean(chunk_ratios))
        chunk_cv = float(np.std(chunk_ratios) / mean_cr) if mean_cr > 1e-8 else 0.0
    else:
        chunk_cv = 0.0

    return {
        "zlib_ratio": float(comp_ratio),
        "zlib_shuffled_ratio": float(shuf_ratio),
        "zlib_structure_delta": float(structure_delta),
        "zlib_chunk_cv": float(chunk_cv),
    }


def compute_entropy_features(text: str, sentences: Sequence[SentenceSpan] | None = None) -> dict[str, float]:
    """Compute global entropy and sliding-window/sentence entropy variance."""
    cleaned = re.sub(r"\s+", " ", text.strip())
    chars = list(cleaned)
    words = [w.lower() for _, _, w in tokenize_with_spans(cleaned)]
    char_ent = _shannon_entropy(chars)
    word_ent = _shannon_entropy(words)

    # Sliding-window character entropy over 30-word windows (stride 15)
    window_ents: list[float] = []
    if len(words) >= 35:
        win_size = 30
        stride = 15
        for start in range(0, len(words) - win_size + 1, stride):
            slice_text = " ".join(words[start : start + win_size])
            window_ents.append(_shannon_entropy(list(slice_text)))
    elif len(words) >= 12:
        half = len(words) // 2
        window_ents = [
            _shannon_entropy(list(" ".join(words[:half]))),
            _shannon_entropy(list(" ".join(words[half:]))),
        ]

    if window_ents:
        win_mean = float(np.mean(window_ents))
        win_var = float(np.var(window_ents))
        win_std = float(np.std(window_ents))
        win_range = float(np.max(window_ents) - np.min(window_ents))
    else:
        win_mean = char_ent
        win_var = 0.0
        win_std = 0.0
        win_range = 0.0

    sents = list(sentences) if sentences is not None else segment_sentences(text)
    sent_ents = [_shannon_entropy([w.lower() for w in _WORD_RE.findall(s.text)]) for s in sents if s.words >= 4]
    if len(sent_ents) >= 2:
        sent_ent_mean = float(np.mean(sent_ents))
        sent_ent_var = float(np.var(sent_ents))
        sent_ent_cv = float(np.std(sent_ents) / sent_ent_mean) if sent_ent_mean > 1e-8 else 0.0
    else:
        sent_ent_mean = word_ent
        sent_ent_var = 0.0
        sent_ent_cv = 0.0

    # N-gram repetition rates
    bigram_rep = 0.0
    trigram_rep = 0.0
    if len(words) >= 4:
        bigrams = list(zip(words, words[1:]))
        bigram_rep = 1.0 - (len(set(bigrams)) / float(len(bigrams)))
        trigrams = list(zip(words, words[1:], words[2:]))
        trigram_rep = 1.0 - (len(set(trigrams)) / float(len(trigrams)))

    return {
        "char_entropy": float(char_ent),
        "word_entropy": float(word_ent),
        "window_char_entropy_mean": win_mean,
        "window_char_entropy_var": win_var,
        "window_char_entropy_std": win_std,
        "window_char_entropy_range": win_range,
        "sentence_entropy_mean": sent_ent_mean,
        "sentence_entropy_var": sent_ent_var,
        "sentence_entropy_cv": sent_ent_cv,
        "bigram_repetition": float(bigram_rep),
        "trigram_repetition": float(trigram_rep),
    }


def extract_stylometric_feature_dict(text: str) -> dict[str, float]:
    """Extract full interpretable feature dictionary (function words, stylometry, zlib, entropy)."""
    norm = normalize_text(text)
    tokens_with_pos = tokenize_with_spans(norm)
    words = [w for _, _, w in tokens_with_pos]
    lower_words = [w.lower() for w in words]
    n_words = max(1, len(words))
    n_chars = max(1, len(norm))
    sents = segment_sentences(norm)

    feats: dict[str, float] = {}

    # 1. Function-word stylometry
    counts: dict[str, int] = {}
    for lw in lower_words:
        counts[lw] = counts.get(lw, 0) + 1
    for fw in FUNCTION_WORDS:
        feats[f"fw_{fw}"] = counts.get(fw, 0) / float(n_words)

    # 2. Formulaic AI phrases & flat affect per 100 words
    formulaic_hits = sum(len(pat.findall(norm)) for pat in _FORMULAIC_PATTERNS)
    affect_hits = sum(len(pat.findall(norm)) for pat in _FLAT_AFFECT_PATTERNS)
    feats["formulaic_per_100w"] = (formulaic_hits / float(n_words)) * 100.0
    feats["flat_affect_per_100w"] = (affect_hits / float(n_words)) * 100.0

    # 3. First-person pronouns & contractions (human authenticity indicators)
    first_person = sum(counts.get(p, 0) for p in ("i", "me", "my", "mine", "myself"))
    contractions = len(_CONTRACTIONS_RE.findall(norm))
    hinglish_count = sum(counts.get(h, 0) for h in _HINGLISH_MARKERS)
    dev_ratio = len(_DEVANAGARI_RE.findall(norm)) / float(n_chars)
    feats["first_person_rate"] = first_person / float(n_words)
    feats["contraction_rate"] = contractions / float(n_words)
    feats["hinglish_marker_rate"] = hinglish_count / float(n_words)
    feats["devanagari_char_ratio"] = dev_ratio

    # 4. Sentence burstiness & length distribution
    sent_lengths = [float(s.words) for s in sents if s.words > 0]
    if sent_lengths:
        s_arr = np.asarray(sent_lengths, dtype=np.float64)
        s_mean = float(np.mean(s_arr))
        s_std = float(np.std(s_arr))
        s_cv = s_std / s_mean if s_mean > 1e-8 else 0.0
        s_iqr = float(np.percentile(s_arr, 75) - np.percentile(s_arr, 25))
        short_ratio = float(np.mean(s_arr <= 8.0))
        long_ratio = float(np.mean(s_arr >= 28.0))
        if s_arr.size >= 2:
            diffs = np.abs(np.diff(s_arr))
            adj_diff_mean = float(np.mean(diffs))
            adj_diff_cv = float(np.std(diffs) / adj_diff_mean) if adj_diff_mean > 1e-8 else 0.0
        else:
            adj_diff_mean = 0.0
            adj_diff_cv = 0.0
    else:
        s_mean = float(n_words)
        s_std = 0.0
        s_cv = 0.0
        s_iqr = 0.0
        short_ratio = 0.0
        long_ratio = 0.0
        adj_diff_mean = 0.0
        adj_diff_cv = 0.0

    # Repeated 2-word sentence openings
    openings = []
    for s in sents:
        sw = [w.lower() for w in _WORD_RE.findall(s.text)[:2]]
        if len(sw) == 2:
            openings.append(tuple(sw))
    repeated_opening_rate = (
        1.0 - (len(set(openings)) / float(len(openings))) if len(openings) >= 2 else 0.0
    )

    feats["sentence_count_log"] = math.log1p(len(sent_lengths))
    feats["sentence_len_mean"] = s_mean
    feats["sentence_len_std"] = s_std
    feats["sentence_len_cv"] = s_cv
    feats["sentence_len_iqr"] = s_iqr
    feats["short_sentence_ratio"] = short_ratio
    feats["long_sentence_ratio"] = long_ratio
    feats["adj_sentence_diff_mean"] = adj_diff_mean
    feats["adj_sentence_diff_cv"] = adj_diff_cv
    feats["repeated_opening_rate"] = repeated_opening_rate

    # Paragraph burstiness
    paras = [len(_WORD_RE.findall(p)) for p in re.split(r"\n{2,}", norm) if p.strip()]
    if len(paras) >= 2:
        p_mean = float(np.mean(paras))
        feats["paragraph_len_cv"] = float(np.std(paras) / p_mean) if p_mean > 1e-8 else 0.0
    else:
        feats["paragraph_len_cv"] = 0.0

    # 5. Lexical richness & morphology
    unique_words = len(counts)
    hapax = sum(1 for c in counts.values() if c == 1)
    word_lens = np.asarray([len(w) for w in words], dtype=np.float64) if words else np.array([0.0])
    digit_tokens = sum(1 for w in words if any(ch.isdigit() for ch in w))

    feats["root_ttr"] = unique_words / math.sqrt(float(n_words))
    feats["hapax_ratio"] = hapax / float(n_words)
    feats["avg_word_len"] = float(np.mean(word_lens))
    feats["word_len_std"] = float(np.std(word_lens))
    feats["long_word_ratio"] = float(np.mean(word_lens >= 8.0))
    feats["short_word_ratio"] = float(np.mean(word_lens <= 3.0))
    feats["digit_token_ratio"] = digit_tokens / float(n_words)

    # 6. Punctuation profile per 100 chars
    feats["comma_per_100c"] = (norm.count(",") / float(n_chars)) * 100.0
    feats["semicolon_per_100c"] = (norm.count(";") / float(n_chars)) * 100.0
    feats["colon_per_100c"] = (norm.count(":") / float(n_chars)) * 100.0
    feats["dash_per_100c"] = ((norm.count("—") + norm.count("–") + norm.count(" - ")) / float(n_chars)) * 100.0
    feats["question_per_100c"] = (norm.count("?") / float(n_chars)) * 100.0
    feats["exclaim_per_100c"] = (norm.count("!") / float(n_chars)) * 100.0
    feats["paren_per_100c"] = ((norm.count("(") + norm.count(")")) / float(n_chars)) * 100.0
    feats["quote_per_100c"] = (
        (norm.count('"') + norm.count("“") + norm.count("”")) / float(n_chars)
    ) * 100.0

    # 7. Zlib compression & 8. Entropy variance
    feats.update(compute_zlib_features(norm))
    feats.update(compute_entropy_features(norm, sentences=sents))
    return feats


class StylometricCompressionTransformer(BaseEstimator, TransformerMixin):
    """scikit-learn Transformer extracting stylometry + zlib + entropy variance vectors."""

    def __init__(self) -> None:
        self.feature_names_: list[str] = []

    def fit(self, X: Sequence[str], y: Any = None) -> "StylometricCompressionTransformer":
        sample = extract_stylometric_feature_dict(X[0] if len(X) > 0 else "")
        self.feature_names_ = sorted(sample.keys())
        return self

    def transform(self, X: Sequence[str]) -> np.ndarray:
        if not self.feature_names_:
            sample = extract_stylometric_feature_dict(X[0] if len(X) > 0 else "")
            self.feature_names_ = sorted(sample.keys())
        rows = []
        for text in X:
            d = extract_stylometric_feature_dict(text)
            rows.append([float(d.get(name, 0.0)) for name in self.feature_names_])
        return np.asarray(rows, dtype=np.float64)


# ---------------------------------------------------------------------------
# Pure mathematical kernels for Binoculars and Fast-DetectGPT
# ---------------------------------------------------------------------------


def _numpy_log_softmax(logits: np.ndarray, axis: int = -1) -> np.ndarray:
    max_val = np.max(logits, axis=axis, keepdims=True)
    shifted = logits - max_val
    log_sum_exp = np.log(np.sum(np.exp(shifted), axis=axis, keepdims=True))
    return shifted - log_sum_exp


def compute_binoculars_from_arrays(
    observer_logits: np.ndarray,
    performer_logits: np.ndarray,
    target_ids: np.ndarray,
    *,
    threshold: float = 0.9015,
    slope: float = 12.0,
) -> dict[str, Any]:
    """Compute exact Binoculars cross-perplexity ratio from logits arrays.

    observer_logits: shape [T, V] predicting position t+1
    performer_logits: shape [T, V] predicting position t+1
    target_ids: shape [T] actual token ids at positions t+1
    """
    obs = np.asarray(observer_logits, dtype=np.float64)
    perf = np.asarray(performer_logits, dtype=np.float64)
    targets = np.asarray(target_ids, dtype=np.int64).ravel()

    if obs.shape != perf.shape or obs.ndim != 2 or obs.shape[0] != targets.size:
        raise ValueError("Shape mismatch in Binoculars logits vs target_ids.")

    obs_log_probs = _numpy_log_softmax(obs, axis=-1)
    perf_log_probs = _numpy_log_softmax(perf, axis=-1)
    perf_probs = np.exp(perf_log_probs)

    idx = np.arange(targets.size)
    token_nll = -obs_log_probs[idx, targets]
    token_xppl = -np.sum(perf_probs * obs_log_probs, axis=-1)

    log_ppl = float(np.mean(token_nll))
    log_xppl = float(np.mean(token_xppl))
    ratio = float(log_ppl / max(log_xppl, 1e-8))
    ai_prob = float(sigmoid(slope * (threshold - ratio)))
    token_deltas = token_xppl - token_nll  # positive -> observer less surprised than xppl (AI)

    return {
        "log_ppl": log_ppl,
        "log_xppl": log_xppl,
        "binoculars_ratio": ratio,
        "ai_probability": ai_prob,
        "token_deltas": token_deltas,
    }


def compute_fast_detectgpt_from_arrays(
    scoring_logits: np.ndarray,
    target_ids: np.ndarray,
    *,
    sampling_logits: np.ndarray | None = None,
    center: float = 1.2,
    scale: float = 0.85,
) -> dict[str, Any]:
    """Compute Fast-DetectGPT conditional probability curvature discrepancy over token logits.

    sampling_logits defaults to scoring_logits (white-box conditional probability curvature).
    """
    score_arr = np.asarray(scoring_logits, dtype=np.float64)
    samp_arr = score_arr if sampling_logits is None else np.asarray(sampling_logits, dtype=np.float64)
    targets = np.asarray(target_ids, dtype=np.int64).ravel()

    if score_arr.shape != samp_arr.shape or score_arr.ndim != 2 or score_arr.shape[0] != targets.size:
        raise ValueError("Shape mismatch in Fast-DetectGPT logits vs target_ids.")

    score_log_probs = _numpy_log_softmax(score_arr, axis=-1)
    samp_log_probs = _numpy_log_softmax(samp_arr, axis=-1)
    samp_probs = np.exp(samp_log_probs)

    mu_t = np.sum(samp_probs * score_log_probs, axis=-1)
    second_moment = np.sum(samp_probs * (score_log_probs**2), axis=-1)
    var_t = np.maximum(second_moment - (mu_t**2), 0.0)

    idx = np.arange(targets.size)
    obs_logp = score_log_probs[idx, targets]
    discrepancy_t = obs_logp - mu_t
    curvature_z = float(np.sum(discrepancy_t) / math.sqrt(max(float(np.sum(var_t)), 1e-8)))
    token_z = discrepancy_t / np.sqrt(np.maximum(var_t, 1e-8))
    ai_prob = float(sigmoid((curvature_z - center) * scale))

    return {
        "curvature": curvature_z,
        "mean_expected_logprob": float(np.mean(mu_t)),
        "mean_observed_logprob": float(np.mean(obs_logp)),
        "total_variance": float(np.sum(var_t)),
        "ai_probability": ai_prob,
        "token_z_scores": token_z,
    }


def compute_perturbation_saliency(
    tokens: Sequence[str],
    predict_prob_fn: Callable[[Sequence[str]], float],
    *,
    mask_token: str = "[MASK]",
) -> list[float]:
    """Compute signed leave-one-token-out saliency in [-1, 1].

    Positive weight => removing/masking the token lowers AI probability (token pushed toward AI).
    Negative weight => removing/masking the token raises AI probability (token pushed toward human).
    """
    if not tokens:
        return []
    base_prob = float(predict_prob_fn(tokens))
    deltas: list[float] = []
    for idx in range(len(tokens)):
        perturbed = list(tokens)
        perturbed[idx] = mask_token
        masked_prob = float(predict_prob_fn(perturbed))
        deltas.append(base_prob - masked_prob)
    max_abs = max((abs(d) for d in deltas), default=0.0)
    if max_abs < 1e-8:
        return [0.0 for _ in deltas]
    return [float(np.clip(d / max_abs, -1.0, 1.0)) for d in deltas]


# ---------------------------------------------------------------------------
# Detector implementations
# ---------------------------------------------------------------------------


@dataclass
class DetectorOutput:
    detector_id: str
    name: str
    category: str
    available: bool
    status: str  # "active" | "unavailable" | "skipped"
    ai_probability: float | None
    confidence: float
    version: str
    summary: str
    metrics: dict[str, float] = field(default_factory=dict)
    token_attributions: list[dict[str, Any]] = field(default_factory=list)
    sentence_scores: list[dict[str, Any]] = field(default_factory=list)
    error: str | None = None

    def to_signal_dict(self, weight: float) -> dict[str, Any]:
        return {
            "id": self.detector_id,
            "name": self.name,
            "category": self.category,
            "available": self.available,
            "status": self.status,
            "score": round(self.ai_probability * 100.0, 2) if self.ai_probability is not None else None,
            "probability": round(self.ai_probability, 6) if self.ai_probability is not None else None,
            "weight": round(weight, 4),
            "confidence": round(self.confidence, 4),
            "version": self.version,
            "summary": self.summary,
            "metrics": {k: round(float(v), 6) for k, v in self.metrics.items()},
            "detail": self.error,
        }


def _offsets_from_tokenizer(
    tokenizer: Any,
    text: str,
    max_length: int,
) -> tuple[Any, list[tuple[int, int]]]:
    """Tokenize text and return encoding + character offset pairs (handles slow tokenizers)."""
    try:
        enc = tokenizer(
            text,
            return_tensors="pt",
            truncation=True,
            max_length=max_length,
            return_offsets_mapping=True,
        )
        offsets_tensor = enc.pop("offset_mapping", None)
        if offsets_tensor is not None:
            raw_offsets = offsets_tensor[0].tolist()
            return enc, [(int(a), int(b)) for a, b in raw_offsets]
    except Exception:
        pass

    enc = tokenizer(text, return_tensors="pt", truncation=True, max_length=max_length)
    ids = enc["input_ids"][0].tolist()
    offsets: list[tuple[int, int]] = []
    cursor = 0
    for tid in ids:
        piece = tokenizer.decode([tid], skip_special_tokens=True).strip()
        if piece:
            idx = text.find(piece, cursor)
            if idx != -1:
                offsets.append((idx, idx + len(piece)))
                cursor = idx + len(piece)
                continue
        offsets.append((cursor, cursor))
    return enc, offsets


class BinocularsDetector:
    """Zero-shot Binoculars detector comparing cross-perplexity across two causal LMs."""

    detector_id = "cross-perplexity-binoculars"
    name = "Binoculars Cross-Perplexity"
    category = "zero-shot-neural"

    def __init__(
        self,
        observer_model_id: str | None = None,
        performer_model_id: str | None = None,
        *,
        threshold: float = 0.9015,
        slope: float = 12.0,
        max_length: int = 1024,
        device: str | None = None,
        disable_neural: bool | None = None,
        observer_model: Any = None,
        performer_model: Any = None,
        tokenizer: Any = None,
    ) -> None:
        self.observer_model_id = observer_model_id or os.environ.get(
            "INK_BINOCULARS_OBSERVER", "tiiuae/falcon-7b"
        )
        self.performer_model_id = performer_model_id or os.environ.get(
            "INK_BINOCULARS_PERFORMER", "tiiuae/falcon-7b-instruct"
        )
        self.threshold = float(threshold)
        self.slope = float(slope)
        self.max_length = int(max_length)
        self.device = resolve_device(device)
        self._caps = get_runtime_capabilities(disable_neural=disable_neural)

        self.observer_model = observer_model
        self.performer_model = performer_model
        self.tokenizer = tokenizer
        self.load_error: str | None = None

    @property
    def version(self) -> str:
        return f"binoculars:{self.observer_model_id}|{self.performer_model_id}"

    @property
    def is_injected(self) -> bool:
        return (
            self.observer_model is not None
            and self.performer_model is not None
            and self.tokenizer is not None
        )

    @property
    def available(self) -> bool:
        if self.is_injected:
            return True
        return bool(self._caps["neural_libs_ready"] and self.load_error is None)

    def load(self) -> bool:
        if self.is_injected:
            return True
        if not self._caps["neural_libs_ready"]:
            self.load_error = (
                "Neural runtime disabled or missing torch/transformers."
            )
            return False
        try:
            dtype = torch.bfloat16 if self.device == "cuda" else torch.float32
            self.tokenizer = AutoTokenizer.from_pretrained(self.observer_model_id)
            if self.tokenizer.pad_token is None:
                self.tokenizer.pad_token = self.tokenizer.eos_token
            self.observer_model = AutoModelForCausalLM.from_pretrained(
                self.observer_model_id, torch_dtype=dtype
            ).to(self.device).eval()
            self.performer_model = AutoModelForCausalLM.from_pretrained(
                self.performer_model_id, torch_dtype=dtype
            ).to(self.device).eval()
            self.load_error = None
            return True
        except Exception as exc:
            self.load_error = f"Failed to load Binoculars models: {exc}"
            return False

    def score(self, text: str, *, compute_attributions: bool = True) -> DetectorOutput:
        if not self.is_injected and not self.load():
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=False,
                status="unavailable",
                ai_probability=None,
                confidence=0.0,
                version=self.version,
                summary="Binoculars unavailable without torch/transformers and dual causal LM weights.",
                error=self.load_error,
            )

        if self.is_injected and not HAS_TORCH:
            return self._score_injected_numpy(text, compute_attributions=compute_attributions)

        try:
            enc, offsets = _offsets_from_tokenizer(self.tokenizer, text, self.max_length)
            enc = {k: v.to(self.device) for k, v in enc.items()}
            input_ids = enc["input_ids"]
            if input_ids.shape[1] < 4:
                return DetectorOutput(
                    detector_id=self.detector_id,
                    name=self.name,
                    category=self.category,
                    available=True,
                    status="skipped",
                    ai_probability=None,
                    confidence=0.0,
                    version=self.version,
                    summary="Text too short for causal cross-perplexity scoring.",
                )

            with torch.no_grad():
                obs_logits = self.observer_model(**enc).logits[0, :-1, :].float()
                perf_logits = self.performer_model(**enc).logits[0, :-1, :].float()
                targets = input_ids[0, 1:]

                obs_log_probs = F.log_softmax(obs_logits, dim=-1)
                perf_probs = F.softmax(perf_logits, dim=-1)

                token_nll = -obs_log_probs.gather(-1, targets.unsqueeze(-1)).squeeze(-1)
                token_xppl = -(perf_probs * obs_log_probs).sum(dim=-1)

                log_ppl = float(token_nll.mean().item())
                log_xppl = float(token_xppl.mean().item())
                ratio = float(log_ppl / max(log_xppl, 1e-8))
                ai_prob = float(sigmoid(self.slope * (self.threshold - ratio)))
                deltas = (token_xppl - token_nll).detach().cpu().numpy()

            token_attrs = (
                _token_spans_from_weights(text, offsets[1:], deltas, "Cross-perplexity surplus")
                if compute_attributions
                else []
            )
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=True,
                status="active",
                ai_probability=ai_prob,
                confidence=min(0.95, 0.55 + min(input_ids.shape[1], 400) / 1000.0),
                version=self.version,
                summary=f"Binoculars log-PPL/log-XPPL ratio {ratio:.4f} (threshold {self.threshold:.4f}).",
                metrics={
                    "log_ppl": log_ppl,
                    "log_xppl": log_xppl,
                    "binoculars_ratio": ratio,
                    "tokens_scored": float(targets.numel()),
                },
                token_attributions=token_attrs,
            )
        except Exception as exc:
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=False,
                status="unavailable",
                ai_probability=None,
                confidence=0.0,
                version=self.version,
                summary="Binoculars inference failed.",
                error=str(exc),
            )

    def _score_injected_numpy(self, text: str, *, compute_attributions: bool = True) -> DetectorOutput:
        """Path for dependency-injected numpy stub models when torch is absent."""
        ids, offsets = self.tokenizer.encode_with_offsets(text)
        if len(ids) < 4:
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=True,
                status="skipped",
                ai_probability=None,
                confidence=0.0,
                version=self.version,
                summary="Text too short for causal cross-perplexity scoring.",
            )
        obs_logits = np.asarray(self.observer_model.logits(ids), dtype=np.float64)[:-1]
        perf_logits = np.asarray(self.performer_model.logits(ids), dtype=np.float64)[:-1]
        res = compute_binoculars_from_arrays(
            obs_logits, perf_logits, np.asarray(ids[1:], dtype=np.int64),
            threshold=self.threshold, slope=self.slope,
        )
        token_attrs = (
            _token_spans_from_weights(text, offsets[1:], res["token_deltas"], "Cross-perplexity surplus")
            if compute_attributions
            else []
        )
        return DetectorOutput(
            detector_id=self.detector_id,
            name=self.name,
            category=self.category,
            available=True,
            status="active",
            ai_probability=res["ai_probability"],
            confidence=0.82,
            version=self.version,
            summary=f"Binoculars log-PPL/log-XPPL ratio {res['binoculars_ratio']:.4f}.",
            metrics={
                "log_ppl": res["log_ppl"],
                "log_xppl": res["log_xppl"],
                "binoculars_ratio": res["binoculars_ratio"],
                "tokens_scored": float(len(ids) - 1),
            },
            token_attributions=token_attrs,
        )


class FastDetectGPTDetector:
    """Zero-shot Fast-DetectGPT conditional probability curvature detector."""

    detector_id = "probability-curvature"
    name = "Fast-DetectGPT Probability Curvature"
    category = "zero-shot-neural"

    def __init__(
        self,
        scoring_model_id: str | None = None,
        sampling_model_id: str | None = None,
        *,
        center: float = 1.2,
        scale: float = 0.85,
        max_length: int = 1024,
        device: str | None = None,
        disable_neural: bool | None = None,
        scoring_model: Any = None,
        sampling_model: Any = None,
        tokenizer: Any = None,
    ) -> None:
        self.scoring_model_id = scoring_model_id or os.environ.get(
            "INK_FAST_DETECTGPT_MODEL", "Qwen/Qwen2.5-0.5B"
        )
        self.sampling_model_id = sampling_model_id or os.environ.get(
            "INK_FAST_DETECTGPT_SAMPLER", self.scoring_model_id
        )
        self.center = float(center)
        self.scale = float(scale)
        self.max_length = int(max_length)
        self.device = resolve_device(device)
        self._caps = get_runtime_capabilities(disable_neural=disable_neural)

        self.scoring_model = scoring_model
        self.sampling_model = sampling_model
        self.tokenizer = tokenizer
        self.load_error: str | None = None

    @property
    def version(self) -> str:
        return f"fast-detectgpt:{self.scoring_model_id}"

    @property
    def is_injected(self) -> bool:
        return self.scoring_model is not None and self.tokenizer is not None

    @property
    def available(self) -> bool:
        if self.is_injected:
            return True
        return bool(self._caps["neural_libs_ready"] and self.load_error is None)

    def load(self) -> bool:
        if self.is_injected:
            return True
        if not self._caps["neural_libs_ready"]:
            self.load_error = "Neural runtime disabled or missing torch/transformers."
            return False
        try:
            dtype = torch.bfloat16 if self.device == "cuda" else torch.float32
            self.tokenizer = AutoTokenizer.from_pretrained(self.scoring_model_id)
            if self.tokenizer.pad_token is None:
                self.tokenizer.pad_token = self.tokenizer.eos_token
            self.scoring_model = AutoModelForCausalLM.from_pretrained(
                self.scoring_model_id, torch_dtype=dtype
            ).to(self.device).eval()
            if self.sampling_model_id == self.scoring_model_id:
                self.sampling_model = self.scoring_model
            else:
                self.sampling_model = AutoModelForCausalLM.from_pretrained(
                    self.sampling_model_id, torch_dtype=dtype
                ).to(self.device).eval()
            self.load_error = None
            return True
        except Exception as exc:
            self.load_error = f"Failed to load Fast-DetectGPT model: {exc}"
            return False

    def score_from_logprobs(
        self,
        observed_logprobs: Sequence[float],
        expected_means: Sequence[float] | None = None,
        expected_vars: Sequence[float] | None = None,
        *,
        full_logits: np.ndarray | None = None,
        target_ids: Sequence[int] | None = None,
    ) -> DetectorOutput:
        """Compute Fast-DetectGPT discrepancy directly from external token logits or precomputed moments."""
        if full_logits is not None and target_ids is not None:
            res = compute_fast_detectgpt_from_arrays(
                full_logits, np.asarray(target_ids, dtype=np.int64),
                center=self.center, scale=self.scale,
            )
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=True,
                status="active",
                ai_probability=res["ai_probability"],
                confidence=min(0.92, 0.50 + len(target_ids) / 800.0),
                version=f"{self.version}+logprobs",
                summary=f"Conditional probability curvature z={res['curvature']:.3f}.",
                metrics={
                    "curvature": res["curvature"],
                    "mean_expected_logprob": res["mean_expected_logprob"],
                    "mean_observed_logprob": res["mean_observed_logprob"],
                    "total_variance": res["total_variance"],
                },
            )

        obs = np.asarray(observed_logprobs, dtype=np.float64)
        if expected_means is None or expected_vars is None:
            raise ValueError("Provide either (full_logits, target_ids) or (expected_means, expected_vars).")
        mu = np.asarray(expected_means, dtype=np.float64)
        var = np.maximum(np.asarray(expected_vars, dtype=np.float64), 0.0)
        z = float(np.sum(obs - mu) / math.sqrt(max(float(np.sum(var)), 1e-8)))
        prob = float(sigmoid((z - self.center) * self.scale))
        return DetectorOutput(
            detector_id=self.detector_id,
            name=self.name,
            category=self.category,
            available=True,
            status="active",
            ai_probability=prob,
            confidence=min(0.92, 0.50 + obs.size / 800.0),
            version=f"{self.version}+logprobs",
            summary=f"Conditional probability curvature z={z:.3f}.",
            metrics={
                "curvature": z,
                "mean_expected_logprob": float(np.mean(mu)),
                "mean_observed_logprob": float(np.mean(obs)),
                "total_variance": float(np.sum(var)),
            },
        )

    def score(self, text: str, *, compute_attributions: bool = True) -> DetectorOutput:
        if not self.is_injected and not self.load():
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=False,
                status="unavailable",
                ai_probability=None,
                confidence=0.0,
                version=self.version,
                summary="Fast-DetectGPT unavailable without torch/transformers and scoring LM weights.",
                error=self.load_error,
            )

        if self.is_injected and not HAS_TORCH:
            ids, offsets = self.tokenizer.encode_with_offsets(text)
            if len(ids) < 4:
                return DetectorOutput(
                    detector_id=self.detector_id,
                    name=self.name,
                    category=self.category,
                    available=True,
                    status="skipped",
                    ai_probability=None,
                    confidence=0.0,
                    version=self.version,
                    summary="Text too short for conditional probability curvature.",
                )
            score_logits = np.asarray(self.scoring_model.logits(ids), dtype=np.float64)[:-1]
            samp_logits = (
                None
                if self.sampling_model is None
                else np.asarray(self.sampling_model.logits(ids), dtype=np.float64)[:-1]
            )
            res = compute_fast_detectgpt_from_arrays(
                score_logits,
                np.asarray(ids[1:], dtype=np.int64),
                sampling_logits=samp_logits,
                center=self.center,
                scale=self.scale,
            )
            token_attrs = (
                _token_spans_from_weights(text, offsets[1:], res["token_z_scores"], "Probability curvature z")
                if compute_attributions
                else []
            )
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=True,
                status="active",
                ai_probability=res["ai_probability"],
                confidence=0.82,
                version=self.version,
                summary=f"Fast-DetectGPT sampling discrepancy curvature z={res['curvature']:.3f}.",
                metrics={
                    "curvature": res["curvature"],
                    "mean_expected_logprob": res["mean_expected_logprob"],
                    "mean_observed_logprob": res["mean_observed_logprob"],
                    "total_variance": res["total_variance"],
                    "tokens_scored": float(len(ids) - 1),
                },
                token_attributions=token_attrs,
            )

        try:
            enc, offsets = _offsets_from_tokenizer(self.tokenizer, text, self.max_length)
            enc = {k: v.to(self.device) for k, v in enc.items()}
            input_ids = enc["input_ids"]
            if input_ids.shape[1] < 4:
                return DetectorOutput(
                    detector_id=self.detector_id,
                    name=self.name,
                    category=self.category,
                    available=True,
                    status="skipped",
                    ai_probability=None,
                    confidence=0.0,
                    version=self.version,
                    summary="Text too short for probability curvature scoring.",
                )

            with torch.no_grad():
                score_logits = self.scoring_model(**enc).logits[0, :-1, :].float()
                if self.sampling_model is not None and self.sampling_model is not self.scoring_model:
                    samp_logits = self.sampling_model(**enc).logits[0, :-1, :].float()
                else:
                    samp_logits = score_logits

                score_log_probs = F.log_softmax(score_logits, dim=-1)
                samp_probs = F.softmax(samp_logits, dim=-1)
                targets = input_ids[0, 1:]

                mu_t = (samp_probs * score_log_probs).sum(dim=-1)
                var_t = ((samp_probs * (score_log_probs**2)).sum(dim=-1) - (mu_t**2)).clamp(min=0.0)
                obs_logp = score_log_probs.gather(-1, targets.unsqueeze(-1)).squeeze(-1)

                discrepancy = obs_logp - mu_t
                curvature_z = float(
                    discrepancy.sum().item() / math.sqrt(max(float(var_t.sum().item()), 1e-8))
                )
                ai_prob = float(sigmoid((curvature_z - self.center) * self.scale))
                token_z = (discrepancy / torch.sqrt(var_t.clamp(min=1e-8))).detach().cpu().numpy()

            token_attrs = (
                _token_spans_from_weights(text, offsets[1:], token_z, "Probability curvature z")
                if compute_attributions
                else []
            )
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=True,
                status="active",
                ai_probability=ai_prob,
                confidence=min(0.94, 0.55 + min(input_ids.shape[1], 400) / 1000.0),
                version=self.version,
                summary=f"Fast-DetectGPT conditional probability curvature z={curvature_z:.3f}.",
                metrics={
                    "curvature": curvature_z,
                    "mean_expected_logprob": float(mu_t.mean().item()),
                    "mean_observed_logprob": float(obs_logp.mean().item()),
                    "total_variance": float(var_t.sum().item()),
                    "tokens_scored": float(targets.numel()),
                },
                token_attributions=token_attrs,
            )
        except Exception as exc:
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=False,
                status="unavailable",
                ai_probability=None,
                confidence=0.0,
                version=self.version,
                summary="Fast-DetectGPT inference failed.",
                error=str(exc),
            )


class NeuralSequenceClassifier:
    """Fine-tuned RoBERTa / DeBERTa-v3 classifier with gradient & perturbation token saliency."""

    detector_id = "neural-classifier"
    name = "RoBERTa / DeBERTa-v3 Classifier"
    category = "supervised-neural"

    def __init__(
        self,
        model_id: str | None = None,
        *,
        ai_label_index: int | None = None,
        window_tokens: int = 512,
        stride_tokens: int = 384,
        saliency_method: str = "gradient",
        device: str | None = None,
        disable_neural: bool | None = None,
        model: Any = None,
        tokenizer: Any = None,
    ) -> None:
        self.model_id = model_id or os.environ.get("INK_CLASSIFIER_MODEL", "microsoft/deberta-v3-base")
        self.ai_label_index = ai_label_index
        self.window_tokens = int(window_tokens)
        self.stride_tokens = int(stride_tokens)
        self.saliency_method = saliency_method
        self.device = resolve_device(device)
        self._caps = get_runtime_capabilities(disable_neural=disable_neural)

        self.model = model
        self.tokenizer = tokenizer
        self.load_error: str | None = None

    @property
    def version(self) -> str:
        return f"seq-classifier:{self.model_id}"

    @property
    def is_injected(self) -> bool:
        return self.model is not None and self.tokenizer is not None

    @property
    def available(self) -> bool:
        if self.is_injected:
            return True
        return bool(self._caps["neural_libs_ready"] and self.load_error is None)

    def _resolve_ai_index(self) -> int:
        if self.ai_label_index is not None:
            return self.ai_label_index
        cfg = getattr(self.model, "config", None)
        id2label = getattr(cfg, "id2label", None) or {}
        for idx, lbl in id2label.items():
            low = str(lbl).lower()
            if any(k in low for k in ("ai", "fake", "machine", "generated", "llm", "chatgpt")):
                return int(idx)
        return 1

    def load(self) -> bool:
        if self.is_injected:
            return True
        if not self._caps["neural_libs_ready"]:
            self.load_error = "Neural runtime disabled or missing torch/transformers."
            return False
        try:
            self.tokenizer = AutoTokenizer.from_pretrained(self.model_id)
            self.model = AutoModelForSequenceClassification.from_pretrained(
                self.model_id
            ).to(self.device).eval()
            self.load_error = None
            return True
        except Exception as exc:
            self.load_error = f"Failed to load sequence classifier: {exc}"
            return False

    def score(self, text: str, *, compute_attributions: bool = True) -> DetectorOutput:
        if not self.is_injected and not self.load():
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=False,
                status="unavailable",
                ai_probability=None,
                confidence=0.0,
                version=self.version,
                summary="Fine-tuned RoBERTa/DeBERTa-v3 classifier unavailable without torch/transformers.",
                error=self.load_error,
            )

        if self.is_injected and not HAS_TORCH:
            return self._score_injected_callable(text, compute_attributions=compute_attributions)

        try:
            enc, offsets = _offsets_from_tokenizer(self.tokenizer, text, max_length=self.window_tokens * 4)
            input_ids = enc["input_ids"][0]
            attention_mask = enc["attention_mask"][0]
            total_len = int(input_ids.shape[0])
            if total_len < 3:
                return DetectorOutput(
                    detector_id=self.detector_id,
                    name=self.name,
                    category=self.category,
                    available=True,
                    status="skipped",
                    ai_probability=None,
                    confidence=0.0,
                    version=self.version,
                    summary="Text too short for sequence classification.",
                )

            ai_idx = self._resolve_ai_index()
            chunk_probs: list[float] = []
            chunk_weights: list[int] = []

            starts = list(range(0, max(1, total_len - self.window_tokens + 1), self.stride_tokens))
            if not starts or starts[-1] + self.window_tokens < total_len:
                if total_len > self.window_tokens:
                    starts.append(total_len - self.window_tokens)
                elif not starts:
                    starts = [0]

            with torch.no_grad():
                for st in starts:
                    en = min(total_len, st + self.window_tokens)
                    c_ids = input_ids[st:en].unsqueeze(0).to(self.device)
                    c_mask = attention_mask[st:en].unsqueeze(0).to(self.device)
                    logits = self.model(input_ids=c_ids, attention_mask=c_mask).logits[0].float()
                    probs = F.softmax(logits, dim=-1)
                    chunk_probs.append(float(probs[ai_idx].item()))
                    chunk_weights.append(en - st)

            agg_prob = float(np.average(chunk_probs, weights=chunk_weights))

            token_attrs: list[dict[str, Any]] = []
            used_saliency = "none"
            if compute_attributions:
                first_end = min(total_len, self.window_tokens)
                sub_ids = input_ids[:first_end].unsqueeze(0).to(self.device)
                sub_mask = attention_mask[:first_end].unsqueeze(0).to(self.device)
                sub_offsets = offsets[:first_end]
                if self.saliency_method == "gradient":
                    try:
                        weights = self._gradient_saliency(sub_ids, sub_mask, ai_idx)
                        used_saliency = "gradient"
                    except Exception:
                        weights = self._perturbation_saliency(sub_ids, sub_mask, ai_idx, agg_prob)
                        used_saliency = "perturbation"
                else:
                    weights = self._perturbation_saliency(sub_ids, sub_mask, ai_idx, agg_prob)
                    used_saliency = "perturbation"
                token_attrs = _token_spans_from_weights(
                    text, sub_offsets, weights, f"Classifier {used_saliency} saliency"
                )

            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=True,
                status="active",
                ai_probability=agg_prob,
                confidence=min(0.96, 0.65 + min(total_len, 400) / 1300.0),
                version=self.version,
                summary=f"Sequence classifier P(AI)={agg_prob:.3f} across {len(starts)} window(s).",
                metrics={
                    "chunks_evaluated": float(len(starts)),
                    "tokens_evaluated": float(total_len),
                    "saliency_mode_gradient": 1.0 if used_saliency == "gradient" else 0.0,
                },
                token_attributions=token_attrs,
            )
        except Exception as exc:
            return DetectorOutput(
                detector_id=self.detector_id,
                name=self.name,
                category=self.category,
                available=False,
                status="unavailable",
                ai_probability=None,
                confidence=0.0,
                version=self.version,
                summary="Sequence classifier inference failed.",
                error=str(exc),
            )

    def _gradient_saliency(self, input_ids: Any, attention_mask: Any, ai_idx: int) -> np.ndarray:
        self.model.zero_grad(set_to_none=True)
        embed_layer = self.model.get_input_embeddings()
        embeds = embed_layer(input_ids).detach().requires_grad_(True)
        logits = self.model(inputs_embeds=embeds, attention_mask=attention_mask).logits[0]
        if logits.shape[-1] >= 2:
            human_idx = 0 if ai_idx != 0 else 1
            target_scalar = logits[ai_idx] - logits[human_idx]
        else:
            target_scalar = logits[ai_idx]
        target_scalar.backward()
        grad = embeds.grad[0]
        signed_attr = (grad * embeds[0]).sum(dim=-1).detach().cpu().numpy()
        return np.asarray(signed_attr, dtype=np.float64)

    def _perturbation_saliency(
        self, input_ids: Any, attention_mask: Any, ai_idx: int, base_prob: float
    ) -> np.ndarray:
        mask_id = (
            self.tokenizer.mask_token_id
            if getattr(self.tokenizer, "mask_token_id", None) is not None
            else (getattr(self.tokenizer, "pad_token_id", 0) or 0)
        )
        seq_len = int(input_ids.shape[1])
        deltas = np.zeros(seq_len, dtype=np.float64)
        with torch.no_grad():
            for idx in range(seq_len):
                pert = input_ids.clone()
                pert[0, idx] = mask_id
                logits = self.model(input_ids=pert, attention_mask=attention_mask).logits[0].float()
                prob = float(F.softmax(logits, dim=-1)[ai_idx].item())
                deltas[idx] = base_prob - prob
        return deltas

    def _score_injected_callable(self, text: str, *, compute_attributions: bool = True) -> DetectorOutput:
        tokens = tokenize_with_spans(text)
        words = [w for _, _, w in tokens]
        prob = float(self.model.predict_text_prob(words))
        token_attrs: list[dict[str, Any]] = []
        if compute_attributions and words:
            weights = compute_perturbation_saliency(words[:64], self.model.predict_text_prob)
            offsets = [(s, e) for s, e, _ in tokens[: len(weights)]]
            token_attrs = _token_spans_from_weights(text, offsets, np.asarray(weights), "Classifier perturbation saliency")
        return DetectorOutput(
            detector_id=self.detector_id,
            name=self.name,
            category=self.category,
            available=True,
            status="active",
            ai_probability=prob,
            confidence=0.84,
            version=self.version,
            summary=f"Sequence classifier P(AI)={prob:.3f}.",
            metrics={"tokens_evaluated": float(len(words))},
            token_attributions=token_attrs,
        )


def _token_spans_from_weights(
    text: str,
    offsets: Sequence[tuple[int, int]],
    raw_weights: np.ndarray,
    reason_prefix: str,
) -> list[dict[str, Any]]:
    """Normalize token weights into [-1, 1] and align with non-empty text slices."""
    arr = np.asarray(raw_weights, dtype=np.float64).ravel()
    if arr.size == 0 or not offsets:
        return []
    max_abs = float(np.max(np.abs(arr)))
    normed = arr / max_abs if max_abs > 1e-8 else np.zeros_like(arr)

    spans: list[dict[str, Any]] = []
    for (st, en), w in zip(offsets, normed):
        if en <= st or st < 0 or en > len(text):
            continue
        snippet = text[st:en]
        if not snippet.strip():
            continue
        weight = float(np.clip(w, -1.0, 1.0))
        direction = "AI-leaning" if weight > 0.1 else ("human-leaning" if weight < -0.1 else "neutral")
        spans.append({
            "start": int(st),
            "end": int(en),
            "text": snippet,
            "weight": round(weight, 4),
            "reason": f"{reason_prefix} ({direction})",
        })
    return spans


# ---------------------------------------------------------------------------
# Statistical Calibration Fallback (100% Python 3.14 + scikit-learn + scipy)
# ---------------------------------------------------------------------------


class StatisticalCalibrationFallback:
    """Calibrated scikit-learn detector: char n-gram TF-IDF + function-word stylometry + zlib + entropy variance."""

    detector_id = "stylometry-statistical"
    name = "Calibrated Stylometry, Compression & Char-Ngram Ensemble"
    category = "statistical-calibrated"
    version = "statistical-calibrated-3.0"

    def __init__(self, model_path: str | Path | None = None, *, auto_fit: bool = True) -> None:
        self.model_path = Path(model_path) if model_path else None
        self.style_pipeline: Pipeline | None = None
        self.ngram_pipeline: Pipeline | None = None
        self.meta_clf: LogisticRegression | None = None
        self.temperature_scaler = TemperatureScaler(temperature=1.0)
        self._ngram_token_weights: dict[str, float] = {}
        self.is_fitted = False

        if self.model_path and self.model_path.exists():
            self.load(self.model_path)
        elif auto_fit:
            self.fit_bootstrap()

    def fit_bootstrap(self) -> "StatisticalCalibrationFallback":
        texts = [str(row["text"]) for row in BOOTSTRAP_SAMPLES]
        labels = [int(row["label"]) for row in BOOTSTRAP_SAMPLES]
        return self.fit(texts, labels)

    def _build_style_pipeline(self, cv_folds: int) -> Pipeline:
        base_lr = LogisticRegression(C=1.0, max_iter=1500, random_state=42)
        if cv_folds >= 2:
            clf = CalibratedClassifierCV(estimator=base_lr, method="sigmoid", cv=cv_folds)
        else:
            clf = base_lr
        return Pipeline([
            ("extract", StylometricCompressionTransformer()),
            ("scale", StandardScaler()),
            ("clf", clf),
        ])

    def _build_ngram_pipeline(self, cv_folds: int) -> Pipeline:
        base_lr = LogisticRegression(C=0.45, max_iter=1500, random_state=42)
        if cv_folds >= 2:
            clf = CalibratedClassifierCV(estimator=base_lr, method="sigmoid", cv=cv_folds)
        else:
            clf = base_lr
        return Pipeline([
            (
                "tfidf",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(3, 5),
                    max_features=3000,
                    sublinear_tf=True,
                    lowercase=True,
                ),
            ),
            ("clf", clf),
        ])

    def fit(
        self,
        texts: Sequence[str],
        labels: Sequence[int],
        *,
        calibrate_temperature: bool = True,
    ) -> "StatisticalCalibrationFallback":
        if len(texts) != len(labels) or len(texts) < 4:
            raise ValueError("Need at least 4 matched (text, label) pairs to fit detector.")
        y = np.asarray(labels, dtype=np.int64)
        unique_classes, counts = np.unique(y, return_counts=True)
        if unique_classes.size < 2:
            raise ValueError("Both classes (0=human, 1=ai) are required.")

        min_class_count = int(np.min(counts))
        cv_folds = min(5, max(2, min_class_count // 2)) if min_class_count >= 4 else 0

        # Generate out-of-fold logits for meta-blender when possible
        n_splits = min(5, min_class_count)
        oof_style = np.zeros(len(texts), dtype=np.float64)
        oof_ngram = np.zeros(len(texts), dtype=np.float64)

        if n_splits >= 2:
            skf = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=42)
            text_arr = np.asarray(texts, dtype=object)
            for train_idx, val_idx in skf.split(text_arr, y):
                x_tr = text_arr[train_idx].tolist()
                y_tr = y[train_idx]
                x_va = text_arr[val_idx].tolist()
                tr_min = int(np.min(np.bincount(y_tr)))
                inner_cv = min(3, tr_min) if tr_min >= 3 else 0

                s_pipe = self._build_style_pipeline(inner_cv)
                n_pipe = self._build_ngram_pipeline(inner_cv)
                s_pipe.fit(x_tr, y_tr)
                n_pipe.fit(x_tr, y_tr)

                oof_style[val_idx] = np.asarray(logit(s_pipe.predict_proba(x_va)[:, 1]), dtype=np.float64)
                oof_ngram[val_idx] = np.asarray(logit(n_pipe.predict_proba(x_va)[:, 1]), dtype=np.float64)

        # Fit final full-data heads
        self.style_pipeline = self._build_style_pipeline(cv_folds)
        self.ngram_pipeline = self._build_ngram_pipeline(cv_folds)
        self.style_pipeline.fit(list(texts), y)
        self.ngram_pipeline.fit(list(texts), y)

        if n_splits >= 2:
            meta_X = np.column_stack([oof_style, oof_ngram])
            meta_c = 0.40 if len(texts) < 100 else 1.0
            self.meta_clf = LogisticRegression(C=meta_c, max_iter=500, random_state=42)
            self.meta_clf.fit(meta_X, y)
            if calibrate_temperature and len(texts) >= 12:
                meta_probs = self.meta_clf.predict_proba(meta_X)[:, 1]
                min_temp = 1.05 if len(texts) < 100 else 0.5
                reg = 1e-2 if len(texts) < 100 else 1e-4
                self.temperature_scaler = TemperatureScaler(reg=reg).fit(
                    logit(meta_probs), y, is_logits=True, min_temp=min_temp, max_temp=4.0
                )
            else:
                self.temperature_scaler = TemperatureScaler(temperature=1.0)
        else:
            self.meta_clf = None
            self.temperature_scaler = TemperatureScaler(temperature=1.0)

        self._extract_ngram_weights()
        self.is_fitted = True
        return self

    def _extract_ngram_weights(self) -> None:
        self._ngram_token_weights = {}
        if self.ngram_pipeline is None:
            return
        vec: TfidfVectorizer = self.ngram_pipeline.named_steps["tfidf"]
        clf = self.ngram_pipeline.named_steps["clf"]
        vocab = vec.get_feature_names_out()
        coefs: np.ndarray | None = None
        if hasattr(clf, "calibrated_classifiers_") and clf.calibrated_classifiers_:
            arrs = [c.estimator.coef_.ravel() for c in clf.calibrated_classifiers_ if hasattr(c.estimator, "coef_")]
            if arrs:
                coefs = np.mean(arrs, axis=0)
        elif hasattr(clf, "coef_"):
            coefs = clf.coef_.ravel()
        if coefs is not None and coefs.size == vocab.size:
            self._ngram_token_weights = {str(term): float(w) for term, w in zip(vocab, coefs)}

    def save(self, path: str | Path) -> Path:
        out_path = Path(path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "version": self.version,
            "style_pipeline": self.style_pipeline,
            "ngram_pipeline": self.ngram_pipeline,
            "meta_clf": self.meta_clf,
            "temperature_scaler": self.temperature_scaler.to_dict(),
            "ngram_token_weights": self._ngram_token_weights,
        }
        joblib.dump(payload, out_path)
        return out_path

    def load(self, path: str | Path) -> "StatisticalCalibrationFallback":
        payload = joblib.load(Path(path))
        self.style_pipeline = payload["style_pipeline"]
        self.ngram_pipeline = payload["ngram_pipeline"]
        self.meta_clf = payload.get("meta_clf")
        self.temperature_scaler = TemperatureScaler.from_dict(payload.get("temperature_scaler", {}))
        self._ngram_token_weights = payload.get("ngram_token_weights", {})
        self.is_fitted = True
        return self

    def predict_proba_components(self, texts: Sequence[str]) -> list[dict[str, float]]:
        if not self.is_fitted or self.style_pipeline is None or self.ngram_pipeline is None:
            self.fit_bootstrap()
        assert self.style_pipeline is not None and self.ngram_pipeline is not None

        style_probs = self.style_pipeline.predict_proba(list(texts))[:, 1]
        ngram_probs = self.ngram_pipeline.predict_proba(list(texts))[:, 1]

        results: list[dict[str, float]] = []
        for sp, np_prob in zip(style_probs, ngram_probs):
            s_logit = float(logit(sp))
            n_logit = float(logit(np_prob))
            if self.meta_clf is not None:
                raw_meta = float(self.meta_clf.predict_proba(np.array([[s_logit, n_logit]]))[:, 1][0])
            else:
                raw_meta = float(sigmoid(0.65 * s_logit + 0.35 * n_logit))
            cal_prob = float(self.temperature_scaler.predict_proba(raw_meta, is_logits=False))
            results.append({
                "probability": cal_prob,
                "uncalibrated_probability": raw_meta,
                "style_probability": float(sp),
                "ngram_probability": float(np_prob),
                "disagreement": abs(float(sp) - float(np_prob)),
            })
        return results

    def _score_sentence(
        self,
        sent: SentenceSpan,
        doc_mean_len: float,
        doc_prob: float,
        all_tokens: list[tuple[int, int, str]],
        doc_text: str,
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        assert self.ngram_pipeline is not None
        ngram_p = float(self.ngram_pipeline.predict_proba([sent.text])[:, 1][0])
        s_lower = sent.text.lower()
        sent_tokens = [(st, en, tok) for st, en, tok in all_tokens if st >= sent.start and en <= sent.end]
        words_lower = [tok.lower() for _, _, tok in sent_tokens]

        formulaic_hits = sum(len(pat.findall(sent.text)) for pat in _FORMULAIC_PATTERNS)
        affect_hits = sum(len(pat.findall(sent.text)) for pat in _FLAT_AFFECT_PATTERNS)
        human_hits = sum(1 for w in words_lower if w in _HUMAN_MARKER_TOKENS)
        contractions = len(_CONTRACTIONS_RE.findall(sent.text))
        digits = sum(1 for _, _, tok in sent_tokens if any(ch.isdigit() for ch in tok))

        # Deviation from document mean length: near-uniform mid-long sentences slightly boost AI
        len_delta = abs(sent.words - doc_mean_len)
        uniformity_push = 0.25 if (sent.words >= 12 and len_delta <= 3.0) else (-0.20 if sent.words <= 6 else 0.0)

        local_logit = (
            0.55 * float(logit(ngram_p))
            + 0.45 * float(logit(doc_prob))
            + 0.65 * formulaic_hits
            + 0.40 * affect_hits
            + uniformity_push
            - 0.38 * min(human_hits, 3)
            - 0.45 * min(contractions, 2)
            - 0.25 * min(digits, 2)
        )
        sent_prob = float(sigmoid(local_logit))
        sent_score = round(sent_prob * 100.0, 2)
        sent_band = "ai-likely" if sent_score >= 65.0 else ("human-likely" if sent_score < 35.0 else "uncertain")

        reasons: list[str] = []
        if formulaic_hits > 0:
            reasons.append("Contains formulaic LLM transitional phrasing")
        if affect_hits > 0:
            reasons.append("Contains uniform flat-affect intensifier phrasing")
        if ngram_p >= 0.65:
            reasons.append("Character n-gram profile aligns with AI-generated prose")
        if human_hits > 0 or contractions > 0:
            reasons.append("Contains personal voice or natural contractions")
        if digits > 0:
            reasons.append("Includes specific numeric/empirical detail")
        if not reasons:
            reasons.append("Balanced lexical and structural profile")

        # Token-level attributions inside this sentence
        token_spans: list[dict[str, Any]] = []
        raw_weights: list[float] = []
        token_reasons: list[str] = []
        for st, en, tok in sent_tokens:
            low = tok.lower()
            padded = f" {low} "
            ngram_score = 0.0
            hits = 0
            for n in (3, 4, 5):
                if len(padded) >= n:
                    for i in range(len(padded) - n + 1):
                        g = padded[i : i + n]
                        if g in self._ngram_token_weights:
                            ngram_score += self._ngram_token_weights[g]
                            hits += 1
            if hits > 0:
                ngram_score /= math.sqrt(hits)

            prior = 0.0
            reason = "Character n-gram style contribution"
            if low in _FORMULAIC_TOKEN_SET:
                prior += 0.85
                reason = "High-frequency AI transitional/template token"
            elif low in _HUMAN_MARKER_TOKENS or "'" in tok or "’" in tok:
                prior -= 0.75
                reason = "Personal, colloquial, or contracted human marker"
            elif any(ch.isdigit() for ch in tok):
                prior -= 0.45
                reason = "Specific empirical numeric token"
            elif _DEVANAGARI_RE.search(tok):
                prior -= 0.65
                reason = "Multilingual / Devanagari human token"

            # Check if token sits inside a multi-word formulaic phrase
            ctx = s_lower[max(0, st - sent.start - 20) : min(len(s_lower), en - sent.start + 20)]
            if any(p in ctx for p in FORMULAIC_PHRASES[:16]) and low in {"important", "worth", "note", "noting", "crucial", "vital", "pivotal", "role", "range", "essence", "testament", "delve"}:
                prior += 0.65
                reason = "Part of formulaic multi-word template"

            combined = 0.55 * ngram_score + prior + 0.15 * (sent_prob - 0.5)
            raw_weights.append(combined)
            token_reasons.append(reason)

        max_w = max((abs(w) for w in raw_weights), default=0.0)
        scale_w = max(max_w, 0.8)
        for (st, en, tok), rw, rsn in zip(sent_tokens, raw_weights, token_reasons):
            w_norm = float(np.clip(rw / scale_w, -1.0, 1.0))
            token_spans.append({
                "start": int(st),
                "end": int(en),
                "text": doc_text[st:en],
                "weight": round(w_norm, 4),
                "reason": rsn,
            })

        sent_item = {
            "id": f"sent-{sent.index + 1}",
            "index": sent.index,
            "paragraph_index": sent.paragraph_index,
            "start": sent.start,
            "end": sent.end,
            "text": sent.text,
            "words": sent.words,
            "ai_probability": sent_score,
            "probability": round(sent_prob, 6),
            "band": sent_band,
            "ngram_probability": round(ngram_p, 6),
            "reasons": reasons,
            "token_spans": token_spans,
        }
        return sent_item, token_spans

    def score(
        self,
        text: str,
        *,
        dialect: str = "auto",
        compute_attributions: bool = True,
        max_sentences: int = 200,
    ) -> DetectorOutput:
        norm = normalize_text(text)
        if not norm:
            raise ValueError("Text must not be empty.")
        comp = self.predict_proba_components([norm])[0]
        feats = extract_stylometric_feature_dict(norm)
        sents = segment_sentences(norm)[:max_sentences]
        all_tokens = tokenize_with_spans(norm)
        n_words = len(all_tokens)

        sentence_scores: list[dict[str, Any]] = []
        token_attributions: list[dict[str, Any]] = []
        if compute_attributions:
            doc_mean_len = float(feats.get("sentence_len_mean", 16.0))
            for s in sents:
                s_item, t_spans = self._score_sentence(s, doc_mean_len, comp["probability"], all_tokens, norm)
                sentence_scores.append(s_item)
                token_attributions.extend(t_spans)

        # Confidence grows with document length and drops when sub-heads disagree
        length_conf = min(1.0, n_words / 120.0)
        agreement_conf = max(0.25, 1.0 - comp["disagreement"] * 1.4)
        confidence = float(np.clip(0.35 + 0.45 * length_conf + 0.20 * agreement_conf, 0.2, 0.94))

        return DetectorOutput(
            detector_id=self.detector_id,
            name=self.name,
            category=self.category,
            available=True,
            status="active",
            ai_probability=comp["probability"],
            confidence=confidence,
            version=self.version,
            summary=(
                f"Calibrated statistical ensemble P(AI)={comp['probability']:.3f} "
                f"(stylometry/zlib/entropy={comp['style_probability']:.3f}, "
                f"char-ngram={comp['ngram_probability']:.3f})."
            ),
            metrics={
                "style_probability": comp["style_probability"],
                "ngram_probability": comp["ngram_probability"],
                "submodel_disagreement": comp["disagreement"],
                "zlib_ratio": feats["zlib_ratio"],
                "zlib_structure_delta": feats["zlib_structure_delta"],
                "window_char_entropy_var": feats["window_char_entropy_var"],
                "sentence_entropy_var": feats["sentence_entropy_var"],
                "sentence_len_cv": feats["sentence_len_cv"],
                "formulaic_per_100w": feats["formulaic_per_100w"],
                "root_ttr": feats["root_ttr"],
            },
            token_attributions=token_attributions,
            sentence_scores=sentence_scores,
        )


# ---------------------------------------------------------------------------
# Multi-Detector Ensemble & Confidence Interval Orchestrator
# ---------------------------------------------------------------------------


def band_from_score(score_pct: float, word_count: int) -> tuple[str, str]:
    """Map 0..100 score + word count to canonical AI Ink band and human-readable label."""
    if word_count < 12:
        return "insufficient", "Insufficient text length (< 12 words)"
    if score_pct >= 65.0:
        return "ai-likely", "Likely AI-generated"
    if score_pct >= 35.0:
        return "uncertain", "Mixed or uncertain authorship"
    return "human-likely", "Likely human-written"


class InkDetectorEnsemble:
    """Coordinates neural detectors (when available) + calibrated statistical fallback."""

    def __init__(
        self,
        *,
        disable_neural: bool | None = None,
        model_path: str | Path | None = None,
    ) -> None:
        self.capabilities = get_runtime_capabilities(disable_neural=disable_neural)
        default_model = os.environ.get("INK_ML_STAT_MODEL_PATH") or model_path
        self.statistical = StatisticalCalibrationFallback(model_path=default_model)
        self.binoculars = BinocularsDetector(disable_neural=disable_neural)
        self.fast_detectgpt = FastDetectGPTDetector(disable_neural=disable_neural)
        self.neural_classifier = NeuralSequenceClassifier(disable_neural=disable_neural)
        self.temperature_scaler = TemperatureScaler(temperature=1.0)

        self._base_weights: dict[str, float] = {
            self.neural_classifier.detector_id: 0.40,
            self.binoculars.detector_id: 0.28,
            self.fast_detectgpt.detector_id: 0.22,
            self.statistical.detector_id: 0.10,
        }

    def health_snapshot(self) -> dict[str, Any]:
        neural_detectors = [self.binoculars, self.fast_detectgpt, self.neural_classifier]
        active_neural = [d.detector_id for d in neural_detectors if d.available]
        active_backend = "neural-ensemble" if active_neural else "statistical-fallback"

        models = {
            d.detector_id: {
                "name": d.name,
                "category": d.category,
                "available": d.available,
                "active": d.available,
                "mode": "neural" if d.available else "unavailable",
                "version": d.version,
                "reason": None if d.available else (d.load_error or "torch/transformers not installed"),
            }
            for d in neural_detectors
        }
        models[self.statistical.detector_id] = {
            "name": self.statistical.name,
            "category": self.statistical.category,
            "available": True,
            "active": True,
            "mode": "statistical-fallback",
            "version": self.statistical.version,
            "reason": None,
        }

        return {
            "status": "ok",
            "service": "ink-detector-ml",
            "version": SERVICE_VERSION,
            "active_backend": active_backend,
            "active_neural_detectors": active_neural,
            "fallback_active": len(active_neural) == 0,
            "device": self.capabilities["device"],
            "model_versions": {k: v["version"] for k, v in models.items()},
            "temperature_scaler": self.temperature_scaler.to_dict(),
            "models": models,
            "packages": self.capabilities,
        }

    def detect(
        self,
        text: str,
        *,
        dialect: str = "auto",
        options: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        opts = options or {}
        norm = normalize_text(text)
        if not norm:
            raise ValueError("Input text must not be empty.")

        compute_attr = bool(opts.get("compute_attributions", True))
        max_sentences = int(opts.get("max_sentences", 200))
        requested_detectors = opts.get("detectors")
        use_neural = bool(opts.get("enable_neural", True))

        detected_dialect = detect_dialect(norm, requested=dialect)
        requested_dialect = (
            "auto"
            if not dialect or dialect.strip().lower() == "auto"
            else normalize_dialect_name(dialect)
        )
        words_count = len(_WORD_RE.findall(norm))
        attack_audit = audit_adversarial_integrity(text)

        # Always run statistical fallback (fast CPU, provides sentence/token attribution baseline)
        stat_out = self.statistical.score(
            norm,
            dialect=detected_dialect,
            compute_attributions=compute_attr,
            max_sentences=max_sentences,
        )
        outputs: list[DetectorOutput] = [stat_out]

        if use_neural:
            for det in (self.binoculars, self.fast_detectgpt, self.neural_classifier):
                if requested_detectors and det.detector_id not in requested_detectors:
                    continue
                if det.available:
                    outputs.append(det.score(norm, compute_attributions=compute_attr))
                else:
                    outputs.append(
                        DetectorOutput(
                            detector_id=det.detector_id,
                            name=det.name,
                            category=det.category,
                            available=False,
                            status="unavailable",
                            ai_probability=None,
                            confidence=0.0,
                            version=det.version,
                            summary=f"{det.name} inactive (missing torch/transformers or model weights).",
                            error=det.load_error or "torch/transformers not installed",
                        )
                    )

        # Weighted logit ensemble over active detectors
        active = [o for o in outputs if o.status == "active" and o.ai_probability is not None]
        raw_weights = [
            max(0.05, self._base_weights.get(o.detector_id, 0.15) * max(0.4, o.confidence))
            for o in active
        ]
        total_w = sum(raw_weights) or 1.0
        norm_weights = {o.detector_id: w / total_w for o, w in zip(active, raw_weights)}

        active_logits = [float(logit(o.ai_probability)) for o in active]
        blended_logit = sum(norm_weights[o.detector_id] * lg for o, lg in zip(active, active_logits))

        # Apply service-level temperature calibration
        calibrated_prob = float(self.temperature_scaler.predict_proba(blended_logit, is_logits=True))

        # Dialect fairness guard: when relying purely on statistical fallback on ESL/Hinglish,
        # avoid brittle extreme false positives when statistical confidence isn't overwhelming.
        active_neural_count = sum(1 for o in active if o.category != "statistical-calibrated")
        fairness_notes: list[str] = []
        fairness_adjustment = 0.0
        if active_neural_count == 0 and detected_dialect in {"esl", "hinglish"}:
            # Mild centering temperature attenuation in uncertain borderline region
            adj_logit = float(logit(calibrated_prob)) * 0.88 - 0.10
            adj_prob = float(sigmoid(adj_logit))
            fairness_adjustment = round(adj_prob - calibrated_prob, 6)
            calibrated_prob = adj_prob
            fairness_notes.append(
                f"Applied {detected_dialect} false-positive safeguard adjustment ({fairness_adjustment:+.4f})."
            )

        score_pct = round(calibrated_prob * 100.0, 2)

        # Confidence interval in logit space reflecting length + model disagreement + dialect variance
        length_se = 1.05 / math.sqrt(max(words_count / 30.0, 0.35))
        disagree_se = float(np.std(active_logits)) if len(active_logits) >= 2 else float(
            stat_out.metrics.get("submodel_disagreement", 0.0) * 1.6
        )
        dialect_se = 0.14 if detected_dialect in {"esl", "hinglish"} and active_neural_count == 0 else 0.0
        total_se = math.sqrt(length_se**2 * 0.35 + disagree_se**2 + dialect_se**2 + 0.04)

        cal_logit = float(logit(calibrated_prob))
        ci_low = round(float(sigmoid(cal_logit - 1.645 * total_se)) * 100.0, 2)
        ci_high = round(float(sigmoid(cal_logit + 1.645 * total_se)) * 100.0, 2)
        ci_low = max(0.0, min(score_pct, ci_low))
        ci_high = min(100.0, max(score_pct, ci_high))

        band, verdict_label = band_from_score(score_pct, words_count)
        if band == "insufficient":
            fairness_notes.append("Input under 12 words; score provided with wide uncertainty interval.")

        detector_tier = (
            "ensemble-neural-calibrated" if active_neural_count > 0 else "statistical-stylometry"
        )

        # Merge attributions: prefer neural saliency when active, enriched with sentence spans
        tokens_out = stat_out.token_attributions
        for o in active:
            if o.detector_id == self.neural_classifier.detector_id and o.token_attributions:
                tokens_out = o.token_attributions
                break

        signals = [o.to_signal_dict(norm_weights.get(o.detector_id, 0.0)) for o in outputs]
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)

        return {
            "version": SERVICE_VERSION,
            "score": score_pct,
            "probability": round(calibrated_prob, 6),
            "confidence_interval": [ci_low, ci_high],
            "band": band,
            "verdict_label": verdict_label,
            "dialect_detected": detected_dialect,
            "dialect_requested": requested_dialect,
            "detector_tier": detector_tier,
            "words": words_count,
            "characters": len(norm),
            "calibration": {
                "method": "temperature_scaling" if self.temperature_scaler.fitted else "platt_sigmoid_oof",
                "temperature": round(self.temperature_scaler.temperature, 6),
                "fairness_adjustment": fairness_adjustment,
                "notes": fairness_notes or ["Calibrated via out-of-fold sigmoid + temperature scaling."],
            },
            "signals": signals,
            "sentences": stat_out.sentence_scores if compute_attr else [],
            "tokens": tokens_out if compute_attr else [],
            "attack_audit": attack_audit,
            "latency_ms": elapsed_ms,
        }
