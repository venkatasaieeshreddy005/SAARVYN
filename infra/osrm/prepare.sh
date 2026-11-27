#!/usr/bin/env bash
# Prepares OSRM data for Telangana + Karnataka (Southern zone extract from Geofabrik, then clipped by OSRM).
# First run only. Needs ~6 GB disk and ~20 minutes. Until this has run, SIE uses the haversine fallback.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p data
URL="https://download.geofabrik.de/asia/india/southern-zone-latest.osm.pbf"
if [ ! -f data/south.osm.pbf ]; then
  echo "Downloading $URL"
  curl -fL "$URL" -o data/south.osm.pbf
fi
IMG=osrm/osrm-backend
docker run --rm -t -v "$PWD/data:/data" $IMG osrm-extract -p /opt/car.lua /data/south.osm.pbf
docker run --rm -t -v "$PWD/data:/data" $IMG osrm-partition /data/south.osrm
docker run --rm -t -v "$PWD/data:/data" $IMG osrm-customize /data/south.osrm
echo "OSRM ready. Start it with: docker compose -f infra/docker-compose.yml --profile osrm up -d osrm"
