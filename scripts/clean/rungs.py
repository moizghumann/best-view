import sys; from bracesall import *
RUNS={'0':(0,True,.64,1.53,.14),'1':(1,True,.68,1.56,.10),'2a':(2,True,1.71,2.58,.13),'2b':(2,False,.73,1.57,.13)}
def main(r,h0,h1):
    k,left,i0,i1,o=RUNS[r]; hs=np.arange(h0,h1,.02); sc=[]; C=None
    for h in hs:
        A,B=put(k,left,i0+.06,h,o),put(k,left,i1-.06,h,o)
        if C is None or abs(h-last)>1.5: C=cams(A,B,10,away=Fm.side(k,h)[3],least=1.3); last=h
        sc.append(edges(C,A,B,.02,1.2,30))
    sc=np.array(sc); np.save(f'clean/rung-{r}-{h0:g}.npy',np.c_[hs,sc]); t=[]
    for p in np.arange(.95,1.15,.002):
        for a in np.arange(0,p,.02):
            x=np.arange(h0+a,h1-.02,p); t.append((np.interp(x,hs,sc).mean(),p,h0+a))
    t.sort(reverse=True); print(r,h0,h1,'spacing',[(round(float(q),3),round(float(p),3),round(float(a),2)) for q,p,a in t[:3]],'usual',round(float(np.median(sc)),3),flush=True)
if __name__=="__main__":
  for a in sys.argv[1:]: r,x,y=a.split(','); main(r,float(x),float(y))
