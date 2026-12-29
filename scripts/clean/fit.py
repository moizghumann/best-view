"""Fits straight steel parts to the edges seen in many photos at once. A part is a set of parallel 3D edge lines or a round tube."""
import sys,os,numpy as np,cv2
_a=sys.argv; sys.argv=['x']; import sweepn as S; sys.argv=_a
from sweepn import F,axes,plane,c
_cache={}
def grey(n,s):
    k=(n,s)
    if k not in _cache:
        if len(_cache)>110: _cache.clear()
        im=cv2.imread(f'straight/flat/{n}.jpg',0); im=cv2.resize(im,None,fx=.5,fy=.5,interpolation=cv2.INTER_AREA) if s!=1 else im; _cache[k]=im
    return _cache[k]
def cams(X0,X1,count=14,near=3.,far=26.,away=None,least=1.4):
    """photos that see the whole of this part, the best first; away: a direction the photo has to be on"""
    X=np.array([X0+(X1-X0)*t for t in np.linspace(0,1,9)]); mid=X.mean(0); d=(X1-X0)/np.linalg.norm(X1-X0); got=[]
    for n,p in S.ph.items():
        W,H=2736,1824; P=S.camera(p,W,H); q=np.c_[X,np.ones(9)]@P.T
        if (q[:,2]<near).any() or q[:,2].mean()>far: continue
        u=q[:,:2]/q[:,2:]; ok=((u>8)&(u<[W-9,H-9])).all(1).mean()
        C=np.array(p['position']); v=(C-mid)/np.linalg.norm(C-mid)
        if away is not None and v@away<-.45: continue
        cm=S._F*W/q[:,2].mean()/100*np.sqrt(max(1-(v@d)**2,.01))
        if ok<.3 or cm<least/2: continue
        got.append((cm*ok,n,P,v))
    got.sort(key=lambda g:-g[0]); keep=[]
    for g in got:     # spread them around the part
        if all(g[3]@k[3]<np.cos(np.radians(1.5)) for k in keep): keep.append(g)
        if len(keep)==count: break
    return keep
def sample(im,u,v):
    r=cv2.remap(im,u.astype(np.float32),v.astype(np.float32),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    if im.dtype==np.int16: r/=64
    r[(u<1)|(v<1)|(u>im.shape[1]-2)|(v>im.shape[0]-2)]=np.nan; return r
def soft(n,blur):
    k=(n,'b',blur)
    if k not in _cache: g=grey(n,2); _cache[k]=cv2.GaussianBlur(g.astype(np.int16)*64,(0,0),blur)
    return _cache[k]
def edges(C,L0,L1,r,blur,m=60):
    """how clearly both sides of a line (r: half width in metres, 0 = a single edge) show up as edges; averaged over photos"""
    t=np.linspace(.02,.98,m)[:,None]; X=L0+(L1-L0)*t; tot=[]
    for _,n,P,_v in C:
        im=soft(n,blur)
        q=np.c_[X,np.ones(m)]@P.T; u=q[:,:2]/q[:,2:]; d=u[-1]-u[0]; d/=np.linalg.norm(d)+1e-9; nn=np.array([-d[1],d[0]]); z=q[:,2]; f=np.linalg.norm(P[0,:3]); f=S._F*2736
        e=[]
        for side in ((-1,1) if r else (0,)):
            o=(side*r*f/z)[:,None]*nn; g=max(.8,blur); a=u+o-nn*g; b=u+o+nn*g
            x=sample(im,a[None,:,0],a[None,:,1])[0]-sample(im,b[None,:,0],b[None,:,1])[0]; e.append(x)
        e=np.array(e); ok=~np.isnan(e).any(0)
        if ok.sum()<m*.3: continue
        # an edge keeps its sign along the part; clutter does not
        w=np.array([abs(np.tanh(np.nan_to_num(x[ok])/25).reshape(-1)[:ok.sum()//6*6].reshape(6,-1).mean(1)).mean() for x in e]); tot.append(np.sqrt(np.prod(w)) if len(w)==2 else w[0])
    return np.mean(tot) if tot else 0.
def solve(score,x,steps,verbose=False):
    """coordinate and pattern search"""
    x=np.array(x,float); b=score(x); k=len(x); D=[s*np.eye(k)[i] for i in range(k) for s in (1,-1)]+[np.r_[[s if i%2==j and i<4 else 0 for i in range(k)]] for j in (0,1) for s in (1,-1)]
    for h in steps:
        for _ in range(12):
            y=[(score(x+h*d),i) for i,d in enumerate(D)]; m,i=max(y)
            if m<=b*1.0005: break
            x=x+h*D[i]; b=m
    return x,b
