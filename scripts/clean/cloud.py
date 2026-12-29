"""read(file): the points of a PLY file, without loading them all."""
import numpy as np
def read(p):
    r=open(p,'rb'); h=b''
    while not h.endswith(b'end_header\n'): h+=r.readline()
    n=int(h.split(b'element vertex ')[1].split()[0]); k={b'float32':'<f4',b'uint8':'u1',b'float':'<f4',b'uchar':'u1'}; f=[l.split() for l in h.split(b'\n') if l.startswith(b'property')]
    return np.memmap(p,np.dtype([(x[2].decode(),k[x[1]]) for x in f]),'r',len(h),(n,))
