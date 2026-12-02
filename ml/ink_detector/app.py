"""FastAPI HTTP server + pure-Python stdlib HTTP fallback for AI Ink ML detection service."""

from __future__ import annotations

import argparse
import json
import os
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlparse

from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator

from .calibration import (
    TemperatureScaler,
    summarize_calibration_comparison,
)
from .detectors import (
    HAS_FASTAPI,
    HAS_UVICORN,
    InkDetectorEnsemble,
    SERVICE_VERSION,
)

MAX_HTTP_BODY_BYTES = 5 * 1024 * 1024  # 5 MiB guard


# ---------------------------------------------------------------------------
# Pydantic v2 Request Schemas (shared between FastAPI and stdlib HTTP fallback)
# ---------------------------------------------------------------------------


class DetectOptions(BaseModel):
    compute_attributions: bool = True
    max_sentences: int = Field(default=200, ge=1, le=2000)
    detectors: list[str] | None = None
    enable_neural: bool = True


class DetectRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=250_000)
    dialect: str = Field(default="auto", max_length=64)
    options: DetectOptions = Field(default_factory=DetectOptions)

    @field_validator("text")
    @classmethod
    def _non_whitespace_text(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("text must contain non-whitespace characters.")
        return v


class BatchItem(BaseModel):
    id: str | None = Field(default=None, max_length=128)
    text: str = Field(..., min_length=1, max_length=250_000)
    dialect: str = Field(default="auto", max_length=64)
    options: DetectOptions = Field(default_factory=DetectOptions)

    @field_validator("text")
    @classmethod
    def _non_whitespace_text(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("item.text must contain non-whitespace characters.")
        return v


class BatchDetectRequest(BaseModel):
    items: list[BatchItem] = Field(..., min_length=1, max_length=100)
    options: DetectOptions | None = None


class CalibrateRequest(BaseModel):
    labels: list[int] = Field(..., min_length=2)
    scores: list[float] | None = None
    logits: list[float] | None = None
    dialects: list[str] | None = None
    method: str = Field(default="temperature")
    n_bins: int = Field(default=10, ge=2, le=50)
    target_fpr: float = Field(default=0.01, ge=0.0, le=1.0)
    threshold: float = Field(default=0.5, gt=0.0, lt=1.0)
    apply_to_service: bool = False

    @model_validator(mode="after")
    def _check_scores_or_logits(self) -> "CalibrateRequest":
        if (self.scores is None) == (self.logits is None):
            raise ValueError("Provide exactly one of 'scores' (probabilities in [0,1]) or 'logits'.")
        values = self.logits if self.logits is not None else self.scores
        assert values is not None
        if len(values) != len(self.labels):
            raise ValueError("Length of scores/logits must match labels.")
        if self.dialects is not None and len(self.dialects) != len(self.labels):
            raise ValueError("Length of dialects must match labels.")
        if self.scores is not None and any(s < 0.0 or s > 1.0 for s in self.scores):
            raise ValueError("All probabilities in 'scores' must be within [0.0, 1.0].")
        return self


# ---------------------------------------------------------------------------
# Framework-agnostic Service Core
# ---------------------------------------------------------------------------


class InkServiceCore:
    """Thread-safe ML detection & calibration handler core."""

    def __init__(self, ensemble: InkDetectorEnsemble | None = None) -> None:
        self.ensemble = ensemble or InkDetectorEnsemble()

    def health(self) -> dict[str, Any]:
        snap = self.ensemble.health_snapshot()
        snap["http_framework"] = "fastapi" if HAS_FASTAPI else "stdlib-http-fallback"
        return snap

    def detect(self, req: DetectRequest) -> dict[str, Any]:
        return self.ensemble.detect(
            req.text,
            dialect=req.dialect,
            options=req.options.model_dump(),
        )

    def detect_batch(self, req: BatchDetectRequest) -> dict[str, Any]:
        results: list[dict[str, Any]] = []
        band_counts: dict[str, int] = {
            "human-likely": 0,
            "uncertain": 0,
            "ai-likely": 0,
            "insufficient": 0,
        }
        scores: list[float] = []
        for idx, item in enumerate(req.items):
            merged_opts = (
                req.options.model_dump()
                if req.options is not None
                else item.options.model_dump()
            )
            res = self.ensemble.detect(item.text, dialect=item.dialect, options=merged_opts)
            res["id"] = item.id or f"item-{idx + 1}"
            results.append(res)
            band_counts[res["band"]] = band_counts.get(res["band"], 0) + 1
            scores.append(float(res["score"]))

        return {
            "version": SERVICE_VERSION,
            "count": len(results),
            "summary": {
                "mean_score": round(sum(scores) / len(scores), 2) if scores else 0.0,
                "max_score": round(max(scores), 2) if scores else 0.0,
                "min_score": round(min(scores), 2) if scores else 0.0,
                "band_counts": band_counts,
            },
            "results": results,
        }

    def calibrate(self, req: CalibrateRequest) -> dict[str, Any]:
        is_logits = req.logits is not None
        vals = req.logits if is_logits else req.scores
        assert vals is not None
        report = summarize_calibration_comparison(
            req.labels,
            vals,
            is_logits=is_logits,
            method=req.method,
            dialects=req.dialects,
            n_bins=req.n_bins,
            target_fpr=req.target_fpr,
            threshold=req.threshold,
        )
        if req.apply_to_service and "temperature" in report["scalers"]:
            self.ensemble.temperature_scaler = TemperatureScaler.from_dict(
                report["scalers"]["temperature"]
            )
            report["applied_to_service"] = True
        else:
            report["applied_to_service"] = False
        return report


# ---------------------------------------------------------------------------
# FastAPI App Factory (when fastapi is installed)
# ---------------------------------------------------------------------------


def create_fastapi_app(service: InkServiceCore | None = None) -> Any:
    """Build FastAPI application when fastapi is available."""
    if not HAS_FASTAPI:
        raise RuntimeError("fastapi is not installed in this environment.")
    from fastapi import FastAPI, HTTPException  # type: ignore

    svc = service or InkServiceCore()
    api = FastAPI(
        title="Syaahi AI Ink ML Detection Service",
        version=SERVICE_VERSION,
        description="Zero-shot neural + calibrated statistical AI text detection and evaluation microservice.",
    )

    @api.get("/v1/health")
    def get_health() -> dict[str, Any]:
        return svc.health()

    @api.post("/v1/detect")
    def post_detect(payload: DetectRequest) -> dict[str, Any]:
        try:
            return svc.detect(payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @api.post("/v1/detect/batch")
    def post_detect_batch(payload: BatchDetectRequest) -> dict[str, Any]:
        try:
            return svc.detect_batch(payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @api.post("/v1/calibrate")
    def post_calibrate(payload: CalibrateRequest) -> dict[str, Any]:
        try:
            return svc.calibrate(payload)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    return api


# ---------------------------------------------------------------------------
# Pure-Python stdlib HTTP Server Fallback (zero fastapi/uvicorn required)
# ---------------------------------------------------------------------------


def create_stdlib_server(
    host: str = "127.0.0.1",
    port: int = 8001,
    service: InkServiceCore | None = None,
) -> ThreadingHTTPServer:
    """Create a multi-threaded stdlib HTTP server mirroring the FastAPI endpoints."""
    svc = service or InkServiceCore()

    class InkRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            if os.environ.get("INK_ML_ACCESS_LOG", "0") == "1":
                super().log_message(format, *args)

        def _send_json(self, status: int, payload: Any) -> None:
            body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Ink-Service-Version", SERVICE_VERSION)
            self.end_headers()
            self.wfile.write(body)

        def _read_json_body(self) -> tuple[Any | None, tuple[int, dict[str, Any]] | None]:
            raw_len = self.headers.get("Content-Length")
            if raw_len is None:
                return None, (HTTPStatus.BAD_REQUEST, {"detail": "Missing Content-Length header."})
            try:
                length = int(raw_len)
            except ValueError:
                return None, (HTTPStatus.BAD_REQUEST, {"detail": "Invalid Content-Length header."})
            if length < 0 or length > MAX_HTTP_BODY_BYTES:
                return None, (
                    HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                    {"detail": f"Request body exceeds {MAX_HTTP_BODY_BYTES} byte limit."},
                )
            raw = self.rfile.read(length)
            try:
                return json.loads(raw.decode("utf-8")), None
            except Exception as exc:
                return None, (HTTPStatus.BAD_REQUEST, {"detail": f"Invalid JSON body: {exc}"})

        def do_GET(self) -> None:  # noqa: N802
            path = urlparse(self.path).path.rstrip("/") or "/"
            if path in {"/v1/health", "/health"}:
                self._send_json(HTTPStatus.OK, svc.health())
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"detail": f"Route not found: {path}"})

        def do_POST(self) -> None:  # noqa: N802
            path = urlparse(self.path).path.rstrip("/") or "/"
            routes = {
                "/v1/detect": (DetectRequest, svc.detect),
                "/v1/detect/batch": (BatchDetectRequest, svc.detect_batch),
                "/v1/calibrate": (CalibrateRequest, svc.calibrate),
            }
            if path not in routes:
                self._send_json(HTTPStatus.NOT_FOUND, {"detail": f"Route not found: {path}"})
                return

            raw_json, err = self._read_json_body()
            if err is not None:
                self._send_json(err[0], err[1])
                return

            schema_cls, handler_fn = routes[path]
            try:
                model = schema_cls.model_validate(raw_json)
            except ValidationError as exc:
                self._send_json(
                    HTTPStatus.UNPROCESSABLE_ENTITY,
                    {"detail": json.loads(exc.json(include_url=False))},
                )
                return

            try:
                result = handler_fn(model)
            except ValueError as exc:
                self._send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"detail": str(exc)})
                return
            except Exception as exc:  # pragma: no cover
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"detail": str(exc)})
                return

            self._send_json(HTTPStatus.OK, result)

    return ThreadingHTTPServer((host, port), InkRequestHandler)


# Lazy singleton for ASGI servers (`uvicorn ml.ink_detector.app:app`) when FastAPI is installed
app = create_fastapi_app() if HAS_FASTAPI else None


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Run Syaahi AI Ink ML detection HTTP service.")
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8001")))
    parser.add_argument(
        "--force-stdlib",
        action="store_true",
        help="Force pure-Python ThreadingHTTPServer fallback even if uvicorn/fastapi are installed.",
    )
    args = parser.parse_args(argv)

    if HAS_FASTAPI and HAS_UVICORN and not args.force_stdlib:
        import uvicorn  # type: ignore

        uvicorn.run(create_fastapi_app(), host=args.host, port=args.port)
        return

    server = create_stdlib_server(host=args.host, port=args.port)
    print(f"[ink-detector] Serving stdlib HTTP fallback on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
