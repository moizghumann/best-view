#!/bin/bash
# The tower's points for one run: measured from the photos, then laid on the clean model where it was fitted.
# scripts/clean/points.sh <project>            everything
# scripts/clean/points.sh <project> paint      only lay them on the model again
set -euo pipefail
cd "$(dirname "$0")/../.."
project=${1:-true}
odm=(docker run --rm -v "$PWD/data/odm":/datasets -w /datasets)
# Docker may share data/odm and nothing else, so the steps are copied there.
steps=data/odm/steps
mkdir -p $steps
cp -R scripts/clean scripts/clear_points.py $steps/
if [ "${2:-}" != paint ]; then
  mkdir -p "data/odm/$project/tower-1/depthmaps"
  printf 'Optimize = 5\nMin Views Filter = 1\nSpeckle Size = 40\n' > "data/odm/$project/tower-1/Densify.ini"
  "${odm[@]}" --entrypoint sh opendronemap/odm -c '
    set -eu
    run=/datasets/$1
    rm -f "$run"/tower-1/depthmaps/*
    cd "$run/opensfm/undistorted/openmvs"
    /code/SuperBuild/install/bin/DensifyPointCloud --cuda-device -2 "$run/near/scene.mvs" \
      --view-neighbors-file "$run/near/neighbours.txt" -o "$run/tower-1/scene_dense.mvs" -w "$run/tower-1/depthmaps" \
      --dense-config-file "$run/tower-1/Densify.ini" --ignore-mask-label 0 --resolution-level 1 --max-resolution 2736 \
      --min-resolution 640 --sub-resolution-levels 2 --number-views-fuse 2 --archive-type 3' sh "$project"
  "${odm[@]}" --entrypoint python3 opendronemap/odm steps/clear_points.py "/datasets/$project/tower-1"
fi
"${odm[@]}" -e OPENBLAS_NUM_THREADS=1 --entrypoint bash opendronemap/odm -c '
  set -e
  points=$1/tower-1/points.ply
  steps=steps/clean
  python3 $steps/polish.py "$points"
  python3 $steps/paint.py places "$points"
  python3 $steps/film.py "$points"
  jobs=
  for part in 0 1 2 3 4 5 6; do python3 $steps/paint.py colour $part 7 & jobs="$jobs $!"; done
  for job in $jobs; do wait $job; done
  python3 $steps/paint.py merge 7 "$points" "$1/tower-view/points.ply"
  rm -f clean/pol/pw?.npy clean/pol/pc?.npy' bash "$project"
