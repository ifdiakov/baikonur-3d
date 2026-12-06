// Turns raw scene chunks exported from the legacy museum (tools/export.mjs) into the v2 data set:
//  - data/sites/<id>.glb   near LOD: full detail, deduplicated, instanced, quantized, meshopt-compressed, WebP textures
//  - data/overview.glb     far LOD of every site, one vertex-coloured mesh per site (≈1 draw call per site)
//  - data/terrain.glb, data/world/*.glb   ground, relief, roads, rails, river, city
// Usage: node v2/tools/optimize.mjs <rawDir> <outDir>
import {NodeIO,Document} from '@gltf-transform/core';
import {ALL_EXTENSIONS,EXTMeshGPUInstancing} from '@gltf-transform/extensions';
import {compactPrimitive,dedup,instance,flatten,join,weld,simplify,quantize,meshopt,prune,textureCompress,uninstance,transformPrimitive,cloneDocument,mergeDocuments,resample,getBounds} from '@gltf-transform/functions';
import {MeshoptEncoder,MeshoptDecoder,MeshoptSimplifier} from 'meshoptimizer';
import sharp from 'sharp';
import {readFile,writeFile,mkdir,readdir,stat} from 'node:fs/promises';
const [RAW,OUT]=process.argv.slice(2);
await MeshoptEncoder.ready;await MeshoptDecoder.ready;await MeshoptSimplifier.ready;
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
await mkdir(OUT+'/sites',{recursive:true});await mkdir(OUT+'/world',{recursive:true});
const only=process.env.ONLY?new Set(process.env.ONLY.split(',')):null;

const avgCache=new Map();
async function textureMean(tex){
 const img=tex.getImage();if(!img)return [1,1,1];
 if(avgCache.has(img))return avgCache.get(img);
 let v=[1,1,1];try{const s=await sharp(Buffer.from(img)).stats();v=s.channels.slice(0,3).map(c=>Math.pow(c.mean/255,2.2));}catch{}
 avgCache.set(img,v);return v;
}
const texOpts=max=>textureCompress({encoder:sharp,targetFormat:'webp',resize:[max,max],quality:80});

async function finish(doc,{tex=1024,quant=true}={}){
 await doc.transform(prune(),dedup(),...(tex?[texOpts(tex)]:[]),...(quant?[quantize({quantizePosition:16,quantizeNormal:8,quantizeTexcoord:12,quantizeColor:8})]:[]),meshopt({encoder:MeshoptEncoder,level:'medium'}));
 return io.writeBinary(doc);
}

// ---- near LOD ----
async function nearLOD(doc){
 await doc.transform(dedup(),instance({min:4}),flatten(),join({keepNamed:false}),weld(),simplify({simplifier:MeshoptSimplifier,ratio:.75,error:.0004,lockBorder:true}),prune());
 return finish(doc,{tex:1024});
}

// ---- far LOD: one vertex-coloured mesh in world space ----
async function farLOD(src,name,targetTris){
 const doc=cloneDocument(src);
 await doc.transform(uninstance(),flatten());
 const root=doc.getRoot(),buf=root.listBuffers()[0]||doc.createBuffer();
 const mat=doc.createMaterial('far').setBaseColorFactor([1,1,1,1]).setRoughnessFactor(.92).setMetallicFactor(0);
 const pos=[],nor=[],col=[],idx=[];
 for(const node of root.listNodes()){
  const mesh=node.getMesh();if(!mesh)continue;const M=node.getWorldMatrix();
  for(const prim of mesh.listPrimitives()){
   if(prim.getMode()!==4)continue;
   const P=prim.getAttribute('POSITION'),N=prim.getAttribute('NORMAL');if(!P)continue;
   const m=prim.getMaterial();let c=[.7,.7,.68];let a=1;
   if(m){const f=m.getBaseColorFactor();c=[f[0],f[1],f[2]];a=f[3];const t=m.getBaseColorTexture();if(t){const mean=await textureMean(t);c=c.map((x,i)=>x*mean[i]);}
    const e=m.getEmissiveFactor();if(e&&e[0]+e[1]+e[2]>.3)c=c.map((x,i)=>Math.min(1,x+e[i]*.35));}
   if(m&&m.getAlphaMode()==='BLEND'&&a<.35)continue;
   const base=pos.length/3,p=[],n=[];
   for(let i=0;i<P.getCount();i++){P.getElement(i,p);const x=M[0]*p[0]+M[4]*p[1]+M[8]*p[2]+M[12],y=M[1]*p[0]+M[5]*p[1]+M[9]*p[2]+M[13],z=M[2]*p[0]+M[6]*p[1]+M[10]*p[2]+M[14];pos.push(x,y,z);
    if(N){N.getElement(i,n);let nx=M[0]*n[0]+M[4]*n[1]+M[8]*n[2],ny=M[1]*n[0]+M[5]*n[1]+M[9]*n[2],nz=M[2]*n[0]+M[6]*n[1]+M[10]*n[2];const l=Math.hypot(nx,ny,nz)||1;nor.push(nx/l,ny/l,nz/l);}else nor.push(0,1,0);
    col.push(c[0],c[1],c[2]);}
   const I=prim.getIndices();
   if(I){for(let i=0;i<I.getCount();i++)idx.push(base+I.getScalar(i));}else for(let i=0;i<P.getCount();i++)idx.push(base+i);
  }
 }
 const out=new Document();const ob=out.createBuffer();
 if(!idx.length)return null;
 const fm=out.createMaterial('far:'+name).setBaseColorFactor([1,1,1,1]).setRoughnessFactor(.92).setMetallicFactor(0);
 const prim=out.createPrimitive()
  .setAttribute('POSITION',out.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(ob))
  .setAttribute('NORMAL',out.createAccessor().setType('VEC3').setArray(new Float32Array(nor)).setBuffer(ob))
  .setAttribute('COLOR_0',out.createAccessor().setType('VEC3').setArray(new Float32Array(col)).setBuffer(ob))
  .setIndices(out.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(ob)).setMaterial(fm);
 const mesh=out.createMesh('far:'+name).addPrimitive(prim);
 const node=out.createNode('far:'+name).setMesh(mesh);out.createScene().addChild(node);
 const tris=idx.length/3;const ratio=Math.min(1,targetTris/tris);
 await out.transform(weld(),simplify({simplifier:MeshoptSimplifier,ratio,error:.02,lockBorder:false}));
 const fp=out.getRoot().listMeshes()[0].listPrimitives()[0];
 if(fp.getIndices().getCount()/3>targetTris*1.4){
  const I=new Uint32Array(fp.getIndices().getArray()),P=new Float32Array(fp.getAttribute('POSITION').getArray());
  const [r]=MeshoptSimplifier.simplifySloppy(I,P,3,null,Math.floor(targetTris)*3,.05);
  fp.getIndices().setArray(new Uint32Array(r));compactPrimitive(fp);
 }
 return out;
}

const meta=[];for(const f of await readdir(RAW))if(/^meta-\d+\.json$/.test(f))meta.push(...JSON.parse(await readFile(RAW+'/'+f,'utf8')).chunks);
const report={sites:[],world:[]};
const farDocs=[];
for(const c of meta.filter(m=>m.kind==='site')){
 if(only&&!only.has(c.id))continue;
 const t0=Date.now();
 const src=await io.read(RAW+'/'+c.id+'.glb');
 const target=Math.max(600,Math.min(16000,Math.round(c.tris*.05)));
 const far=await farLOD(src,c.id,target);if(far)farDocs.push(far);
 const nearBytes=await nearLOD(src);await writeFile(OUT+'/sites/'+c.id+'.glb',nearBytes);
 const farTris=far?far.getRoot().listMeshes()[0].listPrimitives()[0].getIndices().getCount()/3:0;
 const rawBytes=(await stat(RAW+'/'+c.id+'.glb')).size;
 report.sites.push({id:c.id,rawBytes,nearBytes:nearBytes.length,tris:c.tris,farTris});
 console.log(c.id,(rawBytes/1e6).toFixed(2)+'MB →',(nearBytes.length/1e6).toFixed(2)+'MB','far',farTris,'tris',((Date.now()-t0)/1000).toFixed(1)+'s');
}
if(farDocs.length&&!only){
 const ov=new Document();ov.createBuffer();
 for(const d of farDocs)mergeDocuments(ov,d);
 const scene=ov.getRoot().listScenes()[0];for(const s of ov.getRoot().listScenes().slice(1)){for(const n of s.listChildren())scene.addChild(n);s.dispose();}
 // single buffer
 const b0=ov.getRoot().listBuffers()[0];for(const a of ov.getRoot().listAccessors())a.setBuffer(b0);for(const b of ov.getRoot().listBuffers().slice(1))b.dispose();
 const bytes=await finish(ov,{tex:0});await writeFile(OUT+'/overview.glb',bytes);report.overviewBytes=bytes.length;console.log('overview',(bytes.length/1e6).toFixed(2),'MB');
}

// ---- world layers ----
const SKIP=/небо|sky|полёт|полет|след|Буран|посадк|Фонари|Координатная/i;
const TERRAIN=/Рельеф|Степь|холм|Сырдарья|кустарник|контур/i;
const terrainDocs=[];
for(const c of meta.filter(m=>m.kind==='world')){
 if(only&&!only.has(c.id))continue;
 if(SKIP.test(c.name||'')||!c.tris)continue;
 const src=await io.read(RAW+'/'+c.id+'.glb');
 // the legacy evening mode multiplies ground colours by #53647f: export the daylight colour
 const tint=[0.0865,0.1274,0.2122];
 for(const m of src.getRoot().listMaterials()){const f=m.getBaseColorFactor();if(Math.abs(f[0]/tint[0]-f[1]/tint[1])<.25&&Math.abs(f[1]/tint[1]-f[2]/tint[2])<.25&&f[2]<.25)m.setBaseColorFactor([Math.min(1,f[0]/tint[0]),Math.min(1,f[1]/tint[1]),Math.min(1,f[2]/tint[2]),f[3]]);}
 const isTerrain=TERRAIN.test(c.name||'')||(c.tris<=1024&&c.meshes<=2);
 await src.transform(dedup(),instance({min:4}),flatten(),join({keepNamed:false}),weld(),
  simplify({simplifier:MeshoptSimplifier,ratio:isTerrain?.4:(c.tris>1e6?.25:.5),error:isTerrain?.0015:(c.tris>1e6?.003:.0008),lockBorder:false}),prune());
 // drop helper geometry far below the map (legacy pick/occlusion helpers)
 for(const n of src.getRoot().listNodes()){const mesh=n.getMesh();if(!mesh)continue;const bb=getBounds(n);if(bb.max[1]<-500)n.dispose();}
 await src.transform(prune());
 if(isTerrain){for(const m of src.getRoot().listMaterials())if(!/водн/i.test(m.getName()))m.setBaseColorTexture(null);await src.transform(prune());terrainDocs.push(src);console.log('terrain part',c.id,c.name,c.tris);continue;}
 const bytes=await finish(src,{tex:1024});const slug=c.id;
 await writeFile(OUT+'/world/'+slug+'.glb',bytes);report.world.push({id:c.id,name:c.name,tris:c.tris,bytes:bytes.length});
 console.log('world',c.id,c.name,c.tris,(bytes.length/1e6).toFixed(2)+'MB');
}
if(terrainDocs.length){
 const t=terrainDocs[0];for(const d of terrainDocs.slice(1))mergeDocuments(t,d);
 const sc=t.getRoot().listScenes()[0];for(const s of t.getRoot().listScenes().slice(1)){for(const n of s.listChildren())sc.addChild(n);s.dispose();}
 const b0=t.getRoot().listBuffers()[0];for(const a of t.getRoot().listAccessors())a.setBuffer(b0);for(const b of t.getRoot().listBuffers().slice(1))b.dispose();
 const bytes=await finish(t,{tex:2048});await writeFile(OUT+'/terrain.glb',bytes);report.terrainBytes=bytes.length;console.log('terrain',(bytes.length/1e6).toFixed(2),'MB');
}
await writeFile(OUT+'/../build-report.json',JSON.stringify(report,null,1));
