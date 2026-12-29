# sector.py NAME out: a mount seen square from outside (colour of the outermost points) over its plan; u right, v outwards, metres
import numpy as np,cv2,sys
SEC={'AN':((.2,-3.3),(-.047,-1),(56.6,60.4)),'AW':((-1.5,1.6),(-.87,.49),(56.6,60.4)),'AE':((4.0,.4),(.91,.40),(56.6,60.4)),
 'BN':((-.2,-3.5),(-.08,-1),(46.6,50.6)),'BW':((-1.3,1.7),(-.70,.71),(46.6,50.6)),'BE':((3.9,.3),(.93,.36),(46.6,50.6)),
 'CN':((.4,-4.5),(.41,-.91),(38.6,42.6)),'CW':((-2.4,1.6),(-1,.06),(38.6,42.6)),'CE':((4.2,1.1),(.57,.82),(38.6,42.6))}
def frame(s): o,d,h=SEC[s]; d=np.array(d,float); d/=np.linalg.norm(d); return np.array(o),np.array([d[1],-d[0]]),d,h
def local(s,X): o,a,d,h=frame(s); q=X[:,[0,2]]-o; return np.stack([q@a,X[:,1],q@d],1)
def world(s,u,h,v): o,a,d,_=frame(s); p=o+np.asarray(u)[...,None]*a+np.asarray(v)[...,None]*d; return np.stack([p[...,0],np.broadcast_to(h,p.shape[:-1]),p[...,1]],-1)
def load():
    D=np.load('clean/ant.npz'); return D['X'].astype(float),D['C']
if __name__=='__main__':
    X,C=load()
    for s in sys.argv[2:]:
        L=local(s,X); h0,h1=SEC[s][2]; R=2.7; px=.0036; W=int(2*R/px); m=(abs(L[:,0])<R)&(L[:,1]>h0)&(L[:,1]<h1)&(L[:,2]>-1.7)&(L[:,2]<1.1); l=L[m]; c=C[m]
        H=int((h1-h0)/px); im=np.zeros((H,W,3),np.uint8); i=((l[:,0]+R)/px).astype(int); j=((h1-l[:,1])/px).astype(int); o=np.argsort(l[:,2]); im[np.clip(j[o],0,H-1),np.clip(i[o],0,W-1)]=c[o][:,::-1]
        hp=int(2.8/px); pl=np.zeros((hp,W)); np.add.at(pl,(np.clip(((l[:,2]+1.7)/px).astype(int),0,hp-1),np.clip(i,0,W-1)),1); pl=cv2.applyColorMap((255*np.clip(np.log1p(pl)/np.log1p(np.percentile(pl[pl>0],98)),0,1)).astype(np.uint8),cv2.COLORMAP_INFERNO)
        for g in np.arange(-2.5,2.6,.25):
            x=int((g+R)/px); cv2.line(im,(x,0),(x,H if g%1==0 else 10),(70,70,70) if g%1==0 else (0,255,255),1); cv2.line(pl,(x,0),(x,hp),(60,60,60) if g%.5==0 else (30,30,30),1); cv2.putText(im,f'{g:g}',(x+2,24),0,.45,(0,255,255),1); cv2.putText(pl,f'{g:g}',(x+2,12),0,.45,(255,255,0),1)
        for g in np.arange(np.ceil(h0*4)/4,h1,.25): y=int((h1-g)/px); cv2.line(im,(0,y),(W if g%.5==0 else 14,y),(70,70,70),1); cv2.putText(im,f'{g:g}',(2,y-2),0,.45,(0,255,255),1)
        for g in np.arange(-1.5,1.1,.25): y=int((g+1.7)/px); cv2.line(pl,(0,y),(W,y),(60,60,60) if g%.5==0 else (30,30,30),1); cv2.putText(pl,f'{g:g}',(2,y-2),0,.45,(255,255,0),1)
        cv2.putText(im,s,(W//2,60),0,1,(255,255,255),2); cv2.imwrite(sys.argv[1]+s+'.jpg',np.vstack([im,pl]))
