"""setposes.py: makes the project `true` from `straight`, with the positions that clean/pose.py found. The photos are the same, so they are only linked."""
import json,os,struct,glob,shutil,numpy as np,cv2,sys
src,out='straight','true'; d=np.load(f'{src}/cameras.npz'); names=[str(n) for n in d['names']]; R,C=d['R'].copy(),d['C'].copy(); FOC=float(d['F']); WID=5472; moved=[]
USE=json.load(open('clean/pose/use.json'))          # name -> R, C in the viewer's axes
J=np.array([[1,0,0],[0,0,1],[0,-1,0.]]); G=132.0566  # viewer = J*enu - (0,G,0)
for i,n in enumerate(names):
    u=USE.get(n[4:8])
    if u: Rv,Cv=np.array(u['R']),np.array(u['C']); r,c=Rv@J,J.T@(Cv+[0,G,0]); moved.append(np.linalg.norm(c-C[i])); assert np.linalg.norm(cv2.Rodrigues(r@R[i].T)[0])<.03 and moved[-1]<.6,(n,moved[-1]); R[i],C[i]=r,c
print(len(moved),'photos moved, median cm',np.round(np.median(moved)*100,1),'most',np.round(max(moved)*100,1))
if '--check' in sys.argv: sys.exit()
for p in ('opensfm/undistorted/openmvs','near'): os.makedirs(f'{out}/{p}',exist_ok=True)
def link(a,b):
    if not os.path.lexists(b): os.symlink(a,b)
link('../straight/flat',f'{out}/flat'); link('../../../straight/opensfm/undistorted/images',f'{out}/opensfm/undistorted/images')
for n in ('undistorted_shot_ids.json','nominal_done.txt'): shutil.copy(f'{src}/opensfm/undistorted/{n}',f'{out}/opensfm/undistorted/{n}')
shutil.copy(f'{src}/near/neighbours.txt',f'{out}/near/neighbours.txt')
for path,end in (('opensfm/reconstruction.json',''),('opensfm/undistorted/reconstruction.json','.tif')):
    r=json.load(open(f'{src}/{path}'))[0]
    for i,n in enumerate(names):
        for sh in (r['shots'][n+end],r.get('rig_instances',{}).get(n+end)):
            if sh: sh['rotation']=cv2.Rodrigues(R[i])[0].ravel().tolist(); sh['translation']=(-R[i]@C[i]).tolist()
    json.dump([r],open(f'{out}/{path}','w'))
with open(f'{out}/opensfm/undistorted/reconstruction.nvm','w') as o:
    o.write('NVM_V3\n\n%d\n'%len(names))
    for i,n in enumerate(names): v=cv2.Rodrigues(R[i])[0].ravel(); a=np.linalg.norm(v); q=[np.cos(a/2),*(v/a*np.sin(a/2))]; o.write(' '.join(map(str,[f'images/{n}.tif',FOC*WID/2,*q,*C[i],0,0]))+'\n')
    o.write('\n0\n')
np.savez(f'{out}/cameras.npz',names=names,R=R,C=C,F=FOC)
def patch(a,b):
    s=bytearray(open(a,'rb').read()); ver,=struct.unpack_from('<I',s,4); at=12
    def num():
        nonlocal at; at+=8; return struct.unpack_from('<Q',s,at-8)[0]
    def text():
        nonlocal at; k=num(); at+=k; return bytes(s[at-k:at]).decode()
    poses=[]
    for _ in range(num()):
        text()
        for _ in range(num()): text(); (text() if ver>3 else 0); at+=(8 if ver>0 else 0)+21*8
        k=num(); poses.append((at,k)); at+=k*96
    worst=0; done=0
    for _ in range(num()):
        name=text(); (text() if ver>4 else 0); pl,_,po=struct.unpack_from('<III',s,at); at+=12+(4 if ver>2 else 0)
        if ver>6: at+=12; k=num(); at+=k*24
        i=names.index(os.path.basename(name)[:12]); o=poses[pl][0]+96*po; old=np.frombuffer(bytes(s[o:o+96]),'<f8'); worst=max(worst,np.abs(old[:9].reshape(3,3)-d['R'][i]).max(),np.abs(old[9:]-d['C'][i]).max()); struct.pack_into('<12d',s,o,*R[i].ravel(),*C[i]); done+=1
    print(b,'version',ver,done,'photos; before, it differed from cameras.npz by at most',worst); assert worst<1e-4; open(b,'wb').write(s)
patch(f'{src}/near/scene.mvs',f'{out}/near/scene.mvs'); patch(f'{src}/opensfm/undistorted/openmvs/scene.mvs',f'{out}/opensfm/undistorted/openmvs/scene.mvs')
