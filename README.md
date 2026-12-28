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

The app reads only `public/tower/poses.json` and the images it names. To show a real tower, write
that file, `photos/` and `thumbs/` in the same place; the format is `PosesFile` in
`src/data/poses.ts`. To serve them from somewhere else, set `VITE_TOWER_URL`.

- `src/data`: the `poses.json` format and the DJI angle conversion
- `src/match`: what the view is aimed at, and which photo shows it best
- `src/scene`: the 3D tower, the capture layer and the camera
- `fixtures`: the made-up tower, used by the tests and by `npm run placeholder`
