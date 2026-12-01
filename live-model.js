/* Version 1 live state. One transaction orders a batch of independently versioned fields. */
((root) => {
  const structural = 'layout';
  const schema={
    program:{title:500,eventDate:40,venue:500,organizersCallTime:80,formalStart:80,mainBgm:2048,fileLink:2048,autoNumber:'boolean',hosts:'hosts',type:'type'},
    section:{title:500,number:80,startTime:80,endTime:80,notes:16000,color:'color',manualNumber:'boolean',_manualStart:'boolean',_manualEnd:'boolean'},
    item:{title:500,number:80,startTime:80,endTime:80,trt:80,media:2048,link:2048,mediaUrl:2048,participants:16000,notes:32000,color:'color',manualNumber:'boolean',_manualStart:'boolean',_manualEnd:'boolean',_manualTrt:'boolean'}
  };
  const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
  function equal(a,b) {
    if(a===b)return true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));
  }
  const fieldKey = path => Array.from(new TextEncoder().encode(JSON.stringify(path)),
    byte => byte.toString(16).padStart(2,'0')).join('');
  const pathOf = key => JSON.parse(new TextDecoder().decode(Uint8Array.from(key.match(/../g),
    byte => parseInt(byte,16))));
  const rows = guide => [
    ...(guide.sections||[]).flatMap(section => [
      ['section',section], ...(section.items||[]).map(item => ['item',item])
    ]),
    ...(guide.standaloneItems||[]).map(item => ['item',item])
  ];
  function fields(guide) {
    const result = {};
    for (const [name,value] of Object.entries(guide)) {
      if (Object.hasOwn(schema.program,name) && value !== undefined) result[fieldKey(['program',name])] = value;
    }
    result[structural] = {
      sections:(guide.sections||[]).map(section=>({id:section.id,items:(section.items||[]).map(item=>item.id)})),
      items:(guide.standaloneItems||[]).map(item=>item.id),
      order:guide.entryOrder ?? null
    };
    for (const [kind,record] of rows(guide)) {
      if (!validId(record.id)) throw Error('Live records require stable IDs');
      for (const [name,value] of Object.entries(record)) {
        if (Object.hasOwn(schema[kind],name) && value!==undefined) result[fieldKey([kind,record.id,name])]=value;
      }
    }
    return result;
  }

  function guide(state, fallback={}) {
    const data={...fallback,id:state.programId};
    const records=new Map(rows(fallback).map(([kind,record])=>{
      const identity=JSON.stringify([kind,record.id]);
      const legacy=Object.fromEntries(Object.entries(record).filter(([name])=>!Object.hasOwn(schema[kind],name)&&name!=='items'));
      return [identity,legacy];
    }));
    for(const name of Object.keys(schema.program))delete data[name];
    for (const [key,entry] of Object.entries(state.fields)) {
      if (key===structural || entry.deleted) continue;
      const [kind,id,name]=pathOf(key);
      if (kind==='program') Object.defineProperty(data,id,{value:entry.value,writable:true,enumerable:true,configurable:true});
      else {
        const identity=JSON.stringify([kind,id]);
        if (!records.has(identity)) records.set(identity,{id});
        Object.defineProperty(records.get(identity),name,{value:entry.value,writable:true,enumerable:true,configurable:true});
      }
    }
    const record=(kind,id)=>records.get(JSON.stringify([kind,id]))||{id};
    const layout=state.fields[structural].value;
    data.sections=layout.sections.map(section=>({...record('section',section.id),items:section.items.map(id=>record('item',id))}));
    data.standaloneItems=layout.items.map(id=>record('item',id));
    if (layout.order===null) delete data.entryOrder;
    else data.entryOrder=layout.order;
    if(state.startedAt) data.programStartedAt=state.startedAt.toMillis?.() ?? state.startedAt;
    return data;
  }

  function seed(saved, generation=crypto.randomUUID()) {
    return {schema:1,programId:saved.id,generation,revision:0,actor:'',lastOperation:'',
      startedAt:null,receipts:{},fields:Object.fromEntries(Object.entries(fields(saved)).map(([key,value])=>[key,{value,version:''}]))};
  }

  function changes(before, after, projected) {
    const a=fields(before), b=fields(after);
    const delta={};
    for (const key of new Set([...Object.keys(a),...Object.keys(b)])) {
      if (equal(a[key],b[key])) continue;
      delta[key]={expected:projected.fields[key]?.version??'',...(Object.hasOwn(b,key)?{value:b[key]}:{deleted:true})};
    }
    return delta;
  }

  function apply(state, batch, actor, optimistic=false) {
    if (state.generation!==batch.generation) return {conflict:'generation'};
    if ((state.receipts[batch.client]||0)>=batch.sequence) return {state,duplicate:true};
    const layout=(batch.changes.layout?.value||state.fields.layout.value);
    const sections=new Set(layout.sections.map(section=>section.id));
    const items=new Set([...layout.items,...layout.sections.flatMap(section=>section.items)]);
    if (!optimistic) {
      for (const [key,change] of Object.entries(batch.changes)) {
        if ((state.fields[key]?.version??'')!==change.expected) return {conflict:key};
        if (key===structural || change.deleted) continue;
        const [kind,id]=pathOf(key);
        if ((kind==='item'&&!items.has(id)) || (kind==='section'&&!sections.has(id))) return {conflict:key};
      }
    }
    const updated={...state.fields};
    for (const [key,change] of Object.entries(batch.changes)) {
      updated[key]=change.deleted?{deleted:true,version:batch.id}:{value:change.value,version:batch.id};
    }
    return {state:{...state,revision:state.revision+1,actor,lastOperation:batch.id,
      receipts:{...state.receipts,[batch.client]:batch.sequence},fields:updated}};
  }

  root.SSGLiveModel={seed,guide,fields,changes,apply,equal,pathOf,fieldKey,schema,validId};
})(globalThis);
