/** Finite CPU-only temporal character-video specimen; no GPU or user media. */
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {referencePhotoFit} from '../overlay/src/gpu/reference_photo.js';
import {createTemporal,summarizeMs} from '../overlay/src/gpu/video_temporal.js';
const root=resolve(import.meta.dirname,'..'),[directory,flag]=process.argv.slice(2);
if(!directory||(flag!==undefined&&flag!=='--fixture-only')||process.argv.length>4)throw Error('Usage: OUTPUT_DIRECTORY [--fixture-only]');
const out=resolve(directory),fixtureOnly=flag==='--fixture-only';
const sha=b=>createHash('sha256').update(b).digest('hex'),textBytes=p=>Buffer.from(readFileSync(resolve(root,p),'utf8').replace(/\r\n/g,'\n'));
const fixtureBytes=textBytes('qualification/video-reference-subset.json'),fixture=JSON.parse(fixtureBytes),referenceBytes=textBytes('overlay/src/gpu/reference_photo.js');
assert.equal(fixture.schema,'pnggpu-reference-video-subset-v1');assert.equal(sha(referenceBytes),fixture.referenceSha256);
const alpha=Buffer.from(fixture.alpha,'base64'),palette=fixture.palette;
assert.equal(alpha.length,fixture.codes.length*128);assert.equal(fixture.codes.length,14);assert.equal(palette.length,16);
if(!fixtureOnly){
  const atlasBytes=textBytes(fixture.atlasPath),paletteBytes=textBytes(fixture.palettePath);
  assert.equal(sha(atlasBytes),fixture.atlasSha256);assert.equal(sha(paletteBytes),fixture.paletteSha256);
  const a=JSON.parse(atlasBytes),full=Buffer.from(a.alpha,'base64');
  const indices=fixture.codes.map(c=>a.codes.indexOf(c));assert(indices.every((i,j)=>i>=0&&(j===0||i>indices[j-1])));
  assert.deepEqual(alpha,Buffer.concat(indices.map(i=>full.subarray(i*128,(i+1)*128))));
  assert.deepEqual(palette,JSON.parse(paletteBytes).fixture.palette);
}
mkdirSync(out);const columns=16,rows=8,sampleWidth=4,sampleHeight=8,width=128,height=128,count=60,fps=30,cellCount=columns*rows;
const high=fixture.codes.map((_,i)=>Float32Array.from(alpha.subarray(i*128,(i+1)*128),x=>x/255));
const low=high.map(mask=>Float32Array.from({length:32},(_,i)=>{
  const x=(i%4)*2,y=Math.floor(i/4)*2;return (mask[y*8+x]+mask[y*8+x+1]+mask[(y+1)*8+x]+mask[(y+1)*8+x+1])/4;
}));
const config={canvas:{columns,rows,sample_width:sampleWidth,sample_height:sampleHeight},fit:{foreground_candidates:6,background_candidates:5}};
const modes=['independent','conservative','stable'],temporal=Object.fromEntries(modes.map(mode=>[mode,createTemporal({columns,rows,sampleWidth,sampleHeight,masks:low,palette,mode})]));
const ff=(args,input)=>{
  const result=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin',...args],{input,maxBuffer:8*1024*1024,timeout:40000,windowsHide:true});
  if(result.error||result.status!==0)throw Error('FFmpeg failed: '+(result.error||result.stderr.toString()));return result.stdout;
};
const audit=(source,target)=>{
  const result=spawnSync(process.env.PYTHON||'python',[resolve(root,'scripts/video_media_audit.py'),source,target,String(count)],{encoding:'utf8',maxBuffer:2*1024*1024,timeout:90000,windowsHide:true});
  if(result.error||result.status!==0)throw Error('Decoded media audit failed: '+(result.error||result.stderr));return JSON.parse(result.stdout);
};
const begun=performance.now(),source=resolve(out,'source.mp4'),generated=Buffer.alloc(count*width*height*3);
for(let f=0;f<count;f++)for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=((f*height+y)*width+x)*3,scene=f>=30,local=f%30;
  const base=Math.round(22+x*1.48+((Math.floor(y/16)%2)*12))+(f%2?1:-1);
  let rgb=scene?[240-base,Math.round(base*.48),Math.round(base*.23)]:[base,base,base];
  if(x>=local*3&&x<local*3+22&&y>=32&&y<70)rgb=scene?[45,190,240]:[240,80,30];
  if(Math.abs(x-(127-local*3))<2)rgb=scene?[230,230,120]:[25,150,230];
  for(let k=0;k<3;k++)generated[i+k]=Math.max(0,Math.min(255,rgb[k]));
}
ff(['-f','rawvideo','-pix_fmt','rgb24','-s','128x128','-framerate','30','-i','pipe:0','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2','-c:v','libx264','-threads','2','-crf','12','-pix_fmt','yuv420p','-c:a','aac','-shortest',source],generated);
const sourceBuildMs=performance.now()-begun,decodeStart=performance.now();
const decoded=ff(['-threads','2','-i',source,'-map','0:v:0','-vf','scale=64:64:flags=lanczos','-threads','2','-pix_fmt','rgba','-f','rawvideo','pipe:1']);
assert.equal(decoded.length,count*columns*sampleWidth*rows*sampleHeight*4);const decodeMs=performance.now()-decodeStart,frameBytes=decoded.length/count;
const outputs=Object.fromEntries(modes.map(m=>[m,{rgb:Buffer.alloc(count*width*height*3),tuples:Buffer.alloc(count*cellCount*4),frames:[]}]));
const fitTimes=[];
for(let index=0;index<count;index++){
  const pixels=decoded.subarray(index*frameBytes,(index+1)*frameBytes),start=performance.now();
  const raw=referencePhotoFit({pixels,masks:low,config,palette});fitTimes.push(performance.now()-start);
  for(const mode of modes){
    const o=outputs[mode],temporalStart=performance.now(),selected=temporal[mode].apply(pixels,raw,index/fps),temporalMs=performance.now()-temporalStart;
    const paintStart=performance.now(),rgb=o.rgb.subarray(index*width*height*3,(index+1)*width*height*3),tuples=o.tuples.subarray(index*cellCount*4,(index+1)*cellCount*4);
    for(let cell=0;cell<cellCount;cell++){
      const g=selected.chosen[cell],f=palette[selected.fg[cell]],b=palette[selected.bg[cell]],cx=cell%columns,cy=Math.floor(cell/columns),mask=high[g];
      tuples.writeUInt16LE(g,cell*4);tuples[cell*4+2]=selected.fg[cell];tuples[cell*4+3]=selected.bg[cell];
      for(let y=0;y<16;y++)for(let x=0;x<8;x++)for(let k=0;k<3;k++)rgb[((cy*16+y)*width+cx*8+x)*3+k]=Math.round(b[k]+mask[y*8+x]*(f[k]-b[k]));
    }
    o.frames.push({index,inputSha256:sha(pixels),tupleSha256:sha(tuples),rgbSha256:sha(rgb),temporalMs,bitmapAndPackMs:performance.now()-paintStart,metrics:selected.metrics});
  }
}
const receipt={schema:'pnggpu-cpu-reference-video-lab-v1',scope:'Synthetic CPU-only 14-glyph subset, not full-vocabulary CPU/GPU parity or GPU throughput. The same CPU fit is shared by all three arms.',fixtureSha256:sha(fixtureBytes),referenceSha256:sha(referenceBytes),temporalSourceSha256:sha(textBytes('overlay/src/gpu/video_temporal.js')),labSourceSha256:sha(textBytes('scripts/video_reference_lab.mjs')),auditSourceSha256:sha(textBytes('scripts/video_media_audit.py')),archiveReverified:!fixtureOnly,columns,rows,sampleWidth,sampleHeight,sourceFrames:count,fps,sourceSha256:sha(readFileSync(source)),sourceBuildMs,decodeMs,fitTiming:summarizeMs(fitTimes),arms:{}};
for(const mode of modes){
  const o=outputs[mode],target=resolve(out,mode+'.mp4'),encodeStart=performance.now();
  ff(['-f','rawvideo','-pix_fmt','rgb24','-s','128x128','-framerate','30','-i','pipe:0','-i',source,'-map','0:v:0','-map','1:a:0','-c:v','libx264','-threads','2','-crf','12','-pix_fmt','yuv420p','-c:a','aac','-shortest',target],o.rgb);
  const encodeMs=performance.now()-encodeStart,auditStart=performance.now(),media=audit(source,target),auditMs=performance.now()-auditStart;
  assert.equal(media.outputVideo.decodedFrames,count);writeFileSync(resolve(out,mode+'.tuples.bin'),o.tuples);
  const sum=k=>o.frames.reduce((a,f)=>a+(f.metrics[k]??0),0),max=k=>Math.max(...o.frames.map(f=>f.metrics[k]??0));
  receipt.arms[mode]={frames:count,videoSha256:sha(readFileSync(target)),tuplesSha256:sha(o.tuples),rawChanges:sum('rawChanges'),selectedChanges:sum('stableChanges'),retained:sum('retained'),meanRawMse:sum('rawMse')/count,meanSelectedMse:sum('stableMse')/count,maxAddedCellMse:max('maxAddedCellMse'),sceneResets:o.frames.filter(f=>f.metrics.resetReason==='scene-change').map(f=>f.index),temporalTiming:summarizeMs(o.frames.map(f=>f.temporalMs)),bitmapAndPackTiming:summarizeMs(o.frames.map(f=>f.bitmapAndPackMs)),encodeMs,auditMs,decodedAudit:media,records:o.frames};
}
receipt.wallMs=performance.now()-begun;receipt.completed=true;writeFileSync(resolve(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({completed:receipt.completed,archiveReverified:receipt.archiveReverified,wallMs:receipt.wallMs,fitTiming:receipt.fitTiming,arms:Object.fromEntries(modes.map(m=>[m,Object.fromEntries(['frames','rawChanges','selectedChanges','retained','meanRawMse','meanSelectedMse','maxAddedCellMse','sceneResets','encodeMs','auditMs'].map(k=>[k,receipt.arms[m][k]]))]))},null,2));
