// FAST_BUILD: screen-size detail culling.
// The museum keeps every model in the scene; from the overview camera most
// small parts (lamps, railings, boxes, signs) are below one pixel and still
// cost a draw call each. Meshes whose projected radius is below `minPixels`
// leave the render layer (Object3D.layers) — `.visible` stays untouched, so
// the existing LOD, time-machine and scenario code keeps full control.
// Hysteresis avoids flicker; animated objects are re-measured every pass.
import * as THREE from 'three';

const RENDER_LAYER=1;           // bit of layer 0
const sphere=new THREE.Sphere(),scale=new THREE.Vector3(),camPos=new THREE.Vector3();

export function createDetailCulling({scene,camera,renderer,minPixels=1.1,restorePixels=1.6,intervalMs=220,
 // Large structures keep their detail: only parts smaller than this world radius may be culled.
 maxRadius=Infinity}={}){
 let candidates=[],lastCollect=-1e9,lastUpdate=-1e9,lastChildren=-1,culled=0,enabled=true;
 const state=new WeakMap();
 function collect(now){
  candidates=[];let n=0;
  scene.traverse(o=>{
   n++;
   if(!(o.isMesh||o.isLine||o.isPoints)||o.isInstancedMesh||o.isSkinnedMesh)return;
   if(o.userData.noDetailCull||o.frustumCulled===false||o.renderOrder>=50)return;
   const g=o.geometry;if(!g)return;
   if(!g.boundingSphere)g.computeBoundingSphere();
   if(!g.boundingSphere||!Number.isFinite(g.boundingSphere.radius))return;
   candidates.push(o);
  });
  lastChildren=n;lastCollect=now;
 }
 function update(now=performance.now()){
  if(!enabled)return;
  if(now-lastUpdate<intervalMs)return;lastUpdate=now;
  if(now-lastCollect>4000)collect(now);
  const h=renderer.domElement.clientHeight||renderer.domElement.height||800;
  const k=camera.isPerspectiveCamera?h/2/Math.tan(THREE.MathUtils.degToRad(camera.fov)/2):null;
  if(!k)return;
  camera.getWorldPosition(camPos);culled=0;
  for(const o of candidates){
   if(!o.parent)continue;
   sphere.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
   let s=state.get(o);
   if(sphere.radius>maxRadius){if(s?.off){o.layers.mask|=RENDER_LAYER;s.off=false;}continue;}
   const d=Math.max(1e-3,sphere.center.distanceTo(camPos)-sphere.radius);
   const px=sphere.radius*k/d;
   if(!s){s={off:false};state.set(o,s);}
   if(!s.off&&px<minPixels){o.layers.mask&=~RENDER_LAYER;s.off=true;}
   else if(s.off&&px>restorePixels){o.layers.mask|=RENDER_LAYER;s.off=false;}
   if(s.off)culled++;
  }
 }
 function setEnabled(v){
  enabled=!!v;if(enabled){lastUpdate=-1e9;return;}
  for(const o of candidates){const s=state.get(o);if(s?.off){o.layers.mask|=RENDER_LAYER;s.off=false;}}culled=0;
 }
 return {update,setEnabled,refresh(){lastCollect=-1e9;lastUpdate=-1e9;},stats:()=>({enabled,candidates:candidates.length,culled,minPixels})};
}
