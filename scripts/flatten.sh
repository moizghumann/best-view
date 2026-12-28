#!/bin/sh
# Removes the lens distortion from the full-size photos of a reconstruction: scripts/flatten.py.
#   scripts/flatten.sh full
set -eu
cd "$(dirname "$0")/.."
docker run --rm -i --entrypoint python3 -v "$PWD/data/odm":/datasets opendronemap/odm \
  - "/datasets/${1:-tower}" < scripts/flatten.py
