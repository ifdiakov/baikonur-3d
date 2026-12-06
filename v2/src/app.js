// Байконур 3D · v2 — лёгкий просмотрщик. Сцена заранее «запечена» в сжатые GLB:
// общий план грузится сразу, подробные модели площадок — по мере приближения камеры.
import * as THREE from 'three';
import {MapControls} from 'three/examples/jsm/controls/MapControls.js';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const $=id=>document.getElementById(id);
const mobile=matchMedia('(max-width:760px), (pointer:coarse)').matches;
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const BOOT=performance.now();
const stats={bytes:0,requests:0,firstFrameMs:null,interactiveMs:null,nearLoaded:0,nearEvicted:0,drawCalls:0,triangles:0};
window.__V2=stats;

// ---------- loading with real byte progress ----------
const progress={total:0,done:0};
function setProgress(label){
 const pct=progress.total?Math.min(100,Math.round(progress.done/progress.total*100)):0;
 $('loadBar').style.width=pct+'%';
 $('loadText').textContent=label||(`${(progress.done/1048576).toFixed(1)} из ${(progress.total/1048576).toFixed(1)} МБ`);
}
async function fetchBytes(url,expected=0,track=true){
 const r=await fetch(url);if(!r.ok)throw Error('HTTP '+r.status+' · '+url);
 stats.requests++;
 if(!r.body||!track){const b=await r.arrayBuffer();stats.bytes+=b.byteLength;return b;}
 const reader=r.body.getReader(),parts=[];let got=0;
 for(;;){const {done,value}=await reader.read();if(done)break;parts.push(value);got+=value.length;progress.done+=value.length;stats.bytes+=value.length;if(track)setProgress();}
 if(expected&&got<expected)progress.done+=0;
 const out=new Uint8Array(got);let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out.buffer;
}
const fetchJSON=async url=>JSON.parse(new TextDecoder().decode(await fetchBytes(url,0,false)));

// ---------- renderer / scene ----------
const canvas=$('scene');
const renderer=new THREE.WebGLRenderer({canvas,antialias:!mobile,alpha:true,powerPreference:'high-performance',stencil:false});
let pixelRatio=Math.min(devicePixelRatio,mobile?1.5:2);
renderer.setPixelRatio(pixelRatio);
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.setClearColor(0x000000,0);
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(48,1,1,30000);
const controls=new MapControls(camera,canvas);
controls.enableDamping=true;controls.dampingFactor=.09;controls.screenSpacePanning=false;
controls.maxPolarAngle=Math.PI*.47;controls.minDistance=12;controls.maxDistance=7000;
controls.zoomToCursor=true;
const hemi=new THREE.HemisphereLight(0xffffff,0x6b5a45,1.1);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffffff,2.2);sun.position.set(-1600,2200,900);scene.add(sun);
scene.fog=new THREE.Fog(0xd9a27c,3800,10500);
const world=new THREE.Group();world.name='world';scene.add(world);
const sitesRoot=new THREE.Group();sitesRoot.name='sites';scene.add(sitesRoot);

const loader=new GLTFLoader();loader.setMeshoptDecoder(MeshoptDecoder);
const parseGLB=buf=>new Promise((ok,fail)=>loader.parse(buf,'./',g=>ok(g.scene),fail));

let needsRender=true;const invalidate=()=>{needsRender=true;};
controls.addEventListener('change',invalidate);

// ---------- moods: own look — warm steppe day, golden hour, night ----------
const MOODS={
 day:{sky:['#8fb8de','#dcd3c0'],fog:0xdcd3c0,hemi:[0xeaf4ff,0x6f5c43,1.15],sun:[0xfff4e0,2.4,[-1600,2600,900]],exposure:1.0,lamps:0,emissive:.2},
 dusk:{sky:['#33476e','#d9a27c'],fog:0xd9a27c,hemi:[0xffe2c8,0x5a4a40,1.35],sun:[0xffc08a,2.8,[-3000,700,1400]],exposure:1.05,lamps:0,emissive:.8},
 night:{sky:['#05070d','#141c2b'],fog:0x141c2b,hemi:[0x5f78a8,0x141010,.55],sun:[0x9fb4ff,.55,[1800,2400,-600]],exposure:1.15,lamps:1,emissive:1.6},
};
let mood='day';
const emissiveMats=new Set();
function applyMood(name){
 mood=name;const m=MOODS[name];
 document.documentElement.dataset.mood=name;
 document.body.style.setProperty('--sky-top',m.sky[0]);document.body.style.setProperty('--sky-bottom',m.sky[1]);
 scene.fog.color.set(m.fog);hemi.color.set(m.hemi[0]);hemi.groundColor.set(m.hemi[1]);hemi.intensity=m.hemi[2];
 sun.color.set(m.sun[0]);sun.intensity=m.sun[1];sun.position.fromArray(m.sun[2]);
 renderer.toneMappingExposure=m.exposure;
 for(const mat of emissiveMats)mat.emissiveIntensity=m.emissive;
 if(lamps)lamps.material.opacity=m.lamps,lamps.visible=m.lamps>0;
 for(const b of document.querySelectorAll('[data-mood-btn]'))b.setAttribute('aria-pressed',String(b.dataset.moodBtn===name));
 invalidate();
}
function trackMaterials(root){
 root.traverse(o=>{if(!o.isMesh)return;for(const m of [].concat(o.material)){
  if(m.emissive&&(m.emissive.r+m.emissive.g+m.emissive.b)>.05){emissiveMats.add(m);m.emissiveIntensity=MOODS[mood].emissive;}
  if(m.map)m.map.anisotropy=mobile?2:4;
 }o.matrixAutoUpdate=false;o.updateMatrix();});
}

// ---------- lamps: one Points draw call for every lit site ----------
let lamps=null;
function buildLamps(sites){
 const pts=[];
 for(const s of sites){const [x,y,z]=s.center,[w,h,d]=s.size;const n=Math.min(6,2+Math.round((w+d)/120));
  for(let i=0;i<n;i++){const a=i/n*Math.PI*2;pts.push(x+Math.cos(a)*w*.45,y+h*.5+6,z+Math.sin(a)*d*.45);}}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));
 const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');const gr=x.createRadialGradient(32,32,0,32,32,32);
 gr.addColorStop(0,'rgba(255,236,200,1)');gr.addColorStop(.25,'rgba(255,190,120,.55)');gr.addColorStop(1,'rgba(255,160,80,0)');x.fillStyle=gr;x.fillRect(0,0,64,64);
 const mat=new THREE.PointsMaterial({size:5,map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,sizeAttenuation:true,opacity:MOODS[mood].lamps,fog:false});
 lamps=new THREE.Points(g,mat);lamps.name='lamps';lamps.visible=mat.opacity>0;scene.add(lamps);
}

// ---------- data ----------
let DATA,CARDS,ENC=null;const sites=new Map();let year=2026;
const near=new Map();// id -> {state,group,lastUsed,bytes}
const NEAR_MAX=mobile?5:12,NEAR_CONCURRENCY=mobile?1:2;let nearActive=0;

async function boot(){
 setProgress('Загружаю план космодрома…');
 DATA=await fetchJSON('data/scene.json');
 progress.total=DATA.startBytes;
 const cardsP=fetchJSON('data/cards.json');
 camera.position.fromArray(DATA.camera.position);controls.target.fromArray(DATA.camera.target);controls.update();
 resize();
 // terrain + overview in parallel; each is a single compressed GLB
 const T=DATA.terrain;
 const [terrainBuf,overviewBuf,coreTex,extTex]=await Promise.all([fetchBytes(T.url,T.bytes),fetchBytes(DATA.overview.url,DATA.overview.bytes),loadTexture(T.core.url),loadTexture(T.ext.url)]);
 loadTexture('data/ground-detail.webp',false).then(t=>{t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=THREE.NoColorSpace;t.needsUpdate=true;detailUniform.value=t;detailOn.value=1;invalidate();}).catch(()=>{});
 const terrain=await parseGLB(terrainBuf);terrain.name='terrain';dressTerrain(terrain,coreTex,extTex,T.ground);trackMaterials(terrain);world.add(terrain);
 const overview=await parseGLB(overviewBuf);trackMaterials(overview);
 for(const s of DATA.sites){
  const g=new THREE.Group();g.name=s.id;g.userData.siteId=s.id;sitesRoot.add(g);
  const far=overview.getObjectByName('far:'+s.id);if(far){g.add(far);}
  sites.set(s.id,{...s,group:g,far,box:new THREE.Box3(new THREE.Vector3().fromArray(s.min),new THREE.Vector3().fromArray(s.max))});
 }
 buildLamps(DATA.sites);
 CARDS=await cardsP;
 buildLabels();buildCatalogue();applyMood(mood);setYear(year);
 renderFrame();stats.firstFrameMs=Math.round(performance.now()-BOOT);
 document.body.classList.add('ready');stats.interactiveMs=Math.round(performance.now()-BOOT);
 setProgress('Готово');
 // secondary world layers (roads, rails, river, city) stream in after the first frame
 for(const w of DATA.world){if(w.minH)deferredWorld.push(w);else loadWorld(w);}
 const fromHash=decodeURIComponent(location.hash.slice(1));
 if(fromHash&&sites.has(fromHash))select(fromHash,{fly:true});
 else if(!sessionStorageGet('v2-intro'))showIntro();
 initLaunch();
}
const deferredWorld=[];
function loadWorld(w){w.loading=true;fetchBytes(w.url,0,false).then(parseGLB).then(g=>{g.name=w.id;trackMaterials(g);world.add(g);invalidate();}).catch(e=>console.warn(w.id,e));}
function sessionStorageGet(k){try{return sessionStorage.getItem(k)}catch{return null}}
function sessionStorageSet(k,v){try{sessionStorage.setItem(k,v)}catch{}}

async function loadTexture(url,track=true){
 const blob=new Blob([await fetchBytes(url,0,track)]);const bmp=await createImageBitmap(blob,{imageOrientation:'flipY'});
 const t=new THREE.Texture(bmp);t.flipY=false;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=mobile?4:8;t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.needsUpdate=true;return t;
}
// Satellite ground was baked offline into world-aligned images: give each ground mesh plain planar UVs.
const detailUniform={value:null},detailOn={value:0};
// close to the ground the 50 m/px photo is soft: add a procedural steppe micro/meso grain that fades out with distance
function addGroundDetail(m){
 m.onBeforeCompile=sh=>{
  sh.uniforms.detailMap=detailUniform;sh.uniforms.detailOn=detailOn;
  sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vDetailW;\nvarying float vDetailD;')
   .replace('#include <project_vertex>','#include <project_vertex>\nvDetailW=(modelMatrix*vec4(transformed,1.0)).xyz;vDetailD=-mvPosition.z;');
  sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D detailMap;uniform float detailOn;varying vec3 vDetailW;varying float vDetailD;')
   .replace('#include <map_fragment>','#include <map_fragment>\nif(detailOn>0.5){float k=1.0-smoothstep(120.0,1600.0,vDetailD);float a=texture2D(detailMap,vDetailW.xz/7.0).r;float b=texture2D(detailMap,vDetailW.xz/53.0).g;diffuseColor.rgb*=mix(1.0,(a*0.6+b*0.4)*2.0,k*0.75);}');
 };
 m.customProgramCacheKey=()=>'ground-detail';
}
function dressTerrain(root,coreTex,extTex,G){
 const v=new THREE.Vector3(),box=new THREE.Box3();root.updateMatrixWorld(true);
 const surround=new THREE.Color().setRGB(...G.surround.map(c=>c/255),THREE.SRGBColorSpace);
 root.traverse(o=>{
  if(!o.isMesh)return;const g=o.geometry;if(!g.attributes.normal)g.computeVertexNormals();
  const mat=o.material;if(/водн/i.test(mat.name||''))return;
  box.setFromObject(o);const w=box.max.x-box.min.x;
  if(w<300&&!/холм/i.test(mat.name||''))return;// river banks, bushes: keep own colours
  const useExt=w>15000,huge=w>40000;
  const m=new THREE.MeshStandardMaterial({color:huge?surround:0xffffff,roughness:1,metalness:0});
  if(!huge){const [x0,z0,x1,z1]=(useExt?G.ext:G.core).bounds;const p=g.attributes.position,uv=new Float32Array(p.count*2);
   for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);uv[i*2]=(v.x-x0)/(x1-x0);uv[i*2+1]=1-(v.z-z0)/(z1-z0);}
   g.setAttribute('uv',new THREE.BufferAttribute(uv,2));m.map=useExt?extTex:coreTex;if(!useExt)addGroundDetail(m);}
  o.material=m;o.renderOrder=-1;
  if(useExt||huge){o.position.y-=huge?4:1.5;o.updateMatrix();}// keep wider rings under the detailed relief
 });
}

// ---------- level of detail ----------
const tmpV=new THREE.Vector3();
function siteDistance(s){return camera.position.distanceTo(tmpV.fromArray(s.center));}
function lodTick(){
 if(!DATA)return;
 const H=camera.position.y-controls.target.y;
 for(const w of deferredWorld)if(!w.loading&&H<w.minH)loadWorld(w);
 const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
 const wanted=[];
 for(const s of sites.values()){
  if(!s.near||!s.group.visible)continue;
  const d=siteDistance(s),r=Math.max(60,s.radius),inView=frustum.intersectsBox(s.box);
  const enter=r*4.2+260,leave=enter*1.5;
  const n=near.get(s.id);
  if(n&&n.state==='ready'){
   const show=d<leave;n.group.visible=show;if(s.far)s.far.visible=!show;if(show)n.lastUsed=performance.now();
  }
  if(inView&&d<enter&&!n)wanted.push([d,s]);
 }
 wanted.sort((a,b)=>a[0]-b[0]);
 for(const [,s] of wanted){if(nearActive>=NEAR_CONCURRENCY)break;loadNear(s);}
 // evict least recently used beyond budget
 const ready=[...near.entries()].filter(([,n])=>n.state==='ready'&&!n.group.visible).sort((a,b)=>a[1].lastUsed-b[1].lastUsed);
 let count=[...near.values()].filter(n=>n.state==='ready').length;
 for(const [id,n] of ready){if(count<=NEAR_MAX)break;disposeTree(n.group);n.group.removeFromParent();near.delete(id);count--;stats.nearEvicted++;}
}
async function loadNear(s){
 const rec={state:'loading',group:null,lastUsed:performance.now()};near.set(s.id,rec);nearActive++;updateLoadingChip();
 try{
  const buf=await fetchBytes(s.near.url,0,false);const g=await parseGLB(buf);
  trackMaterials(g);g.visible=false;rec.group=g;rec.state='ready';s.group.add(g);stats.nearLoaded++;
 }catch(e){console.warn('near',s.id,e);rec.state='error';}
 nearActive--;updateLoadingChip();invalidate();
}
function updateLoadingChip(){const c=$('netChip');c.hidden=nearActive===0;}
function disposeTree(root){root.traverse(o=>{if(o.geometry)o.geometry.dispose();for(const m of [].concat(o.material||[])){for(const k in m){const v=m[k];if(v&&v.isTexture)v.dispose();}m.dispose();emissiveMats.delete(m);}});}

// ---------- labels (DOM, one pass per rendered frame) ----------
const labelEls=new Map();
function buildLabels(){
 const host=$('labels');
 for(const s of sites.values()){
  const b=document.createElement('button');b.className='pin';b.type='button';
  b.dataset.kind=s.group_||s.cat||'';
  const num=document.createElement('b');num.textContent=s.num||'•';
  const name=document.createElement('span');name.textContent=s.short||s.title;
  b.append(num,name);b.setAttribute('aria-label',s.title);
  b.onclick=()=>select(s.id,{fly:true});host.append(b);labelEls.set(s.id,b);
 }
}
const proj=new THREE.Vector3();
function updateLabels(){
 const w=canvas.clientWidth,h=canvas.clientHeight,H=camera.position.y-controls.target.y;
 const occupied=[];const order=[...sites.values()].sort((a,b)=>(b.rank||0)-(a.rank||0));
 for(const s of order){
  const el=labelEls.get(s.id);if(!el)continue;
  if(!s.group.visible){el.hidden=true;continue;}
  proj.set(s.center[0],s.max[1]+4,s.center[2]).project(camera);
  if(proj.z>1||proj.x<-1.1||proj.x>1.1||proj.y<-1.1||proj.y>1.1){el.hidden=true;continue;}
  const x=(proj.x+1)/2*w,y=(1-proj.y)/2*h,d=siteDistance(s);
  const detail=d<900||s.id===selectedId;
  const bw=detail?150:34,bh=26;
  if(s.id!==selectedId&&occupied.some(o=>Math.abs(o[0]-x)<(o[2]+bw)/2&&Math.abs(o[1]-y)<bh)){el.hidden=true;continue;}
  occupied.push([x,y,bw]);el.hidden=false;el.classList.toggle('wide',detail);el.classList.toggle('on',s.id===selectedId);
  el.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
 }
 // ground scale of the plan: about 19 m of steppe per scene unit (DEM grid 344 m per 18 units); buildings are shown enlarged
 const km=H*19.1/1000;$('altitude').textContent=km>=10?Math.round(km)+' км':km>=1?km.toFixed(1)+' км':Math.round(km*1000)+' м';
}

// ---------- picking ----------
const ray=new THREE.Raycaster();const ndc=new THREE.Vector2();let downAt=null;
canvas.addEventListener('pointerdown',e=>{downAt=[e.clientX,e.clientY,performance.now()];});
canvas.addEventListener('pointerup',e=>{
 if(!downAt||Math.hypot(e.clientX-downAt[0],e.clientY-downAt[1])>6||performance.now()-downAt[2]>450)return;
 const r=canvas.getBoundingClientRect();ndc.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(ndc,camera);
 // cheap broad phase on boxes, then exact test only on the candidate sites
 const cands=[];for(const s of sites.values()){if(s.group.visible&&ray.ray.intersectsBox(s.box))cands.push(s);}
 let best=null,bestD=Infinity;
 for(const s of cands){const hit=ray.intersectObject(s.group,true)[0];if(hit&&hit.distance<bestD){bestD=hit.distance;best=s;}}
 if(best)select(best.id,{fly:false});else if(cands.length===0)closeCard();
});

// ---------- camera flights ----------
let flight=null;
function flyTo(pos,target,ms=1400){
 if(reduced)ms=1;
 flight={t0:performance.now(),ms,p0:camera.position.clone(),t0v:controls.target.clone(),p1:new THREE.Vector3().fromArray(pos),t1:new THREE.Vector3().fromArray(target)};invalidate();
}
function viewFor(s){
 const r=Math.max(40,s.radius),c=s.center;const dir=new THREE.Vector3().subVectors(camera.position,controls.target).setY(0);
 if(dir.lengthSq()<1)dir.set(.6,0,.8);dir.normalize();
 const dist=r*2.4+60;return [[c[0]+dir.x*dist,c[1]+dist*.62,c[2]+dir.z*dist],[c[0],c[1]+Math.min(20,s.size[1]*.25),c[2]]];
}
const ease=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;

// ---------- card ----------
let selectedId=null;
function select(id,{fly}={}){
 const s=sites.get(id);if(!s)return;selectedId=id;
 if(!s.group.visible&&s.from){setYear(Math.max(year,s.from));}
 const c=CARDS[id]||{};
 $('cardNum').textContent=s.num?('Площадка № '+s.num).replace('Площадка № '+s.title,'') :'';
 $('cardNum').hidden=!s.num;
 $('cardTitle').textContent=c.title||s.title;
 $('cardOrg').textContent=[c.org,c.orgRole].filter(Boolean).join(' · ');
 $('cardPurpose').textContent=c.purpose||'';
 $('cardText').textContent=c.text||'';
 const facts=$('cardFacts');facts.replaceChildren();
 for(const [k,v] of c.facts||[]){const dt=document.createElement('dt');dt.textContent=k;const dd=document.createElement('dd');dd.textContent=v;facts.append(dt,dd);}
 const links=$('cardLinks');links.replaceChildren();
 for(const u of (c.refs||[]).slice(0,6)){try{const url=new URL(u);if(!/^https?:$/.test(url.protocol))continue;const a=document.createElement('a');a.href=url.href;a.target='_blank';a.rel='noopener';a.textContent=url.hostname.replace(/^www\./,'');links.append(a);}catch{}}
 $('cardSources').hidden=!links.children.length;
 const art=$('cardArticles');art.replaceChildren();
 for(const [aid,title] of c.articles||[]){const b=document.createElement('button');b.type='button';b.className='chip';b.textContent=title;b.onclick=()=>openArticle(aid);art.append(b);}
 $('cardMore').hidden=!art.children.length;
 $('card').hidden=false;$('card').scrollTop=0;document.body.classList.add('has-card');
 try{history.replaceState(null,'','#'+encodeURIComponent(id));}catch{}
 if(fly){const [p,t]=viewFor(s);flyTo(p,t);}
 invalidate();
}
function closeCard(){selectedId=null;$('card').hidden=true;document.body.classList.remove('has-card');try{history.replaceState(null,'',location.pathname+location.search);}catch{}invalidate();}
$('cardClose').onclick=closeCard;
$('cardShare').onclick=async()=>{
 const url=location.href.split('#')[0]+'#'+encodeURIComponent(selectedId||'');
 try{await navigator.clipboard.writeText(url);toast('Ссылка скопирована');}catch{toast(url,6000);}
};

// ---------- encyclopedia articles (lazy) ----------
async function openArticle(id){
 if(!ENC){toast('Открываю энциклопедию…');ENC=await fetchJSON('data/encyclopedia.json');}
 const a=ENC.items.find(x=>x.id===id);if(!a)return;
 $('artType').textContent=ENC.types[a.type]||'';$('artTitle').textContent=a.name;$('artPeriod').textContent=a.period||'';$('artSummary').textContent=a.summary||'';
 const body=$('artBody');body.replaceChildren();
 for(const sec of a.sections||[]){const h=document.createElement('h3');h.textContent=sec.title;const p=document.createElement('p');p.textContent=sec.text;body.append(h,p);}
 const src=$('artSources');src.replaceChildren();
 for(const u of a.sources||[]){try{const url=new URL(u);const l=document.createElement('a');l.href=url.href;l.target='_blank';l.rel='noopener';l.textContent=url.hostname.replace(/^www\./,'');src.append(l);}catch{}}
 const rel=$('artLinks');rel.replaceChildren();
 for(const lid of a.links||[]){const t=ENC.items.find(x=>x.id===lid);if(!t)continue;const b=document.createElement('button');b.type='button';b.className='chip';b.textContent=t.name.split(':')[0];b.onclick=()=>openArticle(lid);rel.append(b);}
 $('article').hidden=false;$('article').querySelector('.sheet').scrollTop=0;
}
$('artClose').onclick=()=>{$('article').hidden=true;};
$('article').addEventListener('click',e=>{if(e.target.id==='article')$('article').hidden=true;});

// ---------- catalogue + search ----------
function buildCatalogue(){
 const host=$('catList');host.replaceChildren();
 const groups=new Map();
 for(const s of sites.values()){const k=s.groupTitle||'Другие объекты';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(s);}
 const order=DATA.groupOrder||[];
 const keys=[...groups.keys()].sort((a,b)=>(order.indexOf(a)+1||99)-(order.indexOf(b)+1||99));
 for(const k of keys){
  const det=document.createElement('details');det.open=keys.length<4||k===keys[0];
  const sum=document.createElement('summary');sum.textContent=k;const cnt=document.createElement('small');cnt.textContent=groups.get(k).length;sum.append(cnt);det.append(sum);
  for(const s of groups.get(k).sort((a,b)=>String(a.num).localeCompare(String(b.num),'ru',{numeric:true}))){
   const b=document.createElement('button');b.type='button';b.className='row';b.dataset.id=s.id;
   const n=document.createElement('b');n.textContent=s.num||'—';const t=document.createElement('span');t.textContent=s.short||s.title;
   const y=document.createElement('small');y.textContent=s.from?('с '+s.from):'';
   b.append(n,t,y);b.onclick=()=>{select(s.id,{fly:true});if(mobile)toggleDrawer(false);};det.append(b);
  }
  host.append(det);
 }
}
const norm=s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[№#.,«»"]/g,' ').replace(/\s+/g,' ').trim();
$('search').addEventListener('input',()=>{
 const q=norm($('search').value),box=$('results');box.replaceChildren();
 if(!q){box.hidden=true;return;}
 const hits=[...sites.values()].map(s=>{const hay=norm([s.num,s.title,s.short,CARDS[s.id]?.purpose].join(' '));const i=hay.indexOf(q);return [i<0?Infinity:(norm(s.num)===q?-1:i),s];}).filter(x=>x[0]!==Infinity).sort((a,b)=>a[0]-b[0]).slice(0,8);
 for(const [,s] of hits){const b=document.createElement('button');b.type='button';b.className='row';const n=document.createElement('b');n.textContent=s.num||'—';const t=document.createElement('span');t.textContent=s.title;b.append(n,t);b.onclick=()=>{select(s.id,{fly:true});$('search').value='';box.hidden=true;$('search').blur();};box.append(b);}
 if(!hits.length){const p=document.createElement('p');p.className='empty';p.textContent='Ничего не найдено';box.append(p);}
 box.hidden=false;
});
$('search').addEventListener('keydown',e=>{if(e.key==='Enter'){$('results').querySelector('button')?.click();}if(e.key==='Escape'){$('search').value='';$('results').hidden=true;}});
function toggleDrawer(open){const d=$('drawer');open=open??d.hidden;d.hidden=!open;$('catBtn').setAttribute('aria-expanded',String(open));}
$('catBtn').onclick=()=>toggleDrawer();$('drawerClose').onclick=()=>toggleDrawer(false);

// ---------- time machine ----------
function setYear(y){
 year=y;$('year').value=String(y);$('yearVal').textContent=String(y);
 let shown=0;
 for(const s of sites.values()){const v=!s.from||y>=s.from;s.group.visible=v;if(v)shown++;}
 $('yearNote').textContent=shown+' из '+sites.size+' объектов';
 for(const r of document.querySelectorAll('#catList .row'))r.classList.toggle('future',!sites.get(r.dataset.id)?.group.visible);
 invalidate();
}
$('year').addEventListener('input',e=>setYear(+e.target.value));

// ---------- tour ----------
let tourTimer=null;
function startTour(){
 const ids=(DATA.tour||[]).filter(id=>sites.has(id));if(!ids.length)return;let i=0;
 $('tourBtn').setAttribute('aria-pressed','true');
 const step=()=>{if(i>=ids.length){stopTour();flyTo(DATA.camera.position,DATA.camera.target,1800);return;}select(ids[i++],{fly:true});tourTimer=setTimeout(step,reduced?5000:7000);};
 step();
}
function stopTour(){clearTimeout(tourTimer);tourTimer=null;$('tourBtn').setAttribute('aria-pressed','false');}
$('tourBtn').onclick=()=>tourTimer?stopTour():startTour();
canvas.addEventListener('pointerdown',()=>{if(tourTimer)stopTour();});

// ---------- misc controls ----------
for(const b of document.querySelectorAll('[data-mood-btn]'))b.onclick=()=>applyMood(b.dataset.moodBtn);
$('homeBtn').onclick=()=>{closeCard();flyTo(DATA.camera.position,DATA.camera.target);};
$('helpBtn').onclick=()=>showIntro();
$('introClose').onclick=()=>{$('intro').hidden=true;sessionStorageSet('v2-intro','1');};
function showIntro(){$('intro').hidden=false;}
$('creditsBtn').onclick=async()=>{$('credits').hidden=false;const b=$('credBody');if(b.dataset.loaded)return;
 try{const html=new TextDecoder().decode(await fetchBytes('data/credits.html',0,false));
  // own file from the repo, but still pass it through a strict allow-list
  const doc=new DOMParser().parseFromString(html,'text/html');const ok=new Set(['MAIN','P','A','H2','H3','UL','OL','LI','B','STRONG','EM','SECTION','DIV','SPAN','SMALL','BR','ARTICLE']);
  const clean=n=>{for(const c of [...n.children]){if(!ok.has(c.tagName)){c.remove();continue;}for(const a of [...c.attributes]){if(!(c.tagName==='A'&&['href','target','rel'].includes(a.name)))c.removeAttribute(a.name);}if(c.tagName==='A'&&!/^https?:/.test(c.getAttribute('href')||''))c.removeAttribute('href');clean(c);}};
  clean(doc.body);b.replaceChildren(...doc.body.childNodes);b.dataset.loaded='1';}catch(e){b.textContent='Не удалось загрузить список: '+e.message;}};$('creditsClose').onclick=()=>{$('credits').hidden=true;};
let toastTimer;function toast(text,ms=2200){const t=$('toast');t.textContent=text;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,ms);}
addEventListener('keydown',e=>{if(e.key==='Escape'){if(!$('article').hidden)$('article').hidden=true;else if(!$('card').hidden)closeCard();}});
addEventListener('hashchange',()=>{const id=decodeURIComponent(location.hash.slice(1));if(sites.has(id)&&id!==selectedId)select(id,{fly:true});});

// ---------- next launch (static data, honest about stale dates) ----------
async function initLaunch(){
 try{const L=await fetchJSON('data/next-launch.json');const el=$('launch');
  const at=Date.parse(L.launchAt);const tick=()=>{const left=at-Date.now();
   if(!Number.isFinite(at)){el.hidden=true;return;}
   if(left<=0){$('launchWhen').textContent='Дата прошла · ждём обновления расписания';$('launchCount').textContent='';return;}
   const d=Math.floor(left/864e5),h=Math.floor(left/36e5)%24,m=Math.floor(left/6e4)%60;$('launchCount').textContent=`${d} д ${h} ч ${m} мин`;};
  $('launchName').textContent=L.name;$('launchWhen').textContent=L.dateLabel||'';$('launchPad').onclick=()=>select(L.siteId,{fly:true});$('launchPad').textContent=L.siteLabel||'Площадка';
  el.hidden=false;tick();setInterval(tick,30000);
 }catch{}
}

// ---------- render loop (on demand) + adaptive resolution ----------
function resize(){const w=canvas.clientWidth,h=canvas.clientHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();invalidate();}
addEventListener('resize',resize);
let lastLod=0,slowFrames=0,fastFrames=0,lastT=performance.now();
function renderFrame(){
 const H=Math.max(1,camera.position.y-controls.target.y);const nn=THREE.MathUtils.clamp(H*.015,.5,40);if(Math.abs(camera.near-nn)>nn*.2){camera.near=nn;camera.updateProjectionMatrix();}
 renderer.render(scene,camera);stats.drawCalls=renderer.info.render.calls;stats.triangles=renderer.info.render.triangles;updateLabels();
}
function loop(now){
 requestAnimationFrame(loop);
 const dt=now-lastT;lastT=now;
 if(flight){const t=Math.min(1,(now-flight.t0)/flight.ms),k=ease(t);camera.position.lerpVectors(flight.p0,flight.p1,k);controls.target.lerpVectors(flight.t0v,flight.t1,k);if(t>=1)flight=null;needsRender=true;}
 if(controls.update())needsRender=true;
 if(now-lastLod>250){lastLod=now;lodTick();}
 if(!needsRender||document.hidden)return;needsRender=false;
 renderFrame();
 // adaptive pixel ratio while moving: keep motion smooth on weak GPUs
 if(dt>40){if(++slowFrames>20&&pixelRatio>1){pixelRatio=Math.max(1,pixelRatio-.25);renderer.setPixelRatio(pixelRatio);slowFrames=0;}}else{slowFrames=0;}
}
requestAnimationFrame(loop);
boot().catch(e=>{console.error(e);$('loadText').textContent='Не удалось загрузить макет: '+e.message;document.body.classList.add('failed');});
