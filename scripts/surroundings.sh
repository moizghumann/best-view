#!/bin/sh
# Makes a second point cloud from a finished reconstruction, for what is far from the tower:
#   scripts/surroundings.sh full
# OpenDroneMap sees that this is a tower and then looks no farther than 100 m from each photo.
# That gives the best tower but no streets or buildings behind it. This runs the same program with
# that turned off, and writes data/odm/<project>/surroundings/scene_dense_dense_filtered.ply.
set -eu
cd "$(dirname "$0")/.."
project=$1
from=/datasets/$project/opensfm/undistorted/openmvs
to=/datasets/$project/surroundings
mkdir -p "data/odm/$project/surroundings/depthmaps"
printf 'Optimize = 7\nMin Views Filter = 1\n' > "data/odm/$project/surroundings/Densify.ini"

docker rm -f "best-view-odm-$project-surroundings" >/dev/null 2>&1 || true
docker run --name "best-view-odm-$project-surroundings" -v "$PWD/data/odm":/datasets \
  --entrypoint sh opendronemap/odm -c '
    set -eu
    densify="/code/SuperBuild/install/bin/DensifyPointCloud --cuda-device -2 --crop-to-roi 0 --estimate-roi 0 --tower-mode 0"
    cd "$1"
    $densify "$1/scene.mvs" -o "$2/scene_dense.mvs" -w "$2/depthmaps" --dense-config-file "$2/Densify.ini" \
      --resolution-level 2 --max-resolution 2736 --min-resolution 640 --number-views-fuse 2 --archive-type 3
    $densify -i "$2/scene_dense.mvs" -w "$2" --filter-point-cloud -20' sh "$from" "$to"
