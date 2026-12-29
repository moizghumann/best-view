from where import FITTED; import sys,glob; import numpy as np,cv2; from fit import *
W,H=2736,1824; f=S._F*W; K=np.array([[f,0,(W-1)/2],[0,f,(H-1)/2],[0,0,1]]); Ki=np.linalg.inv(K)
P={g[-8:-4]:dict(np.load(g)) for g in glob.glob('clean/pose/[0-9][0-9][0-9][0-9].npz')}; print(len(P))
grp=lambda n:('f2' if n<107 else 'f5' if n<193 else 'f7' if n<347 else 'f10' if n<440 else 'f10b') if n<503 else 'f9a' if n<859 else 'f9 bad' if n<873 else 'f9b'
from collections import defaultdict
g=defaultdict(list)
for n,o in P.items(): g[grp(int(n))].append((*o['cm'],float(np.linalg.norm(o['C']-o['C0']))*100,float(o['before']),float(o['after']),float(o['off'])))
for k,v in g.items(): v=np.array(v); print(k,len(v),'on tower, median right/up',np.median(v[:,:2],0).round(1),'size: median %.1f, worst %.1f cm'%(np.median(np.hypot(v[:,0],v[:,1])),np.hypot(v[:,0],v[:,1]).max()),'match %.2f -> %.2f'%tuple(np.median(v[:,3:5],0)))
print('match got worse:',[n for n,o in P.items() if o['after']<o['before']])
names=[l.split() for l in open('straight/near/neighbours.txt')]; ids=[str(n)[4:8] for n in np.load(FITTED+'cameras.npz')['names']]
# which number is which photo in scene.mvs
import re
raw=open('straight/near/scene.mvs','rb').read(); order=[m.decode() for m in re.findall(rb'images/DJI_(\d{4})\.JPG\.tif',raw)]; assert len(order)==445
nb={order[int(l[0])]:[order[int(x)] for x in l[1:]] for l in names}
sift=cv2.SIFT_create(6000,contrastThreshold=.02); fc={}
def feat(n):
    if n not in fc:
        im=grey('DJI_'+n,2); m=cv2.imread(f'straight/tower-masks-1/DJI_{n}.JPG.mask.png',0); m=cv2.resize(m,(W,H),interpolation=cv2.INTER_NEAREST); k,d=sift.detectAndCompute(im,(m>0).astype(np.uint8)*255); fc[n]=(np.array([a.pt for a in k]),d)
    return fc[n]
def F(a,b,new):
    s='' if new else '0'; Ra,Ca,Rb,Cb=P[a]['R'+s],P[a]['C'+s],P[b]['R'+s],P[b]['C'+s]; t=Rb@(Ca-Cb); R=Rb@Ra.T; tx=np.array([[0,-t[2],t[1]],[t[2],0,-t[0]],[-t[1],t[0],0]]); return Ki.T@tx@R@Ki
def dist(F,p,q): p,q=np.c_[p,np.ones(len(p))],np.c_[q,np.ones(len(q))]; l=p@F.T; m=q@F; v=(q*l).sum(1); return np.abs(v)/np.sqrt((l[:,:2]**2).sum(1)/2+(m[:,:2]**2).sum(1)/2)
rng=np.random.default_rng(0); res=defaultdict(list)
for a in sys.argv[1].split(','):
    for b in nb[a][:2]:
        (p,da),(q,db)=feat(a),feat(b); 
        if da is None or db is None or len(da)<50 or len(db)<50: continue
        m=[x for x,y in cv2.BFMatcher().knnMatch(da,db,k=2) if x.distance<.72*y.distance]
        if len(m)<25: continue
        p,q=p[[x.queryIdx for x in m]],q[[x.trainIdx for x in m]]; e0,e1=dist(F(a,b,False),p,q),dist(F(a,b,True),p,q); k=np.minimum(e0,e1)<25; e0,e1=e0[k],e1[k]; res[grp(int(a))].append((np.median(e0),np.median(e1),(e0<1.5).mean(),(e1<1.5).mean(),k.sum()))
        print(a,b,k.sum(),'matches  off by %.2f -> %.2f px, within 1.5 px: %.0f%% -> %.0f%%'%(np.median(e0),np.median(e1),(e0<1.5).mean()*100,(e1<1.5).mean()*100),flush=True)
for k,v in res.items(): print(k,len(v),'pairs, mean',np.mean(np.array(v)[:,:4],0).round(2))
