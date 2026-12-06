import json,gzip,math,sys
b=json.load(gzip.open(sys.argv[1]))
ed=b['editable']+[dict(id='ext-'+e['id'],points=e['points'],source='ext') for e in b.get('extensions',[])]
G=8.0;grid={}
for i,r in enumerate(ed):
  p=r['points']
  for k in range(len(p)-1):
    a=(p[k][0],p[k][2]);c=(p[k+1][0],p[k+1][2])
    for gx in range(int(min(a[0],c[0])//G),int(max(a[0],c[0])//G)+1):
      for gz in range(int(min(a[1],c[1])//G),int(max(a[1],c[1])//G)+1):
        grid.setdefault((gx,gz),[]).append((a,c,i))
def dseg(P,a,c):
  vx,vz=c[0]-a[0],c[1]-a[1];L2=vx*vx+vz*vz or 1e-9
  t=max(0,min(1,((P[0]-a[0])*vx+(P[1]-a[1])*vz)/L2));return math.hypot(P[0]-a[0]-t*vx,P[1]-a[1]-t*vz)
def near(P,i,tol):
  for gx in range(int(P[0]//G)-1,int(P[0]//G)+2):
    for gz in range(int(P[1]//G)-1,int(P[1]//G)+2):
      for a,c,j in grid.get((gx,gz),[]):
        if j!=i and dseg(P,a,c)<tol: return True
  return False
def seglen(p): return sum(math.dist((p[k][0],p[k][2]),(p[k+1][0],p[k+1][2])) for k in range(len(p)-1))
out=[]
for i,r in enumerate(ed):
  if r.get('source')=='ext':continue
  p=r['points'];L=seglen(p);tol=max(2.0,r.get('width',2)*1.2)
  a=near((p[0][0],p[0][2]),i,tol);c=near((p[-1][0],p[-1][2]),i,tol)
  out.append(dict(i=i,id=r['id'],L=L,a=a,c=c,src=r.get('source'),hw=r.get('tags',{}).get('highway'),x=p[0][0],z=p[0][2]))
iso=[o for o in out if not o['a'] and not o['c']]
stub=[o for o in out if (o['a']!=o['c'])]
print('roads',len(out),'isolated',len(iso),'one-dangling',len(stub))
print(sorted([(round(o['L'],1),o['src'][:6]) for o in iso]))
json.dump(out,open('/tmp/frag.json','w'))
# --- append newly found fragments to src/road-fragment-removals.js (argv[2]) ---
if len(sys.argv)>2:
  import re
  byid={r['id']:r for r in b['editable']}
  sel=[o for o in out if o['id'].startswith('osm-road-') and ((not o['a'] and not o['c']) or (o['a']!=o['c'] and o['L']<5))]
  src=open(sys.argv[2]).read();m=re.search(r'Object\.freeze\((\[.*?\])\);',src,re.S);rows=json.loads(m.group(1))
  for o in sel:
    r=byid[o['id']];p=r['points'];rows.append([r['osmWayIds'][0],round(p[0][0],2),round(p[0][2],2),round(p[-1][0],2),round(p[-1][2],2),round(o['L'],1)])
  open(sys.argv[2],'w').write(src[:m.start(1)]+json.dumps(rows)+src[m.end(1):]);print('added',len(sel),'total',len(rows))
