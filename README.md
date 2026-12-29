<h1 align="center">Best View</h1>

<p align="center">
  <b>Look at any part of a cell tower in 3D. Get the drone photo that shows it best.</b>
</p>

<p align="center">
  <a href="https://tower.moiz.fyi"><b>Open the live demo</b></a>
  &nbsp;·&nbsp;
  <a href="docs/how-it-works.md">How it works</a>
  &nbsp;·&nbsp;
  <a href="#run-it">Run it</a>
  &nbsp;·&nbsp;
  <a href="https://moiz.fyi">Talk to me</a>
</p>

<a href="https://tower.moiz.fyi">
  <img src="docs/media/demo.webp" alt="Turning around a 3D cell tower while the matching drone photo updates beside it, then flying to where that photo was taken, switching to the 3D model and playing back the drone's flight" width="100%">
</a>

<p align="center"><sub>Recorded from the live app. One real tower, 60 m tall, 395 drone photos, 17.8 million points.</sub></p>

## The problem

A drone can photograph a whole tower in one visit. What comes back is a folder of several hundred
files named `DJI_0407.JPG`. Someone who needs to see one bracket, 40 metres up on the east side, has to
open photos until they find it.

**Best View makes the 3D tower the search box.** Turn it, zoom in on what you care about, and the photo
that shows it best is already open next to it.

## What it does

<table>
  <tr>
    <td width="50%"><img src="docs/media/match.webp" alt="The 3D tower on the left, with a line joining a spot on it to the same spot in the matching photo"></td>
    <td width="50%"><img src="docs/media/photo.webp" alt="A drone photo laid over the 3D scene, lined up with it"></td>
  </tr>
  <tr>
    <td valign="top"><b>Finds the photo as you move.</b> A line joins the spot you are looking at to the same spot in the photo. What the photo covers keeps its colour, and the rest goes grey.</td>
    <td valign="top"><b>Flies to where it was taken.</b> The real photo is laid over the 3D scene from the drone's own position, so you can see that the two line up.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/media/model.webp" alt="The clean 3D model of the tower, with straight steel bars and flat antenna panels"></td>
    <td width="50%"><img src="docs/media/flights.webp" alt="The position of every photo drawn around the tower"></td>
  </tr>
  <tr>
    <td valign="top"><b>Turns photos into a 3D model.</b> Switch between the point cloud and a clean model with real bars, pipes and panels. Measure between two points, or download it as an OBJ.</td>
    <td valign="top"><b>Replays the flight.</b> See where every photo was taken, scrub through all of them, or press play and ride along with the drone.</td>
  </tr>
</table>

## Where this could go

The demo is one tower. The same idea fits anything that is inspected by photographing it from every side:

- **Telecom:** check what is mounted, and where, without sending a climber
- **Energy:** pylons, wind turbines, flare stacks
- **Construction and property:** façades, roofs and bridges, compared from one visit to the next

These are directions, not features that exist today.

## What was hard

- **The nearest photo is often the wrong one.** It may be pointing somewhere else. Each photo is scored on
  up to 120 spots of the tower that are in view: does it show them, from the same side, at a similar size?
  In a test of 1,000 random views, 987 got a photo. The other 13 were mostly near the foot of the tower,
  where none was taken, and the app says so.
- **The camera bent the tower.** It reads a picture from top to bottom in 56 ms, and on some flights the
  drone was climbing at 2.7 m/s. That shifted thin steel by up to 15 cm, enough to break it up in 3D.
  Solving
  for that movement halved the error in those photos, from 1.8 to 0.9 pixels.
- **Millions of points, in a browser.** They are packed into 8 bytes each and streamed in tiles as the view
  needs them. There is no app server, only static files.

[How it works](docs/how-it-works.md) has the details, including which parts of the 3D are measured and which are
modelled.

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer. This starts the app on a made-up tower with placeholder
photos, so you don't need any drone data:

```sh
npm install
npm run placeholder
npm run dev          # http://localhost:5173
```

To use your own photos, follow the [data pipeline](docs/data-pipeline.md).

## What is in here

| | |
|---|---|
| [`src/match`](src/match) | Works out what you are looking at, and which photo shows it best |
| [`src/scene`](src/scene) | The 3D view: points, models, light and camera |
| [`src/data`](src/data) | The data format, and conversions from DJI and OpenDroneMap |
| [`scripts`](scripts) | Turns a folder of drone photos into what the app loads |
| [`tests`](tests) | 180 tests, run with `npm test`. None needs the real photos |

Built with TypeScript, Three.js and Vite, with no UI framework. The 3D reconstruction uses OpenDroneMap,
OpenMVS and Python.

**Guides:** [Using the viewer](docs/using-the-viewer.md) · [How it works](docs/how-it-works.md) ·
[Data pipeline](docs/data-pipeline.md) · [The clean 3D model](scripts/clean/README.md)

## Who made this

I'm [Moiz Ghuman](https://moiz.fyi), a product engineer. I take B2B products from the first product decision
through design to working software. If you are building something where the hard part is making complex data
easy to use, [let's talk](https://moiz.fyi).

## Credits and rights

The drone photos are from the
[Cell Tower, Mavic 2 Pro](https://community.opendronemap.org/t/cell-tower-mavic-2-pro/6295) dataset, shared on the
OpenDroneMap forum. It states no licence, so the photos, and the images here that show them, are not offered for reuse.
The code has no open-source licence either. Ask before using it.
