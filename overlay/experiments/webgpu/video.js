import {PhotographicWebGpuFitter} from '../../src/gpu/photographic.js';
import {estimateGpuMemory,evaluateVramBudget,validateDeclaredVramGiB,vramDecisionMessage} from '../../src/gpu/memory.js';
import {validateGpuBudget,validateWorkbenchInputs} from '../../src/gpu/workload.js';
import {createTemporal,createPreviewLedger,summarizeMs} from '../../src/gpu/video_temporal.js';

const byId=id=>document.getElementById(id),video=byId('video'),status=byId('status');
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const MAX_FRAMES=30,MAX_PLAYBACK_MS=30000,MAX_FIT_MS=10000;
const inputIds=['source','grid','samples','vocab','mode','tile','vram'];
let maskCache=new Map(),fontReady=null,fontSha256=null,sourceUrl=null,sourceFile=null,session=null,lastReceipt=null,lastRaw=null,lastStable=null;
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
// Pinned atlas and config routines reproduced from photographic.html at dcf6a524.
async function font(){
  if(!fontReady)fontReady=(async()=>{
    const response=await fetch('../../assets/DejaVuSansMono.ttf');
    if(!response.ok)throw new Error('Unable to load bundled reference font');
    const bytes=await response.arrayBuffer();fontSha256=await digest(bytes);
    const face=new FontFace('PNG2ANSI DejaVu',bytes);
    await face.load();document.fonts.add(face);globalThis.__png2ansiFont=face;
  })();
  await fontReady;
}
// Intentionally identical to the CPU reference's deduplication and sampling.
async function masksFor(codes,c){
  const key=`${codes.join(',')}|${c.cell_width}x${c.cell_height}|${c.sample_width}x${c.sample_height}|${c.font_size}`;
  if(maskCache.has(key))return maskCache.get(key);
  await font();
  const kept=[],hi=[],low=[],signatures=new Set();
  const tile=new OffscreenCanvas(c.cell_width,c.cell_height),ctx=tile.getContext('2d',{willReadFrequently:true});
  for(const code of codes){
    ctx.clearRect(0,0,tile.width,tile.height);ctx.fillStyle='#fff';ctx.font=`${c.font_size}px 'PNG2ANSI DejaVu'`;ctx.textBaseline='top';
    const char=PNG2ANSI.CP437[code],metrics=ctx.measureText(char),x=Math.floor((tile.width-metrics.width)/2);ctx.fillText(char,x,0);
    const pixels=ctx.getImageData(0,0,tile.width,tile.height).data,mask=new Float32Array(tile.width*tile.height);let sig='';
    for(let i=0;i<mask.length;i++){mask[i]=pixels[i*4+3]/255;sig+=String.fromCharCode(Math.round(mask[i]*31));}
    if(signatures.has(sig))continue;signatures.add(sig);kept.push(code);hi.push(mask);
    const sm=new Float32Array(c.sample_width*c.sample_height);
    for(let sy=0;sy<c.sample_height;sy++)for(let sx=0;sx<c.sample_width;sx++){
      const x0=sx*c.cell_width/c.sample_width,x1=(sx+1)*c.cell_width/c.sample_width;
      const y0=sy*c.cell_height/c.sample_height,y1=(sy+1)*c.cell_height/c.sample_height;
      let sum=0,n=0;
      for(let y=Math.floor(y0);y<Math.ceil(y1);y++)for(let x2=Math.floor(x0);x2<Math.ceil(x1);x2++){
        sum+=mask[clamp(y,0,c.cell_height-1)*c.cell_width+clamp(x2,0,c.cell_width-1)];n++;
      }
      sm[sy*c.sample_width+sx]=sum/n;
    }
    low.push(sm);
  }
  const result={codes:kept,hi,low};maskCache.set(key,result);return result;
}

function makeConfig(settings){
  // GPU-only high-resolution extensions deliberately do not weaken the CPU
  // reference's validated schema. The CPU oracle is available only for its
  // original ranges; the GPU uses the same cell-fitting parameters/algorithm.
  const config=PNG2ANSI.clone(PNG2ANSI.DEFAULTS);
  Object.assign(config.canvas,{columns:settings.columns,rows:settings.rows,
    sample_width:settings.sampleW,sample_height:settings.sampleH});
  Object.assign(config.image,{brightness:1,contrast:1,saturation:1,sharpness:1,gamma:1});
  config.nl_filter.enabled=false;config.derez.enabled=false;
  config.fit.foreground_candidates=settings.foreground;
  config.fit.background_candidates=settings.background;
  return config;
}

const vocabularies=PNG2ANSI.vocabularies();
for(const key of Object.keys(vocabularies)){
  const option=document.createElement('option');option.value=key;option.textContent=key;byId('vocab').append(option);
}
byId('vocab').value=PNG2ANSI.DEFAULTS.vocabulary;
function refreshControls(){
  const running=session!==null;
  for(const id of inputIds)byId(id).disabled=running;
  byId('start').disabled=running||!sourceFile||video.readyState<1;
  byId('stop').disabled=!running;
  byId('rawAnsi').disabled=running||!lastRaw;byId('stableAnsi').disabled=running||!lastStable;
  byId('receipt').disabled=running||!lastReceipt;
}
function save(name,blob){
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
byId('rawAnsi').onclick=()=>{if(lastRaw)save('independent.ans',new Blob([lastRaw]));};
byId('stableAnsi').onclick=()=>{if(lastStable)save('selected.ans',new Blob([lastStable]));};
byId('receipt').onclick=()=>{if(lastReceipt)save('pnggpu-video-preview.json',new Blob([JSON.stringify(lastReceipt,null,2)+'\n'],{type:'application/json'}));};
byId('source').onchange=()=>{
  video.pause();if(sourceUrl)URL.revokeObjectURL(sourceUrl);
  sourceFile=byId('source').files[0]||null;
  sourceUrl=sourceFile?URL.createObjectURL(sourceFile):null;
  if(sourceUrl)video.src=sourceUrl;else video.removeAttribute('src');video.load();
  lastReceipt=lastRaw=lastStable=null;
  for(const id of ['raw','stable']){byId(id).width=1;byId(id).height=1;}
  status.textContent=sourceFile?'Loading video metadata...':'Choose a local video.';
  byId('diagnostics').textContent='No session.';refreshControls();
};
video.addEventListener('loadedmetadata',()=>{status.textContent='Source '+video.videoWidth+' x '+video.videoHeight+'; choose settings and start.';refreshControls();});
video.addEventListener('error',()=>{if(session)requestStop(session,'source-error');status.textContent='Video decode error; codec may be unsupported.';refreshControls();});
video.addEventListener('seeking',()=>{if(session)requestStop(session,'timeline-seek');});
video.addEventListener('ended',()=>{if(session)requestStop(session,'source-ended');});
video.addEventListener('pause',()=>{if(session&&session.playing&&!session.reason)requestStop(session,'source-paused');});
function requestStop(s,reason){
  if(s.reason)return;
  s.reason=reason;
  if(s.callback!==null){video.cancelVideoFrameCallback(s.callback);s.callback=null;}
  clearTimeout(s.timer);
  video.pause();
  status.textContent='Stopping: '+reason+(s.busy?' (waiting for the outstanding fit)':'');
  if(!s.busy&&s.playing)s.resolve();
}
byId('stop').onclick=()=>{if(session)requestStop(session,'owner-stop');};

function makeRenderer(canvas,c,masks,palette){
  const width=c.columns*c.cell_width,height=c.rows*c.cell_height;
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(width,height),p=image.data;
  return selection=>{
    for(let cell=0;cell<selection.chosen.length;cell++){
      const cx=cell%c.columns,cy=Math.floor(cell/c.columns),mask=masks.hi[selection.chosen[cell]];
      const f=palette[selection.fg[cell]],b=palette[selection.bg[cell]];
      for(let y=0;y<c.cell_height;y++)for(let x=0;x<c.cell_width;x++){
        const m=mask[y*c.cell_width+x],at=((cy*c.cell_height+y)*width+cx*c.cell_width+x)*4;
        for(let k=0;k<3;k++)p[at+k]=Math.round(b[k]+m*(f[k]-b[k]));p[at+3]=255;
      }
    }
    ctx.putImageData(image,0,0);
  };
}
function report(s){
  const counts=s.ledger.snapshot(),keys=['sampleMs','fitMs','temporalMs','bitmapMs','ansiMs','callbackToCanvasMs','callbackToCompleteMs'];
  const timing=Object.fromEntries(keys.map(k=>[k,s.records.length?summarizeMs(s.records.map(r=>r[k])):null]));
  const elapsed=s.playbackStart===null?0:(performance.now()-s.playbackStart)/1000;
  return {schema:'pnggpu-bounded-video-preview-v1',closedCleanly:s.reason!==null&&!s.error&&!counts.inFlight,stopReason:s.reason,
    error:s.error,source:s.source,settings:s.settings,atlas:s.atlas,device:s.device,memory:s.memory,
    counts,elapsedSeconds:elapsed,completedPreviewFps:elapsed>0?counts.completed/elapsed:null,
    timing,records:s.records,limits:{acceptedFrames:MAX_FRAMES,playbackMs:MAX_PLAYBACK_MS,fitMs:MAX_FIT_MS,depth:1},
    scope:'Browser presentation callbacks, not the decoded source ledger. Demux/decode, compositor and A/V timing are not independently isolated. FPS includes playback pacing and dropped callbacks; not maximum offline throughput. Canvas submission is not display scanout.'};
}
function paintReport(s){
  const r=report(s),t=r.timing;
  byId('diagnostics').textContent=JSON.stringify({reason:r.stopReason,counts:r.counts,elapsedSeconds:r.elapsedSeconds,completedPreviewFps:r.completedPreviewFps,timing:t,lastFrame:s.records.at(-1)??null},null,2);
}
async function start(){
  if(session)return;
  if(!sourceFile||video.readyState<1)throw Error('Choose a supported source video first.');
  if(!video.requestVideoFrameCallback||!video.cancelVideoFrameCallback)throw Error('This preview requires requestVideoFrameCallback; no untracked timer fallback.');
  if(!PhotographicWebGpuFitter.available())throw Error('WebGPU is unavailable; no silent fallback.');
  video.pause();
  lastReceipt=lastRaw=lastStable=null;
  const s={ledger:createPreviewLedger(),records:[],source:{name:sourceFile.name,bytes:sourceFile.size,lastModified:sourceFile.lastModified,width:video.videoWidth,height:video.videoHeight,duration:Number.isFinite(video.duration)?video.duration:null,cryptographicIdentity:null},
    settings:null,atlas:null,device:null,memory:null,callback:null,timer:null,busy:false,reason:null,error:null,playing:false,playbackStart:null,resolve:null};
  session=s;refreshControls();let gpu=null;
  try{
    if(video.videoWidth*video.videoHeight>3840*2160||video.videoWidth<1||video.videoHeight<1)throw Error('Preview source must be at most 8,294,400 decoded pixels.');
    const [columns,rows]=byId('grid').value.split('x').map(Number),[sampleW,sampleH]=byId('samples').value.split('x').map(Number);
    const settings=validateWorkbenchInputs({columns,rows,sampleW,sampleH,foreground:6,background:5});
    const tileMiB=Number(byId('tile').value),declaredVramGiB=validateDeclaredVramGiB(byId('vram').value),mode=byId('mode').value,vocabulary=byId('vocab').value;
    if(![4,8,16].includes(tileMiB)||!Object.hasOwn(vocabularies,vocabulary))throw Error('Invalid preview settings.');
    const config=makeConfig(settings);config.vocabulary=vocabulary;
    const palette=PNG2ANSI.PALETTE,c=config.canvas;
    maskCache.clear();
    const init=performance.now(),masks=await masksFor(vocabularies[vocabulary],c);
    const atlasBytes=new Uint8Array(masks.codes.length*(1+c.cell_width*c.cell_height));
    let offset=0;for(let i=0;i<masks.codes.length;i++){atlasBytes[offset++]=masks.codes[i];for(const a of masks.hi[i])atlasBytes[offset++]=Math.round(a*255);}
    s.atlas={fontSha256,orderedCodeAndAlphaSha256:await digest(atlasBytes),glyphs:masks.codes.length,palette};
    if(s.reason)return;
    const workUnits=validateGpuBudget(settings,masks.codes.length,125_000_000_000);
    const response=await fetch('../../src/gpu/photographic.wgsl',{cache:'no-store'});if(!response.ok)throw Error('Unable to load shader.');
    gpu=await PhotographicWebGpuFitter.create(await response.text());
    if(s.reason)return;
    const geometry={columns,rows,sampleWidth:sampleW,sampleHeight:sampleH,foregroundCandidates:6,backgroundCandidates:5,preferredTileMiB:tileMiB,inFlightTiles:1,captureGpuTimestamps:false};
    const plan=PhotographicWebGpuFitter.tilePlan(gpu.device,{...geometry,glyphCount:masks.codes.length});
    const estimate=estimateGpuMemory({plan,...geometry,glyphCount:masks.codes.length,sourceWidth:video.videoWidth,sourceHeight:video.videoHeight,previews:true});
    // Additional complete output canvas, ImageData and previous sample/tuple copies.
    const extraBytes=4*(columns*c.cell_width*rows*c.cell_height*4)+2*(columns*sampleW*rows*sampleH*4)+columns*rows*32;
    const budget=evaluateVramBudget({...estimate,estimatedWorkingSetBytes:estimate.estimatedWorkingSetBytes+extraBytes},declaredVramGiB);
    s.memory={estimate,extraBytes,budget};s.device=gpu.adapterInfo;
    if(budget.status==='blocked')throw Error(vramDecisionMessage(budget));
    if(budget.status==='warning'&&!confirm(vramDecisionMessage(budget)+' Continue this finite preview? This is not live VRAM telemetry.'))throw Error('VRAM warning not approved.');
    const canvas=new OffscreenCanvas(columns*sampleW,rows*sampleH),ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    const aspect=columns*c.cell_width/(rows*c.cell_height),sw=video.videoWidth,sh=video.videoHeight;
    const cropW=Math.min(sw,sh*aspect),cropH=Math.min(sh,sw/aspect),crop=[(sw-cropW)/2,(sh-cropH)/2,cropW,cropH];
    const temporal=createTemporal({...geometry,masks:masks.low,palette,mode});
    const drawRaw=makeRenderer(byId('raw'),c,masks,palette),drawStable=makeRenderer(byId('stable'),c,masks,palette);
    s.settings={...settings,tileMiB,mode,vocabulary,backend:'webgpu',precision:'existing WebGPU FP32 matcher',declaredVramGiB,crop,workUnits,initMs:performance.now()-init};
    async function process(pixels,meta,callbackAt,sampleMs){
      let outcome='failed',watchdog=null;
      try{
        const fitStart=performance.now();
        watchdog=setTimeout(()=>{s.error='WebGPU fit exceeded 10 s; device destruction requested; waiting for settlement.';requestStop(s,'fit-watchdog');try{gpu.close();}catch(error){s.error+=' '+String(error);}},MAX_FIT_MS);
        const raw=await gpu.fit({...geometry,pixels,masks:masks.low,palette});
        clearTimeout(watchdog);
        const fitMs=performance.now()-fitStart;
        if(s.reason){outcome='discarded';return;}
        const temporalStart=performance.now(),selected=temporal.apply(pixels,raw,meta.mediaTime);
        const temporalMs=performance.now()-temporalStart,bitmapStart=performance.now();
        drawRaw(raw);drawStable(selected);const canvasAt=performance.now(),bitmapMs=canvasAt-bitmapStart;
        // Raw CP437 bytes, not UTF-8. Retain only the latest completed pair.
        const ansiStart=performance.now(),rawAnsi=PNG2ANSI.ansiBytes(masks,raw,config),stableAnsi=PNG2ANSI.ansiBytes(masks,selected,config);
        lastRaw=rawAnsi;lastStable=stableAnsi;
        const completeAt=performance.now();
        s.records.push({presentedFrames:meta.presentedFrames,mediaTime:meta.mediaTime,sampleMs,fitMs,temporalMs,bitmapMs,ansiMs:completeAt-ansiStart,callbackToCanvasMs:canvasAt-callbackAt,callbackToCompleteMs:completeAt-callbackAt,temporal:selected.metrics,gpuTiming:raw.stats?.timing??null});
        outcome='completed';
      }catch(error){s.error=String(error);requestStop(s,'fit-error');}
      finally{
        clearTimeout(watchdog);s.busy=false;s.ledger.finish(outcome);
        if(s.ledger.snapshot().accepted>=MAX_FRAMES&&!s.reason)requestStop(s,'frame-limit');
        paintReport(s);if(s.reason)s.resolve();
      }
    }
    function callback(now,meta){
      s.callback=null;
      if(s.reason)return;
      let admitted=false;
      try{
        s.callback=video.requestVideoFrameCallback(callback);
        if(!s.ledger.observe(meta.presentedFrames))return;
        admitted=true;s.busy=true;
        const sampled=performance.now();ctx.drawImage(video,...crop,0,0,canvas.width,canvas.height);
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        void process(pixels,{presentedFrames:meta.presentedFrames,mediaTime:meta.mediaTime},now,performance.now()-sampled);
      }catch(error){
        s.error=String(error);
        if(admitted){s.busy=false;s.ledger.finish('failed');}
        requestStop(s,'callback-error');
      }
    }
    if(s.reason)return;
    const done=new Promise(resolve=>{s.resolve=resolve;});
    s.playing=true;s.playbackStart=performance.now();
    s.timer=setTimeout(()=>requestStop(s,'time-limit'),MAX_PLAYBACK_MS);
    s.callback=video.requestVideoFrameCallback(callback);
    status.textContent='Finite WebGPU preview running. Source callback drops are expected when fitting is slower than playback.';
    try{await video.play();}catch(error){s.error=String(error);requestStop(s,'play-error');}
    await done;
  }catch(error){s.error=String(error);requestStop(s,'setup-error');}
  finally{
    if(s.callback!==null)video.cancelVideoFrameCallback(s.callback);
    clearTimeout(s.timer);video.pause();
    try{gpu?.close();}catch(error){s.error=s.error||String(error);}
    lastReceipt=report(s);paintReport(s);
    status.textContent=(s.error?'ERROR: '+s.error:'Preview finished: '+s.reason)+'; '+s.ledger.snapshot().completed+' completed frames.';
    session=null;refreshControls();
  }
}
byId('start').onclick=()=>start().catch(error=>{status.textContent='ERROR: '+String(error);refreshControls();});
refreshControls();
