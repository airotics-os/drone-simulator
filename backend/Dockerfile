FROM python:3.11-slim-bookworm

# Runtime system libs for rasterio / pyproj / GDAL wheels on Debian slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      libexpat1 \
      libsqlite3-0 \
      libtiff6 \
      libjpeg62-turbo \
      libwebp7 \
      libssl3 \
      zlib1g \
      curl \
    && rm -rf /var/lib/apt/lists/*

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . ./

# Run as an unprivileged user.
# The service only reads /app (verified: DSM reads + reprojection work as
# this user). HOME=/tmp gives PROJ/GDAL a writable dir if they need one.
RUN useradd --system --uid 10001 --no-create-home app
USER app
ENV HOME=/tmp

EXPOSE 8000
CMD ["sh", "-c", "uvicorn src.api:app --host 0.0.0.0 --port ${PORT:-8000}"]
