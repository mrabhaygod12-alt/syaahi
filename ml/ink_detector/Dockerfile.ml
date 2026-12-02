# Production Dockerfile for Syaahi AI Ink ML Detection Microservice
# Build lightweight CPU image:
#   docker build -f ml/ink_detector/Dockerfile.ml -t syaahi-ink-ml:cpu .
# Build full neural GPU/CPU image:
#   docker build -f ml/ink_detector/Dockerfile.ml --build-arg INSTALL_NEURAL=true -t syaahi-ink-ml:neural .

ARG BASE_IMAGE=python:3.12-slim
FROM ${BASE_IMAGE}

ARG INSTALL_NEURAL=false

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/app \
    HOST=0.0.0.0 \
    PORT=8001

WORKDIR /app

COPY ml/ink_detector/requirements.txt /tmp/requirements.txt
COPY ml/ink_detector/requirements-neural.txt /tmp/requirements-neural.txt

RUN python -m pip install --upgrade pip \
    && if [ "$INSTALL_NEURAL" = "true" ]; then \
         pip install -r /tmp/requirements-neural.txt; \
       else \
         pip install -r /tmp/requirements.txt; \
       fi \
    && rm -f /tmp/requirements.txt /tmp/requirements-neural.txt

COPY ml /app/ml

RUN useradd --create-home --shell /bin/bash appuser \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:' + __import__('os').environ.get('PORT', '8001') + '/v1/health', timeout=3)"

CMD ["python", "-m", "ml.ink_detector.app", "--host", "0.0.0.0", "--port", "8001"]
