# SAARVYN AI engine (SIE) for a free Hugging Face Docker Space (guide 07).
# Upload this file, README.md, and from apps/ai: pyproject.toml, uv.lock and the sie folder.
FROM python:3.11-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MODELS_DIR=/app/models UV_PROJECT_ENVIRONMENT=/opt/venv PATH=/opt/venv/bin:$PATH
WORKDIR /app
RUN pip install --no-cache-dir uv==0.8.17
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY sie ./sie
# Spaces run as user 1000, which must be able to write downloaded models.
RUN uv sync --frozen --no-dev && mkdir -p /app/models /app/data && chown -R 1000:1000 /app /opt/venv
USER 1000
EXPOSE 8000
CMD ["uvicorn", "sie.api.app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
