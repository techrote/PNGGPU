/** Experimental bounded post-fit temporal selection. Does not change the independent matcher. */
export function createTemporal({columns,rows,sampleWidth,sampleHeight,masks,palette,mode="independent"}){
  const modes={independent:{motion:0,allowance:0},conservative:{motion:3,allowance:4},stable:{motion:8,allowance:25}};
  if(!Object.hasOwn(modes,mode))throw new RangeError("Unknown temporal mode");
  if(![columns,rows,sampleWidth,sampleHeight].every(n=>Number.isSafeInteger(n)&&n>0))throw new RangeError("Invalid geometry");
  const cells=columns*rows,n=sampleWidth*sampleHeight,width=columns*sampleWidth,bytes=cells*n*4;
  if(!Number.isSafeInteger(bytes)||bytes>32*1024*1024||!masks.length||masks.some(m=>m.length!==n)||palette.length!==16)throw new RangeError("Invalid temporal atlas/raster");
  let priorPixels=null,priorRaw=null,priorStable=null,priorTime=null;
  const reset=()=>{priorPixels=priorRaw=priorStable=priorTime=null;};
  const copy=q=>({chosen:Uint16Array.from(q.chosen),fg:Uint8Array.from(q.fg),bg:Uint8Array.from(q.bg)});
  const equal=(a,b,i)=>a.chosen[i]===b.chosen[i]&&a.fg[i]===b.fg[i]&&a.bg[i]===b.bg[i];
  const error=(pixels,cell,q)=>{
    const mask=masks[q.chosen[cell]],f=palette[q.fg[cell]],b=palette[q.bg[cell]];
    const cx=cell%columns,cy=Math.floor(cell/columns);
    let sum=0,j=0;
    for(let y=0;y<sampleHeight;y++)for(let x=0;x<sampleWidth;x++,j++){
      const at=((cy*sampleHeight+y)*width+cx*sampleWidth+x)*4;
      for(let k=0;k<3;k++){const delta=pixels[at+k]-(b[k]+mask[j]*(f[k]-b[k]));sum+=delta*delta;}
    }
    return sum/(3*n);
  };
  function apply(pixels,raw,mediaTime){
    if(pixels.length!==bytes||!Number.isFinite(mediaTime)||mediaTime<0||raw.chosen.length!==cells||raw.fg.length!==cells||raw.bg.length!==cells)throw new RangeError("Invalid temporal frame");
    for(let i=0;i<cells;i++)if(raw.chosen[i]>=masks.length||raw.fg[i]>=16||raw.bg[i]>=16)throw new RangeError("Invalid selected tuple");
    const contiguous=priorPixels!==null&&mediaTime>priorTime&&mediaTime-priorTime<=0.25;
    let sceneDelta=null,resetReason=priorPixels===null?"first-frame":!contiguous?"timestamp-discontinuity":null;
    const motion=new Float32Array(cells);
    if(contiguous){
      let sum=0;
      for(let cy=0;cy<rows;cy++)for(let cx=0;cx<columns;cx++){
        let d=0;
        for(let y=0;y<sampleHeight;y++)for(let x=0;x<sampleWidth;x++){
          const at=((cy*sampleHeight+y)*width+cx*sampleWidth+x)*4;
          for(let k=0;k<3;k++)d+=Math.abs(pixels[at+k]-priorPixels[at+k]);
        }
        motion[cy*columns+cx]=d/(3*n);sum+=d;
      }
      sceneDelta=sum/(cells*n*3);
      if(sceneDelta>20)resetReason="scene-change";
    }
    const result=copy(raw),cfg=modes[mode];
    let retained=0,rawChanges=0,stableChanges=0,rawMse=0,stableMse=0,maxAddedCellMse=0;
    for(let i=0;i<cells;i++){
      const currentError=error(pixels,i,raw);let selectedError=currentError;
      if(priorStable&&mode!=="independent"&&!resetReason&&motion[i]<=cfg.motion&&!equal(raw,priorStable,i)){
        const oldError=error(pixels,i,priorStable);
        if(oldError<=currentError+cfg.allowance){
          result.chosen[i]=priorStable.chosen[i];result.fg[i]=priorStable.fg[i];result.bg[i]=priorStable.bg[i];
          selectedError=oldError;retained++;
        }
      }
      if(priorRaw&&!equal(raw,priorRaw,i))rawChanges++;
      if(priorStable&&!equal(result,priorStable,i))stableChanges++;
      rawMse+=currentError;stableMse+=selectedError;maxAddedCellMse=Math.max(maxAddedCellMse,selectedError-currentError);
    }
    const metrics={mode,resetReason,sceneDelta,retained,rawChanges:priorRaw?rawChanges:null,stableChanges:priorStable?stableChanges:null,rawMse:rawMse/cells,stableMse:stableMse/cells,maxAddedCellMse};
    priorPixels=Uint8Array.from(pixels);priorRaw=copy(raw);priorStable=copy(result);priorTime=mediaTime;
    return {...result,metrics};
  }
  return {apply,reset};
}

export function summarizeMs(values){
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  const percentile=p=>sorted[Math.max(0,Math.ceil(sorted.length*p)-1)];
  return {count:sorted.length,median:percentile(.5),p95:percentile(.95),p99:percentile(.99),max:sorted.at(-1),mean:sorted.reduce((a,b)=>a+b,0)/sorted.length};
}

export function createPreviewLedger(){
  let last=null,seen=0,gaps=0,dropped=0,accepted=0,completed=0,failed=0,discarded=0,active=false;
  function observe(presentedFrames){
    if(!Number.isSafeInteger(presentedFrames)||presentedFrames<0||(last!==null&&presentedFrames<=last))throw new Error("Non-monotonic presentation identity");
    if(last!==null)gaps+=presentedFrames-last-1;
    last=presentedFrames;seen++;
    if(active){dropped++;return false;}
    active=true;accepted++;return true;
  }
  function finish(outcome){
    if(!active||!["completed","failed","discarded"].includes(outcome))throw new Error("Invalid preview completion");
    active=false;
    if(outcome==="completed")completed++;else if(outcome==="failed")failed++;else discarded++;
  }
  function snapshot(){return {callbacks:seen,presentationGaps:gaps,busyDrops:dropped,accepted,completed,failed,discarded,inFlight:active?1:0,conserved:seen===dropped+accepted&&accepted===completed+failed+discarded+Number(active)};}
  return {observe,finish,snapshot};
}
