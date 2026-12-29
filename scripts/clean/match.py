"""match.py part of parts: feature matches on the tower between photos that see the same side, kept in clean/pose/m/"""
import sys,glob,os,re; import numpy as np,cv2; from fit import *
cv2.setNumThreads(1); os.makedirs('clean/pose/m',exist_ok=True); part,parts=int(sys.argv[1]),int(sys.argv[2]); W,H=2736,1824; f=S._F*W
P={n[4:]:(np.array(p['position']),S.camera(p,W,H)) for n,p in S.ph.items()}; ids=sorted(P)
raw=open('straight/near/scene.mvs','rb').read(); order=[m.decode() for m in re.findall(rb'images/DJI_(\d{4})\.JPG\.tif',raw)]
pairs=set()
for l in open('straight/near/neighbours.txt'): l=l.split(); pairs|={tuple(sorted((order[int(l[0])],order[int(x)]))) for x in l[1:]}
for a,b in zip(ids,ids[1:]):
    if int(b)-int(a)<4: pairs.add((a,b))
for a,b in zip(ids,ids[2:]):
    if int(b)-int(a)<4: pairs.add((a,b))
pairs=sorted(pairs); mine=[p for i,p in enumerate(pairs) if i*parts//len(pairs)==part]; print(len(pairs),'pairs,',len(mine),'here',flush=True)
sift=cv2.SIFT_create(5000,contrastThreshold=.02); fc={}
def feat(n):
    if n not in fc:
        if len(fc)>60: fc.pop(next(iter(fc)))
        im=cv2.resize(cv2.imread(f'straight/flat/DJI_{n}.jpg',0),(W,H),interpolation=cv2.INTER_AREA); m=cv2.imread(f'straight/tower-masks-1/DJI_{n}.JPG.mask.png',0); m=cv2.resize(m,(W,H),interpolation=cv2.INTER_NEAREST); k,d=sift.detectAndCompute(im,(m>0).astype(np.uint8)*255); fc[n]=(np.array([a.pt for a in k]),d)
    return fc[n]
for a,b in mine:
    o=f'clean/pose/m/{a}-{b}.npy'
    if os.path.exists(o) and os.path.getsize(o)>=128:
        try: np.load(o); continue
        except Exception: pass
    (p,da),(q,db)=feat(a),feat(b); r=np.zeros((0,4))
    if da is not None and db is not None and len(da)>20 and len(db)>20:
        m=[x for x,y in cv2.BFMatcher().knnMatch(da,db,k=2) if x.distance<.75*y.distance]; back={x.queryIdx:x.trainIdx for x in cv2.BFMatcher().match(db,da)}; m=[x for x in m if back.get(x.trainIdx)==x.queryIdx]
        if m: r=np.array([[*p[x.queryIdx],*q[x.trainIdx]] for x in m])
    np.save(o,r.astype(np.float32))
print('done')
