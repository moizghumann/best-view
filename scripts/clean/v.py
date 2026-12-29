import numpy as np
raw=np.memmap('full/tower-1/scene_dense.ply',np.uint8,'r'); h=bytes(raw[:1000]); e=h.index(b'end_header\n')+11; n=int(h.split(b'element vertex ')[1].split()[0])
c=np.memmap('full/tower-1/scene_dense.ply',np.dtype([('p','<f4',3),('c','u1',3),('n','<f4',3),('v','u1')]),'r',e,(n,)); P=[]
for i in range(0,n,2_000_000):
    b=np.array(c[i:i+2_000_000]); P.append(b[np.hypot(b['p'][:,0]-.12,b['p'][:,1]-.12)<9])
b=np.concatenate(P); z=b['p'][:,2]-132.21
for lo,hi in ((2,12),(12,22),(22,40),(40,60)):
    m=(z>lo)&(z<hi); print(lo,hi,m.sum(),np.bincount(b['v'][m],minlength=12)[:12])
np.save('near1.npy',b)
