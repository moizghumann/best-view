# The clean tower

A model of the tower built from straight bars, pipes and flat panels, fitted to the drone photos, and
a point cloud that uses it. It is made for this one tower. The numbers found from the photos are in
`fitted/`, so the model can be drawn without the photos.

## Draw the model again

Everything here runs in `data/odm`. Python needs numpy, OpenCV and, for `roll.py`, scipy.

    cd data/odm
    python3 ../../scripts/clean/export.py ../../public/tower    # clean.glb and clean-obj.zip
    cd ../.. && npm run pack

The viewer's floor moves by some millimetres whenever the points are exported again, so draw the model
again after that. It finds the right height from the photos in `poses-odm.json`.

## Where the shapes come from

- Fitted to the photos: legs and their lattice, braces, ladders, cable runs, and the place and size of
  the 28 antennas (`skel.py`, `bracesall.py`, `rails.py`, `rungs.py`, `panelfit.py`).
- Placed by eye from the points and photos: antenna mounts, pipes and radio boxes (`antennas.py`), and
  the top (`crown` in `tower.py`).
- Simplified or guessed: antenna backs, small brackets, bolts, sockets and cooling fins.
- Left out: the loose cables around the antennas.

## The photos

The camera reads a picture from top to bottom in 56 ms, and the drone climbed at 2.7 m/s on the
close flights, so the tower was bent by up to 15 cm in those photos.

1. `roll.py all` works out the positions again with that movement, and `straighten.py all straight`
   makes a run with straightened photos. The drone's speeds are in `fitted/speeds.txt`.
2. `pose.py` lines photos up with the model one by one, `match.py` finds what neighbouring photos share,
   and `joint.py 1.5` solves all of them together. `verify.py` measures the result on matches that were
   kept aside.
3. `setposes.py` makes the run `true` with those positions.

## The points

    scripts/clean/points.sh true      # about 45 minutes: measured points, then laid on the model
    node --max-old-space-size=16000 scripts/odm-to-poses.ts true tower-view tower
    (cd data/odm && python3 ../../scripts/clean/export.py ../../public/tower)
    npm run pack

`polish.py` takes out ghost copies near the model, and `film.py` what the photos saw between the antenna
mounts that is not there. `paint.py` puts evenly spaced points on the fitted
parts, in the colours of the photos that see them best, in place of the measured ones there. All other
points stay as measured. The measured cloud, before any of this, is `data/odm/true/tower-1/points.ply`.
