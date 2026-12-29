"""Lays the photos on one side of the tower, as if each were a slide projected on it."""
from where import FITTED; import numpy as np,cv2,json,sys
_d=np.load(FITTED+'cameras.npz'); _n=[n[:8] for n in _d['names']]; _F=float(_d['F']); _M=np.array([[1.,0,0],[0,0,-1],[0,1,0]]); UP=132.0566
ph={n:{'id':n,'position':[C[0],C[2]-UP,-C[1]],'aspect':1.5,'k':i,'flight':0} for i,(n,C) in enumerate(zip(_n,_d['C']))}
import os
def photo(i,grey=True): return cv2.imread(f'straight/flat/{i}.jpg',0 if grey else 1)
def ROT(q):
    x,y,z,w=q
    return np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])
c=np.array([.45,-.85]); a=-1.912; F=dict(np.load(FITTED+'faces.npz'))
def axes(k):
    t=a+k*2*np.pi/3+np.pi/3; n=np.array([np.cos(t),np.sin(t)]); return n,np.array([-n[1],n[0]])
def plane(k,w,off=0.):
    """columns: per metre along the side, per metre up, at zero"""
    n,s=axes(k); return np.array([[s[0]+n[0]*w[0],n[0]*w[1],c[0]+n[0]*(w[2]+off)],[0,1,0],[s[1]+n[1]*w[0],n[1]*w[1],c[1]+n[1]*(w[2]+off)]])
def grid(M,e0,h1,px):   # pixel (u,v) -> plane coordinates
    return M@np.array([[px,0,e0],[0,-px,h1],[0,0,1]])
def camera(p,W,H):
    R=_d['R'][p['k']]; C=np.array(p['position']); f=_F*W
    return np.array([[f,0,W/2-.5],[0,f,H/2-.5],[0,0,1]])@(R@_M)@np.c_[np.eye(3),-C]
def homography(p,W,H,G):
    P=camera(p,W,H); return P[:,:3]@G+np.outer(P[:,3],[0,0,1])
def pick(k,w,e0,e1,h0,h1,most=1.0,side=1):
    """photos that see this patch, with the size in cm of a photo pixel on it"""
    n,s=axes(k); M=plane(k,w); got=[]
    for i,p in ph.items():
        W=5472;H=round(W/p['aspect']); A=homography(p,W,H,M); q=A@np.array([[e0,e1,e0,e1,(e0+e1)/2],[h0,h0,h1,h1,(h0+h1)/2],[1]*5]); 
        if (q[2]<=1).any(): continue
        u=q[:2]/q[2]; ok=((u[0]>0)&(u[0]<W)&(u[1]>0)&(u[1]<H))
        if not ok[4] or ok.sum()<3: continue
        m=np.array([(e0+e1)/2,(h0+h1)/2,1]); z=A@m; J=(A[:2,:2]*z[2]-np.outer(z[:2],A[2,:2]))/z[2]**2; cm=100/np.linalg.svd(J)[1][1]
        out=(np.array(p['position'])[[0,2]]-(M@m)[[0,2]])@n
        if cm<most and out*side>0: got.append((cm,i,p['flight'],out,p['position'][1]))
    return sorted(got)
