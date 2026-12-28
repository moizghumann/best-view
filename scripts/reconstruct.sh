#!/bin/sh
# Reconstructs the tower from the drone photos with OpenDroneMap, in Docker: a point cloud of
# everything the photos show, and a textured 3D model of 15 m around the tower. Wants 16 GB of
# memory or more. Reads data/tower/images and public/tower/poses.json (npm run poses), and writes
# data/odm/<project>.
#   scripts/reconstruct.sh tower   216 photos, coarser. An hour or two.
#   scripts/reconstruct.sh full    all 336 photos, finer. Most of a night.
# More arguments go to OpenDroneMap, for example --rerun-from odm_filterpoints.
set -eu
cd "$(dirname "$0")/.."
project=${1:-tower}
[ $# -gt 0 ] && shift
photos=data/tower/images
work=data/odm/$project/images

case $project in
  tower)
    # Every photo of the vertical passes, and every second one of the three orbits.
    numbers="$(seq 407 502) $(seq 850 2 929) $(seq 27 2 106) $(seq 187 2 266)"
    set -- --pc-quality medium "$@" ;;
  full)
    numbers="$(seq 407 502) $(seq 850 929) $(seq 27 106) $(seq 187 266)"
    set -- --pc-quality high --mesh-size 900000 --mesh-octree-depth 12 "$@" ;;
  *) echo "the project is tower or full, not $project" >&2; exit 1 ;;
esac

mkdir -p "$work"
for n in $numbers; do
  name=$(printf 'DJI_%04d.JPG' "$n")
  [ -e "$work/$name" ] || cp "$photos/$name" "$work/"
done

# The boundary only limits the model. Without it most of its detail goes to the streets around.
node scripts/tower-boundary.ts 15 > data/odm/boundary.geojson

docker rm -f "best-view-odm-$project" >/dev/null 2>&1 || true
docker run --name "best-view-odm-$project" -v "$PWD/data/odm":/datasets opendronemap/odm \
  --project-path /datasets "$project" \
  --gltf --use-3dmesh --skip-orthophoto --skip-report --feature-quality high \
  --boundary /datasets/boundary.geojson "$@"

scripts/surroundings.sh "$project"
scripts/flatten.sh "$project"
