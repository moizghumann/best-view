"""Makes the project `straight` from `all`: photos as if each were taken in one instant, with the positions of roll.py.

Where a pixel belongs depends on how far away the thing in it is. The near side of the tower is what counts,
so that is the distance used. python3 straighten.py all straight
"""
import json,os,sys,shutil,struct,numpy as np,cv2
from multiprocessing.pool import ThreadPool
src,out=sys.argv[1:3]; sys.argv=['roll.py',src]
code=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'roll.py')).read(); g_={}; exec(compile(code[:code.index('def report(tag)')],'roll','exec'),g_)
ids=np.array(list(g_['P']))[g_['keep']][g_['used']]; X_old=g_['X']; img,trk=g_['img'],g_['trk']; d=np.load(f'{src}/roll.npz'); X,R,C,V,W,I=[d[k] for k in 'XRCVWI']; names=list(d['names']); assert len(ids)==len(X)==len(X_old)
# back into the frame that everything else is in: the ground and the houses stay where they were
still=~d['tower']&(np.hypot(X[:,0],X[:,1])<60); a,b=X[still],X_old[still]; k=np.ones(len(a),bool)
for _ in range(8):
    ma,mb=a[k].mean(0),b[k].mean(0); U,S,T=np.linalg.svd((b[k]-mb).T@(a[k]-ma)); D=np.diag([1,1,np.sign(np.linalg.det(U@T))]); Q=U@D@T; s=np.trace(np.diag(S)@D)/((a[k]-ma)**2).sum(); m=mb-s*Q@ma; e=np.linalg.norm(s*a@Q.T+m-b,axis=1); k=e<np.median(e)*2.5
print('frame: scale',s,'turn deg',np.degrees(np.linalg.norm(cv2.Rodrigues(Q)[0])).round(4),'ground differs by',np.median(e).round(3),'m')
X=s*X@Q.T+m; C=s*C@Q.T+m; V=s*V@Q.T; R=R@Q.T; t=d['tower']; print('tower points moved, median',np.median(np.linalg.norm(X-X_old,axis=1)[t]).round(3)); 
# the three sides of the tower
F=dict(np.load('faces.npz')); c=np.array([.45,-.85]); planes=[]
for j in range(3):
    ang=-1.912+j*2*np.pi/3+np.pi/3; n=np.array([np.cos(ang),np.sin(ang)]); s_=np.array([-n[1],n[0]]); w=F[f'{j}_12_24']; h0=132.0566
    # (p-c).n - w0 (p-c).s - w1 h - w2 < 0 inside; world x = east, z = -north
    a_=n-w[0]*s_; planes.append([a_[0],-a_[1],-w[1],-(a_@c)-w[2]+w[1]*h0])
planes=np.array(planes); axis=np.array([c[0],-c[1]])
def depth(rays,eye):
    q=rays@planes[:,:3].T; g=planes[:,:3]@eye+planes[:,3]; with_=-g/np.where(abs(q)<1e-9,1e-9,q); enter=np.where(q<0,with_,-1e9).max(-1); leave=np.where(q>0,with_,1e9).min(-1); near=np.clip(((axis-eye[:2])*rays[...,:2]).sum(-1)/np.maximum((rays[...,:2]**2).sum(-1),.05),2,60)
    far=np.linalg.norm(eye[:2]-axis); return np.clip(np.where((enter>1)&(enter<leave),enter,near),1.5,far*1.6)
f,cx,cy,k1,k2,p1,p2,k3=I; WID,HEI=5472,3648; FOC=.8266169896276337+.003; mid=np.array([(WID-1)/2,(HEI-1)/2])
def rot(w): return cv2.Rodrigues(w)[0]
def where_raw(i,uv):
    q=np.c_[(uv-mid)/(WID*FOC),np.ones(len(uv))]; rays=q@R[i]; P=C[i]+rays*depth(rays,C[i])[:,None]; tau=(uv[:,1]-mid[1])/HEI
    # the turn during reading, in steps: 9 of them and what lies between
    st=np.linspace(-.6,.6,13); Rs=np.array([rot(W[i]*t_)@R[i] for t_ in st])
    for _ in range(4):
        r=P-C[i]-V[i]*tau[:,None]; x=(tau.clip(-.599,.599)+.6)/.1; a=x.astype(int); b_=(x-a)[:,None]; z=np.einsum('nij,nj->ni',Rs[a],r)*(1-b_)+np.einsum('nij,nj->ni',Rs[a+1],r)*b_
        x_,y_=z[:,0]/z[:,2],z[:,1]/z[:,2]; r2=x_*x_+y_*y_; dd=1+r2*(k1+r2*(k2+r2*k3)); u=f*(x_*dd+2*p1*x_*y_+p2*(r2+2*x_*x_))+cx; v=f*(y_*dd+2*p2*x_*y_+p1*(r2+2*y_*y_))+cy; tau=v*WID/HEI
    return np.c_[u*WID+mid[0],v*WID+mid[1]]
def one(i,save=True):
    st=12; gu,gv=np.meshgrid(np.arange(0,WID+st,st),np.arange(0,HEI+st,st)); m_=where_raw(i,np.c_[gu.ravel(),gv.ravel()].astype(float)).reshape(*gu.shape,2).astype(np.float32)
    # from the coarse grid to every pixel
    x,y=np.meshgrid(np.arange(WID,dtype=np.float32)/st,np.arange(HEI,dtype=np.float32)/st); full=cv2.remap(m_,x,y,cv2.INTER_LINEAR)
    photo=cv2.imread(f'{src}/images/{names[i]}',cv2.IMREAD_COLOR|cv2.IMREAD_IGNORE_ORIENTATION); flat=cv2.remap(photo,full,None,cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)
    cv2.imwrite(f'{out}/flat/{names[i][:-4]}.jpg',flat,[cv2.IMWRITE_JPEG_QUALITY,93]); cv2.imwrite(f'{out}/opensfm/undistorted/images/{names[i]}.tif',cv2.resize(flat,(WID//2,HEI//2),interpolation=cv2.INTER_AREA))
    e=(m_<0).any(-1)|(m_[...,0]>WID-1)|(m_[...,1]>HEI-1); return e.mean()
os.makedirs(f'{out}/flat',exist_ok=True); os.makedirs(f'{out}/opensfm/undistorted/images',exist_ok=True); os.makedirs(f'{out}/opensfm/undistorted/openmvs',exist_ok=True)
for n in os.listdir(f'{src}/opensfm'):
    p=f'{src}/opensfm/{n}'
    if os.path.isfile(p) and n not in ('reconstruction.json','tracks.csv','profile.log'): shutil.copy(p,f'{out}/opensfm/{n}')
for n in ('undistorted_shot_ids.json','tracks.csv','nominal_done.txt'): shutil.copy(f'{src}/opensfm/undistorted/{n}',f'{out}/opensfm/undistorted/{n}')
json.dump({'focal':FOC},open(f'{out}/flat/camera.json','w'))
pts={str(a):{'color':g_['P'][str(a)]['color'],'coordinates':x.tolist()} for a,x in zip(ids,X)}; lens={'projection_type':'perspective','width':WID,'height':HEI,'focal':FOC,'k1':0.,'k2':0.}
for path,end in (('opensfm/reconstruction.json',''),('opensfm/undistorted/reconstruction.json','.tif')):
    r=json.load(open(f'{src}/{path}'))[0]; key=list(r['cameras'])[0]; r['cameras']={key:lens}; r['points']={**{k:{'color':q['color'],'coordinates':q['coordinates']} for k,q in g_['P'].items()},**pts}     # every point, to find the ground by; only the matched ones to work from
    for i,n in enumerate(names):
        for sh in (r['shots'][n+end],r.get('rig_instances',{}).get(n+end)):
            if sh: sh['rotation']=cv2.Rodrigues(R[i])[0].ravel().tolist(); sh['translation']=(-R[i]@C[i]).tolist()
    json.dump([r],open(f'{out}/{path}','w'))
with open(f'{out}/opensfm/undistorted/reconstruction.nvm','w') as o:
    o.write('NVM_V3\n\n%d\n'%len(names))
    for i,n in enumerate(names):
        v=cv2.Rodrigues(R[i])[0].ravel(); a=np.linalg.norm(v); q=[np.cos(a/2),*(v/a*np.sin(a/2))]; o.write(' '.join(map(str,[f'images/{n}.tif',FOC*WID/2,*q,*C[i],0,0]))+'\n')
    o.write('\n0\n')
np.savez(f'{out}/cameras.npz',names=names,R=R,C=C,F=FOC)
cv2.setNumThreads(1)
only=[names.index(f'DJI_{a}.JPG') for a in sys.argv[2:]] if 0 else None
todo=os.environ.get('ONLY'); todo=[names.index(f'DJI_{a}.JPG') for a in todo.split()] if todo else range(len(names))
with ThreadPool(int(os.environ.get('JOBS','3'))) as pool: gone=pool.map(one,todo,chunksize=1)
print(len(gone),'photos; empty edge, share: median %.4f most %.4f'%(np.median(gone),max(gone))); print('done')
