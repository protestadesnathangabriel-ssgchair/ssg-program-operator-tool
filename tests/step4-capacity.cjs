/* A planning model. Inputs are emulator observations and explicit billing assumptions. */
const {readFileSync}=require('node:fs');
const metrics=JSON.parse(readFileSync(process.argv[2]||'STEP-4.metrics.json','utf8'));
const stressRate=metrics.stressRevisions/(metrics.durationMs/1000);
const representative=metrics.representativeEvent;
const burstRate=representative?representative.stressRevisions/(representative.durationMs/1000)/representative.inputDutyCycle:0;
const rate=Math.max(stressRate,burstRate);
const hourly=rate*3600;
const reserve={reads:10000,writes:4000};
const budget={reads:50000-reserve.reads,writes:20000-reserve.writes};
const snapshots=50;
const math=(editors,displays,hours,duty)=>{
  const clients=editors+displays;
  const commits=Math.ceil(hourly*editors*hours*duty);
  const presence=120*displays*hours;
  const checkpoint=4*editors*hours;
  const reconnect=clients*(1+2*hours);
  const documents=commits*(2+2*clients)+checkpoint*(snapshots+2)+presence*2+reconnect*snapshots;
  const ruleReads=commits*(6+2*clients)+checkpoint*8+presence+reconnect*2;
  const writes=2*commits+presence+checkpoint+clients;
  const megabytes=(commits*clients*3*1024+reconnect*250*1024+checkpoint*250*1024+presence*1024)/(1024*1024);
  return {documents,ruleReads,reads:documents+ruleReads,writes,megabytes};
};
const number=value=>value.toLocaleString('en-US');
console.log('| Editors / displays | Hours | Active duty | Base reads | Rule reads | Total reads | Writes | Approx. MiB | Fits event budget |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
for(const [editors,displays] of [[1,1],[1,5],[3,10],[5,20]]){
  for(const hours of [4,8]){
    for(const duty of [.10,.25,.50,1]){
      const row=math(editors,displays,hours,duty);
      console.log(`| ${editors} / ${displays} | ${hours} | ${duty*100}% | ${number(row.documents)} | ${number(row.ruleReads)} | ${number(row.reads)} | ${number(row.writes)} | ${row.megabytes.toFixed(1)} | ${row.reads<=budget.reads&&row.writes<=budget.writes?'Yes':'No'} |`);
    }
  }
}
console.log('\nMaximum modeled duty cycles after the project reserve');
for(const [editors,displays] of [[1,1],[1,5],[3,10],[5,20]]){
  for(const hours of [4,8]){
    let perMille=0;
    for(let fraction=0;fraction<=1000;fraction++){
      const row=math(editors,displays,hours,fraction/1000);
      if(row.reads<=budget.reads&&row.writes<=budget.writes)perMille=fraction;
    }
    console.log(`${editors}/${displays}, ${hours}h: ${(perMille/10).toFixed(1)}%`);
  }
}
