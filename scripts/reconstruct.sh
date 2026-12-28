#!/bin/sh
# Reconstructs the tower from the drone photos with OpenDroneMap, in Docker. Takes hours and
# wants 16 GB of memory or more. Reads data/tower/images, and writes data/odm/<project>.
#   scripts/reconstruct.sh tower   216 photos: point cloud, and a textured model of 30 m around
#                                  the tower. Needs public/tower/poses.json (npm run poses).
#   scripts/reconstruct.sh full    all 336 photos, finer: point cloud only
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
    # Without a boundary most of the model's detail goes to the streets behind the tower.
    node scripts/tower-boundary.ts 30 > data/odm/boundary.geojson
    set -- --gltf --pc-las --use-3dmesh --skip-orthophoto --pc-quality medium \
      --boundary /datasets/boundary.geojson "$@" ;;
  full)
    numbers="$(seq 407 502) $(seq 850 929) $(seq 27 106) $(seq 187 266)"
    set -- --pc-quality high --end-with openmvs "$@" ;;
  *) echo "the project is tower or full, not $project" >&2; exit 1 ;;
esac

mkdir -p "$work"
for n in $numbers; do
  name=$(printf 'DJI_%04d.JPG' "$n")
  [ -e "$work/$name" ] || cp "$photos/$name" "$work/"
done

docker rm -f "best-view-odm-$project" >/dev/null 2>&1 || true
docker run --name "best-view-odm-$project" -v "$PWD/data/odm":/datasets opendronemap/odm \
  --project-path /datasets "$project" --feature-quality high "$@"
