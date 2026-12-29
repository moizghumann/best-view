"""Picks which photos to compare with which, for the thin steel of the tower.

OpenMVS compares each photo with the ones it shares most points with. Points are found on the ground
and hardly on the lattice, so it picks photos that see the same ground: from around a corner of the
tower, or 10 m up. A thin bar looks nothing alike in those. This picks the ones from nearly the same
direction, as seen from the tower. Runs inside the OpenDroneMap image: see scripts/tower-points.sh.
Usage: close_views.py <scene.mvs> <out folder> <first-last> ...    with the numbers of the photos to use.
Writes scene.mvs with those photos alone, and neighbours.txt.
"""
import re
import struct
import sys

import numpy as np

source, out, *ranges = sys.argv[1:]
ranges = [tuple(map(int, part.split('-'))) for part in ranges]
MOST = 5                # photos to compare each one with
BEST, LEAST, FARTHEST = 9, 3, 24    # degrees between two photos, as seen from the tower
NONE = 0xFFFFFFFF

scene = bytearray(open(source, 'rb').read())
version, = struct.unpack_from('<I', scene, 4)
assert scene[:4] == b'MVSI' and version == 6, version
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


poses = []
for _ in range(number()):               # platforms
    skip()
    for _ in range(number()):           # cameras: name, band, size, K, R, C
        skip()
        skip()
        at += 8 + 21 * 8
    count = number()                    # poses: R, C
    poses.append(np.frombuffer(scene, '<f8', count * 12, at).reshape(count, 12).copy())
    at += count * 96
used, turns, places = [], [], []
for image in range(number()):
    length = number()
    name = scene[at:at + length].decode()
    at += length
    skip()                              # the mask
    platform, _, pose = struct.unpack_from('<3I', scene, at)
    digits = int(re.search(r'DJI_(\d+)', name)[1])
    if any(first <= digits <= last for first, last in ranges):
        used.append(image)
        turns.append(poses[platform][pose][:9].reshape(3, 3))
        places.append(poses[platform][pose][9:])
    else:
        struct.pack_into('<I', scene, at + 8, NONE)     # a photo without a place is left out
    at += 16
head = bytes(scene[:at])
turns, places = np.array(turns), np.array(places)
keep = np.zeros(100_000, bool)
keep[used] = True

points, body = 0, []
for _ in range(number()):
    position = scene[at:at + 12]
    at += 12
    count = number()
    views = np.frombuffer(scene, '<u4', count * 2, at).reshape(count, 2)
    at += count * 8
    views = views[keep[views[:, 0]]]
    if len(views) > 1:
        body.append(bytes(position) + struct.pack('<Q', len(views)) + views.tobytes())
        points += 1
with open(f'{out}/scene.mvs', 'wb') as file:
    file.write(head + struct.pack('<Q', points) + b''.join(body) + struct.pack('<5Q', 0, 0, 0, 0, 0))
    file.write(np.eye(4).tobytes() + np.eye(3).tobytes() + np.zeros(6).tobytes())

# The middle of the tower at the height that each photo looks at.
aims = turns[:, 2]
flat = aims[:, :2] / np.hypot(*aims[:, :2].T)[:, None]
middle = np.median(places[:, :2], 0)
for _ in range(20):
    side = np.eye(2) - flat[:, :, None] * flat[:, None]
    miss = np.linalg.norm(np.einsum('nij,nj->ni', side, places[:, :2] - middle), axis=1)
    side = side / np.maximum(miss, 0.1)[:, None, None]
    middle = np.linalg.solve(side.sum(0), np.einsum('nij,nj->i', side, places[:, :2]))
away = np.hypot(*(middle - places[:, :2]).T)
target = np.c_[np.broadcast_to(middle, (len(used), 2)), places[:, 2] + away * aims[:, 2] / np.hypot(*aims[:, :2].T)]
lines, angles = [], []
for one in range(len(used)):
    a, b = places[one] - target[one], places - target[one]
    angle = np.degrees(np.arccos(np.clip(b @ a / np.linalg.norm(b, axis=1) / np.linalg.norm(a), -1, 1)))
    size = np.linalg.norm(b, axis=1) / np.linalg.norm(a)
    fits = np.flatnonzero((angle > LEAST) & (angle < FARTHEST) & (size > 0.6) & (size < 1.6))
    fits = fits[np.argsort(np.abs(np.log(angle[fits] / BEST)))][:MOST]
    if len(fits):
        lines.append(' '.join(str(used[n]) for n in [one, *fits]))
        angles.append(angle[fits])
with open(f'{out}/neighbours.txt', 'w') as file:
    file.write('\n'.join(lines) + '\n')
print(f'{len(used)} photos, {points} points, tower at {middle.round(2)}, '
      f'{len(lines)} photos with {np.mean([len(a) for a in angles]):.1f} others each, '
      f'{np.median(np.concatenate(angles)):.0f} degrees apart')
