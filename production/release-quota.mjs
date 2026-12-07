// Accepted dashboard observations and an initial modeled per-quota-day workload.
// Unmeasured quantities stay null. The estimates are not production telemetry.
const MiB=1024**2,GiB=1024**3;
const percent=(value,limit)=>100*value/limit;
const entry=(observed,workload,limit,basis,window)=>({
  observed,workload,limit,basis,window,usedPercent:percent(observed,limit),
  projectedPercent:percent(observed+workload,limit)
});
const rounded=(workload,limit)=>({
  observed:null,displayedPercent:0,workload,limit,basis:'rounded-dashboard-zero',
  planningBaselinePercent:1,usedPercent:null,projectedPercent:1+percent(workload,limit)
});
export const quota={
  firestoreReads:entry(20,13072,50000,'owner dashboard','displayed 24 hours'),
  firestoreWrites:rounded(2826,20000),
  firestoreDeletes:rounded(0,20000),
  // Planning bound for growth of 18 saved guides. Per document, budget up to
  // 1 MiB of document storage plus 8 MiB of index-entry storage.
  firestoreStorage:entry(154694007,18*9*MiB,GiB,'default database gauge; response paginated','owner Monitoring observation'),
  firestoreEgress:null,
  auth:entry(1,7,3000,'owner peak DAU; conservative Tier 1 DAU planning reference','displayed peak day'),
  workerRequests:entry(47,1088,100000,'owner account dashboard','displayed 24 hours'),
  workerCpu:{observed:null,usedPercent:null,basis:'staging-p99-planning-proxy',proxyMs:3.19,
    limitMs:10,projectedPercent:31.9},
  doRequests:entry(149,1163,100000,'owner account dashboard','December 6'),
  doDuration:entry(1.01,1843,13000,'owner account dashboard, GB-s','December 6'),
  sqliteReads:entry(145,12910,5000000,'owner account dashboard','December 6'),
  sqliteWrites:entry(126,12368,100000,'owner account dashboard','December 6'),
  sqliteStorage:entry(49150,2*MiB,5000000000,'owner account dashboard, kB converted to decimal bytes','December 6')
};
