import test from 'node:test';
import assert from 'node:assert/strict';
import {createTemporal,createPreviewLedger,summarizeMs} from '../overlay/src/gpu/video_temporal.js';
const fixture={columns:1,rows:1,sampleWidth:1,sampleHeight:1,masks:[Float32Array.of(0),Float32Array.of(1)],palette:Array.from({length:16},(_,i)=>[i*10,i*10,i*10])};
const tuple=(g,f=1,b=1)=>({chosen:Uint16Array.of(g),fg:Uint8Array.of(f),bg:Uint8Array.of(b)});
const px=x=>Uint8Array.of(x,x,x,255);
test('independent mode never substitutes a tuple',()=>{
 const t=createTemporal({...fixture,mode:'independent'});t.apply(px(10),tuple(0),0);
 const raw=tuple(1),out=t.apply(px(10),raw,.03);
 assert.deepEqual(out.chosen,raw.chosen);assert.deepEqual(out.fg,raw.fg);assert.deepEqual(out.bg,raw.bg);
 assert.equal(out.metrics.rawChanges,1);assert.equal(out.metrics.stableChanges,1);
});
test('conservative retains a visually equivalent tuple without mutating the raw fit',()=>{
 const t=createTemporal({...fixture,mode:'conservative'});t.apply(px(10),tuple(0),0);
 const raw=tuple(1),out=t.apply(px(10),raw,.03);
 assert.equal(out.chosen[0],0);assert.equal(raw.chosen[0],1);
 assert.equal(out.metrics.retained,1);assert.equal(out.metrics.maxAddedCellMse,0);
 assert.equal(out.metrics.rawChanges,1);assert.equal(out.metrics.stableChanges,0);
});
test('a large reconstruction penalty rejects persistence even on a stationary source',()=>{
 const t=createTemporal({...fixture,mode:'stable'});t.apply(px(100),tuple(0,0,0),0);
 const out=t.apply(px(100),tuple(1,10,0),.03);
 assert.equal(out.chosen[0],1);assert.equal(out.metrics.retained,0);
});
test('scene change and timestamp discontinuity reset history',()=>{
 const t=createTemporal({...fixture,mode:'stable'});t.apply(px(10),tuple(0),0);
 let o=t.apply(px(100),tuple(1,10,0),.03);
 assert.equal(o.metrics.resetReason,'scene-change');assert.equal(o.metrics.retained,0);
 o=t.apply(px(100),tuple(0,0,10),1);assert.equal(o.metrics.resetReason,'timestamp-discontinuity');
 t.reset();assert.equal(t.apply(px(10),tuple(0),0).metrics.resetReason,'first-frame');
});
test('history uses copies rather than retaining caller-owned buffers',()=>{
 const t=createTemporal({...fixture,mode:'stable'}),pixels=px(10),raw=tuple(0);
 t.apply(pixels,raw,0);pixels.fill(0);raw.chosen[0]=1;
 const out=t.apply(px(10),tuple(1),.03);assert.equal(out.chosen[0],0);assert.equal(out.metrics.sceneDelta,0);
});
test('presentation ledger conserves callbacks and never admits more than one fit',()=>{
 const l=createPreviewLedger();assert.equal(l.observe(3),true);assert.equal(l.observe(5),false);
 assert.equal(l.snapshot().inFlight,1);l.finish('completed');assert.equal(l.observe(6),true);l.finish('discarded');
 assert.deepEqual(l.snapshot(),{callbacks:3,presentationGaps:1,busyDrops:1,accepted:2,completed:1,failed:0,discarded:1,inFlight:0,conserved:true});
 assert.throws(()=>l.observe(6));assert.throws(()=>l.finish('completed'));
});
test('nearest rank timing percentiles',()=>{
 assert.equal(summarizeMs([]),null);assert.deepEqual(summarizeMs([4,2,1,3]),{count:4,median:2,p95:4,p99:4,max:4,mean:2.5});
});
