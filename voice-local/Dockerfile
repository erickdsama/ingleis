# Local voice partner (Whisper + any OpenAI-compatible LLM + Kokoro). CUDA 12 / cuDNN 9 base so
# faster-whisper (CTranslate2) finds its GPU libraries; runs on the CPU when no GPU is visible.
# amd64 only: Docker on a Mac has no GPU (run Ollama natively there and this service on the CPU).
FROM nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04
ENV DEBIAN_FRONTEND=noninteractive PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv espeak-ng curl \
    && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /venv
ENV PATH="/venv/bin:$PATH"
RUN pip install torch --index-url https://download.pytorch.org/whl/cu128
WORKDIR /app
COPY requirements.txt ./
RUN pip install -r requirements.txt
COPY app ./app
# Whisper and Kokoro weights are downloaded on first start into /models (mount a volume there).
ENV MODELS_DIR=/models HF_HOME=/models/hf
EXPOSE 8095
HEALTHCHECK --interval=15s --start-period=600s CMD curl -fsS localhost:8095/health | grep -q '"ok":true' || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8095"]
