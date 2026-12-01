// Estimates for one live program in one quota day. This is not cloud billing telemetry.
const {readFileSync}=require('node:fs');
const {ceil,max}=Math;
const quotas={
  workerRequests:100000,doRequests:100000,doGbSeconds:13000,
  sqliteReads:5000000,sqliteWrites:100000,sqliteBytes:5000000000,
  firestoreReads:50000,firestoreWrites:20000,firestoreMonthlyEgressBytes:10*1024**3
};
const reserveFraction=.20;
const budget=Object.fromEntries(Object.entries(quotas).map(([key,value])=>[key,value*(1-reserveFraction)]));
function project(stress,event){
  const rate=max(stress.runtime.received/(stress.durationMs/1000),
    event.runtime.received/(event.durationMs/1000)/event.inputDutyCycle);
  const deltaBytes=max(512,ceil(stress.runtime.deltaBytes/stress.runtime.accepted/stress.concurrentClients),
    ceil(event.runtime.deltaBytes/event.runtime.accepted/event.concurrentClients));
  const snapshotBytes=max(stress.snapshotBytes,event.snapshotBytes);
  const scenarios=[];
  for(const [editors,displays] of [[1,1],[1,5],[3,10],[5,20]]){
    for(const hours of [4,8]){
      for(const duty of [.10,.25,.50,1]){
        const clients=editors+displays,seconds=hours*3600;
        const admissions=clients*(1+ceil(seconds/280)+2*hours);
        const checkpoints=44*editors*hours; // 40 possible idle autosaves, plus four explicit saves per editor/hour.
        const presence=displays*(2+132*hours); // 120 heartbeats and 12 scroll/cue updates per display/hour.
        const incoming=ceil(rate*seconds*editors*duty*1.10); // Includes 10% room for retries and variance.
        const extraActions=editors+1; // Seed and Start.
        const usage={
          workerRequests:admissions+2*(checkpoints+extraActions)+admissions,
          doRequests:admissions+checkpoints+extraActions+ceil(incoming/20),
          doGbSeconds:seconds*.128,
          sqliteReads:incoming+admissions+checkpoints+extraActions,
          sqliteWrites:incoming+2,
          sqliteBytes:2*1024**2,
          firestoreReads:4*admissions+5*checkpoints+4*extraActions+4*presence+20*clients,
          firestoreWrites:presence+checkpoints,
          firestoreMonthlyEgressBytes:admissions*snapshotBytes+checkpoints*snapshotBytes+presence*1024+20*clients*snapshotBytes
        };
        const exceeded=Object.keys(usage).filter(key=>usage[key]>budget[key]);
        const headroom=Object.fromEntries(Object.keys(usage).map(key=>[key,budget[key]-usage[key]]));
        scenarios.push({editors,displays,hours,duty,admissions,checkpoints,presence,incoming,
          outgoingWebSocketBytes:incoming*clients*deltaBytes+admissions*snapshotBytes,
          usage,headroom,exceeded,fits:!exceeded.length});
      }
    }
  }
  return {quotas,reserveFraction,budget,observedInputs:{rate,deltaBytes,snapshotBytes},scenarios};
}
module.exports=project;
if(require.main===module){
  const data=JSON.parse(readFileSync(process.argv[2]||'STEP-4-FINAL.metrics.json','utf8'));
  const {scenarios}=project(data.sustained,data.representative);
  console.log('| Editors / displays | Hours | Duty | Worker HTTP | DO req. eq. | WS in | DO GB-s | SQLite reads | SQLite writes | Firestore reads | Firestore writes | Fits |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for(const row of scenarios){
    const u=row.usage;
    console.log('| '+[row.editors+'/'+row.displays,row.hours,row.duty*100+'%',u.workerRequests,u.doRequests,row.incoming,
      u.doGbSeconds.toFixed(0),u.sqliteReads,u.sqliteWrites,u.firestoreReads,u.firestoreWrites,row.fits?'Yes':row.exceeded.join(', ')].join(' | ')+' |');
  }
}
