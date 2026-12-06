// QA: open v2 (and optionally the legacy museum) in Chromium, measure bytes, requests, time to interactive,
// draw calls/triangles per frame, then exercise search, card, time machine, mood and close-up LOD.
// Usage: node v2/tools/qa.mjs http://localhost:8080/v2/ [mobile]
import {chromium,devices} from 'playwright';
const url=process.argv[2]||'http://localhost:8080/v2/',mobile=process.argv[3]==='mobile';
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const ctx=await b.newContext(mobile?{...devices['Pixel 7']}:{viewport:{width:1440,height:900}});
const p=await ctx.newPage();const errors=[];let bytes=0,requests=0;
p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,200));});
p.on('response',async r=>{requests++;try{const len=+(r.headers()['content-length']||0)||(await r.body()).length;bytes+=len;}catch{}});
const t0=Date.now();
await p.goto(url);
await p.waitForFunction(()=>document.body.classList.contains('ready')||document.body.classList.contains('failed'),null,{timeout:180000});
const ready=Date.now()-t0;await p.waitForTimeout(2500);
const shot=n=>p.screenshot({path:`/tmp/v2-${mobile?'m':'d'}-${n}.png`});
const s1=await p.evaluate(()=>({...window.__V2}));await shot('1-overview');if(await p.isVisible('#introClose'))await p.click('#introClose');
const bytesAtReady=bytes,reqAtReady=requests;
// search → card
await p.fill('#search','112');await p.waitForTimeout(300);await p.click('#results .row');await p.waitForTimeout(6000);
const s2=await p.evaluate(()=>({...window.__V2,card:document.getElementById('cardTitle').textContent,hash:location.hash}));await shot('2-card');
// time machine
await p.evaluate(()=>{const y=document.getElementById('year');y.value='1965';y.dispatchEvent(new Event('input'));});await p.waitForTimeout(800);
const note1965=await p.textContent('#yearNote');await shot('3-1965');
await p.evaluate(()=>{const y=document.getElementById('year');y.value='2026';y.dispatchEvent(new Event('input'));});
// night
if(!mobile){await p.click('[data-mood-btn=day]');await p.evaluate(()=>{location.hash='';});await p.click('#homeBtn');await p.waitForTimeout(2500);await shot('4-day');await p.click('[data-mood-btn=night]');await p.waitForTimeout(800);await shot('4-night');await p.click('[data-mood-btn=day]');}
// close-up of the Gagarin start
await p.evaluate(()=>{location.hash='pad-1';});await p.waitForTimeout(9000);await shot('5-pad1');
const s3=await p.evaluate(()=>({...window.__V2}));
console.log(JSON.stringify({url,mobile,readyMs:ready,bytesAtReady,reqAtReady,overview:{draw:s1.drawCalls,tris:s1.triangles,firstFrameMs:s1.firstFrameMs},
 afterSearch:{card:s2.card,hash:s2.hash,draw:s2.drawCalls,tris:s2.triangles,near:s2.nearLoaded},note1965,closeUp:{draw:s3.drawCalls,tris:s3.triangles,near:s3.nearLoaded,evicted:s3.nearEvicted},totalBytes:bytes,totalRequests:requests,errors:errors.slice(0,10)},null,1));
await b.close();
