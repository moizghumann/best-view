"""export.py folder: the clean model as clean.glb and clean-obj.zip, one mesh for each material, with normals"""
import sys; from where import FITTED; import numpy as np, json, struct, zipfile, io, tower, ladders, antennas
OUT=sys.argv[1]; _p=json.load(open(OUT+'/poses-odm.json'))['photos']; _u=json.load(open(FITTED+'photos.json'))
DOWN=float(np.median([_u[q['id'][4:]]['C'][1]-q['position'][1] for q in _p if q['id'][4:] in _u])); print('the floor is',round(DOWN,4),'m lower than the model\'s')
KIND=dict(tube='steel',brace='steel',rod='galvanised',rail='galvanised',mount='galvanised',cable='cable',panel='panel',radio='radio',plate='plate',bolt='plate',seam='plate')
COLOUR=dict(steel=(.56,.58,.59),galvanised=(.68,.70,.71),cable=(.03,.03,.035),panel=(.82,.83,.82),radio=(.78,.79,.78),plate=(.45,.47,.48))
ps=tower.frame_parts()+ladders.ladder_parts()+antennas.antenna_parts()[0]; print(len(ps),'parts',sorted({p[3] for p in ps}))
def shade(V,F,crease=50.):
    """corners split where faces meet at an angle, so flat steel stays flat and pipes look round"""
    a,b,c=V[F[:,0]],V[F[:,1]],V[F[:,2]]; n=np.cross(b-a,c-a); L=np.linalg.norm(n,axis=1); ok=L>1e-12; F,n,L=F[ok],n[ok],L[ok]; u=n/L[:,None]
    co=F.ravel(); fa=np.repeat(np.arange(len(F)),3); P=V[F]; e1=P[:,[1,2,0]]-P; e2=P[:,[2,0,1]]-P; ang=np.arccos(np.clip((e1*e2).sum(2)/np.maximum(np.linalg.norm(e1,axis=2)*np.linalg.norm(e2,axis=2),1e-12),-1,1)).ravel()
    o=np.argsort(co,kind='stable'); cs=co[o]; st=np.searchsorted(cs,cs,'left'); en=np.searchsorted(cs,cs,'right'); cnt=en-st; me=np.repeat(np.arange(len(o)),cnt); first=np.repeat(np.cumsum(cnt)-cnt,cnt); ot=st[me]+np.arange(len(me))-first
    fm,fo=fa[o[me]],fa[o[ot]]; near=(u[fm]*u[fo]).sum(1)>np.cos(np.radians(crease)); N=np.zeros((len(o),3)); w=ang[o[ot]]*near
    for k in range(3): N[:,k]=np.bincount(me,w*u[fo][:,k],len(o))
    N/=np.maximum(np.linalg.norm(N,axis=1),1e-12)[:,None]; full=np.empty_like(N); full[o]=N
    key=np.c_[co,np.round(full*200).astype(int)]; _,i,inv=np.unique(key,axis=0,return_index=True,return_inverse=True); return V[co[i]],full[i],inv.reshape(-1,3)
M={}
for m in COLOUR:
    vs,fs,at=[],[],0
    for _,v,f,k in ps:
        if KIND[k]!=m: continue
        v=np.asarray(v,float); q,inv=np.unique(np.round(v,6),axis=0,return_inverse=True); vs.append(q); fs.append(inv.reshape(-1)[np.asarray(f)]+at); at+=len(q)
    V,N,F=shade(np.concatenate(vs),np.concatenate(fs)); V=V-[0,DOWN,0]; M[m]=(V,N,F); print(m,len(V),'corners',len(F),'triangles')
allv=np.concatenate([v for v,_,_ in M.values()]); print('from',allv.min(0).round(2),'to',allv.max(0).round(2),'NaN' if np.isnan(allv).any() else 'finite')
buf=io.BytesIO(); views,acc,prims,mats=[],[],[],[]
def put(a,target,typ,ct):
    while buf.tell()%4: buf.write(b'\0')
    at=buf.tell(); buf.write(a.tobytes()); views.append(dict(buffer=0,byteOffset=at,byteLength=a.nbytes,target=target)); d=dict(bufferView=len(views)-1,componentType=ct,count=len(a) if typ!='SCALAR' else a.size,type=typ)
    if typ=='VEC3' and target==34962: d.update(min=a.min(0).tolist(),max=a.max(0).tolist())
    acc.append(d); return len(acc)-1
meshes=[]
for i,(m,(V,N,F)) in enumerate(M.items()):
    g=put(V.astype('<f4'),34962,'VEC3',5126); n=put(N.astype('<f4'),34962,'VEC3',5126); x=put(F.astype('<u4').ravel(),34963,'SCALAR',5125); mats.append(dict(name=m,pbrMetallicRoughness=dict(baseColorFactor=[*COLOUR[m],1],metallicFactor=0,roughnessFactor=.7))); meshes.append(dict(name=m,primitives=[dict(attributes=dict(POSITION=g,NORMAL=n),indices=x,material=i)]))
while buf.tell()%4: buf.write(b'\0')
B=buf.getvalue(); J=json.dumps(dict(asset=dict(version='2.0',generator='best-view'),scene=0,scenes=[dict(nodes=list(range(len(meshes))))],nodes=[dict(name=m['name'],mesh=i) for i,m in enumerate(meshes)],meshes=meshes,materials=mats,accessors=acc,bufferViews=views,buffers=[dict(byteLength=len(B))])).encode(); J+=b' '*(-len(J)%4)
open(f'{OUT}/clean.glb','wb').write(struct.pack('<III',0x46546C67,2,28+len(J)+len(B))+struct.pack('<II',len(J),0x4E4F534A)+J+struct.pack('<II',len(B),0x004E4942)+B)
o=io.StringIO(); o.write('# Tower, drawn from drone photos. Metres, y up.\nmtllib clean.mtl\n'); at=1
for m,(V,N,F) in M.items():
    o.write(f'o {m}\nusemtl {m}\n'); o.write(''.join('v %.4f %.4f %.4f\n'%tuple(v) for v in V)); o.write(''.join('vn %.3f %.3f %.3f\n'%tuple(v) for v in N)); o.write(''.join('f %d//%d %d//%d %d//%d\n'%(a,a,b,b,c,c) for a,b,c in (F+at))); at+=len(V)
with zipfile.ZipFile(f'{OUT}/clean-obj.zip','w',zipfile.ZIP_DEFLATED) as z: z.writestr('clean.obj',o.getvalue()); z.writestr('clean.mtl',''.join(f'newmtl {m}\nKd {c[0]} {c[1]} {c[2]}\nKa 0 0 0\nKs 0.1 0.1 0.1\nNs 40\n\n' for m,c in COLOUR.items()))
