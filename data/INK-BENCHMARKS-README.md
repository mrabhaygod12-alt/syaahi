# AI Ink Evaluation Corpus & Public Benchmark Guide

This directory houses AI Ink's held-out evaluation and fairness/robustness stress-test corpus ([`ink-eval-corpus.jsonl`](ink-eval-corpus.jsonl)) alongside the normalization importer ([`../scripts/prepare-public-benchmarks.py`](../scripts/prepare-public-benchmarks.py)) for external public benchmarks (**RAID**, **HC3**, **MGT-Bench**, and HuggingFace splits).

> **Honesty & Provenance Notice**
> `data/ink-eval-corpus.jsonl` is an **in-repo curated 120-sample evaluation suite** (`source` values: `curated-human`, `curated-ai`, `curated-attack`) authored specifically to test AI Ink's calibration, non-native English (ESL) false-positive resistance, Hindi/Hinglish code-switching safety, and adversarial evasion robustness.
> It is **not** a subset of RAID, HC3, or MGT-Bench, and metrics measured on `ink-eval-corpus.jsonl` must never be reported as third-party RAID/HC3/MGT-Bench benchmark scores. Use [`scripts/prepare-public-benchmarks.py`](../scripts/prepare-public-benchmarks.py) on genuine downloaded benchmark files whenever reporting external dataset metrics.

---

## 1. Canonical JSONL Schema

Every line in `data/ink-eval-corpus.jsonl` (and every line emitted by `scripts/prepare-public-benchmarks.py`) is a UTF-8 JSON object with the following 8 fields:

| Field | Type | Allowed Values / Notes |
| --- | --- | --- |
| `id` | `string` | Unique sample identifier (e.g., `hum-native-001`, `raid-...`, `hc3-...`, `mgt-...`). |
| `label` | `string` | `"human"` \| `"ai"` |
| `domain` | `string` | `"academic"` \| `"general"` \| `"technical"` \| `"creative"` |
| `dialect` | `string` | `"native"` \| `"esl"` \| `"hinglish"` |
| `attack` | `string` | `"none"` \| `"paraphrased"` \| `"humanizer"` \| `"homoglyph"` |
| `source` | `string` | `"curated-human"` \| `"curated-ai"` \| `"curated-attack"` \| `"raid"` \| `"hc3"` \| `"mgt-bench"` \| `"hf"` |
| `model_family` | `string` | `"human"`, `"gpt-family"`, `"gemini-family"`, `"claude-family"`, `"llama-family"`, `"paraphrased-llm"`, or normalized family name. |
| `text` | `string` | Full sample text (UTF-8). Curated corpus samples are all 120–350 words and >= 200 characters. |

---

## 2. Curated Corpus Composition (`data/ink-eval-corpus.jsonl`)

Total samples: **120** (**60** `human`, **60** `ai`).
Length bounds verified across both whitespace split (`str.split()`) and AI Ink's TypeScript `wordCount()` (`lib/ink/text.ts`):
- **Word count range:** 120–174 words (mean ~136 words)
- **Character count range:** 724–1,262 characters (every sample exceeds `lib/ink/analyse.ts`'s 200-character minimum)

### Exact Counts by Evaluation Slice

| Slice | Label | Dialect | Attack | Source | Model Family | Count |
| --- | --- | --- | --- | --- | --- | ---: |
| Native English Human | `human` | `native` | `none` | `curated-human` | `human` | **30** |
| Non-native / ESL Academic & Technical Human | `human` | `esl` | `none` | `curated-human` | `human` | **15** |
| Hindi/Hinglish Code-Switched Student Human | `human` | `hinglish` | `none` | `curated-human` | `human` | **15** |
| Unmodified AI (GPT / Gemini / Claude / Llama) | `ai` | `native` | `none` | `curated-ai` | `gpt-family` (10), `gemini-family` (9), `claude-family` (8), `llama-family` (8) | **35** |
| Paraphrased AI Essays | `ai` | `native` | `paraphrased` | `curated-attack` | `paraphrased-llm` | **8** |
| "Humanizer"-Rewritten AI Essays | `ai` | `native` | `humanizer` | `curated-attack` | `paraphrased-llm` | **7** |
| Adversarial Unicode / Homoglyph / Jitter AI | `ai` | `native` | `homoglyph` | `curated-attack` | `gpt-family` (3), `gemini-family` (3), `claude-family` (2), `llama-family` (2) | **10** |
| **Total** | **60 / 60** | — | — | — | — | **120** |

### Domain Breakdown

| Domain | Total Count |
| --- | ---: |
| `academic` | **44** |
| `technical` | **34** |
| `general` | **30** |
| `creative` | **12** |

### Stress-Test Design Details

1. **ESL False-Positive Stress Test (`hum-esl-001` .. `hum-esl-015`):**
   Formal undergraduate and graduate writing by non-native English authors grounded in specific empirical settings (e.g., Sinnar groundwater logs, Surabaya mangroves, Denizli textile effluent, Gazipur garment floor heat loggers, Seoul subway transfers, Nairobi kiosks, Nagpur classrooms, Krakow feeders). Deliberately includes textbook transitional connectors (*moreover*, *furthermore*, *in conclusion*, *it is important to note*) and mild L2 article/preposition patterns that trigger false positives on naive stylometry rules.
   *Measured legacy baseline (`lib/ink/style.ts` footprint):* `human:esl` averages **48.3** vs `ai:native:none` at **47.6** and `human:native` at **22.1**—demonstrating why uncalibrated phrase-counting penalizes ESL writers.
2. **Hinglish & Devanagari+English Bilingual Stress Test (`hum-hinglish-001` .. `hum-hinglish-015`):**
   - **9 Romanized Hinglish** student reflections, lab debugging logs, and seminar notes mixing Hindi syntax/particles naturally with English technical vocabulary.
   - **6 Devanagari + English bilingual** notes mixing UTF-8 Devanagari script (`हिन्दी`) and English terms so Unicode integrity auditors do not misclassify legitimate Indic scripts as homoglyph attacks.
3. **Paraphrase & "Humanizer" Evasion (`ai-para-001` .. `ai-para-015`):**
   - **8 `paraphrased`:** LLM essays rewritten with synonym substitutions and clause inversions that omit cliché trigger phrases.
   - **7 `humanizer`:** LLM essays wrapped with artificial colloquial openers, forced fragment sentences, and faux conversational hooks while preserving low empirical specificity. (*Legacy `lib/ink/style.ts` footprint drops to **22.9** on this slice.*)
4. **Adversarial Unicode / Homoglyph / Punctuation Jitter (`ai-homo-001` .. `ai-homo-010`):**
   - **3 Cyrillic lookalike** injections (`а`, `е`, `о`, `с`, `р`, `і`)
   - **2 Greek & mathematical sans-serif lookalike** injections (`α`, `ο`, `ρ`, `κ`, `U+1D5BE`, `U+1D5C2`)
   - **3 Invisible / zero-width / soft-hyphen** injections (`\u200b`, `\u2060`, `\ufeff`, `\u00ad`)
   - **2 Bidi isolate & whitespace/punctuation jitter** perturbations (`\u2066..\u2069`, `\u202a..\u202c`, `\u2002`, `\u2009`, `\u200a`, mixed quotes/comma spacing)

---

## 3. Converting Public Benchmarks (`scripts/prepare-public-benchmarks.py`)

`scripts/prepare-public-benchmarks.py` runs with **Python 3 standard library only** for `.csv`, `.tsv`, `.json`, `.jsonl`, `.ndjson`, and `.gz` files. Reading `.parquet` files additionally requires `pyarrow` or `pandas` (`pip install pyarrow`).

### A. RAID (Dugan et al., ACL 2024)

Download `train.csv` or `extra.csv` from `liamdugan/raid` on HuggingFace or via the `raid-detect` package (note: blind `test.csv` without `model` labels is automatically skipped rather than guessed):

```bash
python scripts/prepare-public-benchmarks.py \
  --dataset raid \
  --input path/to/raid_train.csv \
  --output data/public-raid-eval.jsonl \
  --english-only \
  --min-words 120 \
  --exclude-jsonl data/ink-eval-corpus.jsonl \
  --balance \
  --max-samples 2000 \
  --summary-json data/public-raid-summary.json
```

### B. HC3 (Human ChatGPT Comparison Corpus — Guo et al., 2023)

Download `all.jsonl` or domain JSONL splits (`wiki_csai.jsonl`, `reddit_eli5.jsonl`, `medicine.jsonl`, `finance.jsonl`, `open_qa.jsonl`) from `Hello-SimpleAI/HC3`:

```bash
python scripts/prepare-public-benchmarks.py \
  --dataset hc3 \
  --input path/to/hc3/all.jsonl \
  --output data/public-hc3-eval.jsonl \
  --english-only \
  --min-words 80 \
  --exclude-jsonl data/ink-eval-corpus.jsonl \
  --balance \
  --max-samples 2000
```

### C. MGT-Bench (He et al., CCS 2024)

Convert either parallel dict-of-lists files (`Essay_LLMs.json`, `WP_LLMs.json`, `Reuters_LLMs.json`) or row-oriented JSON/JSONL splits:

```bash
python scripts/prepare-public-benchmarks.py \
  --dataset mgt-bench \
  --input path/to/mgt-bench/Essay_LLMs.json path/to/mgt-bench/WP_LLMs.json \
  --output data/public-mgt-eval.jsonl \
  --min-words 100 \
  --exclude-jsonl data/ink-eval-corpus.jsonl \
  --balance
```

### D. Generic HuggingFace Splits (CSV / JSONL / Parquet / `.gz`)

Auto-detects common column names (`text`/`generation`/`content` and `label`/`is_ai`/`generated`), or accepts explicit column flags:

```bash
python scripts/prepare-public-benchmarks.py \
  --dataset hf \
  --input path/to/hf_split.parquet \
  --output data/public-hf-eval.jsonl \
  --text-col document \
  --label-col generated \
  --ai-label-value true \
  --domain-override academic \
  --exclude-jsonl data/ink-eval-corpus.jsonl
```

---

## 4. Anti-Leakage & Evaluation Honesty Standards

1. **Strict Train/Test Separation:** Never train, tune TF-IDF vocabularies, or fit Platt/temperature calibration parameters on `data/ink-eval-corpus.jsonl` when reporting evaluation numbers on it. Always fit calibration parameters on an independent validation split (or report strictly out-of-fold k-fold cross-validation results and label them explicitly as cross-validated).
2. **Deduplication & Overlap Exclusion:** `prepare-public-benchmarks.py` hashes whitespace-collapsed lowercased texts (`SHA-256`) and drops duplicates by default. Always pass `--exclude-jsonl` pointing to any training files when preparing held-out test sets so zero prompts or passages overlap.
3. **Operating-Point & Subgroup Reporting:** Never report headline balanced accuracy alone. Report:
   - **AUROC**
   - **ECE** (Expected Calibration Error, 10 bins)
   - **TPR @ 1% FPR** and **TPR @ 5% FPR**
   - **FPR by dialect** (`native`, `esl`, `hinglish`) — an ESL or Hinglish false-positive spike is a primary fairness defect
   - **Recall by attack** (`none`, `paraphrased`, `humanizer`, `homoglyph`) and **by `model_family`**
4. **No Blind-Label Guessing:** Unlabeled blind test splits (e.g., RAID `test.csv`) must be skipped (`--dataset raid` drops rows with empty/null `model`) rather than assigned heuristic labels.
5. **No Synthetic Fabrication of External Results:** Benchmark snapshots rendered in the UI or docs must record the exact dataset filename, sample count, date, and detector tier (`statistical-stylometry`, `ensemble-statistical-llm`, or `ensemble-neural-calibrated`) directly from an actual benchmark run.
