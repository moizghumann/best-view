# From drone photos to the viewer

Everything the scripts read and write is in `data/` and `public/tower/`. Both stay out of git, because they hold
the photos.

The scripts name the flights and photo numbers of the demo tower, so another tower needs those changed. Start
with `scripts/dji-to-poses.ts` and `scripts/reconstruct.sh`.

## 1. Photo positions

You need [exiftool](https://exiftool.org). Put the photos in `data/tower/images`, then:

```sh
npm run poses    # poses.json, web images and thumbnails, from what the drone saved in each photo
npm run plot     # a top-down plot of them, in data/tower/top-down.png
```

This replaces what is in `public/tower`. The viewer now works, with a simple stand-in for the tower.

## 2. The real tower

You need Docker, with 16 GB of memory or more.

```sh
npm run reconstruct full     # most of a night: OpenDroneMap works out the scene from the photos
npm run odm full             # writes the point clouds, the 3D model and poses-odm.json
```

`tower` in place of `full` uses fewer photos and is done in an hour or two.

## 3. A sharper tower

OpenDroneMap is made for land, and a steel lattice is mostly gaps. To get the struts and antennas apart, go on
from a finished `full` run:

```sh
scripts/flatten.sh full            # the photos without lens distortion, at full size
scripts/tower-points.sh full 1     # points on the tower alone, in more detail
scripts/tower-mesh.sh full tower-1 # a 3D model built from those points
node --max-old-space-size=12000 scripts/odm-to-poses.ts full tower-1 full
```

The last word is the run that the surroundings come from, `full` or `tower`.

What is in the live demo goes further: photos corrected for the drone's movement, a clean 3D model fitted to
them, and points laid on it. The steps are in [The clean tower](../scripts/clean/README.md).

## 4. Pack it

Do this after every change to the points, the 3D model or the photos:

```sh
npm run pack
```

It cuts the points into tiles that arrive as the view needs them, in under a third of the space and with none
left out, and makes lighter copies of the 3D model and the photos. Without it the app still works, from the full
files.

To check the result, pick Photo in the viewer. It puts a photo on top of the tower from where it was taken, and
the two should line up.

## 5. Put it online

```sh
npm run site
```

This fills `site/` with the app and only the files it streams, each under the 25 MB that Cloudflare takes. Any
static host will do. Zooming in uses full-size photos when they are in `public/tower/photos-web` as WebP.

The live copy is [tower.moiz.fyi](https://tower.moiz.fyi), served by the Cloudflare Worker `best-view-tower`.

## While developing

- `?tower=stand-in` in the address shows the stand-in tower.
- `?data=/another-folder` reads a different tower from `public`.
- Set `VITE_TOWER_URL` to serve the tower's files from somewhere else.
