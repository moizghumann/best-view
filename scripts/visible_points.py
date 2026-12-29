"""Works out which photos see each point near the tower, and writes that for OpenMVS to mesh.

OpenDroneMap's own mesh is made for the ground, and turns steel lattice into blobs. OpenMVS makes a
better one, but it has to know which photos see each point, and the cloud that OpenDroneMap leaves
no longer says so. The depth maps do: a photo sees a point if its depth there is the point's.
Runs inside the OpenDroneMap image: see scripts/tower-mesh.sh.
Usage: visible_points.py <project folder> <folder in it with the points>
Writes tower-mesh/cloud.mvs, and tower-mesh/middle.txt with where the tower stands.
"""
import glob
import os
import struct
import sys

import numpy as np

project, source = sys.argv[1:]
source = f'{project}/{source}'
REACH = 20              # metres around the tower to make a mesh of
mvs = f'{project}/opensfm/undistorted/openmvs'
# How far apart, as a share of the distance, two depths may be and still be the same surface.
CLOSE = 0.006
# Metres around the tower where every point counts, and how many are enough for the ground outside it.
STEEL = 7.5
GROUND = 600_000


def read_cloud(path):
    raw = open(path, 'rb').read()
    start = raw.index(b'end_header\n') + len(b'end_header\n')
    count = int(raw[:start].split(b'element vertex ')[1].split()[0])
    kinds = {b'float32': '<f4', b'float': '<f4', b'uint8': 'u1', b'uchar': 'u1'}
    fields = [line.split() for line in raw[:start].split(b'\n') if line.startswith(b'property')]
    cloud = np.frombuffer(raw, [(name.decode(), kinds[kind]) for _, kind, name in fields], count, start)
    return np.stack([cloud['x'], cloud['y'], cloud['z']], 1)


def read_depths(path):
    raw = open(path, 'rb').read()
    _, _, _, width, height, across, down, _, _ = struct.unpack_from('<HBBIIIIff', raw)
    at = 28
    at += 2 + struct.unpack_from('<H', raw, at)[0]
    ids = struct.unpack_from('<I', raw, at)[0]
    image, = struct.unpack_from('<I', raw, at + 4)
    at += 4 + 4 * ids
    numbers = np.frombuffer(raw, '<f8', 21, at)
    at += 21 * 8
    lens = numbers[:9].reshape(3, 3) * np.array([[across / width], [down / height], [1]])
    return image, lens, numbers[9:18].reshape(3, 3), numbers[18:], \
        np.frombuffer(raw, '<f4', across * down, at).reshape(down, across)


# The first is from scripts/tower-points.sh, the other from OpenDroneMap itself.
file = next(path for path in (f'{source}/points.ply', f'{source}/scene_dense_dense_filtered.ply') if os.path.exists(path))
points = read_cloud(file)
# The tower is the one thing near the middle of the flights that is taller than the trees.
cameras = np.mean([read_depths(path)[3] for path in glob.glob(f'{source}/depthmaps/*.dmap')], 0)
around = points[np.hypot(*(points[:, :2] - cameras[:2]).T) < 40]
high = around[around[:, 2] > np.percentile(around[:, 2], 20) + 25]
east, north = middle = np.median(high[:, :2], 0)
np.savetxt(f'{project}/tower-mesh/middle.txt', middle)
print(f'tower at {east:.2f} m east, {north:.2f} m north')
away = np.hypot(points[:, 0] - east, points[:, 1] - north)
steel, ground = points[away < STEEL], points[(away >= STEEL) & (away < REACH)]
points = np.concatenate([steel, np.random.default_rng(1).permutation(ground)[:GROUND]])
seen_point, seen_image = [], []
for path in sorted(glob.glob(f'{source}/depthmaps/*.dmap')):
    image, lens, turn, place, depths = read_depths(path)
    local = (points - place) @ turn.T
    ahead = np.flatnonzero(local[:, 2] > 0.5)
    u, v, z = (local[ahead] @ lens.T).T
    x, y = np.rint(u / z).astype(int), np.rint(v / z).astype(int)
    down, across = depths.shape
    inside = (x >= 0) & (x < across) & (y >= 0) & (y < down)
    ahead, x, y, z = ahead[inside], x[inside], y[inside], z[inside]
    ok = np.abs(depths[y, x] - z) < CLOSE * z
    seen_point.append(ahead[ok].astype(np.int32))
    seen_image.append(np.full(ok.sum(), image, np.uint32))
seen_point, seen_image = np.concatenate(seen_point), np.concatenate(seen_image)
order = np.lexsort((seen_image, seen_point))
seen_point, seen_image = seen_point[order], seen_image[order]
views = np.bincount(seen_point, minlength=len(points))

keep = views >= 2
seen_image = seen_image[keep[seen_point]]
points, views = points[keep], views[keep]
print(f'{len(keep)} points, {len(points)} seen in two photos or more, {views.mean():.1f} photos each')

# The scene that OpenMVS started from has the cameras. Keep that part and put these points after it.
# The layout is in OpenMVS, libs/MVS/Interface.h.
scene = open(f'{mvs}/scene.mvs', 'rb').read()
assert scene[:4] == b'MVSI'
version, = struct.unpack_from('<I', scene, 4)
at = 12


def number():
    global at
    at += 8
    return struct.unpack_from('<Q', scene, at - 8)[0]


def skip(size=1):
    """Skips a list, given the bytes that each thing in it takes. Text is a list of letters."""
    global at
    count = number()
    at += count * size


for _ in range(number()):               # platforms
    skip()
    for _ in range(number()):           # cameras: names, size, K, R, C
        skip()
        if version > 3:
            skip()
        at += (8 if version > 0 else 0) + 21 * 8
    skip(12 * 8)                        # poses: R, C
for _ in range(number()):               # images
    skip()
    if version > 4:
        skip()
    at += 12 + (4 if version > 2 else 0)
    if version > 6:
        at += 12
        skip(24)
sparse = number()
assert 0 < sparse < 50_000_000, sparse
at -= 8

# Each point is x, y, z, how many views, and then the image and its weight for each view.
starts = np.concatenate([[0], np.cumsum(20 + 8 * views)])
body = np.zeros(starts[-1] // 4, '<u4')
word = starts[:-1] // 4
for axis in range(3):
    body[word + axis] = points[:, axis].astype('<f4').view('<u4')
body[word + 3] = views
first = np.concatenate([[0], np.cumsum(views)])[:-1]
slot = np.repeat(word + 5, views) + 2 * (np.arange(len(seen_image)) - np.repeat(first, views))
body[slot] = seen_image
body[slot + 1] = np.float32(1).view('<u4')
with open(f'{project}/tower-mesh/cloud.mvs', 'wb') as file:
    file.write(scene[:at])
    file.write(struct.pack('<Q', len(points)))
    file.write(body.tobytes())
    file.write(struct.pack('<5Q', 0, 0, 0, 0, 0))   # no normals, colours or lines
    if version > 1:
        file.write(np.eye(4).tobytes())
    if version > 5:
        file.write(np.eye(3).tobytes() + np.zeros(6).tobytes())
