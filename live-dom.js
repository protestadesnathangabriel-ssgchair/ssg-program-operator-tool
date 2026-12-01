/* Keyed reconciliation keeps unchanged script nodes and the reader's vertical anchor. */
((root)=>{
  function identity(node){
    if(node.nodeType!==1)return '';
    return node.dataset.itemId?'item:'+node.dataset.itemId:
      node.dataset.sectionId?'section:'+node.dataset.sectionId:
      node.dataset.liveKey?'row:'+node.dataset.liveKey:'';
  }

  function reconcile(parent,source){
    const original=[...parent.childNodes];
    const byKey=new Map(original.filter(identity).map(node=>[identity(node),node]));
    const unkeyed=original.filter(node=>!identity(node));
    const retained=new Set();
    for(const [index,next] of [...source.childNodes].entries()){
      const key=identity(next);
      let current=key?byKey.get(key):unkeyed.shift();
      if(!current || current.nodeType!==next.nodeType || current.nodeName!==next.nodeName) {
        current=next.cloneNode(true);
      }else if(!current.isEqualNode(next)){
        if(current.nodeType!==1) current.nodeValue=next.nodeValue;
        else{
          for(const attribute of [...current.attributes]){
            if(attribute.name==='class'&&current.classList.contains('active'))continue;
            if(!next.hasAttribute(attribute.name))current.removeAttribute(attribute.name);
          }
          for(const {name,value} of next.attributes){
            const text=name==='class'&&current.classList.contains('active')?value+' active':value;
            if(current.getAttribute(name)!==text)current.setAttribute(name,text);
          }
          reconcile(current,next);
        }
      }
      retained.add(current);
      if(parent.childNodes[index]!==current)parent.insertBefore(current,parent.childNodes[index]||null);
    }
    for(const node of original)if(!retained.has(node))node.remove();
  }

  function update(container,source,scrollArea){
    const initial=scrollArea?.scrollTop??0;
    const bounds=scrollArea?.getBoundingClientRect();
    const candidates=[...container.querySelectorAll('[data-item-id],[data-live-key]')];
    const first=bounds?candidates.findIndex(node=>node.getBoundingClientRect().bottom>bounds.top):-1;
    const anchor=initial>0&&first>=0?candidates.slice(first,first+2).map(node=>[node,node.getBoundingClientRect().top]):[];
    reconcile(container,source);
    if(!scrollArea)return;
    const match=anchor.find(([node])=>node.isConnected);
    scrollArea.scrollTop=match?scrollArea.scrollTop+match[0].getBoundingClientRect().top-match[1]:initial;
  }

  root.SSGLiveDom={update};
})(globalThis);
