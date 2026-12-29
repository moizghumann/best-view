# Best view

A 3D telecom tower beside the drone photo that best matches what you are looking at.

    npm install
    npm run placeholder    # a made-up tower with 80 placeholder images, in public/tower
    npm run dev            # http://localhost:5173
    npm test

For the real tower, put the drone photos in `data/tower/images` and install
[exiftool](https://exiftool.org). This replaces what is in `public/tower`:

    npm run poses          # poses.json, web images and thumbnails from the photos
    npm run plot           # a top-down plot of them, in data/tower/top-down.png

To replace the stand-in tower with the real one, install Docker, give it 16 GB of memory or more,
and then:

    npm run reconstruct full    # most of a night: OpenDroneMap works out the scene from the photos
    npm run odm full            # writes the point clouds, the 3D model and poses-odm.json

`tower` in place of `full` uses fewer photos and is done in an hour or two.

OpenDroneMap is made for land, and a steel lattice is mostly gaps. For a sharper tower, with its
struts and antennas apart, go on from a finished `full` run:

    scripts/flatten.sh full            # the photos without lens distortion, at full size
    scripts/tower-points.sh full 1     # points on the tower alone, in more detail
    scripts/tower-mesh.sh full tower-1 # a 3D model built from those points
    node --max-old-space-size=12000 scripts/odm-to-poses.ts full tower-1 full

The last word is the run that the surroundings come from, `full` or `tower`.

What is in the viewer now goes further: photos corrected for the drone's movement, a clean 3D model
fitted to them, and points laid on it. The steps are in [scripts/clean](scripts/clean/README.md).

Last, make it quick to load. Do this again after every change to the points, the 3D model or the photos:

    npm run pack

It cuts the points into tiles that arrive as the view needs them, in under a third of the space and
with none left out, and makes lighter copies of the 3D model and the photos. Without it the app
still works, from the full files.

To put it online:

    npm run site

This fills `site/` with the app and only the files it streams, each under the 25 MB that Cloudflare
takes. Zooming in uses full-size photos when they are in `public/tower/photos-web` as WebP. The live
copy is https://tower.moiz.fyi, served by the Cloudflare Worker `best-view-tower`.

The app then shows the real tower. Pick Photo to put a photo on top of the tower from
where it was taken, and check that the two line up.

The app reads only `poses.json` or `poses-odm.json` in `public/tower`, and the files they name.
The format is `PosesFile` in `src/data/poses.ts`. To serve them from somewhere else, set `VITE_TOWER_URL`.

In the viewer, the matching photo works as a lamp: what it shows keeps its colours in 3D and the rest
is grey. Double-click anything to look closer. The bar under the tower has three groups,
and whatever is on is lit:

- how the tower is drawn: points, 3D model, or the photo laid over it. Drag the switch to see in between.
  With the 3D model on, choose between the clean one, built to match the photos, and the scanned one
- what to add: the spotlight, the flight paths, and measuring between two points
- the 3D model on screen, to download as an OBJ file

Along the bottom is a line for every photo, taller the better it matches the view. Point at one to
preview it, drag along them to fly with the drone, or press play.

Drag to turn around the tower, and drag with shift or the right button to move up and down it. Scroll
to zoom in on the part of it under the pointer. Zooming out keeps what is in the middle there, until
the whole tower fits, and zooming in again goes back.

Keys: F flies to the photo, left and right open the photos taken before and after it, space plays the
flights, L turns the spotlight on and off, P shows the flight paths, M measures between two clicks, and
Escape stops playing, stops measuring, or goes back to the best match. 1, 2 and 3 pick points, model or
photo, and 2 again changes to the other model.

While developing, `?data=/another-folder` reads a different tower from `public`, and
`?tower=stand-in` shows the stand-in.

- `src/data`: the `poses.json` format, and the conversions from DJI and OpenDroneMap
- `src/match`: what the view is aimed at, and which photo shows it best
- `src/scene`: the 3D tower, the capture layer and the camera. `cloud.ts` chooses which points to draw,
  and `pipeline.ts` lights them and turns each frame into the finished picture. Every frame is drawn at
  full size. When frames come slowly, a moving view uses fewer points, and a still one uses them all
- `fixtures`: the made-up tower, used by the tests and by `npm run placeholder`
