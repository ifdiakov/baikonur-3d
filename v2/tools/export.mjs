// Run against a local static server of the repo root (python3 -m http.server 8080). SHARD=i/n splits the work.
// Opens the legacy museum headlessly, waits for every lazy model, moves the camera to each site so its near detail is shown,
// and exports what is visible as raw GLB plus metadata for tools/optimize.mjs.
// Export the fully-loaded legacy scene to raw GLB chunks (per site + world layers).
import {chromium} from 'playwright';
import {writeFile,readFile} from 'node:fs/promises';import {existsSync} from 'node:fs';const [SH,NS]=(process.env.SHARD||'0/1').split('/').map(Number);
const OUT='/tmp/bake/raw/';
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--js-flags=--max-old-space-size=8000']});
const p=await b.newPage({viewport:{width:1200,height:800}});
p.on('pageerror',e=>console.log('PAGEERR',e.message));
p.on('console',m=>{if(/GLTFExporter|BAKE/.test(m.text()))console.log('CONSOLE',m.text().slice(0,200))});
const exporter=await readFile('/tmp/bake/node_modules/three/examples/jsm/exporters/GLTFExporter.js','utf8');
await p.route('**/__bake/**',async r=>{const rel=new URL(r.request().url()).pathname.replace('/__bake/','');r.fulfill({body:await readFile('/tmp/bake/node_modules/three/examples/jsm/'+rel,'utf8'),contentType:'text/javascript'});});
await p.route('**/museum.html*',async r=>{const res=await r.fetch();let t=await res.text();t=t.replace('window.__BAIKONUR_QA={','window.__BUILD={THREE,scene,camera,ctl,renderer,objects,layers,museumTerrainHeightAt};window.__BAIKONUR_QA={');await r.fulfill({response:res,body:t});});
await p.goto('http://localhost:8080/museum.html?tour=0');
await p.waitForFunction(()=>window.__BUILD&&document.body.classList.contains('museum-ready'),null,{timeout:200000});
for(let i=0;i<60;i++){const s=await p.evaluate(()=>__BAIKONUR_QA.stats().loading.tasks.filter(t=>t.state!=='ready').map(t=>t.key));if(!s.length)break;if(i%4==0)console.log('pending',s.join(','));await p.waitForTimeout(5000);}
await p.evaluate(()=>{try{__BAIKONUR_QA.evening.setEvening(false)}catch(e){}});
await p.waitForTimeout(3000);
await p.evaluate(async()=>{const m=await import('/__bake/exporters/GLTFExporter.js');window.__EXP=new m.GLTFExporter();});
// Collect chunks
const chunks=await p.evaluate(()=>{
 const b=__BUILD,list=[];
 b.objects.forEach((o,i)=>list.push({id:o.record.id,kind:'site',idx:i}));
 b.scene.children.forEach((c,i)=>{ if(b.objects.some(o=>o.g===c))return; list.push({id:'world-'+i,kind:'world',idx:i,name:c.name||c.type}); });
 return list;
});
console.log('chunks',chunks.length);
const meta=[];
const recs=await p.evaluate(()=>__BUILD.objects.map(o=>{const r={};for(const[k,v] of Object.entries(o.record)){try{JSON.stringify(v);r[k]=v}catch(e){}}return {id:o.record.id,from:o.from??null,name:o.name||null,record:r,pos:o.g.getWorldPosition(new __BUILD.THREE.Vector3()).toArray()}}));
await writeFile(OUT+'records.json',JSON.stringify(recs));
for(const [ci,c] of chunks.entries()){ if(ci%NS!==SH)continue; if(existsSync(OUT+c.id+'.glb')){continue;}
 if(c.kind==='site'){
  await p.evaluate(i=>{const b=__BUILD,T=b.THREE,o=b.objects[i];const box=new T.Box3().setFromObject(o.g);const ctr=box.getCenter(new T.Vector3()),sz=box.getSize(new T.Vector3());const r=Math.max(12,Math.min(220,Math.hypot(sz.x,sz.z)*.35));
   b.ctl.target.copy(ctr);b.camera.position.set(ctr.x+r*.7,ctr.y+r*.55+6,ctr.z+r*.7);b.ctl.update();},c.idx);
  await p.waitForTimeout(2500);
  for(let k=0;k<20;k++){const busy=await p.evaluate(()=>__BAIKONUR_QA.stats().loading.tasks.some(t=>t.state==='loading'));if(!busy)break;await p.waitForTimeout(1500);}
 } else {
  await p.evaluate(()=>{const b=__BUILD;b.camera.position.set(260,3300,1900);b.ctl.target.set(260,0,-120);b.ctl.update();});await p.waitForTimeout(2500);
 }
 const r=await p.evaluate(async c=>{
  const b=__BUILD,T=b.THREE;b.scene.updateMatrixWorld(true);
  let src;
  if(c.kind==='site')src=b.objects[c.idx].g;
  else { src=b.scene.children[c.idx]; if(b.objects.some(o=>o.g===src))return null; }
  if(c.kind==='world'&&src===b.layers.sites)return {skip:'sites-layer'};
  const root=new T.Group();const mats=new Map();let tris=0,meshes=0;
  const sitesSet=new Set(b.objects.map(o=>o.g));
  const clean=mat=>{if(!mat)return null;if(mats.has(mat))return mats.get(mat);let out=null;
    if(mat.isShaderMaterial||mat.isRawShaderMaterial||mat.isPointsMaterial||mat.isLineBasicMaterial)out=null;
    else if(mat.isMeshBasicMaterial){out=new T.MeshBasicMaterial({color:mat.color,map:mat.map,transparent:mat.transparent,opacity:mat.opacity,side:mat.side,vertexColors:mat.vertexColors});}
    else {out=new T.MeshStandardMaterial({color:mat.color||new T.Color(.7,.7,.7),map:mat.map||null,emissive:mat.emissive||new T.Color(0),emissiveIntensity:mat.emissiveIntensity??1,emissiveMap:mat.emissiveMap||null,roughness:mat.roughness??.85,metalness:mat.metalness??0,transparent:mat.transparent,opacity:mat.opacity,side:mat.side,vertexColors:mat.vertexColors,alphaTest:mat.alphaTest});}
    if(out){out.name=mat.name||'';}
    mats.set(mat,out);return out;};
  const visible=o=>{for(let x=o;x;x=x.parent){if(!x.visible)return false;if(x===src)return true;}return true;};
  src.traverse(m=>{
   if(c.kind==='world'){for(let x=m;x&&x!==src;x=x.parent)if(sitesSet.has(x))return;}
   if(!m.isMesh||m.isSkinnedMesh||!visible(m))return;
   const g=m.geometry;if(!g?.attributes?.position)return;
   const ms=Array.isArray(m.material)?m.material.map(clean):clean(m.material);
   if(!ms||(Array.isArray(ms)&&ms.some(x=>!x)))return;
   if(!Array.isArray(ms)&&ms.transparent&&ms.opacity<0.05)return;
   let copy;
   if(m.isInstancedMesh){ if(!m.count)return; copy=new T.InstancedMesh(g,ms,m.count);copy.instanceMatrix=m.instanceMatrix;if(m.instanceColor)copy.instanceColor=m.instanceColor;}
   else copy=new T.Mesh(g,ms);
   copy.name=(m.name||'')+'|'+(m.userData.museumComponent||'');
   m.matrixWorld.decompose(copy.position,copy.quaternion,copy.scale);
   root.add(copy);meshes++;tris+=((g.index?g.index.count:g.attributes.position.count)/3)*(m.isInstancedMesh?m.count:1);
  });
  if(!meshes)return {empty:true};
  const glb=await __EXP.parseAsync(root,{binary:true,onlyVisible:false,maxTextureSize:2048});
  const bytes=new Uint8Array(glb);let s='';for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
  const o=c.kind==='site'?b.objects[c.idx]:null;
  const box=new T.Box3().setFromObject(root);
  return {b64:btoa(s),meshes,tris:Math.round(tris),from:o?.from??null,name:src.name,box:[box.min.toArray(),box.max.toArray()],pos:o?o.g.getWorldPosition(new T.Vector3()).toArray():null};
 },c);
 if(!r||r.skip||r.empty){continue;}
 await writeFile(OUT+c.id+'.glb',Buffer.from(r.b64,'base64'));
 delete r.b64; meta.push({...c,...r});
 console.log('EXPORTED',c.id,r.name,r.meshes,r.tris);
}
const extra=await p.evaluate(()=>{const b=__BUILD;const bounds=[-2600,-2200,2600,2200],N=200,h=[];for(let z=0;z<=N;z++)for(let x=0;x<=N;x++)h.push(Math.round(b.museumTerrainHeightAt(bounds[0]+(bounds[2]-bounds[0])*x/N,bounds[1]+(bounds[3]-bounds[1])*z/N)*100)/100);return {bounds,N,heights:h,camera:{p:b.camera.position.toArray(),t:b.ctl.target.toArray()}}});
await writeFile(OUT+'meta-'+SH+'.json',JSON.stringify({chunks:meta,terrain:extra}));
await b.close();
