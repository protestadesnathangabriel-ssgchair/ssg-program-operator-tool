// Owner-operated read-only inventory. No Firestore data endpoints are used.
import {execFileSync} from 'node:child_process';
import {project} from './backup.mjs';
import {verifyHostingProject} from './transition.mjs';

const command=(file,args)=>execFileSync(file,args,{
  encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:30000,maxBuffer:8*1024*1024
});
async function main(){
  verifyHostingProject(JSON.parse(command('firebase',['hosting:sites:list','--project',project,'--json'])));
  console.log('HOSTING ASSOCIATION VERIFIED: ssgoperate belongs to '+project);
  const token=command('gcloud',['auth','print-access-token','--project',project]).trim();
  if(!token)throw Error('Cloud Monitoring authorization unavailable');
  const base='https://monitoring.googleapis.com/v3/projects/'+project+'/';
  let remaining=24;
  async function page(path,parameters){
    if(--remaining<0)throw Error('Monitoring request budget exhausted; continue in the existing Monitoring console');
    const response=await fetch(base+path+'?'+new URLSearchParams(parameters),
      {headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw Error('Cloud Monitoring '+path+' returned HTTP '+response.status+
      '; use the existing project console or authorized read-only monitoring access');
    return response.json();
  }
  const candidates=[];
  const seen=new Set();
  let cursor;
  do{
    const result=await page('metricDescriptors',{filter:'metric.type = starts_with("firestore.googleapis.com/")',
      pageSize:'100',...(cursor?{pageToken:cursor}:{})});
    for(const descriptor of result.metricDescriptors||[]){
      if(/storage|egress|network|bandwidth|sent.bytes/i.test(descriptor.type||''))candidates.push(descriptor);
    }
    cursor=result.nextPageToken;
    if(cursor&&seen.has(cursor))throw Error('Monitoring descriptor pagination stalled');
    if(cursor)seen.add(cursor);
  }while(cursor);
  console.log(JSON.stringify({candidateDescriptors:candidates.map(({type,metricKind,unit,displayName,description})=>
    ({type,metricKind,unit,displayName,description})),absentDescriptorDoesNotMeanZero:true},null,2));
  // Fetch a bounded recent point per series for byte metrics. Daily storage
  // gauges and monthly egress projections have different aggregation semantics.
  const end=new Date(),start=new Date(end.valueOf()-48*60*60*1000);
  for(const d of candidates.filter(row=>row.unit==='By'&&/storage|egress|bandwidth|sent.bytes/i.test(row.type))){
    const series=await page('timeSeries',{filter:'metric.type = "'+d.type+'"',
      'interval.startTime':start.toISOString(),'interval.endTime':end.toISOString(),view:'FULL',pageSize:'50'});
    console.log(JSON.stringify({metric:d.type,kind:d.metricKind,observations:(series.timeSeries||[]).map(row=>({
      resource:row.resource?.type,database:row.resource?.labels?.database_id??null,latest:row.points?.[0]??null
    })),partial:!!series.nextPageToken}));
  }
  console.log('Owner must verify database scope, monthly egress and Cloudflare account Durable Objects usage before clearance.');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
