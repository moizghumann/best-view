# How it works

```mermaid
flowchart LR
  A[Drone photos] --> B[Reconstruction<br>OpenDroneMap, OpenMVS]
  B --> C[Photo positions]
  B --> D[Point cloud]
  C --> E[Clean 3D model<br>fitted to the photos]
  D --> E
  C --> F[(poses-odm.json<br>and packed tiles)]
  D --> F
  E --> F
  F --> G[Viewer in the browser]
  G -- what you look at --> H[Photo picker]
  H -- best photo --> G
```

The app has no server of its own. It reads one file, `poses-odm.json` or `poses.json`, and the files that one names. The format is
`PosesFile` in [`src/data/poses.ts`](../src/data/poses.ts), and it is the same for the made-up tower, for positions
straight from the drone, and for the full reconstruction.

## Picking the photo

The nearest photo is often a poor match, because it may be aimed at something else. So the picker compares what
each photo *shows* with what you are looking at.

1. **Find the target.** A ray from the middle of the view stops at the tower. If it passes through the lattice,
   the target is on the tower and not on the ground behind it
   ([`target.ts`](../src/match/target.ts)).
2. **Sample the view.** Up to 120 spots on the tower stand for what is on screen. Those in the middle, close by
   and on the near side count most ([`spots.ts`](../src/match/spots.ts)).
3. **Score every photo.** For each spot: is it in the frame, from how near the same side, and at how near the
   same size? A photo that covers only part of the view scores lower
   ([`picker.ts`](../src/match/picker.ts)).
4. **Don't flicker.** A new photo has to score 10% better than the one on screen to replace it.

When no photo shows the spot from your side, the app says so and offers the closest ones.

Measured on the real tower: standing where a photo was taken gives back that same photo for all 395, and 987 of
1,000 random views get a photo.

## Drawing millions of points

- Each point takes 8 bytes: three 16-bit coordinates, then brightness and colour. The cloud is cut into tiles,
  and each tile into 16 even samples, so a tile can be thinned without leaving holes
  ([`pack.ts`](../src/data/pack.ts)).
- Tiles are streamed as the view needs them. When frames come slowly, a moving view draws fewer points, and a
  still one draws them all ([`cloud.ts`](../src/scene/cloud.ts)).
- While the view stands still, up to 32 frames are averaged into one smooth picture. After that nothing is drawn until
  something changes ([`pipeline.ts`](../src/scene/pipeline.ts)).

## Straightening the tower

Photogrammetry tools are mostly made for land, and a steel lattice is mostly gaps. The thin steel low on the
tower kept breaking up, whatever the settings.

The cause was the camera. A Mavic 2 Pro reads a picture from top to bottom in 56 ms, and on the close flights
the drone climbed at 2.7 m/s. The top and bottom of each picture were taken from places up to 15 cm apart, so
the tower was bent a little differently in every one.

The fix solves all the camera positions again with that movement included, then straightens the photos
([`roll.py`](../scripts/clean/roll.py), [`straighten.py`](../scripts/clean/straighten.py)).

## What is measured and what is modelled

The 3D is made to be looked at. It is not a survey.

- **Points:** 17.8 million in all, 12.9 million of them on the tower. About 7 in 10 of those on the tower are
  not measured. On the steel, cables and antennas they are laid on the clean model and coloured from the photos.
  The rest, such as mounts and radio boxes, are measured.
- **Clean model:** the legs, braces, ladders, cable runs and the 28 antennas are fitted to the photos. The
  antenna mounts, pipes, radio boxes and the very top are placed by eye. Small brackets, bolts and the backs of
  the antennas are simplified or guessed. Loose cables are left out.
- **Scanned model:** made only from the photos. It is complete but lumpy, so the viewer shows it only for a tower that
  has no clean model.

[The clean tower](../scripts/clean/README.md) lists every step.
