/* Native Program Sequence DOCX; independent of existing exports. */
(function(root){'use strict';
const enc=new TextEncoder(), W='http://schemas.openxmlformats.org/wordprocessingml/2006/main', R='http://schemas.openxmlformats.org/officeDocument/2006/relationships', P='http://schemas.openxmlformats.org/package/2006/relationships';
const head='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const xml=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function caps(value, offset){
  const text=String(value??'');
  const protectedText=/(?:https?:\/\/|www\.)[^\s<>]+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi;
  let start=0, position=offset, result='';
  function appendUpper(end){
    const chunk=text.slice(start,end);
    result+=chunk.toUpperCase();
    if(offset>start){
      const selected=text.slice(start,Math.min(offset,end));
      position+=selected.toUpperCase().length-selected.length;
    }
  }
  for(const match of text.matchAll(protectedText)){
    appendUpper(match.index);
    result+=match[0];
    start=match.index+match[0].length;
  }
  appendUpper(text.length);
  return offset===undefined?result:position;
}
function build(g,opt={},format){
 if(g?.type!=='PROGRAM_SEQUENCE')throw Error('Program Sequence only');
 const sizes={a4:[11906,16838],letter:[12240,15840],folio:[12240,18720],legal:[12240,20160]};
 let [pw,ph]=sizes[opt.paper]||sizes.letter; const landscape=opt.orientation==='landscape'; if(landscape)[pw,ph]=[ph,pw];
 const cols=[1,2,3].includes(+opt.columns)?+opt.columns:2, font=['Tahoma','Arial','Calibri','Verdana'].includes(opt.font)?opt.font:'Tahoma', size=[8,9,10,11,12,13,14,16,18].includes(+opt.size)?+opt.size:12, dark=opt.background!=='white', ink=dark?'FFFFFF':'171717';
 const rows=[];
 g={...g,title:caps(g.title),venue:caps(g.venue),hosts:(g.hosts||[]).map(h=>({...h,name:caps(h.name)})),sections:(g.sections||[]).map(sec=>({...sec,items:(sec.items||[]).map(it=>({...it,number:caps(it.number),title:caps(it.title),startTime:caps(it.startTime),participants:caps(it.participants),notes:caps(it.notes)}))}))};
 function run(t,o={}){const c=/^[0-9a-f]{6}$/i.test(o.color||'')?o.color:ink;return `<w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}" w:eastAsia="${font}"/><w:b/>${o.italic?'<w:i/>':''}<w:color w:val="${c}"/><w:sz w:val="${size*2}"/><w:szCs w:val="${size*2}"/>${o.highlight?'<w:shd w:val="clear" w:fill="39FF14"/>':''}</w:rPr>${String(t??'').split(/\r?\n/).map((v,i)=>(i?'<w:br/>':'')+`<w:t xml:space="preserve">${xml(v)}</w:t>`).join('')}</w:r>`;}
 function para(content,o={}){return `<w:p><w:pPr>${o.keep?'<w:keepNext/>':''}${o.keepLines===false?'':'<w:keepLines/>'}<w:spacing w:before="${o.before||0}" w:after="${o.after||0}" w:line="240" w:lineRule="auto"/>${o.fill?`<w:shd w:val="clear" w:fill="${o.fill}"/>`:''}</w:pPr>${content}</w:p>`;}
 function details(text){if(!text)return []; if(typeof format==='function')return format(text,g).map(line=>line.map(s=>run(s.text,s)).join(''));return String(text).split(/\r?\n/).map(line=>{const m=line.match(/^(ONCAM(?:\s*#?\s*\d+)?)\s*:/i);return m?run(m[0],{color:'00B050'})+run(line.slice(m[0].length)):run(line);});}
 rows.push(para(run(g.title||'',{color:dark?'1687D2':'0070B5'}),{keep:true}));
 const meta=[g.eventDate,g.venue].filter(Boolean);meta.forEach((v,i)=>rows.push(para(run(v),{keep:true,after:i===meta.length-1?180:0})));
 const items=g.sections?.[0]?.items||[];
 items.forEach((it,i)=>{const lines=details([it.participants||'',it.notes||''].filter(Boolean).join('\n'));const block=[{r:run(`[TAKE ${it.number||String(i)}]${it.startTime?' '+it.startTime:''}`,{color:'000000'}),fill:'FFC000' }];if(it.title)block.push({r:run('** '+it.title,{color:'0070B5'}),fill:'DAF2D0'});lines.forEach(r=>block.push({r}));block.forEach((b,j)=>rows.push(para(b.r,{fill:b.fill,keep:j<Math.min(block.length-1,2),keepLines:j<2,after:0})));rows.push(para(run(''),{after:0}));});
 if(items.length)rows.push(para(run('** END OF PROGRAM'),{after:180}));if(g.title)rows.push(para(run(`** END OF ${g.title}${g.eventDate?'\nHERE ('+g.eventDate+')':''} **`)));
 const doc=head+`<w:document xmlns:w="${W}"><w:background w:color="${dark?'000000':'FFFFFF'}"/><w:body>${rows.join('')}<w:sectPr><w:pgSz w:w="${pw}" w:h="${ph}"${landscape?' w:orient="landscape"':''}/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="360" w:footer="360" w:gutter="0"/><w:cols w:num="${cols}" w:space="720"/></w:sectPr></w:body></w:document>`;
 return zip({'[Content_Types].xml':head+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>','_rels/.rels':head+`<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,'word/document.xml':doc,'word/settings.xml':head+`<w:settings xmlns:w="${W}"><w:displayBackgroundShape/></w:settings>`,'word/_rels/document.xml.rels':head+`<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/settings" Target="settings.xml"/></Relationships>`});
}
function crc(a){let c=~0;for(const b of a){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (~c)>>>0;}
function zip(files){let chunks=[],central=[],offset=0,cs=0;for(const [name,text] of Object.entries(files)){const n=enc.encode(name),d=enc.encode(text),c=crc(d),h=new Uint8Array(30+n.length),v=new DataView(h.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint32(14,c,true);v.setUint32(18,d.length,true);v.setUint32(22,d.length,true);v.setUint16(26,n.length,true);h.set(n,30);const q=new Uint8Array(46+n.length),z=new DataView(q.buffer);z.setUint32(0,0x02014b50,true);z.setUint16(4,20,true);z.setUint16(6,20,true);z.setUint32(16,c,true);z.setUint32(20,d.length,true);z.setUint32(24,d.length,true);z.setUint16(28,n.length,true);z.setUint32(42,offset,true);q.set(n,46);chunks.push(h,d);central.push(q);offset+=h.length+d.length;cs+=q.length;}const e=new Uint8Array(22),v=new DataView(e.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,central.length,true);v.setUint16(10,central.length,true);v.setUint32(12,cs,true);v.setUint32(16,offset,true);const out=new Uint8Array(offset+cs+22);let p=0;for(const a of [...chunks,...central,e]){out.set(a,p);p+=a.length;}return out;}
root.SSGSequenceWord={build,caps};
})(globalThis);
