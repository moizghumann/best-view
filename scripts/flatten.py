"""Removes the lens distortion from the full-size photos of a reconstruction, with the lens it found.

The picture is enlarged by the percent or two that it takes to have no empty edge. Runs inside the
OpenDroneMap image, which has OpenCV: see scripts/flatten.sh. Reads images/ and
opensfm/reconstruction.json, and writes flat/<photo>.jpg and flat/camera.json with the new focal
length, as a share of the photo's longer side.
"""
import json
import os
import sys
from multiprocessing.pool import ThreadPool

import cv2
import numpy as np

project = sys.argv[1]
only = sys.argv[2:]
reconstruction = json.load(open(f'{project}/opensfm/reconstruction.json'))[0]
(lens,) = reconstruction['cameras'].values()
assert lens['projection_type'] == 'brown', lens['projection_type']
width, height = lens['width'], lens['height']
size = max(width, height)
middle = np.array([(width - 1) / 2, (height - 1) / 2])


def source(pixels, focal):
    """Where in the real photo each pixel of the flat one is."""
    x, y = ((pixels - middle) / (size * focal)).T
    r2 = x * x + y * y
    bend = 1 + r2 * (lens['k1'] + r2 * (lens['k2'] + r2 * lens['k3']))
    px = x * bend + 2 * lens['p1'] * x * y + lens['p2'] * (r2 + 2 * x * x)
    py = y * bend + 2 * lens['p2'] * x * y + lens['p1'] * (r2 + 2 * y * y)
    return np.stack([px * lens['focal_x'] + lens['c_x'], py * lens['focal_y'] + lens['c_y']], 1) * size + middle


across, down = np.arange(width), np.arange(height)
border = np.concatenate([
    np.stack([across, across * 0], 1), np.stack([across, across * 0 + height - 1], 1),
    np.stack([down * 0, down], 1), np.stack([down * 0 + width - 1, down], 1)]).astype(float)
focal = lens['focal_x']
while True:
    at = source(border, focal)
    if (at >= 0).all() and (at <= [width - 1, height - 1]).all():
        break
    focal += 0.0005

grid = np.stack(np.meshgrid(across, down), -1).reshape(-1, 2).astype(np.float32)
at = source(grid, focal).astype(np.float32).reshape(height, width, 2)
maps = cv2.convertMaps(at[..., 0], at[..., 1], cv2.CV_16SC2)
del grid, at

out = f'{project}/flat'
os.makedirs(out, exist_ok=True)


def flatten(name):
    photo = cv2.imread(f'{project}/images/{name}', cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION)
    assert photo.shape[:2] == (height, width), (name, photo.shape)
    flat = cv2.remap(photo, *maps, cv2.INTER_CUBIC)
    cv2.imwrite(f'{out}/{os.path.splitext(name)[0]}.jpg', flat, [cv2.IMWRITE_JPEG_QUALITY, 92])


names = only or sorted(reconstruction['shots'])
cv2.setNumThreads(1)
with ThreadPool(4) as pool:
    pool.map(flatten, names, chunksize=1)
json.dump({'focal': focal}, open(f'{out}/camera.json', 'w'))
print(f'{len(names)} photos, enlarged {(focal / lens["focal_x"] - 1) * 100:.1f}%')
