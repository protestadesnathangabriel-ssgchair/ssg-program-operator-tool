import {collections,digest,fingerprint,validateKey} from './firestore.mjs';

export async function inventory(db,role,project,pageSize) {
  const records=[];
  for(const collection of collections)for await(const record of db.list(collection,pageSize))records.push(record);
  return {version:1,role,project,records};
}

function entries(records) {
  if(!Array.isArray(records))throw Error('Missing manifest records');
  const map=new Map();
  for(const {key,hash} of records){
    validateKey(key);
    if(!/^[a-f0-9]{64}$/.test(hash)||map.has(key))throw Error('Invalid or duplicate inventory entry');
    map.set(key,hash);
  }
  return map;
}

export function compare(source,destination,sourceId,destinationId) {
  if(source.version!==1||destination.version!==1||source.role!=='source'||destination.role!=='destination'||
    source.project!==sourceId||destination.project!==destinationId)throw Error('Inventory project or role mismatch');
  const existing=entries(destination.records);
  entries(source.records);
  return {version:1,source:sourceId,destination:destinationId,
    create:source.records.filter(record=>!existing.has(record.key)),
    collisions:source.records.filter(record=>existing.has(record.key)).map(record=>({
      ...record,destinationHash:existing.get(record.key)
    }))};
}

export function validatePlan(plan, source, destination, approval) {
  if(plan.version!==1||plan.source!==source||plan.destination!==destination)throw Error('Plan project mismatch');
  entries([...plan.create,...plan.collisions]);
  if(digest(plan)!==approval)throw Error('Use the exact digest of the reviewed dry-run plan');
}

export function validateJournal(journal,plan) {
  if(journal.version!==1||journal.plan!==digest(plan)||journal.destination!==plan.destination||
    !journal.records||Array.isArray(journal.records))throw Error('Journal does not match the approved plan');
  const allowed=entries(plan.create);
  for(const [key,row] of Object.entries(journal.records)){
    if(!allowed.has(key)||!['pending','unattributed','collision','created','removed','missing','changed'].includes(row.status)||
      (['created','removed','missing','changed'].includes(row.status)&&typeof row.updateTime!=='string'))
      throw Error('Invalid journal record');
  }
}

export async function migrate(plan,journal,{source,destination,quota,batchSize,save}) {
  const candidates=[];
  for(const item of plan.create){
    const record=journal.records[item.key];
    if(record&&record.status!=='pending')continue;
    if(await destination.get(item.key)){
      journal.records[item.key]={status:record?'unattributed':'collision'};
      save();
      continue;
    }
    candidates.push(item);
    if(candidates.length===batchSize)await commit();
  }
  if(candidates.length)await commit();

  async function commit() {
    if(quota.writes<candidates.length)throw Error('Write budget exhausted. Check usage before resuming.');
    const rows=[];
    for(const {key,hash} of candidates){
      const document=await source.get(key);
      if(!document||fingerprint(document)!==hash)throw Error('Source changed since inventory for '+key+'. Review a new dry run.');
      rows.push({key,document});
    }
    if(Buffer.byteLength(JSON.stringify(rows))>8*1024*1024)
      throw Error('Batch payload exceeds 8 MiB. Resume with a smaller --batch.');
    for(const {key} of rows)journal.records[key]={status:'pending'};
    save();
    const result=await destination.create(rows);
    if(result.writeResults?.length!==rows.length||result.writeResults.some(row=>typeof row.updateTime!=='string'))
      throw Error('Commit receipt incomplete. Preserve the journal and review pending entries.');
    for(const [i,{key}] of rows.entries())journal.records[key]={status:'created',updateTime:result.writeResults[i].updateTime};
    save();
    candidates.length=0;
  }
}

export async function verify(plan,journal,destination) {
  const result={verified:[],issues:[],collisions:[]};
  for(const {key,hash} of plan.create){
    const record=journal.records[key];
    const document=await destination.get(key);
    if(record?.status==='created'&&document?.updateTime===record.updateTime&&fingerprint(document)===hash)result.verified.push(key);
    else result.issues.push({key,status:record?.status||'unattempted',found:Boolean(document)});
  }
  for(const {key,destinationHash} of plan.collisions){
    const document=await destination.get(key);
    result.collisions.push({key,unchanged:Boolean(document&&fingerprint(document)===destinationHash)});
  }
  return result;
}

export async function rollback(plan,journal,{destination,quota,batchSize,save}) {
  const removals=[];
  for(const {key,hash} of plan.create){
    const row=journal.records[key];
    if(row?.status!=='created')continue;
    const document=await destination.get(key);
    if(!document||row.updateTime!==document.updateTime||fingerprint(document)!==hash){
      row.status=document?'changed':'missing';
      save();
      continue;
    }
    removals.push({key,updateTime:row.updateTime});
    if(removals.length===batchSize)await commit();
  }
  if(removals.length)await commit();

  async function commit(){
    if(quota.writes<removals.length)throw Error('Delete budget exhausted. Check usage before resuming.');
    await destination.remove(removals);
    for(const {key} of removals)journal.records[key].status='removed';
    save();
    removals.length=0;
  }
}
