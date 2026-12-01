(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BuhengCore=api;}(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const KINDS=['unloading','weight_shift','lateral_loading','pressure_anomaly','test'];
  const QUALITY=['ok','not_calibrated','sensor_fault','not_ready'];
  const str=(v,n=48)=>typeof v==='string'&&v.length>0&&v.length<=n;
  const int=v=>Number.isSafeInteger(v)&&v>=0;
  const eventValid=e=>!!e&&str(e.id)&&KINDS.includes(e.kind)&&int(e.uptime_ms)&&typeof e.test==='boolean'&&(e.kind!=='test'||e.test);
  function validate(p){
    if(!p||![1,2].includes(p.v)||!str(p.device_id)||!str(p.boot_id)||!int(p.uptime_ms))return false;
    if(p.v===2&&!['L','R'].includes(p.foot))return false;
    if(p.type==='status')return int(p.seq)&&typeof p.monitoring==='boolean'&&QUALITY.includes(p.quality)
      &&Array.isArray(p.sensors)&&p.sensors.length===(p.v===2?4:8)&&p.sensors.every(x=>x===null||typeof x==='boolean')
      &&(p.v===1||(Array.isArray(p.adc)&&p.adc.length===4&&p.adc.every(x=>Number.isInteger(x)&&x>=0&&x<=4095)&&Array.isArray(p.force_n)&&p.force_n.length===4&&p.force_n.every(x=>x===null||typeof x==='number'&&Number.isFinite(x)&&x>=0)))
      &&(p.battery_pct===null||(Number.isInteger(p.battery_pct)&&p.battery_pct>=0&&p.battery_pct<=100))
      &&(p.active_event===null||eventValid(p.active_event));
    if(p.type==='event')return eventValid(p.event);
    if(p.type==='ack')return str(p.command_id)&&str(p.event_id)&&['okay','help'].includes(p.feedback)&&typeof p.accepted==='boolean';
    return false;
  }
  // One decoder per notification characteristic. JSON lines may span ATT packets.
  class Decoder{
    constructor(onPacket,onError){this.onPacket=onPacket;this.onError=onError;this.reset();}
    reset(){this.bytes=[];this.discarding=false;}
    push(input){
      const bytes=input instanceof DataView?new Uint8Array(input.buffer,input.byteOffset,input.byteLength):new Uint8Array(input);
      for(const b of bytes){
        if(this.discarding){if(b===10)this.discarding=false;continue;}
        if(b===10){const raw=new Uint8Array(this.bytes);this.bytes=[];if(!raw.length)continue;
          try{const p=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));if(!validate(p))throw new Error('数据格式不匹配');this.onPacket(p);}catch(e){this.onError(e);}
        }else{this.bytes.push(b);if(this.bytes.length>2048){this.bytes=[];this.discarding=true;this.onError(new Error('蓝牙数据超过协议长度'));}}
      }
    }
    snapshot(input){
      try{const p=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(input));if(!validate(p))throw new Error('设备快照格式不匹配');this.onPacket(p);}catch(e){this.onError(e);}
    }
  }
  function key(p,e){return p.device_id+':'+p.boot_id+':'+e.id;}
  class Model{
    constructor(mode='real',history=[]){this.mode=mode;this.history=history;this.resetLink();this.invalid=0;this.dropped=0;this.retired=[];}
    resetLink(){this.connection='disconnected';this.device=null;this.status=null;this.lastStatusAt=null;this.lastSeq=-1;this.identity=null;this.pendingCommands=new Map();this.error='';}
    ingest(p,now=Date.now()){
      if(!validate(p)){this.invalid++;return {invalid:true};}
      const id=p.device_id+':'+p.boot_id;
      if(p.type==='status'){
        if(this.retired.includes(id))return {ignored:true};
        if(this.device&&this.device.id&&p.device_id!==this.device.id){this.invalid++;return {invalid:true};}
        if(id!==this.identity){if(this.identity){this.retired.push(this.identity);this.retired=this.retired.slice(-8);}this.identity=id;this.lastSeq=-1;}
        if(p.seq<=this.lastSeq)return {duplicate:true};
        this.lastSeq=p.seq;this.status=p;this.lastStatusAt=now;
        this.device={...(this.device||{}),id:p.device_id};
        return p.active_event?this.upsert(p,p.active_event,now):{status:true};
      }
      // An alarm received before a valid status remains untrusted.
      if(id!==this.identity){this.invalid++;return {invalid:true};}
      if(p.type==='event')return this.upsert(p,p.event,now);
      const pending=this.pendingCommands.get(p.command_id);
      if(!pending||pending.event_id!==p.event_id||pending.feedback!==p.feedback||pending.identity!==id)return {ignored:true};
      const row=this.history.find(e=>e.key===pending.key);
      if(row)row.device_ack=p.accepted?'confirmed':'rejected';
      this.pendingCommands.delete(p.command_id);
      return {ack:true,command_id:p.command_id,accepted:p.accepted};
    }
    upsert(p,e,now=Date.now()){
      const k=key(p,e),old=this.history.find(x=>x.key===k);
      if(old)return {duplicate:true};
      const row={key:k,id:e.id,kind:e.kind,device_id:p.device_id,boot_id:p.boot_id,uptime_ms:e.uptime_ms,
        received_at:new Date(now).toISOString(),mode:this.mode,test:e.test,foot:p.foot||null,origin:['status','event'].includes(p.type)?'device':'page',feedback:null,feedback_at:null,device_ack:'none'};
      this.history.push(row);
      if(this.history.length>300){let i=this.history.findIndex(x=>x.feedback!==null);if(i<0)i=0;this.history.splice(i,1);this.dropped++;}
      return {event:row};
    }
    current(){return this.history.find(e=>e.feedback===null)||null;}
    feedback(k,value,now=Date.now()){
      if(!['okay','help'].includes(value))throw new Error('无效反馈');
      const row=this.history.find(e=>e.key===k);if(!row)throw new Error('事件已不存在');
      if(row.feedback!==null)return row;
      row.feedback=value;row.feedback_at=new Date(now).toISOString();
      row.device_ack=row.test&&row.origin!=='device'?'not_required':'pending';return row;
    }
    health(now=Date.now(),visible=true,staleMs=6000){
      if(this.connection==='connecting')return 'connecting';
      if(this.connection!=='connected')return 'disconnected';
      if(!visible)return 'background';
      if(this.lastStatusAt===null)return 'waiting';
      if(now-this.lastStatusAt>staleMs)return 'stale';
      if(this.status.quality!=='ok')return 'unavailable';
      if(!this.status.monitoring)return 'paused';
      return 'receiving';
    }
  }
  function restore(raw){
    try{const data=JSON.parse(raw);if(!Array.isArray(data))return [];return data.filter(e=>e&&str(e.key,160)&&str(e.id)&&KINDS.includes(e.kind)&&e.mode==='real'&&typeof e.test==='boolean'
      &&typeof e.received_at==='string'&&Number.isFinite(Date.parse(e.received_at))&&int(e.uptime_ms)&&str(e.device_id)&&str(e.boot_id)
      &&[null,'okay','help'].includes(e.feedback)&&['none','pending','confirmed','rejected','not_required'].includes(e.device_ack)).slice(-300);}catch{return [];}
  }
  function csvCell(v){let s=v===null||v===undefined?'':String(v);if(typeof v==='string'&&/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
  return {validate,eventValid,Decoder,Model,restore,csvCell,KINDS};
}));
