/* Browser transport for the single authoritative live engine. Pending operations remain in live-client.js. */
((root)=>{
  const error=(code,message)=>Object.assign(Error(message),{code});
  const statusCode=status=>{
    if(status===401)return 'unauthenticated';
    if(status===403)return 'permission-denied';
    if(status===404)return 'not-found';
    if(status===400)return 'invalid-argument';
    if(status===409)return 'failed-precondition';
    if(status===429)return 'resource-exhausted';
    return 'unavailable';
  };
  const protocol='ssg-live-v1';

  function create(base,auth){
    const endpoint=new URL(base);
    if(endpoint.protocol!=='https:'&&!(endpoint.protocol==='http:'&&endpoint.hostname==='127.0.0.1'))throw Error('Live endpoint requires HTTPS');
    const channels=new Map();
    const path=(id,action)=>'programs/'+encodeURIComponent(id)+'/'+action;
    async function token(uid){
      const user=auth.currentUser;
      if(!user||user.isAnonymous||uid&&uid!==user.uid)throw error('unauthenticated','Sign in again');
      return user.getIdToken();
    }
    async function request(id,action,uid,method='POST'){
      const response=await fetch(new URL(path(id,action),endpoint),{method,headers:{Authorization:'Bearer '+await token(uid)}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw error(statusCode(response.status),data.error||'Live service unavailable');
      return data;
    }
    function release(channel,reason,notify){
      if(channel.closed)return;
      channel.closed=true;
      if(channels.get(channel.id)===channel)channels.delete(channel.id);
      clearTimeout(channel.renew);
      clearTimeout(channel.handshake);
      channel.socket?.close();
      for(const task of channel.pending.values()){
        clearTimeout(task.timer);
        task.reject(reason);
      }
      channel.pending.clear();
      if(notify)for(const listener of channel.listeners)listener.fail(reason);
    }

    function receive(channel,raw){
      if(channel.closed)return;
      const body=JSON.parse(raw);
      if(body.type==='result'){
        const task=channel.pending.get(body.id);
        if(task){
          channel.pending.delete(body.id);
          clearTimeout(task.timer);
          if(body.error)task.reject(error(statusCode(body.error),body.message));
          else task.resolve(body.conflict?{conflict:body.conflict}:{committed:true});
        }
        return;
      }
      if(body.type==='snapshot'){
        channel.state=body.state;
        channel.ready=true;
        clearTimeout(channel.handshake);
        if(body.expires){
          // Renew by monotonic duration from the server, since local wall clocks can drift.
          clearTimeout(channel.renew);
          const ttl=body.leaseRemaining||270000;
          channel.renew=setTimeout(()=>release(channel,error('unavailable','Renewing live authorization'),true),Math.max(1000,ttl-10000));
        }
      }else if(body.type==='delta'){
        const previous=channel.state;
        if(!previous||body.generation!==previous.generation||body.revision!==previous.revision+1){
          root.SSGStagingTrace?.record('deltaGap',{previous:previous?.revision??null,incoming:body.revision});
          release(channel,error('unavailable','Live revision changed, reloading'),true);
          return;
        }
        channel.state={...previous,revision:body.revision,fields:{...previous.fields,...body.fields},
          startedAt:body.startedAt??previous.startedAt,
          receipts:body.client?{...previous.receipts,[body.client]:body.sequence}:previous.receipts};
      }else return;
      for(const listener of channel.listeners)listener.next(channel.state,true,body.type);
    }

    async function open(channel){
      try{
        const identity=await token();
        if(channel.closed)return;
        const url=new URL(path(channel.id,'socket'),endpoint);
        url.protocol=url.protocol==='https:'?'wss:':'ws:';
        const socket=channel.socket=new WebSocket(url,[protocol,identity]);
        channel.handshake=setTimeout(()=>release(channel,error('unavailable','Live connection timed out'),true),12000);
        socket.onmessage=event=>{
          try{receive(channel,event.data);}
          catch{
            root.SSGStagingTrace?.record('messageFailed');
            release(channel,error('unavailable','Invalid live message, reloading'),true);
          }
        };
        socket.onclose=async event=>{
          if(channel.closed)return;
          root.SSGStagingTrace?.record('socketClosed',{code:event.code});
          if(!channel.ready&&event.code===1006&&navigator.onLine){
            try{await request(channel.id,'access',undefined,'GET');}
            catch(cause){release(channel,cause,true);return;}
          }
          const code=event.code===4003?'permission-denied':event.code===4004?'not-found':event.code===4009?'invalid-argument':'unavailable';
          release(channel,error(code,'Live connection closed'),true);
        };
      }catch(cause){release(channel,cause,true);}
    }
    function subscribe(id,next,fail){
      let channel=channels.get(id);
      const listener={next,fail};
      if(!channel){
        channel={id,listeners:new Set(),pending:new Map(),closed:false,ready:false};
        channels.set(id,channel);
        open(channel);
      }
      channel.listeners.add(listener);
      if(channel.ready)queueMicrotask(()=>{if(channel.listeners.has(listener))next(channel.state,true,'snapshot');});
      return ()=>{
        channel.listeners.delete(listener);
        if(!channel.listeners.size)release(channel,error('unavailable','Subscription closed'),false);
      };
    }
    async function commit(id,batch,uid){
      if(auth.currentUser?.uid!==uid)throw error('unauthenticated','Account changed');
      const channel=channels.get(id);
      if(!channel?.ready||channel.socket.readyState!==WebSocket.OPEN)throw error('unavailable','Live connection unavailable');
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{
          channel.pending.delete(batch.id);
          reject(error('unavailable','Live acknowledgment timed out'));
        },8000);
        channel.pending.set(batch.id,{resolve,reject,timer});
        try{channel.socket.send(JSON.stringify(batch));}
        catch(cause){clearTimeout(timer);channel.pending.delete(batch.id);reject(cause);}
      });
    }
    async function clock(){
      const before=Date.now(), monotonic=performance.now();
      const response=await fetch(new URL('clock',endpoint),{cache:'no-store'});
      if(!response.ok)throw error('unavailable','Live clock unavailable');
      return SSGLiveClock.estimateOffset((await response.json()).now,before,performance.now()-monotonic);
    }
    addEventListener('offline',()=>{
      for(const channel of channels.values())release(channel,error('unavailable','Offline'),true);
    });
    auth.onAuthStateChanged?.(()=>{
      for(const channel of channels.values())release(channel,error('unavailable','Identity changed'),true);
    });
    return {subscribe,commit,clock,seed:(id,uid)=>request(id,'seed',uid),
      checkpoint:(id,uid)=>request(id,'checkpoint',uid),start:id=>request(id,'start'),
      deleteProgram:id=>request(id,'delete')};
  }
  root.SSGLiveWorker={create};
})(globalThis);
