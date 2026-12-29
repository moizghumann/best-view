#!/bin/sh
# Reconstructs the tower from the drone photos with OpenDroneMap, in Docker: a point cloud of
# everything the photos show, and a textured 3D model of 15 m around the tower. Wants 16 GB of
# memory or more. Reads data/tower/images and public/tower/poses.json (npm run poses), and writes
# data/odm/<project>.
#   scripts/reconstruct.sh tower   216 photos, coarser. An hour or two.
#   scripts/reconstruct.sh full    336 photos, finer. Most of a night.
#   scripts/reconstruct.sh all     every useful photo there is, only placed. Under an hour. Go on with
#                                  scripts/tower-points.sh all 1 for the tower.
# More arguments go to OpenDroneMap, for example --rerun-from odm_filterpoints.
set -eu
cd "$(dirname "$0")/.."
project=${1:-tower}
[ $# -gt 0 ] && shift
photos=data/tower/images
work=data/odm/$project/images
extra=

case $project in
  tower)
    # Every photo of the vertical passes, and every second one of the three orbits.
    numbers="$(seq 407 502) $(seq 850 2 929) $(seq 27 2 106) $(seq 187 2 266)"
    set -- --pc-quality medium "$@" ;;
  full)
    numbers="$(seq 407 502) $(seq 850 929) $(seq 27 106) $(seq 187 266)"
    set -- --pc-quality high --mesh-size 900000 --mesh-octree-depth 12 "$@" ;;
  all)
    # Flight 9 passes 8 degrees beside flight 10, so together they place the thin steel low on the
    # tower. The orbits of flights 6 and 8 add to the middle.
    numbers="$(seq 407 502) $(seq 850 929) $(seq 27 106) $(seq 187 266) $(seq 347 406)"
    extra="$(seq 107 186) $(seq 267 346)"
    set -- --end-with opensfm "$@" ;;
  *) echo "the project is tower, full or all, not $project" >&2; exit 1 ;;
esac

mkdir -p "$work"
for n in $numbers; do
  name=$(printf 'DJI_%04d.JPG' "$n")
  [ -e "$work/$name" ] || cp "$photos/$name" "$work/"
done
# Used when they are there.
for n in $extra; do
  name=$(printf 'DJI_%04d.JPG' "$n")
  [ -e "$work/$name" ] || [ ! -e "$photos/$name" ] || cp "$photos/$name" "$work/"
done

# The boundary only limits the model. Without it most of its detail goes to the streets around.
node scripts/tower-boundary.ts 15 > data/odm/boundary.geojson

docker rm -f "best-view-odm-$project" >/dev/null 2>&1 || true
docker run --name "best-view-odm-$project" -v "$PWD/data/odm":/datasets opendronemap/odm \
  --project-path /datasets "$project" \
  --gltf --use-3dmesh --skip-orthophoto --skip-report --feature-quality high \
  --boundary /datasets/boundary.geojson "$@"

if [ "$project" = all ]; then
  docker run --rm -v "$PWD/data/odm":/datasets --entrypoint sh opendronemap/odm -c '
    . /code/venv/bin/activate 2>/dev/null || true
    /code/SuperBuild/install/bin/opensfm/bin/opensfm export_openmvs "$1"' sh "/datasets/$project/opensfm"
else
  scripts/surroundings.sh "$project"
fi
scripts/flatten.sh "$project"
