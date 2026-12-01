((root)=>{
  const clock = new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Manila',hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true});
  const date = new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium'});
  function read(epoch,startedAt) {
    const elapsed = Number.isFinite(startedAt)&&startedAt>0&&startedAt<=epoch ? epoch-startedAt : null;
    return {clock:clock.format(epoch),date:date.format(epoch),elapsed};
  }
  const serverNow=(anchor,local,monotonic)=>anchor ? anchor.wall+monotonic-anchor.monotonic : local;
  const estimateOffset=(server,departure,roundTrip)=>server-(departure+roundTrip/2);
  root.SSGLiveClock={read,serverNow,estimateOffset};
})(globalThis);
