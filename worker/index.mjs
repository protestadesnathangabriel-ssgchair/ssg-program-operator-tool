import {DurableObject} from 'cloudflare:workers';
import {accountStatus,fault,local,verifyIdToken} from './auth.mjs';
import {checkpoint,read,remove} from './firestore.mjs';
import * as model from './model.mjs';

const protocol='ssg-live-v1';
const leaseMs=5*60*1000;
const maxOperationBytes=256*1024;
const maxStateBytes=768*1024;
const encoder=new TextEncoder();
const reply=(error)=>Response.json({error:error.status?error.message:'Live service unavailable'},{status:error.status||503});
function originFor(request,env){
  const origin=request.headers.get('Origin');
  if(origin&&origin!==env.FRONTEND_ORIGIN)throw fault(403,'Origin not authorized');
  return origin?{'Access-Control-Allow-Origin':origin,'Vary':'Origin'}:{};
}
function credential(request,action){
  if(action==='socket'){
    if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')throw fault(426,'WebSocket required');
    const offered=request.headers.get('Sec-WebSocket-Protocol')?.split(',').map(value=>value.trim());
    if(offered?.length!==2||offered[0]!==protocol)throw fault(401,'WebSocket identity required');
    return offered[1];
  }
  return request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
}

export default {
  async fetch(request,env){
    let cors={};
    try{
      const url=new URL(request.url);
      if(local(env)&&!['127.0.0.1','localhost'].includes(url.hostname))throw fault(403,'Demo runtime is loopback-only');
      const staging=env.ENVIRONMENT==='staging';
      if(staging&&(!/^ssg-operate-v2-staging(?:-[a-z0-9]{2,7})?$/.test(env.FIREBASE_PROJECT)||
        !/^https:\/\/ssg-operate-v2-staging(?:-[a-z0-9]{2,7})?\.web\.app$/.test(env.FRONTEND_ORIGIN)))
        throw fault(503,'Staging target is invalid');
      cors=originFor(request,env);
      if(staging&&url.pathname==='/health'&&request.method==='GET')
        return Response.json({ok:true,environment:'staging'},{headers:{...cors,'Cache-Control':'no-store'}});
      if(staging&&request.method==='OPTIONS'&&!request.headers.get('Origin'))throw fault(403,'Origin required');
      if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{
        ...cors,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'
      }});
      if(url.pathname==='/clock'&&request.method==='GET')return Response.json({now:Date.now()},{headers:{...cors,'Cache-Control':'no-store'}});
      const match=url.pathname.match(/^\/programs\/([A-Za-z0-9_-]{1,128})\/(socket|seed|checkpoint|start|delete|metrics|access)$/);
      if(!match)throw fault(404,'Unknown live endpoint');
      const [,id,action]=match;
      if(staging&&!request.headers.get('Origin'))throw fault(403,'Origin required');
      if(action==='metrics'&&!local(env)&&!staging)throw fault(404,'Unknown live endpoint');
      if(request.method!==(['socket','metrics','access'].includes(action)?'GET':'POST'))throw fault(405,'Method not allowed');
      if(request.body){
        const reader=request.body.getReader();
        const {done}=await reader.read();
        if(!done){
          await reader.cancel();
          throw fault(400,'Live actions do not accept client state');
        }
      }
      const token=credential(request,action);
      const claims=await verifyIdToken(token,env);
      const [,access,permanent]=await Promise.all([accountStatus(token,claims,env),
        read(env,'users',claims.sub,token),read(env,'guides',id,token)]);
      const officer=['officer','admin'].includes(access?.guide.role);
      if(!permanent)throw fault(404,'Program unavailable');
      const type=permanent.guide.type||'PROGRAM_FLOW';
      if(!officer&&(!['socket','access'].includes(action)||type!=='PROGRAM_FLOW'))throw fault(403,'Officer access required');
      if(action==='access')return Response.json({authorized:true},{headers:cors});
      const lease=local(env)&&env.AUTH_LEASE_MS?Math.max(1000,Math.min(leaseMs,Number(env.AUTH_LEASE_MS))):leaseMs;
      const actor={uid:claims.sub,officer,expires:Math.min(Date.now()+lease,claims.exp*1000)};
      const headers=new Headers({'x-live-actor':JSON.stringify(actor)});
      if(action==='socket')headers.set('Upgrade','websocket');
      // The Durable Object namespace is private. Client headers never cross this binding.
      const body=['seed','start'].includes(action)?JSON.stringify(permanent.guide):undefined;
      const response=await env.PROGRAMS.getByName(id).fetch(new Request('https://program.internal/'+id+'/'+action,{
        method:request.method,headers,body
      }));
      if(response.status===101)return response;
      return new Response(response.body,{status:response.status,headers:{'content-type':'application/json',...cors}});
    }catch(error){
      const response=reply(error);
      return new Response(response.body,{status:response.status,headers:{'content-type':'application/json',...cors}});
    }
  }
};

export class LiveProgram extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.sql=ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS canonical (slot INTEGER PRIMARY KEY CHECK(slot=1), document TEXT NOT NULL)');
    const cursor=this.sql.exec('SELECT document FROM canonical WHERE slot=1');
    const row=cursor.toArray()[0];
    this.current=row?JSON.parse(row.document):null;
    this.tail=Promise.resolve();
    this.permanentTail=Promise.resolve();
    this.instance=crypto.randomUUID();
    this.stats={sqliteReads:cursor.rowsRead,sqliteWrites:0,accepted:0,received:0,sent:0,deltaBytes:0,checkpoints:0,sockets:0};
  }
  enqueue(fn){
    const next=this.tail.then(fn);
    this.tail=next.catch(()=>{});
    return next;
  }
  permanent(fn){
    const operation=this.permanentTail.then(fn);
    this.permanentTail=operation.catch(()=>{});
    return {operation};
  }
  async persist(state){
    const json=JSON.stringify(state);
    if(encoder.encode(json).length>maxStateBytes)throw fault(429,'Live program storage limit reached');
    const result=this.ctx.storage.transactionSync(()=>{
      const cursor=this.sql.exec('INSERT INTO canonical VALUES (1,?) ON CONFLICT(slot) DO UPDATE SET document=excluded.document',json);
      return cursor.rowsWritten;
    });
    await this.ctx.storage.sync();
    this.current=state;
    this.stats.sqliteWrites+=result;
  }
  send(socket,message){
    try{socket.send(message);this.stats.sent++;}catch{ /* delivery resumes from snapshot */ }
  }
  broadcast(payload){
    const message=JSON.stringify(payload);
    const bytes=payload.type==='delta'?encoder.encode(message).length:0;
    for(const socket of this.ctx.getWebSockets()){
      const actor=socket.deserializeAttachment();
      if(!actor||actor.expires<=Date.now()){socket.close(4001,'Authorization expired');continue;}
      this.send(socket,message);
      this.stats.deltaBytes+=bytes;
    }
  }
  async fetch(request){
    try{
      const [,id,action]=new URL(request.url).pathname.split('/');
      const actor=JSON.parse(request.headers.get('x-live-actor')||'null');
      if(!actor||actor.expires<=Date.now())throw fault(401,'Authorization expired');
      const result=await this.enqueue(async()=>{
        if(action==='socket'){
          if(this.current?.deleted)throw fault(404,'Program deleted');
          const [client,server]=Object.values(new WebSocketPair());
          this.ctx.acceptWebSocket(server);
          server.serializeAttachment(actor);
          this.stats.sockets++;
          this.send(server,JSON.stringify({type:'snapshot',state:model.snapshot(this.current),expires:actor.expires,leaseRemaining:actor.expires-Date.now()}));
          return new Response(null,{status:101,webSocket:client,headers:{'Sec-WebSocket-Protocol':protocol}});
        }
        if(!actor.officer)throw fault(403,'Officer access required');
        if(action==='metrics')return Response.json({...this.stats,instance:this.instance,revision:this.current?.revision,snapshotBytes:encoder.encode(JSON.stringify(this.current)).length});
        if(this.current?.deleted&&action!=='delete')throw fault(404,'Program deleted');
        if((action==='seed'||action==='start')&&!this.current){
          const initial=await request.json();
          if(initial._liveCheckpoint)throw fault(409,'Program needs controlled live-generation migration');
          await this.persist(model.seed(initial,id));
          this.broadcast({type:'snapshot',state:model.snapshot(this.current)});
        }
        if(action==='seed')return Response.json({ready:true});
        if(action==='start'){
          if(!this.current.startedAt){
            const next={...this.current,startedAt:Date.now(),revision:this.current.revision+1};
            await this.persist(next);
            this.broadcast({type:'delta',revision:next.revision,generation:next.generation,startedAt:next.startedAt});
          }
          return Response.json({startedAt:this.current.startedAt});
        }
        if(action==='checkpoint'){
          if(!this.current)throw fault(409,'Live program not initialized');
          const accepted=this.current;
          return this.permanent(async()=>{
            const guide=await checkpoint(this.env,accepted,actor.uid);
            this.stats.checkpoints++;
            return Response.json(guide);
          });
        }
        if(action==='delete'){
          if(!this.current?.deleted)await this.persist({...this.current,programId:id,deleted:true});
          for(const socket of this.ctx.getWebSockets())socket.close(4004,'Program deleted');
          return this.permanent(async()=>{
            await remove(this.env,id);
            return Response.json({deleted:true});
          });
        }
        throw fault(404,'Invalid live action');
      });
      return result.operation?await result.operation:result;
    }catch(error){return reply(error);}
  }
  async webSocketMessage(socket,message){
    const actor=socket.deserializeAttachment();
    if(!actor||actor.expires<=Date.now()){socket.close(4001,'Authorization expired');return;}
    if(!actor.officer){socket.close(4003,'Officer access required');return;}
    if(typeof message!=='string'||message.length>maxOperationBytes||encoder.encode(message).length>maxOperationBytes){
      socket.close(4009,'Operation too large');return;
    }
    this.stats.received++;
    let batch;
    try{
      batch=JSON.parse(message);
      await this.enqueue(async()=>{
        if(actor.expires<=Date.now()){socket.close(4001,'Authorization expired');return;}
        if(!this.current)throw fault(409,'Program not initialized');
        const result=model.apply(this.current,batch,actor.uid);
        if(result.conflict){
          this.send(socket,JSON.stringify({type:'result',id:batch.id,conflict:result.conflict}));
          return;
        }
        if(!result.duplicate){
          await this.persist(result.state);
          this.stats.accepted++;
          this.broadcast(result.message);
        }
        this.send(socket,JSON.stringify({type:'result',id:batch.id,committed:true}));
      });
    }catch(error){
      this.send(socket,JSON.stringify({type:'result',id:typeof batch?.id==='string'?batch.id.slice(0,36):null,
        error:error.status||503,message:error.status?error.message:'Live write unavailable'}));
    }
  }
}
