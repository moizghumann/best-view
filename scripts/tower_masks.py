"""Marks where the tower is in each photo, so that no time goes into finding the points behind it.

Takes the rough points that placed the photos, finds how far from its middle the tower reaches at
each height, and draws that shape, with a margin, as seen from each photo: white is the tower.
Runs inside the OpenDroneMap image: see scripts/tower-points.sh.
Given a finer cloud of the tower, it follows that closely instead, and leaves out the ground.
Usage: tower_masks.py <project folder> <folder for the masks> [finer cloud]
Also writes scene.mvs there: the scene that OpenMVS starts from, with these masks named in it.
"""
import json
import os
import re
import struct
import sys

import cv2
import numpy as np

project, out = sys.argv[1:3]
finer = sys.argv[3] if len(sys.argv) > 3 else None
STEP = 3                # metres of height that share one reach
MARGIN = 0.7
FOOT = 9                # metres around the tower to include at the ground, for the cabin and fence

scene = json.load(open(f'{project}/opensfm/undistorted/reconstruction.json'))[0]
points = np.array([point['coordinates'] for point in
                   json.load(open(f'{project}/opensfm/reconstruction.json'))[0]['points'].values()])
places = []
for shot in scene['shots'].values():
    turn = cv2.Rodrigues(np.array(shot['rotation'], float))[0]
    places.append((turn, np.array(shot['translation'], float)))
# The photos look at the tower, so it stands where their lines of sight, seen from above, come closest.
start = np.array([-turn.T @ move for turn, move in places])[:, :2]
along = np.array([turn[2, :2] / np.hypot(*turn[2, :2]) for turn, _ in places])
middle = start.mean(0)
for _ in range(20):
    side = np.eye(2) - along[:, :, None] * along[:, None]
    miss = np.linalg.norm(np.einsum('nij,nj->ni', side, start - middle), axis=1)
    side = side / np.maximum(miss, 0.1)[:, None, None]
    middle = np.linalg.solve(side.sum(0), np.einsum('nij,nj->i', side, start))
ground = np.percentile(points[np.hypot(*(points[:, :2] - middle).T) < 40][:, 2], 20)

away, height = np.hypot(*(points[:, :2] - middle).T), points[:, 2] - ground
levels = np.arange(0, height[away < 5].max() + STEP, STEP)
reach = np.array([np.percentile(away[(height >= z) & (height < z + STEP) & (away < 8)], 98)
                  if ((height >= z) & (height < z + STEP) & (away < 8)).sum() > 20 else 5 for z in levels])
reach = np.max([reach, np.r_[reach[1:], 0], np.r_[0, reach[:-1]]], 0) + MARGIN
reach = np.where(levels < 9, np.minimum(reach, 7), reach)
print(f'tower at {middle.round(2)}, reaches', dict(zip(levels.tolist(), reach.round(1).tolist())))
reach[0] = FOOT



def read_cloud(path):
    raw = np.memmap(path, np.uint8, 'r')
    head = bytes(raw[:1000])
    start = head.index(b'end_header\n') + len(b'end_header\n')
    count = int(head.split(b'element vertex ')[1].split()[0])
    kinds = {b'float32': '<f4', b'float': '<f4', b'uint8': 'u1', b'uchar': 'u1'}
    fields = [line.split() for line in head[:start].split(b'\n') if line.startswith(b'property')]
    cloud = np.memmap(path, np.dtype([(name.decode(), kinds[kind]) for _, kind, name in fields]), 'r', start, (count,))
    for at in range(0, count, 2_000_000):
        part = cloud[at:at + 2_000_000]
        yield np.stack([part['x'], part['y'], part['z']], 1).astype(np.float64)


slabs = None
if finer:
    # Only spots of 10 cm with a good few points in them, so that strays do not widen the shape.
    spots = []
    for part in read_cloud(finer):
        part = part[(np.hypot(*(part[:, :2] - middle).T) < 7) & (part[:, 2] > ground + 1.5)]
        x, y, z = np.floor(part / 0.1).astype(np.int64).T + 10_000
        spots.append((x << 40) | (y << 20) | z)
    spots, count = np.unique(np.concatenate(spots), return_counts=True)
    spots = spots[count >= 6]
    spots = (np.stack([spots >> 40, (spots >> 20) & 0xFFFFF, spots & 0xFFFFF], 1) - 10_000 + 0.5) * 0.1
    slab = ((spots[:, 2] - ground) // 1.5).astype(int)
    slabs = [spots[(slab == k) | (slab == k + 1)] for k in range(slab.max() + 1)]
    slabs = [part for part in slabs if len(part) > 3]

os.makedirs(out, exist_ok=True)
round_ = np.linspace(0, 2 * np.pi, 24, endpoint=False)
ring = np.stack([np.cos(round_), np.sin(round_)], 1)
share = []
for (name, shot), (turn, move) in zip(scene['shots'].items(), places):
    lens = scene['cameras'][shot['camera']]
    wide = 1368
    tall = round(wide * lens['height'] / lens['width'])
    mask = np.zeros((tall, wide), np.uint8)
    shapes = slabs or [
        np.concatenate([np.c_[middle + ring * far, np.full(24, ground + up)] for up in (z - 0.5, z + STEP + 0.5)])
        for z, far in zip(levels, reach)]
    for shape in shapes:
        seen = shape @ turn.T + move
        seen = seen[seen[:, 2] > 0.3]
        if len(seen) < 3:
            continue
        flat = seen[:, :2] / seen[:, 2:] * lens['focal'] * wide + [wide / 2, tall / 2]
        cv2.fillConvexPoly(mask, cv2.convexHull(flat.clip(-1e4, 1e4).astype(np.int32)), 255)
    if slabs:
        mask = cv2.dilate(mask, np.ones((21, 21), np.uint8))
    share.append((mask > 0).mean())
    # OpenMVS looks for the photo's name without its last ending.
    file = name if name.endswith('.JPG') else os.path.splitext(name)[0]
    cv2.imwrite(f'{out}/{file}.mask.png', mask)
print(f'{len(share)} masks, {np.mean(share) * 100:.0f}% of the photos is tower')

# A photo's name is followed by its mask's, each after its length. OpenDroneMap puts /code there.
with open(f'{project}/opensfm/undistorted/openmvs/scene.mvs', 'rb') as file:
    made = file.read()


def name_mask(found):
    mask = f'{out}/{found[1].decode()}.mask.png'.encode()
    return found[0][:-len(found[2])] + struct.pack('<Q', len(mask)) + mask


made, changed = re.subn(rb'([^/]{1,80})\.tif(\x05\0{7}/code)', name_mask, made)
assert changed == len(share), (changed, len(share))
with open(f'{out}/scene.mvs', 'wb') as file:
    file.write(made)
