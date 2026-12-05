// Run only after the owner authorizes the specific staging samples.
import {firestore,Quota,stagingProject} from './library-migration/firestore.mjs';

const [approval,...ids]=process.argv.slice(2);
if(approval!=='--approved-staging-samples'||ids.length<1||ids.length>10||
  new Set(ids).size!==ids.length||ids.some(id=>!/^[^/]{1,512}$/.test(id)||id==='.'||id==='..')){
  console.error('Supply --approved-staging-samples and one to ten distinct owner-approved song IDs.');
  process.exitCode=1;
}else{
  const quota=new Quota(10,0),db=firestore(stagingProject,'destination',{quota});
  const fields=['durationSeconds','trtSeconds','duration','trt'];
  function format(field){
    if(!field)return 'absent';
    const value=field.stringValue??field.integerValue??field.doubleValue;
    if(typeof value==='number'||typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value.trim())){
      if(Number.isFinite(Number(value))&&Number(value)>0)return 'positive seconds';
    }
    if(typeof value==='string'){
      const match=/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(value.trim());
      if(match&&Number(match[2])<60&&Number(match[3]||0)<60&&
        match.slice(1).some(part=>Number(part)>0))return 'clock duration';
    }
    return 'unsupported or empty';
  }
  try{
    for(const [index,id] of ids.entries()){
      const doc=await db.get('songLibrary/'+id);
      if(!doc){console.log(JSON.stringify({sample:index+1,found:false}));continue;}
      const values=doc.fields||{};
      let linkKind='missing';
      try{
        const url=new URL(values.link?.stringValue||values.url?.stringValue);
        linkKind=['drive.google.com','docs.google.com'].includes(url.hostname)?'Google Drive/Docs':
          ['http:','https:'].includes(url.protocol)?'HTTP(S)':'unsupported';
      }catch{}
      console.log(JSON.stringify({sample:index+1,found:true,linkKind,durations:
        Object.fromEntries(fields.map(key=>[key,format(values[key])]))}));
    }
  }catch{
    console.error('Diagnostic stopped. Check staging authorization or the ten-read ceiling before resuming.');
    process.exitCode=1;
  }
}
