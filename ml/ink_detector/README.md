# Syaahi AI Ink — ML Detection & Calibration Microservice (`ml/ink_detector`)

Standalone Python service providing multi-tier AI authorship detection, token/sentence attributions, post-hoc probability calibration, and dialect-fairness auditing.

## Architecture & Graceful Fallback

The service automatically probes installed libraries at runtime (`get_runtime_capabilities()`):

1. **Neural Ensemble Mode** (when `torch` + `transformers` + model checkpoints are present and `INK_DISABLE_NEURAL` is unset):
   - **`BinocularsDetector`** (`cross-perplexity-binoculars`): Zero-shot detection using two causal LMs (`INK_BINOCULARS_OBSERVER` / `INK_BINOCULARS_PERFORMER`) computing `log_ppl(observer) / log_xppl(observer, performer)` and per-token cross-perplexity residuals.
   - **`FastDetectGPTDetector`** (`probability-curvature`): Zero-shot conditional probability curvature measuring sampling discrepancy over token logits (also supports direct external `logprobs` via `score_from_logprobs()`).
   - **`NeuralSequenceClassifier`** (`neural-classifier`): Fine-tuned RoBERTa / DeBERTa-v3 (`INK_CLASSIFIER_MODEL`) sliding-window sequence classification with Input×Gradient and leave-one-token-out perturbation saliency heatmaps.
2. **Calibrated Statistical Fallback** (100% Python 3.12–3.14 CPU, zero GPU/PyTorch required):
   - **`StatisticalCalibrationFallback`** (`stylometry-statistical`): Dual-head `scikit-learn` out-of-fold stacked logistic ensemble combining:
     - Character n-gram TF-IDF (`char_wb` 3–5 grams)
     - Function-word stylometry (~75 function words, formulaic transition density, sentence burstiness CV/IQR, paragraph CV, root-TTR, hapax ratio, punctuation profile)
     - `zlib` compression ratio, word-order shuffle compression delta, and chunk-wise compression CV
     - Sliding-window and sentence-level Shannon entropy variance + bigram/trigram repetition
   - Trained out of the box with stratified cross-validated sigmoid calibration (`CalibratedClassifierCV`) + post-hoc `TemperatureScaler` on a balanced multi-dialect bootstrap corpus (`bootstrap_corpus.py`), and reloadable via `joblib`.

## Files

- `detectors.py` — `BinocularsDetector`, `FastDetectGPTDetector`, `NeuralSequenceClassifier`, `StatisticalCalibrationFallback`, `InkDetectorEnsemble`, dialect detection, and adversarial Unicode integrity audit.
- `calibration.py` — `TemperatureScaler`, `PlattScaler`, `compute_ece` (10-bin reliability diagram), `compute_auroc`, `compute_f1_metrics`, `compute_tpr_at_fpr` (TPR @ 1% FPR), and `evaluate_dialect_fairness` (`esl`, `hinglish`, `academic`, `casual`).
- `app.py` — FastAPI server + pure-Python `ThreadingHTTPServer` fallback (runs identically when `fastapi`/`uvicorn` are absent).
- `bootstrap_corpus.py` — Balanced multi-dialect human/AI anchor samples for instant zero-config startup.
- `test_ml_service.py` — Unit and integration pytest suite.
- `requirements.txt` / `requirements-neural.txt` / `Dockerfile.ml` — CPU vs full neural packaging.

## HTTP API Endpoints

### `GET /v1/health`
Reports active backend (`neural-ensemble` vs `statistical-fallback`), per-detector availability/versions, compute device (`cuda`, `mps`, `cpu`), active temperature scaler state, and installed packages.

### `POST /v1/detect`
Request body:
```json
{
  "text": "Passage to analyze...",
  "dialect": "auto",
  "options": {
    "compute_attributions": true,
    "max_sentences": 200,
    "enable_neural": true
  }
}
```
Returns calibrated `score` (`0..100`), `probability` (`0..1`), `confidence_interval` (`[low, high]`), `band` (`human-likely | uncertain | ai-likely | insufficient`), `dialect_detected`, `detector_tier`, `calibration`, `signals`, `sentences` (each with `token_spans`), `tokens`, `attack_audit`, and `latency_ms`.

### `POST /v1/detect/batch`
Accepts `{ "items": [{ "id": "doc-1", "text": "...", "dialect": "auto" }] }` and returns per-item results plus batch band counts and score summary.

### `POST /v1/calibrate`
Fits and evaluates `temperature`, `platt`, or `both` calibration on validation `labels` + `logits` (or `scores`), optionally with `dialects` subgroup parity breakdown (`esl`, `hinglish`, `academic`, `casual`) and optional `apply_to_service: true`.

## Running Locally

### Lightweight CPU / Stdlib Fallback (already ready on Python 3.14)
```bash
python -m ml.ink_detector.app --host 127.0.0.1 --port 8001
```

### Full FastAPI + Uvicorn (or Neural Stack)
```bash
pip install -r ml/ink_detector/requirements.txt
# Or for neural detectors:
# pip install -r ml/ink_detector/requirements-neural.txt
uvicorn ml.ink_detector.app:app --host 0.0.0.0 --port 8001
```

### Docker
```bash
# Lightweight CPU image
docker build -f ml/ink_detector/Dockerfile.ml -t syaahi-ink-ml:cpu .
docker run --rm -p 8001:8001 syaahi-ink-ml:cpu

# Full neural image
docker build -f ml/ink_detector/Dockerfile.ml --build-arg INSTALL_NEURAL=true -t syaahi-ink-ml:neural .
```

## Running Tests

```bash
pytest ml/ink_detector/test_ml_service.py -v
```
