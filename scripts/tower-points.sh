#!/bin/sh
# Finds the points of the tower alone, in more detail than there is time for everywhere:
#   scripts/tower-points.sh full 1    a point for every second pixel of the 2736 px photos
#   scripts/tower-points.sh full 0    one for every pixel. Four times the work.
# Needs the photos placed: opensfm/undistorted in data/odm/<project>. Writes tower-<level>/.
set -eu
cd "$(dirname "$0")/.."
project=${1:-full}
level=${2:-1}
work=data/odm/$project/tower-$level
mkdir -p "$work/depthmaps"
# 1 takes out specks and 4 weighs each depth by the photos that agree. OpenDroneMap also uses 2,
# which fills gaps: on a lattice that puts sheets between the bars.
printf 'Optimize = 5\nMin Views Filter = 1\n' > "$work/Densify.ini"

# The coarser cloud, if there is one, shows closely where to look.
finer=
if [ "$level" = 0 ] && [ -e "data/odm/$project/tower-1/points.ply" ]; then
  finer=/datasets/$project/tower-1/points.ply
fi
# shellcheck disable=SC2086  # left out when empty
docker run --rm -i -v "$PWD/data/odm":/datasets --entrypoint python3 opendronemap/odm \
  - "/datasets/$project" "/datasets/$project/tower-masks-$level" $finer < scripts/tower_masks.py

docker rm -f "best-view-odm-$project-points" >/dev/null 2>&1 || true
docker run --name "best-view-odm-$project-points" -v "$PWD/data/odm":/datasets \
  --entrypoint sh opendronemap/odm -c '
    set -eu
    densify="/code/SuperBuild/install/bin/DensifyPointCloud --cuda-device -2"
    scene=$1/tower-masks-$2/scene.mvs
    out=$1/tower-$2
    cd "$1/opensfm/undistorted/openmvs"
    $densify "$scene" -o "$out/scene_dense.mvs" -w "$out/depthmaps" --dense-config-file "$out/Densify.ini" \
      --ignore-mask-label 0 --resolution-level "$2" --max-resolution 2736 \
      --min-resolution 640 --sub-resolution-levels 2 --number-views-fuse 2 --archive-type 3' \
  sh "/datasets/$project" "$level"

docker run --rm -i -v "$PWD/data/odm":/datasets --entrypoint python3 opendronemap/odm \
  - "/datasets/$project/tower-$level" < scripts/clear_points.py
