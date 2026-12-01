/* Independent identities, clocks and liveness for two physical shoes. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory;else root.BuhengPair=factory(root.BuhengCore);}(typeof globalThis!=='undefined'?globalThis:this,function(Core){
 'use strict';
 class PairModel{
  constructor(mode='real',history=[]){
   this.mode=mode;this.records=new Core.Model(mode,history);
   this.feet={L:new Core.Model(mode,history),R:new Core.Model(mode,history)};
   for(const f of Object.values(this.feet))f.pendingCommands=this.records.pendingCommands;
  }
  get history(){return this.records.history;}
  set history(value){this.records.history=value;for(const f of Object.values(this.feet))f.history=value;}
  get pendingCommands(){return this.records.pendingCommands;}
  get dropped(){return this.records.dropped+this.feet.L.dropped+this.feet.R.dropped;}
  get connection(){const states=Object.values(this.feet).map(f=>f.connection);return states.includes('connected')?'connected':states.includes('connecting')?'connecting':'disconnected';}
  get lastStatusAt(){const times=Object.values(this.feet).map(f=>f.lastStatusAt);return times.includes(null)?null:Math.min(...times);}
  get status(){const a=this.feet.L.status,b=this.feet.R.status;return {monitoring:!!a?.monitoring&&!!b?.monitoring,quality:!a||!b?'not_ready':a.quality!=='ok'?a.quality:b.quality,battery_pct:null,sensors:[...(a?.sensors||Array(4).fill(null)),...(b?.sensors||Array(4).fill(null))]};}
  ingest(p,now=Date.now(),slot=p?.foot){
   if(!Core.validate(p)||p.v!==2||!this.feet[slot]||slot!==p.foot)return {invalid:true};
   const other=this.feet[slot==='L'?'R':'L'];
   if(other.device?.id===p.device_id)return {invalid:true};
   return this.feet[slot].ingest(p,now);
  }
  upsert(...args){return this.records.upsert(...args);}
  feedback(...args){return this.records.feedback(...args);}
  current(){return this.records.current();}
  health(now=Date.now(),visible=true,staleMs=6000){
   if(this.connection==='disconnected')return 'disconnected';
   if(this.connection==='connecting')return 'connecting';
   if(!visible)return 'background';
   const states=Object.values(this.feet).map(f=>f.health(now,visible,staleMs));
   if(states.includes('disconnected'))return 'partial';
   for(const state of ['connecting','waiting','stale','unavailable','paused'])if(states.includes(state))return state;
   return 'receiving';
  }
 }
 return PairModel;
}));
