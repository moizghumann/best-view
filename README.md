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

    npm run reconstruct    # hours; OpenDroneMap works out the tower from 216 of the photos
    npm run odm            # poses-odm.json, tower.ply and surroundings.ply, beside the files from npm run poses

The app then shows the real tower, with a switch back to the stand-in. "Lay it over the 3D view"
puts a photo on top of the tower from where it was taken, to check that the two line up.

The app reads only `poses.json` or `poses-odm.json` in `public/tower`, and the files they name. To show a real tower, write
that file, `photos/` and `thumbs/` in the same place; the format is `PosesFile` in
`src/data/poses.ts`. To serve them from somewhere else, set `VITE_TOWER_URL`.

- `src/data`: the `poses.json` format, and the conversions from DJI and OpenDroneMap
- `src/match`: what the view is aimed at, and which photo shows it best
- `src/scene`: the 3D tower, the capture layer and the camera
- `fixtures`: the made-up tower, used by the tests and by `npm run placeholder`
