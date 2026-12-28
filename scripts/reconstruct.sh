#!/bin/sh
# Reconstructs the tower from the drone photos with OpenDroneMap, in Docker. Takes hours and
# wants 16 GB of memory or more. Reads data/tower/images and public/tower/poses.json (npm run
# poses), and writes data/odm/tower. Extra arguments go to OpenDroneMap, for example:
#   scripts/reconstruct.sh --rerun-from odm_filterpoints
set -eu
cd "$(dirname "$0")/.."
photos=data/tower/images
work=data/odm/tower/images
mkdir -p "$work"

# Every photo of the vertical passes, and every second one of the three orbits.
for n in $(seq 407 502) $(seq 850 2 929) $(seq 27 2 106) $(seq 187 2 266); do
  name=$(printf 'DJI_%04d.JPG' "$n")
  [ -e "$work/$name" ] || cp "$photos/$name" "$work/"
done

# Keep 30 m around the tower. Otherwise most of the model's detail goes to the streets behind it.
node scripts/tower-boundary.ts 30 > data/odm/boundary.geojson

docker rm -f best-view-odm >/dev/null 2>&1 || true
docker run --name best-view-odm -v "$PWD/data/odm":/datasets opendronemap/odm \
  --project-path /datasets tower \
  --gltf --pc-las --use-3dmesh --skip-orthophoto \
  --feature-quality high --pc-quality medium \
  --boundary /datasets/boundary.geojson "$@"
