/* Firestore representation. The editor keeps the existing Step 3 layout and field versions. */
((root)=>{
  function pack(layout){
    const sections=new Map(layout.sections.map(section=>[section.id,section.items]));
    const order=layout.order??[];
    const remaining=new Set([...sections.keys()].map(id=>'section:'+id).concat(layout.items.map(id=>'item:'+id)));
    const tokens=[];
    for(const entry of [...order,...remaining]){
      if(!remaining.delete(entry))continue;
      const [kind,id]=entry.split(':');
      if(!SSGLiveModel.validId(id))throw Error('Invalid live record identifier');
      if(kind==='section'){
        tokens.push('S:'+id+';');
        for(const item of sections.get(id)){
          if(!SSGLiveModel.validId(item))throw Error('Invalid live item identifier');
          tokens.push('I:'+item+';');
        }
        tokens.push('!');
      }else tokens.push('I:'+id+';');
    }
    return {order:tokens.join(''),legacy:layout.order===null};
  }
  function unpack({order,legacy}){
    const standard={sections:[],items:[],order:[]};
    let section;
    for(const match of order.matchAll(/([SI]):([A-Za-z0-9_-]+);|!/g)){
      const [,kind,id]=match;
      if(!kind){section=null;continue;}
      if(kind==='S'){
        standard.order.push('section:'+id);
        section={id,items:[]};
        standard.sections.push(section);
      }else if(section)section.items.push(id);
      else{
        standard.order.push('item:'+id);
        standard.items.push(id);
      }
    }
    if(legacy)standard.order=null;
    return standard;
  }
  function group(entries){
    const result=new Map();
    for(const [key,value] of Object.entries(entries)){
      if(key==='layout')continue;
      const [kind,id,field]=SSGLiveModel.pathOf(key);
      const name=kind==='program'?'meta':(kind==='section'?'s_':'i_')+id;
      if(!result.has(name))result.set(name,{kind,id:kind==='program'?'meta':id,fields:{}});
      result.get(name).fields[kind==='program'?id:field]=value;
    }
    return result;
  }
  function append(fields,record){
    for(const [key,value] of Object.entries(record.fields)){
      const path=record.kind==='program'?[record.kind,key]:[record.kind,record.id,key];
      fields[SSGLiveModel.fieldKey(path)]=value;
    }
  }
  root.SSGLiveSchema={pack,unpack,group,append};
})(globalThis);
