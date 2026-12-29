#!/bin/sh
# Makes the 3D model of the tower from the points of a reconstruction:
#   scripts/tower-mesh.sh full tower-1    from what scripts/tower-points.sh full 1 found
#   scripts/tower-mesh.sh tower           from OpenDroneMap's own points
# OpenDroneMap's own model is made for land, and turns the steel lattice into blobs. This one is
# built straight from the points, by OpenMVS, and then coloured from the photos the usual way.
# Writes data/odm/<project>/tower-mesh.
set -eu
cd "$(dirname "$0")/.."
project=${1:-tower}
points=${2:-opensfm/undistorted/openmvs}
mkdir -p "data/odm/$project/tower-mesh/textured"
# Pixels between points. The finer clouds have too many for the memory otherwise.
case $points in tower-1) apart=2.5 ;; tower-0) apart=3 ;; *) apart=1 ;; esac

docker run --rm -i -v "$PWD/data/odm":/datasets --entrypoint python3 opendronemap/odm \
  - "/datasets/$project" "$points" < scripts/visible_points.py

docker run --rm -v "$PWD/data/odm":/datasets --entrypoint sh opendronemap/odm -c '
  set -eu
  bin=/code/SuperBuild/install/bin
  scene=$1/opensfm/undistorted
  out=$1/tower-mesh
  cd "$scene/openmvs"
  $bin/ReconstructMesh -i "$out/cloud.mvs" -w "$scene/openmvs" -o "$out/mesh.ply" --archive-type 3 \
    -d "$2" --target-face-num 1500000 --smooth 1 --close-holes 10 --remove-spurious 10 --crop-to-roi 0' \
  sh "/datasets/$project" "$apart"

docker run --rm -i -v "$PWD/data/odm":/datasets --entrypoint python3 opendronemap/odm \
  - "/datasets/$project" "$points" < scripts/thin_parts.py

docker run --rm -v "$PWD/data/odm":/datasets --entrypoint sh opendronemap/odm -c '
  set -eu
  cd "$1/tower-mesh"
  rm -rf textured/*
  /code/SuperBuild/install/bin/texrecon "$1/opensfm/undistorted/reconstruction.nvm" whole.ply \
    textured/odm_textured_model_geo -d gmi -o gauss_clamping -t none --no_intermediate_results --max_texture_size=8192
  model=$PWD/textured/odm_textured_model_geo
  # A sliver of a triangle has no direction, and the converter stops at one.
  sed -i "/^vn .*nan/c vn 0 0 1" "$model.obj"
  cd /code
  python3 -c "import sys; from opendm.gltf import obj2glb; obj2glb(sys.argv[1] + \".obj\", sys.argv[1] + \".glb\")" "$model"' \
  sh "/datasets/$project"
