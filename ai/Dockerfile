# SAARVYN AI engine (SIE). Full Debian base: already has libgomp (LightGBM), so no apt step is needed.
FROM python:3.11-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MODELS_DIR=/app/models UV_PROJECT_ENVIRONMENT=/opt/venv PATH=/opt/venv/bin:$PATH
WORKDIR /app
RUN pip install --no-cache-dir uv==0.8.17
COPY ai/pyproject.toml ai/uv.lock ./
# Exact versions from the lockfile, dependencies first so code changes rebuild fast.
RUN uv sync --frozen --no-dev --no-install-project
COPY ai/sie ./sie
RUN uv sync --frozen --no-dev
EXPOSE 8000
# One worker: trained models are loaded in memory by the process that trains them.
CMD ["uvicorn", "sie.api.app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
