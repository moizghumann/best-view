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

The app then shows the real tower. "Lay over 3D"
puts a photo on top of the tower from where it was taken, to check that the two line up.

The app reads only `poses.json` or `poses-odm.json` in `public/tower`, and the files they name.
The format is `PosesFile` in `src/data/poses.ts`. To serve them from somewhere else, set `VITE_TOWER_URL`.

In the viewer, the matching photo works as a lamp: what it shows keeps its colours in 3D and the rest
is grey. Double-click anything to look closer. Keys: F flies to the photo, O lays it over the 3D view, left and
right open the photos taken before and after it, space plays the flights, L turns the photo light on and
off, M measures between two clicks, and Escape goes back to the best match.

While developing, `?data=/another-folder` reads a different tower from `public`, and
`?tower=stand-in` shows the stand-in.

- `src/data`: the `poses.json` format, and the conversions from DJI and OpenDroneMap
- `src/match`: what the view is aimed at, and which photo shows it best
- `src/scene`: the 3D tower, the capture layer and the camera
- `fixtures`: the made-up tower, used by the tests and by `npm run placeholder`
