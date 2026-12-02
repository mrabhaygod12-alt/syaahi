#!/usr/bin/env python3
"""
Normalize public AI-text detection benchmarks (RAID, HC3, MGT-Bench, and generic
HuggingFace CSV/JSON/JSONL/Parquet splits) into the canonical AI Ink evaluation
JSONL schema used by `data/ink-eval-corpus.jsonl` and `scripts/ink-benchmark.ts`.

Canonical output fields per JSONL line:
  id           : str
  label        : "human" | "ai"
  domain       : "academic" | "general" | "technical" | "creative"
  dialect      : "native" | "esl" | "hinglish"
  attack       : "none" | "paraphrased" | "humanizer" | "homoglyph"
  source       : str ("raid", "hc3", "mgt-bench", "hf", or custom --source-name)
  model_family : str ("human", "gpt-family", "gemini-family", "claude-family", ...)
  text         : str
"""

from __future__ import annotations

import argparse
import csv
import glob
import gzip
import hashlib
import json
import os
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, Iterator, List, Optional, Set, Tuple

# Allow large essay/document fields in CSV inputs safely.
try:
    csv.field_size_limit(min(sys.maxsize, 64 * 1024 * 1024))
except OverflowError:
    csv.field_size_limit(10 * 1024 * 1024)

VALID_LABELS = {"human", "ai"}
VALID_DOMAINS = {"academic", "general", "technical", "creative"}
VALID_DIALECTS = {"native", "esl", "hinglish"}
VALID_ATTACKS = {"none", "paraphrased", "humanizer", "homoglyph"}

NON_ENGLISH_DOMAINS = {"czech", "german", "chinese", "baike", "nlpcc_dbqa"}

RAID_DOMAIN_MAP = {
    "abstracts": "academic",
    "arxiv": "academic",
    "papers": "academic",
    "code": "technical",
    "books": "creative",
    "poetry": "creative",
    "stories": "creative",
    "news": "general",
    "recipes": "general",
    "reddit": "general",
    "reviews": "general",
    "wiki": "general",
    "wikipedia": "general",
    "czech": "general",
    "german": "general",
}

HC3_DOMAIN_MAP = {
    "wiki_csai": "academic",
    "medicine": "academic",
    "law": "academic",
    "nlpcc_dbqa": "academic",
    "psychology": "academic",
    "finance": "general",
    "open_qa": "general",
    "reddit_eli5": "general",
    "baike": "general",
}

MGT_DOMAIN_MAP = {
    "essay": "academic",
    "essays": "academic",
    "arxiv": "academic",
    "peerread": "academic",
    "wp": "creative",
    "writingprompts": "creative",
    "story": "creative",
    "reuters": "general",
    "news": "general",
    "xsum": "general",
    "yelp": "general",
    "imdb": "general",
    "code": "technical",
    "cs": "technical",
}

RAID_ATTACK_MAP = {
    "": "none",
    "none": "none",
    "clean": "none",
    "paraphrase": "paraphrased",
    "paraphrased": "paraphrased",
    "synonym": "paraphrased",
    "humanizer": "humanizer",
    "humanized": "humanizer",
    "homoglyph": "homoglyph",
    "zero_width_space": "homoglyph",
    "zwsp": "homoglyph",
    "whitespace": "homoglyph",
    "upper_lower": "homoglyph",
    "perplexity_misspelling": "homoglyph",
    "article_deletion": "homoglyph",
    "alternative_spelling": "homoglyph",
    "insert_paragraphs": "homoglyph",
    "number": "homoglyph",
}


def normalize_text_hash(text: str) -> str:
    collapsed = re.sub(r"\s+", " ", text.strip().lower())
    return hashlib.sha256(collapsed.encode("utf-8", errors="ignore")).hexdigest()


def count_words(text: str) -> int:
    return len(text.split())


def normalize_model_family(raw_model: Optional[str], label: str, attack: str = "none") -> str:
    if label == "human":
        return "human"
    if not raw_model:
        return "paraphrased-llm" if attack in ("paraphrased", "humanizer") else "unknown-llm"
    m = str(raw_model).strip().lower()
    if m in ("human", "gold", "reference", "original"):
        return "human"
    if "paraphras" in m or "dipper" in m or "pegasus" in m:
        return "paraphrased-llm"
    if "humanizer" in m or "undetectable" in m:
        return "paraphrased-llm"
    if any(k in m for k in ("gpt", "chatgpt", "openai", "davinci", "turbo", "o1", "o3", "o4")):
        return "gpt-family"
    if any(k in m for k in ("gemini", "palm", "bard", "gemma")):
        return "gemini-family"
    if any(k in m for k in ("claude", "anthropic")):
        return "claude-family"
    if any(k in m for k in ("llama", "alpaca", "vicuna", "codellama")):
        return "llama-family"
    if any(k in m for k in ("mistral", "mixtral")):
        return "mistral-family"
    if any(k in m for k in ("cohere", "command")):
        return "cohere-family"
    if any(k in m for k in ("qwen", "deepseek", "mpt", "falcon", "bloom", "dolly", "yi")):
        base = re.sub(r"[^a-z0-9]+", "-", m).strip("-").split("-")[0]
        return f"{base}-family" if base else "open-llm"
    cleaned = re.sub(r"[^a-z0-9]+", "-", m).strip("-")
    return f"{cleaned}-family" if cleaned else "unknown-llm"


def normalize_domain(raw_domain: Optional[str], fallback: str = "general", filename_hint: str = "") -> str:
    for candidate in (raw_domain, filename_hint):
        if not candidate:
            continue
        key = str(candidate).strip().lower()
        if key in VALID_DOMAINS:
            return key
        for mapping in (RAID_DOMAIN_MAP, HC3_DOMAIN_MAP, MGT_DOMAIN_MAP):
            if key in mapping:
                return mapping[key]
        for token, mapped in (
            ("abstract", "academic"),
            ("academic", "academic"),
            ("arxiv", "academic"),
            ("essay", "academic"),
            ("med", "academic"),
            ("law", "academic"),
            ("wiki_cs", "academic"),
            ("code", "technical"),
            ("tech", "technical"),
            ("software", "technical"),
            ("book", "creative"),
            ("poet", "creative"),
            ("story", "creative"),
            ("writingprompt", "creative"),
            ("wp_", "creative"),
        ):
            if token in key:
                return mapped
    return fallback if fallback in VALID_DOMAINS else "general"


def normalize_dialect(raw_dialect: Optional[str], fallback: str = "native") -> str:
    if raw_dialect:
        d = str(raw_dialect).strip().lower()
        if d in VALID_DIALECTS:
            return d
        if d in ("non-native", "l2", "toefl", "international"):
            return "esl"
        if d in ("hindi", "hi-en", "code-switched", "devanagari"):
            return "hinglish"
    return fallback if fallback in VALID_DIALECTS else "native"


def normalize_attack(raw_attack: Optional[str]) -> str:
    if not raw_attack:
        return "none"
    a = str(raw_attack).strip().lower()
    if a in RAID_ATTACK_MAP:
        return RAID_ATTACK_MAP[a]
    if "humaniz" in a:
        return "humanizer"
    if "paraphras" in a or "synonym" in a:
        return "paraphrased"
    if any(k in a for k in ("homoglyph", "unicode", "zwsp", "zero_width", "space", "bidi", "perturb", "typo", "char")):
        return "homoglyph"
    return "none"


def parse_label(raw_label: Any, ai_label_value: Optional[str] = None) -> Optional[str]:
    if raw_label is None:
        return None
    if isinstance(raw_label, bool):
        return "ai" if raw_label else "human"
    if isinstance(raw_label, (int, float)):
        if int(raw_label) == 1:
            return "ai"
        if int(raw_label) == 0:
            return "human"
    s = str(raw_label).strip().lower()
    if not s or s in ("none", "null", "nan", "unknown"):
        return None
    if ai_label_value is not None and s == ai_label_value.strip().lower():
        return "ai"
    if s in ("human", "0", "false", "real", "original", "gold"):
        return "human"
    if s in ("ai", "1", "true", "machine", "generated", "llm", "chatgpt", "fake", "sampled", "bot"):
        return "ai"
    return None


def _open_text_maybe_gz(path: Path):
    if path.suffix.lower() == ".gz":
        return gzip.open(path, "rt", encoding="utf-8", errors="replace")
    return open(path, "r", encoding="utf-8", errors="replace")


def _strip_gz_suffix(path: Path) -> str:
    name = path.name.lower()
    if name.endswith(".gz"):
        name = name[:-3]
    return Path(name).suffix.lower()


def iter_raw_payloads(path: Path) -> Iterator[Tuple[str, Any]]:
    """Yield ('row', dict) or ('dict_of_lists', dict) from JSONL, JSON, CSV/TSV, or Parquet."""
    ext = _strip_gz_suffix(path)
    if ext in (".jsonl", ".ndjson"):
        with _open_text_maybe_gz(path) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                yield ("row", json.loads(line))
    elif ext == ".json":
        with _open_text_maybe_gz(path) as f:
            data = json.load(f)
        if isinstance(data, list):
            for row in data:
                if isinstance(row, dict):
                    yield ("row", row)
        elif isinstance(data, dict):
            # Could be dict-of-lists (MGT-Bench style or HuggingFace columnar JSON)
            if any(isinstance(v, list) for v in data.values()):
                yield ("dict_of_lists", data)
            else:
                yield ("row", data)
        else:
            raise ValueError(f"Unsupported JSON root type in {path}: {type(data).__name__}")
    elif ext in (".csv", ".tsv"):
        delimiter = "\t" if ext == ".tsv" else ","
        with _open_text_maybe_gz(path) as f:
            reader = csv.DictReader(f, delimiter=delimiter)
            for row in reader:
                yield ("row", dict(row))
    elif ext == ".parquet":
        yield from _iter_parquet(path)
    else:
        raise ValueError(f"Unsupported file extension for {path}. Use .jsonl, .json, .csv, .tsv, .parquet (or .gz).")


def _iter_parquet(path: Path) -> Iterator[Tuple[str, Any]]:
    try:
        import pyarrow.parquet as pq  # type: ignore

        table = pq.read_table(path)
        for row in table.to_pylist():
            yield ("row", row)
        return
    except ImportError:
        pass

    try:
        import pandas as pd  # type: ignore

        df = pd.read_parquet(path)
        for row in df.to_dict(orient="records"):
            yield ("row", row)
        return
    except ImportError:
        pass

    raise RuntimeError(
        f"Reading Parquet file '{path}' requires `pyarrow` or `pandas`.\n"
        "Install with `pip install pyarrow` or export the HuggingFace/RAID split to .jsonl or .csv first."
    )


def detect_dataset_kind(sample_items: List[Tuple[str, Any]], path: Path) -> str:
    name_l = path.name.lower()
    if "raid" in name_l:
        return "raid"
    if "hc3" in name_l or "reddit_eli5" in name_l or "wiki_csai" in name_l:
        return "hc3"
    if "mgt" in name_l or any(k in name_l for k in ("essay_llm", "wp_llm", "reuters_llm")):
        return "mgt-bench"

    for kind, obj in sample_items:
        if kind == "dict_of_lists":
            keys_l = {str(k).lower() for k in obj.keys()}
            if "human" in keys_l or "original" in keys_l or "chatgpt" in keys_l:
                return "mgt-bench"
        if kind == "row":
            keys_l = {str(k).lower() for k in obj.keys()}
            if "human_answers" in keys_l and "chatgpt_answers" in keys_l:
                return "hc3"
            if "generation" in keys_l and ("model" in keys_l or "decoding" in keys_l or "adv_source_id" in keys_l):
                return "raid"
            if "original" in keys_l and "sampled" in keys_l:
                return "mgt-bench"
    return "hf"


def convert_raid_row(
    row: Dict[str, Any],
    idx: int,
    stem: str,
    english_only: bool,
    domain_override: Optional[str],
    dialect_override: Optional[str],
    source_name: str,
) -> Iterator[Dict[str, str]]:
    text = row.get("generation") or row.get("text")
    if not isinstance(text, str) or not text.strip():
        return

    raw_domain = str(row.get("domain") or "").strip().lower()
    if english_only and raw_domain in NON_ENGLISH_DOMAINS:
        return

    raw_model = row.get("model")
    if raw_model is None or str(raw_model).strip().lower() in ("", "none", "null", "nan"):
        # Blind RAID test split omits `model`; skip rather than guessing labels.
        return

    model_str = str(raw_model).strip().lower()
    label = "human" if model_str == "human" else "ai"
    attack = normalize_attack(row.get("attack"))
    domain = domain_override or normalize_domain(raw_domain, fallback="general", filename_hint=stem)
    dialect = dialect_override or "native"
    model_family = normalize_model_family(model_str, label, attack)
    rid = str(row.get("id") or f"raid-{stem}-{idx:07d}")
    if not rid.startswith("raid-"):
        rid = f"raid-{rid}"

    yield {
        "id": rid,
        "label": label,
        "domain": domain,
        "dialect": dialect,
        "attack": attack,
        "source": source_name,
        "model_family": model_family,
        "text": text.strip(),
    }


def convert_hc3_row(
    row: Dict[str, Any],
    idx: int,
    stem: str,
    english_only: bool,
    domain_override: Optional[str],
    dialect_override: Optional[str],
    source_name: str,
) -> Iterator[Dict[str, str]]:
    sub_src = str(row.get("source") or stem or "hc3").strip().lower()
    if english_only and sub_src in NON_ENGLISH_DOMAINS:
        return

    domain = domain_override or normalize_domain(sub_src, fallback="general", filename_hint=stem)
    dialect = dialect_override or "native"
    base_idx = row.get("index", idx)

    human_answers = row.get("human_answers") or []
    if isinstance(human_answers, str):
        human_answers = [human_answers]
    for k, ans in enumerate(human_answers):
        if isinstance(ans, str) and ans.strip():
            yield {
                "id": f"hc3-{sub_src}-{base_idx}-h{k}",
                "label": "human",
                "domain": domain,
                "dialect": dialect,
                "attack": "none",
                "source": source_name,
                "model_family": "human",
                "text": ans.strip(),
            }

    ai_answers = row.get("chatgpt_answers") or []
    if isinstance(ai_answers, str):
        ai_answers = [ai_answers]
    for k, ans in enumerate(ai_answers):
        if isinstance(ans, str) and ans.strip():
            yield {
                "id": f"hc3-{sub_src}-{base_idx}-a{k}",
                "label": "ai",
                "domain": domain,
                "dialect": dialect,
                "attack": "none",
                "source": source_name,
                "model_family": "gpt-family",
                "text": ans.strip(),
            }


def convert_mgt_payload(
    kind: str,
    obj: Dict[str, Any],
    idx: int,
    stem: str,
    domain_override: Optional[str],
    dialect_override: Optional[str],
    source_name: str,
) -> Iterator[Dict[str, str]]:
    dialect = dialect_override or "native"
    if kind == "dict_of_lists":
        domain = domain_override or normalize_domain(None, fallback="general", filename_hint=stem)
        # Parallel list format: {"human": [...], "ChatGPT": [...], "GPT4": [...]} or {"original": [...], "sampled": [...]}
        for key, values in obj.items():
            if not isinstance(values, list):
                continue
            key_l = str(key).strip().lower()
            if key_l in ("id", "ids", "index", "question", "questions", "prompt", "prompts"):
                continue
            label = "human" if key_l in ("human", "original", "gold", "reference") else "ai"
            model_family = normalize_model_family(key_l, label)
            for j, text in enumerate(values):
                if isinstance(text, str) and text.strip():
                    yield {
                        "id": f"mgt-{stem}-{key_l}-{j:06d}",
                        "label": label,
                        "domain": domain,
                        "dialect": dialect,
                        "attack": "none",
                        "source": source_name,
                        "model_family": model_family,
                        "text": text.strip(),
                    }
        return

    # Row-oriented MGT-Bench format (including paired original/sampled rows)
    if "original" in obj and "sampled" in obj:
        domain = domain_override or normalize_domain(obj.get("dataset") or obj.get("domain"), fallback="general", filename_hint=stem)
        raw_model = obj.get("model") or obj.get("generator")
        attack = normalize_attack(obj.get("attack"))
        orig = obj.get("original")
        samp = obj.get("sampled")
        if isinstance(orig, str) and orig.strip():
            yield {
                "id": f"mgt-{stem}-{idx:06d}-h",
                "label": "human",
                "domain": domain,
                "dialect": dialect,
                "attack": "none",
                "source": source_name,
                "model_family": "human",
                "text": orig.strip(),
            }
        if isinstance(samp, str) and samp.strip():
            yield {
                "id": f"mgt-{stem}-{idx:06d}-a",
                "label": "ai",
                "domain": domain,
                "dialect": dialect,
                "attack": attack,
                "source": source_name,
                "model_family": normalize_model_family(raw_model, "ai", attack),
                "text": samp.strip(),
            }
        return

    text = obj.get("text") or obj.get("generation") or obj.get("content") or obj.get("essay")
    if not isinstance(text, str) or not text.strip():
        return

    raw_model = obj.get("model") or obj.get("generator") or obj.get("model_family")
    label = parse_label(obj.get("label"))
    if label is None and raw_model is not None:
        label = "human" if str(raw_model).strip().lower() == "human" else "ai"
    if label is None:
        return

    attack = normalize_attack(obj.get("attack"))
    domain = domain_override or normalize_domain(obj.get("domain") or obj.get("dataset"), fallback="general", filename_hint=stem)
    rid = str(obj.get("id") or f"mgt-{stem}-{idx:06d}")
    if not rid.startswith("mgt-"):
        rid = f"mgt-{rid}"

    yield {
        "id": rid,
        "label": label,
        "domain": domain,
        "dialect": dialect,
        "attack": attack,
        "source": source_name,
        "model_family": normalize_model_family(raw_model, label, attack),
        "text": text.strip(),
    }


def convert_hf_row(
    row: Dict[str, Any],
    idx: int,
    stem: str,
    text_col: Optional[str],
    label_col: Optional[str],
    ai_label_value: Optional[str],
    domain_override: Optional[str],
    dialect_override: Optional[str],
    source_name: str,
) -> Iterator[Dict[str, str]]:
    text = None
    for col in ([text_col] if text_col else []) + ["text", "generation", "content", "essay", "document", "response", "answer"]:
        if col and col in row and isinstance(row[col], str) and row[col].strip():
            text = row[col].strip()
            break
    if not text:
        return

    raw_label = None
    for col in ([label_col] if label_col else []) + ["label", "is_ai", "generated", "target", "class", "source_label"]:
        if col and col in row and row[col] is not None:
            raw_label = row[col]
            break

    raw_model = row.get("model") or row.get("model_family") or row.get("generator")
    label = parse_label(raw_label, ai_label_value=ai_label_value)
    if label is None and raw_model is not None:
        label = "human" if str(raw_model).strip().lower() == "human" else "ai"
    if label is None:
        return

    attack = normalize_attack(row.get("attack"))
    domain = domain_override or normalize_domain(row.get("domain") or row.get("genre") or row.get("subset"), fallback="general", filename_hint=stem)
    dialect = dialect_override or normalize_dialect(row.get("dialect") or row.get("language_profile"), fallback="native")
    rid = str(row.get("id") or f"{source_name}-{stem}-{idx:07d}")

    yield {
        "id": rid,
        "label": label,
        "domain": domain,
        "dialect": dialect,
        "attack": attack,
        "source": source_name,
        "model_family": normalize_model_family(raw_model, label, attack),
        "text": text,
    }


def resolve_input_files(inputs: List[str]) -> List[Path]:
    files: List[Path] = []
    supported = (".jsonl", ".ndjson", ".json", ".csv", ".tsv", ".parquet", ".gz")
    for raw in inputs:
        matches = glob.glob(raw, recursive=True)
        candidates = [Path(m) for m in matches] if matches else [Path(raw)]
        for p in candidates:
            if p.is_dir():
                for child in sorted(p.rglob("*")):
                    if child.is_file() and child.suffix.lower() in supported:
                        files.append(child)
            elif p.is_file():
                files.append(p)
            else:
                raise FileNotFoundError(f"Input path not found: {raw}")
    # Deduplicate paths preserving order
    seen: Set[Path] = set()
    unique: List[Path] = []
    for f in files:
        rf = f.resolve()
        if rf not in seen:
            seen.add(rf)
            unique.append(f)
    return unique


def load_excluded_hashes(paths: List[str]) -> Set[str]:
    hashes: Set[str] = set()
    for p_str in paths:
        p = Path(p_str)
        if not p.is_file():
            raise FileNotFoundError(f"Exclude JSONL file not found: {p_str}")
        with _open_text_maybe_gz(p) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                obj = json.loads(line)
                txt = obj.get("text")
                if isinstance(txt, str) and txt.strip():
                    hashes.add(normalize_text_hash(txt))
    return hashes


def stratified_sample(records: List[Dict[str, str]], max_samples: int, seed: int) -> List[Dict[str, str]]:
    if max_samples <= 0 or len(records) <= max_samples:
        return records
    rng = random.Random(seed)
    buckets: Dict[Tuple[str, str, str], List[Dict[str, str]]] = defaultdict(list)
    for r in records:
        buckets[(r["label"], r["domain"], r["attack"])].append(r)

    for b in buckets.values():
        rng.shuffle(b)

    total = len(records)
    selected: List[Dict[str, str]] = []
    remainders: List[Dict[str, str]] = []

    for key in sorted(buckets.keys()):
        bucket = buckets[key]
        quota = max(1, int(round((len(bucket) / total) * max_samples))) if max_samples >= len(buckets) else 0
        selected.extend(bucket[:quota])
        remainders.extend(bucket[quota:])

    if len(selected) > max_samples:
        rng.shuffle(selected)
        selected = selected[:max_samples]
    elif len(selected) < max_samples and remainders:
        rng.shuffle(remainders)
        selected.extend(remainders[: max_samples - len(selected)])

    rng.shuffle(selected)
    return selected


def balance_human_ai(records: List[Dict[str, str]], seed: int) -> List[Dict[str, str]]:
    humans = [r for r in records if r["label"] == "human"]
    ais = [r for r in records if r["label"] == "ai"]
    n = min(len(humans), len(ais))
    if n == 0:
        return records
    rng = random.Random(seed)
    rng.shuffle(humans)
    rng.shuffle(ais)
    combined = humans[:n] + ais[:n]
    rng.shuffle(combined)
    return combined


def build_summary(records: List[Dict[str, str]], stats: Dict[str, int]) -> Dict[str, Any]:
    word_counts = [count_words(r["text"]) for r in records]
    return {
        "total_written": len(records),
        "skipped": stats,
        "labels": dict(Counter(r["label"] for r in records)),
        "domains": dict(Counter(r["domain"] for r in records)),
        "dialects": dict(Counter(r["dialect"] for r in records)),
        "attacks": dict(Counter(r["attack"] for r in records)),
        "sources": dict(Counter(r["source"] for r in records)),
        "model_families": dict(Counter(r["model_family"] for r in records)),
        "words": {
            "min": min(word_counts) if word_counts else 0,
            "max": max(word_counts) if word_counts else 0,
            "avg": round(sum(word_counts) / len(word_counts), 2) if word_counts else 0.0,
        },
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Normalize RAID, HC3, MGT-Bench, or HuggingFace splits into the AI Ink JSONL evaluation schema."
    )
    parser.add_argument(
        "--dataset",
        choices=["auto", "raid", "hc3", "mgt-bench", "hf"],
        default="auto",
        help="Input benchmark schema (default: auto-detect per file).",
    )
    parser.add_argument(
        "--input",
        nargs="+",
        required=True,
        help="Input file(s), glob(s), or directory (.jsonl, .json, .csv, .tsv, .parquet, .gz).",
    )
    parser.add_argument(
        "--output",
        required=True,
        help="Destination normalized JSONL path (e.g. data/public-raid-eval.jsonl).",
    )
    parser.add_argument("--source-name", default=None, help="Override the output `source` field.")
    parser.add_argument("--text-col", default=None, help="Explicit text column name (for `--dataset hf`).")
    parser.add_argument("--label-col", default=None, help="Explicit label column name (for `--dataset hf`).")
    parser.add_argument("--ai-label-value", default=None, help="Value representing AI in `--label-col` (for `--dataset hf`).")
    parser.add_argument("--domain-override", choices=sorted(VALID_DOMAINS), default=None, help="Force output domain.")
    parser.add_argument("--dialect-override", choices=sorted(VALID_DIALECTS), default=None, help="Force output dialect.")
    parser.add_argument("--min-words", type=int, default=50, help="Drop samples with fewer whitespace words (default: 50).")
    parser.add_argument("--max-words", type=int, default=0, help="Drop samples exceeding this word count (0 = no cap).")
    parser.add_argument("--min-chars", type=int, default=200, help="Drop samples shorter than this char count (default: 200, matching AI Ink).")
    parser.add_argument("--english-only", action="store_true", help="Skip known non-English sub-corpora (e.g. RAID czech/german, HC3 baike).")
    parser.add_argument("--no-dedupe", action="store_true", help="Disable SHA-256 normalized text deduplication.")
    parser.add_argument(
        "--exclude-jsonl",
        nargs="*",
        default=[],
        help="Anti-leakage: exclude any text matching normalized SHA-256 hashes in these JSONL files.",
    )
    parser.add_argument("--balance", action="store_true", help="Downsample human and AI slices to an equal 50/50 split.")
    parser.add_argument("--max-samples", type=int, default=0, help="Stratified cap on total output records (0 = keep all).")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed for balancing/sampling.")
    parser.add_argument("--summary-json", default=None, help="Optional path to write JSON summary statistics.")
    parser.add_argument("--dry-run", action="store_true", help="Validate and report counts without writing the output JSONL.")

    args = parser.parse_args(argv)

    input_files = resolve_input_files(args.input)
    if not input_files:
        print("Error: no matching input files found.", file=sys.stderr)
        return 1

    excluded_hashes = load_excluded_hashes(args.exclude_jsonl) if args.exclude_jsonl else set()
    seen_hashes: Set[str] = set()
    seen_ids: Set[str] = set()
    records: List[Dict[str, str]] = []
    skipped = Counter()

    for path in input_files:
        stem = path.name.split(".")[0].lower()
        payload_iter = iter_raw_payloads(path)
        buffered: List[Tuple[str, Any]] = []
        if args.dataset == "auto":
            for _ in range(3):
                try:
                    buffered.append(next(payload_iter))
                except StopIteration:
                    break
            kind_detected = detect_dataset_kind(buffered, path)
        else:
            kind_detected = args.dataset

        source_name = args.source_name or kind_detected

        def chained() -> Iterator[Tuple[str, Any]]:
            for b in buffered:
                yield b
            for rest in payload_iter:
                yield rest

        for row_idx, (payload_kind, payload) in enumerate(chained()):
            if kind_detected == "raid":
                emitted = convert_raid_row(
                    payload, row_idx, stem, args.english_only, args.domain_override, args.dialect_override, source_name
                )
            elif kind_detected == "hc3":
                emitted = convert_hc3_row(
                    payload, row_idx, stem, args.english_only, args.domain_override, args.dialect_override, source_name
                )
            elif kind_detected == "mgt-bench":
                emitted = convert_mgt_payload(
                    payload_kind, payload, row_idx, stem, args.domain_override, args.dialect_override, source_name
                )
            else:
                emitted = convert_hf_row(
                    payload,
                    row_idx,
                    stem,
                    args.text_col,
                    args.label_col,
                    args.ai_label_value,
                    args.domain_override,
                    args.dialect_override,
                    source_name,
                )

            for rec in emitted:
                text = rec["text"]
                if len(text) < args.min_chars:
                    skipped["too_short_chars"] += 1
                    continue
                wc = count_words(text)
                if wc < args.min_words:
                    skipped["too_short_words"] += 1
                    continue
                if args.max_words > 0 and wc > args.max_words:
                    skipped["too_long_words"] += 1
                    continue

                h = normalize_text_hash(text)
                if h in excluded_hashes:
                    skipped["excluded_leakage"] += 1
                    continue
                if not args.no_dedupe:
                    if h in seen_hashes:
                        skipped["duplicate_text"] += 1
                        continue
                    seen_hashes.add(h)

                rid = rec["id"]
                if rid in seen_ids:
                    rid = f"{rid}-{len(records)}"
                    rec["id"] = rid
                seen_ids.add(rid)
                records.append(rec)

    if args.balance:
        records = balance_human_ai(records, seed=args.seed)
    if args.max_samples > 0:
        records = stratified_sample(records, max_samples=args.max_samples, seed=args.seed)

    summary = build_summary(records, dict(skipped))

    if not args.dry_run:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with open(out_path, "w", encoding="utf-8", newline="\n") as f:
            for rec in records:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    if args.summary_json:
        sp = Path(args.summary_json)
        sp.parent.mkdir(parents=True, exist_ok=True)
        with open(sp, "w", encoding="utf-8", newline="\n") as f:
            json.dump(summary, f, indent=2, ensure_ascii=False)

    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
