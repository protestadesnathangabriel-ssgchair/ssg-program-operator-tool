(function(root){'use strict';
let host,api,unsubs=[],generation=0,zoom=100,saved,draft,ready={},failed={},selected='';
const flow=g=>g&&String(g.type||'PROGRAM_FLOW').toUpperCase()==='PROGRAM_FLOW';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
const range=o=>[o.startTime,o.endTime].filter(Boolean).join(' TO ');
function clock(v){const m=String(v||'').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);if(!m)return null;let h=+m[1];if(m[4])h=h%12+(m[4].toUpperCase()==='PM'?12:0);if(h>23||+m[2]>59||+(m[3]||0)>59)return null;return h*3600+ +m[2]*60+ +(m[3]||0);}
function duration(o){const a=clock(o.startTime),b=clock(o.endTime);if(a===null||b===null)return '';const d=(b-a+86400)%86400;return (d>=3600?Math.floor(d/3600)+':':'')+String(Math.floor(d%3600/60)).padStart(2,'0')+':'+String(d%60).padStart(2,'0');}
function link(v,label){try{const u=new URL(v);if(!['https:','http:'].includes(u.protocol))throw Error();const a=el('a',label);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a;}catch{return document.createTextNode(String(v||''));}}
function table(g){const t=el('table');t.className='tech-table';const cols=el('colgroup');[45,22,17,16].forEach(w=>{const c=el('col');c.style.width=w+'%';cols.append(c);});t.append(cols);const head=el('thead'),body=el('tbody');t.append(head,body);
function row(values,{header=false,merge=false,fill='#fff',ink='#171717',bold=false}={}){const r=el('tr');r.style.background=fill;r.style.color=ink;if(bold)r.style.fontWeight='bold';values.forEach(v=>{const c=el(header?'th':'td');if(merge)c.colSpan=4;if(v instanceof Node)c.append(v);else c.textContent=v??'';r.append(c);});(header?head:body).append(r);return r;}
row([g.title||'Program Flow','TIME','TOTAL RUNNING TIME','FILE LINK'],{header:true,bold:true});row([g.eventDate||''],{merge:true});row([`Organizers’ Call Time: ${g.organizersCallTime||''}, Formal Start: ${g.formalStart||''}`],{merge:true});if(g.mainBgm||g.fileLink){const n=el('span',g.mainBgm?'Main BGM: '+g.mainBgm+'  ':'');if(g.fileLink)n.append(link(g.fileLink,'General file link'));row([n],{merge:true});}
function item(it,i,fill){const custom=/^#[0-9a-f]{6}$/i.test(it.color||'')?it.color:'';let title=SSGGuideOrder.itemTitle(it,i);for(const [k,v] of [['Media',it.media],['Participants',it.participants],['Notes',it.notes]])if(v)title+='\n'+k+': '+v;const n=el('span');[...new Set([it.link,it.mediaUrl].filter(Boolean))].forEach((v,j)=>{if(j)n.append(el('br'));n.append(link(v,j?'Media link':'File link'));});const ink=custom?'#'+SSGFlowWord.ink(custom):'#171717';if(ink==='#FFFFFF')n.querySelectorAll('a').forEach(anchor=>anchor.style.color='inherit');row([title,range(it),it.trt??it.duration??'',n],{fill:custom||fill,ink}).dataset.liveKey=it.id;}
SSGGuideOrder.sections(g).forEach(s=>{if(s.itemOnly){item(s.items[0],0,'#fff');return;}const i=s.sectionIndex;const c=SSGFlowWord.color(s.color,i),rgb=[1,3,5].map(j=>parseInt(c.slice(j,j+2),16)),tint='#'+rgb.map(v=>Math.round(v*.22+255*.78).toString(16).padStart(2,'0')).join('');row([SSGGuideOrder.sectionTitle(s),range(s),duration(s),''],{fill:c,ink:rgb[0]*.299+rgb[1]*.587+rgb[2]*.114>150?'#171717':'#fff',bold:true});(s.items||[]).forEach((it,j)=>item(it,j,tint));if(s.notes)row([s.notes],{merge:true,bold:true});});return t;}
function status(){if(!host)return;const n=host.querySelector('.tech-status');n.textContent=!navigator.onLine?'Offline — last available data':failed.saved||failed.draft?'Reconnecting / limited updates':ready.saved&&ready.draft?'Live subscriptions active':'Connecting…';}
function paint(){if(!host)return;const g=failed.deleted?null:draft||saved,area=host.querySelector('.tech-scroll');if(!flow(g)){area.replaceChildren(el('p',selected?'Guide unavailable or loading…':'Select a saved Program Flow.'));return;}const next=table(g), current=area.querySelector('table');if(current){SSGLiveDom.update(current,next,area);}else area.replaceChildren(next);applyZoom();}
function applyZoom(){if(!host)return;const t=host.querySelector('table');if(t){t.style.fontSize=11*zoom/100+'pt';t.style.minWidth=720*zoom/100+'px';}host.querySelector('.tech-zoom').textContent=zoom+'%';}
function stop(){generation++;unsubs.forEach(f=>{if(typeof f==='function')f();});unsubs=[];}
function close(){stop();if(host&&document.fullscreenElement===host)document.exitFullscreen().catch(()=>{});host?.classList.remove('tech-expanded');host=null;}
function select(id,initial){
  if(!host)return;
  stop();selected=String(id||'');saved=flow(initial)?initial:null;draft=null;ready={};failed={};
  const area=host.querySelector('.tech-scroll'), picker=host.querySelector('select');
  area.replaceChildren();
  if(selected&&!Array.from(picker.options).some(option=>option.value===selected)&&saved)picker.add(new Option(saved.title||'Program Flow',selected));
  picker.value=selected;host.querySelector('.tech-follow').disabled=!selected;paint();status();
  if(!selected)return;
  const token=generation, programId=selected;
  unsubs.push(api.subscribeGuide(programId,guide=>{
    if(token!==generation)return;
    saved=flow(guide)?guide:null;ready.saved=true;
    paint();status();
  },error=>{
    if(token!==generation)return;
    failed.saved=true;
    failed.deleted=error.code==='GUIDE_NOT_FOUND';
    paint();status();
  }));
  if(api.live){
    const connection=SSGLiveClient.connect({api:api.live,baseline:{id:programId},onState:(guide,snapshot)=>{
      if(token!==generation)return;
      draft=snapshot?guide:null;
      paint();
    },onStatus:value=>{
      if(token===generation)host.querySelector('.tech-status').textContent=value;
    }});
    unsubs.push(connection.close);
  }
}
function updateGuides(guides){
  const picker=host?.querySelector('select');
  if(!picker)return;
  for(const guide of guides.filter(flow)){
    if(![...picker.options].some(option=>option.value===guide.id))picker.add(new Option(guide.title||'Program Flow',guide.id));
  }
}
function open(node,guides,adapter,follow){close();host=node;api=adapter;host.innerHTML='<div class="tech-toolbar"><label>Program Flow <select aria-label="Select Program Flow"></select></label><span class="tech-status" role="status"></span><button class="btn" data-z="-25" aria-label="Zoom out">−</button><button class="btn tech-zoom" data-z="0">100%</button><button class="btn" data-z="25" aria-label="Zoom in">+</button><button class="btn tech-full">Full screen</button><button class="btn tech-follow" disabled>Follow Online Operator</button></div><div class="tech-scroll" tabindex="0" aria-label="Program flow document"></div>';const picker=host.querySelector('select');picker.add(new Option('Select a guide',''));updateGuides(guides);const followButton=host.querySelector('.tech-follow');followButton.onclick=async()=>{if(document.fullscreenElement===host)await document.exitFullscreen();host.classList.remove('tech-expanded');follow(picker.value);};picker.onchange=()=>select(picker.value);host.querySelectorAll('[data-z]').forEach(b=>b.onclick=()=>{const d=+b.dataset.z;zoom=d?Math.min(200,Math.max(75,zoom+d)):100;applyZoom();});host.querySelector('.tech-full').onclick=async()=>{if(document.fullscreenElement===host){await document.exitFullscreen();return;}if(host.classList.contains('tech-expanded')){host.classList.remove('tech-expanded');return;}try{await host.requestFullscreen();}catch{host.classList.add('tech-expanded');}};select('');}
const style=el('style',`#page-tech .tech-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px}#page-tech .tech-toolbar label{flex:1;min-width:160px}#page-tech select{max-width:100%}#page-tech .tech-scroll{overflow:auto;max-height:72vh;background:white;color:#171717;border:1px solid #c8c8c8}#page-tech .tech-table{width:100%;table-layout:fixed;border-collapse:separate;border-spacing:0;font-family:Arial,sans-serif}#page-tech .tech-table td,#page-tech .tech-table th{border-right:1px solid #c8c8c8;border-bottom:1px solid #c8c8c8;padding:6px;white-space:pre-wrap;overflow-wrap:anywhere;vertical-align:middle;text-align:left}#page-tech .tech-table th{position:sticky;top:0;background:white;z-index:2}#page-tech .tech-table th:first-child{font-size:1.27em}#page-tech .tech-table a{color:#245a9b;text-decoration:underline}#page-tech:fullscreen,#page-tech.tech-expanded{background:#fff;color:#171717;padding:12px}#page-tech.tech-expanded{position:fixed;inset:0;z-index:9999}#page-tech:fullscreen .tech-scroll,#page-tech.tech-expanded .tech-scroll{max-height:calc(100dvh - 100px)}`);document.head.append(style);window.addEventListener('online',status);window.addEventListener('offline',status);root.SSGTech={open,close,select,table,updateGuides};})(globalThis);
