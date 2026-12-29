"""Takes out the points that hang in the gaps of the lattice, and keeps the steel.

Where the photos could not tell a gap from the bars beside it, some of them may still agree on a
surface across it, in the colours of the street behind. A point like that is less certain than the
bars next to it, so each point is held to how certain the points around it are. OpenMVS has a filter
of its own, which takes out what other photos look past. On a lattice that is most of it.
Runs inside the OpenDroneMap image: see scripts/tower-points.sh.
Usage: clear_points.py <folder with scene_dense.ply and depthmaps/>    Writes points.ply there.
"""
import glob
import struct
import sys
from multiprocessing.pool import ThreadPool

import numpy as np

folder = sys.argv[1]
REACH = 12              # metres around the tower. The rest is not used.
CLOSE = 0.006           # how far apart, as a share of the distance, two depths of one surface may be
LEAST = 1.3             # how certain a point must be, by OpenMVS's own measure. Steel is 2 to 6.
SHARE = 0.5             # and what share of how certain the best points around it are
AROUND = 0.1            # metres: the size of the boxes compared, each with the 26 around it


def read_depths(path):
    raw = open(path, 'rb').read()
    _, kinds, _, width, height, across, down, _, _ = struct.unpack_from('<HBBIIIIff', raw)
    at = 28
    at += 2 + struct.unpack_from('<H', raw, at)[0]
    at += 4 + 4 * struct.unpack_from('<I', raw, at)[0]
    numbers = np.frombuffer(raw, '<f8', 21, at)
    lens = numbers[:9].reshape(3, 3) * np.array([[across / width], [down / height], [1]])
    assert kinds == 7, 'needs the depths, the directions and how certain they are'
    at += 21 * 8
    size = across * down
    return lens, numbers[9:18].reshape(3, 3), numbers[18:], \
        np.frombuffer(raw, '<f4', size, at).reshape(down, across), \
        np.frombuffer(raw, '<f4', size, at + 16 * size).reshape(down, across)


path = f'{folder}/scene_dense.ply'
raw = np.memmap(path, np.uint8, 'r')
head = bytes(raw[:1000])
start = head.index(b'end_header\n') + len(b'end_header\n')
count = int(head.split(b'element vertex ')[1].split()[0])
types = {b'float32': '<f4', b'float': '<f4', b'uint8': 'u1', b'uchar': 'u1'}
fields = [line.split() for line in head[:start].split(b'\n') if line.startswith(b'property')]
cloud = np.memmap(path, [(name.decode(), types[kind]) for _, kind, name in fields], 'r', start, (count,))

maps = sorted(glob.glob(f'{folder}/depthmaps/*.dmap'))
places = np.array([read_depths(path)[2] for path in maps])
aims = np.array([read_depths(path)[1][2] for path in maps])
# The tower stands where the photos' lines of sight, seen from above, come closest.
along = aims[:, :2] / np.hypot(*aims[:, :2].T)[:, None]
side = np.eye(2) - along[:, :, None] * along[:, None]
middle = np.linalg.solve(side.sum(0), np.einsum('nij,nj->i', side, places[:, :2]))
kept = []
for at in range(0, count, 2_000_000):
    part = np.array(cloud[at:at + 2_000_000])
    kept.append(part[np.hypot(part['x'] - middle[0], part['y'] - middle[1]) < REACH])
cloud = np.concatenate(kept)
points = np.stack([cloud['x'], cloud['y'], cloud['z']], 1)
print(f'{count} points, {len(points)} near the tower at {middle.round(2)}', flush=True)


def look(path):
    """Which points this photo sees, and how certain it is of each."""
    lens, turn, place, depths, sure = read_depths(path)
    down, across = depths.shape
    project = (lens @ turn).astype(np.float32)
    found, certain = [], []
    for at in range(0, len(points), 1_000_000):
        u, v, z = ((points[at:at + 1_000_000] - place.astype(np.float32)) @ project.T).T
        ahead = np.flatnonzero(z > 0.5)
        z = z[ahead]
        x, y = np.rint(u[ahead] / z), np.rint(v[ahead] / z)
        inside = (x >= 0) & (x < across) & (y >= 0) & (y < down)
        ahead, x, y, z = ahead[inside], x[inside].astype(int), y[inside].astype(int), z[inside]
        ok = np.abs(depths[y, x] - z) < CLOSE * z
        found.append(at + ahead[ok])
        certain.append(sure[y[ok], x[ok]])
    return np.concatenate(found), np.concatenate(certain)


seen, sure = np.zeros(len(points), np.uint16), np.zeros(len(points), np.float32)
with ThreadPool(4) as pool:
    for found, certain in pool.imap_unordered(look, maps):
        seen[found] += 1
        sure[found] += certain
sure /= np.maximum(seen, 1)

boxes = np.floor((points - points.min(0)) / AROUND).astype(np.int64) + 1
shape = boxes.max(0) + 2
box = np.ravel_multi_index(boxes.T, shape)
order = np.lexsort((sure, box))
names, first, size = np.unique(box[order], return_index=True, return_counts=True)
best = np.zeros(shape, np.float32)
# A box with hardly any points in it says little.
best.flat[names] = np.where(size >= 5, sure[order][first + ((size - 1) * 0.8).astype(int)], 0)
for axis in range(3):
    best = np.maximum(best, np.maximum(np.roll(best, 1, axis), np.roll(best, -1, axis)))
keep = sure >= np.maximum(LEAST, SHARE * best.flat[box])
print(f'{keep.sum()} points kept, {(~keep).mean() * 100:.0f}% taken out')
with open(f'{folder}/points.ply', 'wb') as file:
    file.write(head[:start].replace(b'element vertex %d' % count, b'element vertex %d' % keep.sum()))
    cloud[keep].tofile(file)
