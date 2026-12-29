# section.py cloud.ply out.jpg h0 h1: the section seen from above, with the taper taken out
import numpy as np,cv2,sys
a0=sys.argv; sys.argv=['x']; from sweepn import axes,F,c; sys.argv=a0
def ply(f):
    b=open(f,'rb'); n=0; props=[]
    while True:
        l=b.readline().decode('latin1').split()
        if l[:2]==['element','vertex']: n=int(l[2]); on=True
        elif l[:1]==['element']: on=False
        elif l[:1]==['property'] and on and l[1]!='list': props.append((l[2],{'float':'<f4','float32':'<f4','double':'<f8','uchar':'u1','uint8':'u1','int':'<i4','uint':'<u4'}[l[1]]))
        elif l[:1]==['property'] and on: raise SystemExit('list props '+str(l))
        elif l==['end_header']: break
    return np.fromfile(b,dtype=props,count=n)
if __name__=='__main__':
    d=ply(sys.argv[1]); print(d.dtype.names,len(d)); h0,h1=map(float,sys.argv[3:5])
    x,y,z=d['x'].astype(float),d['z']-132.0566,-d['y'].astype(float); g=(y>h0)&(y<h1)&(np.hypot(x-c[0],z-c[1])<6); x,y,z=x[g],y[g],z[g]; print(g.sum())
    N=np.array([axes(k)[0] for k in range(3)]); w=np.array([F[f'{k}_12_24'] for k in range(3)]); m=(h0+h1)/2
    # move each point sideways by the taper of the axis: shift solves n.(shift)=w1*(y-m)
    s=np.linalg.lstsq(N,w[:,1],rcond=None)[0]; r0=(w[:,2]+w[:,1]*m).mean(); print('mean face distance',r0,'lean',s,'taper',w[:,1])
    t=(w[:,1].mean())/r0; q=1/(1+t*(y-m)); u=(x-c[0])*q; v=(z-c[1])*q
    px=.004; S=2100; H=np.zeros((S,S)); i=((u/px)+S/2).astype(int); j=((v/px)+S/2).astype(int); ok=(i>=0)&(j>=0)&(i<S)&(j<S); np.add.at(H,(j[ok],i[ok]),1)
    im=(255*np.clip(np.log1p(H)/np.log1p(np.percentile(H[H>0],99.5)),0,1)).astype(np.uint8); im=cv2.applyColorMap(im,cv2.COLORMAP_INFERNO)
    for k in range(S//250+1): cv2.putText(im,f'{(k*250-S/2)*px:.1f}',(k*250,16),0,.5,(255,255,0),1); cv2.putText(im,f'{(k*250-S/2)*px:.1f}',(2,k*250+12),0,.5,(255,255,0),1)
    cv2.imwrite(sys.argv[2],im)
