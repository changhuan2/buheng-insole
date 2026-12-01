'use strict';
(function(){
 const C=BUHENG_CONFIG,Core=BuhengCore,$=id=>document.getElementById(id);
 const NAMES={unloading:'持续卸载提醒',weight_shift:'受力偏移提醒',lateral_loading:'外侧受力提醒',pressure_anomaly:'压力异常提醒',test:'提醒流程测试'};
 const REASONS={unloading:'设备报告持续卸载。抬脚或脱鞋等动作也可能造成类似变化，请结合当前情况确认。',weight_shift:'设备报告左右受力持续偏移。请结合当前姿势和活动情况确认。',lateral_loading:'设备报告外侧受力发生持续变化，请结合现场情况确认。',pressure_anomaly:'设备报告压力异常，请结合当前情况确认；此提醒不能直接确认摔倒。',test:'这是手动测试提醒，没有检测到真实异常。你可以练习下面两个反馈操作。'};
 const QUALITY={ok:'标定数据在量程内',not_calibrated:'未标定 · 可查看 ADC',sensor_fault:'数据范围需检查',not_ready:'设备尚未准备好'};
 let storageOkay=true,contact=null,prefs={sound:false,vibration:false},model,mode='real',page='home',filter='all';
 let realHistory=[],demoHistory=[],links={},demoTimer=null,demoClock=0,demoSeq=0,demoHeartbeat=true;
 let selectedEvent=null,ignoredDialogKey=null,dialogResolve=null,toastTimer=null,audio=null,writeTimers=new Map();
 let backgroundSeen=false,connectName='',renderKey='',persistKey='';
 function read(key){try{return localStorage.getItem(key);}catch{storageOkay=false;return null;}}
 function write(key,value){try{localStorage.setItem(key,value);return true;}catch{storageOkay=false;return false;}}
 realHistory=Core.restore(read('buheng.history.v1'));
 try{const p=JSON.parse(read('buheng.preferences.v1'));if(p)prefs={sound:p.sound===true,vibration:p.vibration===true};}catch{}
 try{const c=JSON.parse(read('buheng.contact.v1'));if(c&&typeof c.name==='string'&&c.name.length<=24&&typeof c.phone==='string'&&/^[+\d ()-]{3,24}$/.test(c.phone))contact=c;}catch{}
 model=new BuhengPair('real',realHistory);
 function saveHistory(){if(mode==='real'){realHistory=model.history;const json=JSON.stringify(realHistory);if(json!==persistKey){persistKey=json;write('buheng.history.v1',json);}}else demoHistory=model.history;renderKey='';}
 function toast(message,error=false){$('toast').textContent=message;$('toast').className='toast'+(error?' error':'');$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('toast').hidden=true;},error?6500:4300);}
 function message(title,body,{confirm='确定',cancel='取消',extra=null}={}){
  if(dialogResolve)return Promise.resolve(false);
  $('message-title').textContent=title;$('message-body').textContent=body;$('message-confirm').textContent=confirm;$('message-cancel').textContent=cancel;
  $('message-cancel').hidden=!cancel;$('message-extra').replaceChildren();if(extra)$('message-extra').appendChild(extra);
  $('message-dialog').showModal();return new Promise(resolve=>{dialogResolve=resolve;});
 }
 function closeMessage(value){$('message-dialog').close();const resolve=dialogResolve;dialogResolve=null;if(resolve)resolve(value);}
 $('message-confirm').onclick=()=>closeMessage(true);$('message-close').onclick=$('message-cancel').onclick=()=>closeMessage(false);
 $('message-dialog').addEventListener('cancel',e=>{e.preventDefault();closeMessage(false);});
 function isoTime(value){const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'时间未知';}
 function age(){if(model.lastStatusAt===null)return '尚未收到数据';const seconds=Math.max(0,Math.floor((Date.now()-model.lastStatusAt)/1000));return seconds<2?'刚刚更新':seconds<60?seconds+' 秒前':Math.floor(seconds/60)+' 分钟前';}
 function localTest(){
  const p={device_id:mode==='demo'?'DEMO-INSALE':'local-page-test',boot_id:'page-'+Date.now().toString(36)};
  const result=model.upsert(p,{id:'test-'+Date.now().toString(36),kind:'test',uptime_ms:0,test:true});
  saveHistory();if(result.event)showAlert(result.event.key);render();
 }
 function errorText(error){
  if(error&&error.name==='NotFoundError')return '没有选择设备，或设备没有广播本页需要的服务。可以重新连接。';
  if(error&&error.name==='SecurityError')return '蓝牙权限被限制。请使用安卓 Chrome，在 HTTPS 顶层页面打开并主动点击连接。';
  if(error&&error.name==='NetworkError')return '蓝牙连接未完成。请检查设备供电、距离和广播状态后重试。';
  return error&&error.message||'连接出现问题，请重试。';
 }
 function failPending(side){for(const [id,pending]of model.pendingCommands){const row=model.history.find(e=>e.key===pending.key);if(side&&row?.foot!==side)continue;clearTimeout(writeTimers.get(id));writeTimers.delete(id);if(row)row.device_ack='pending';model.pendingCommands.delete(id);}saveHistory();}
 function createBLE(side){
  return new BuhengBLE(C,{
   state(state,info){const f=model.feet[side];f.connection=state;if(state==='connecting'){f.status=null;f.lastStatusAt=null;f.lastSeq=-1;f.identity=null;f.device=null;}if(state==='connected')f.device={name:info.name};if(state==='disconnected')failPending(side);render();},
   packet(p){if(mode==='real')receive(p,side);},
   error(error){toast((side==='L'?'左鞋：':'右鞋：')+errorText(error),true);render();}
  },navigator.bluetooth,{foot:side});
 }
 function receive(packet,side=packet.foot){
  const result=model.ingest(packet,Date.now(),side);
  if(result.invalid){toast('收到身份或格式不匹配的数据，请核对左右鞋配置。',true);if(mode==='real')links[side]?.disconnect();return;}
  if(result.ack){const timer=writeTimers.get(result.command_id);if(timer)clearTimeout(timer);writeTimers.delete(result.command_id);toast(result.accepted?'设备已确认你的反馈。':'设备没有接受反馈，请核对后重试。',!result.accepted);}
  if(result.event){ignoredDialogKey=null;signal();if(!document.hidden&&!$('message-dialog').open&&!$('alert-dialog').open)showAlert(result.event.key);}
  saveHistory();render();
 }
 function signal(){
  if(prefs.vibration&&navigator.vibrate)navigator.vibrate([160,100,160]);
  if(prefs.sound&&audio&&audio.state==='running'&&!document.hidden){
   const now=audio.currentTime;for(const offset of [0,.28]){const oscillator=audio.createOscillator(),gain=audio.createGain();oscillator.frequency.value=660;gain.gain.setValueAtTime(.0001,now+offset);gain.gain.exponentialRampToValueAtTime(.12,now+offset+.02);gain.gain.exponentialRampToValueAtTime(.0001,now+offset+.16);oscillator.connect(gain);gain.connect(audio.destination);oscillator.start(now+offset);oscillator.stop(now+offset+.18);}
  }
 }
 async function connect(){
  navigate('device');
 }
 async function connectFoot(side){
  if(mode==='demo'){toast('请先退出演示，再连接真实的左鞋和右鞋。');return;}
  if(model.feet[side].connection!=='disconnected')return;
  if(!window.isSecureContext){await message('需要安全网页环境','请在安卓 Chrome 中通过 HTTPS 打开本页。手机访问电脑的普通 HTTP 地址不能使用网页蓝牙。',{cancel:null});return;}
  if(!navigator.bluetooth){await message('当前浏览器没有网页蓝牙接口','请使用支持 Web Bluetooth 的安卓 Chrome。你仍可通过演示模式检查界面。',{cancel:null});return;}
  if(!links[side])links[side]=createBLE(side);links[side].connect();
 }
 document.querySelectorAll('.connect-trigger').forEach(button=>button.onclick=connect);
 function demoPacket(side){return {v:2,type:'status',foot:side,device_id:'DEMO-'+side,boot_id:'demo-boot',seq:demoSeq++,uptime_ms:demoClock,monitoring:true,quality:'ok',sensors:[true,true,true,true],battery_pct:null,active_event:null,adc:[820,650,410,1320],force_n:[7.4,6.3,4.0,10.2]};}
 function demoTick(){demoClock+=1000;if(demoHeartbeat&&mode==='demo')for(const side of ['L','R'])if(model.feet[side].connection==='connected')receive(demoPacket(side));}
 function enterDemo(){
  for(const link of Object.values(links))link.disconnect();failPending();mode='demo';model=new BuhengPair('demo',demoHistory);for(const side of ['L','R']){model.feet[side].connection='connected';model.feet[side].device={name:'步衡演示'+(side==='L'?'左鞋':'右鞋')};}demoClock=0;demoSeq=0;demoHeartbeat=true;ignoredDialogKey=null;selectedEvent=null;renderKey='';
  demoTick();clearInterval(demoTimer);demoTimer=setInterval(demoTick,1000);$('demo-stale').textContent='暂停心跳';toast('已进入双鞋演示，所有记录均为模拟。');render();
 }
 function leaveDemo(announce=true){clearInterval(demoTimer);demoTimer=null;failPending();demoHistory=model.history;mode='real';model=new BuhengPair('real',realHistory);connectName='';backgroundSeen=false;ignoredDialogKey=null;selectedEvent=null;renderKey='';if($('alert-dialog').open)$('alert-dialog').close();if(announce)toast('已退出演示，真实设备仍未连接。');render();}
 $('start-demo').onclick=async()=>{if(model.connection!=='disconnected'&&!await message('切换到演示？','真实蓝牙连接会断开，真实记录仍保留。演示不会生成真实测量数据。',{confirm:'进入演示'}))return;enterDemo();};
 $('exit-demo').onclick=()=>leaveDemo();
 $('demo-alert').onclick=()=>{
  if(mode!=='demo')return;
  if(model.connection!=='connected'){toast('请先恢复演示连接。',true);return;}
  receive({v:2,type:'event',foot:'L',device_id:'DEMO-L',boot_id:'demo-boot',uptime_ms:demoClock,event:{id:'demo-'+Date.now().toString(36),kind:'pressure_anomaly',uptime_ms:demoClock,test:false}});
 };
 $('demo-stale').onclick=()=>{demoHeartbeat=!demoHeartbeat;$('demo-stale').textContent=demoHeartbeat?'暂停心跳':'恢复心跳';if(demoHeartbeat)demoTick();toast(demoHeartbeat?'演示心跳已恢复。':'心跳已暂停，约 6 秒后会显示数据超时。');};
 $('demo-disconnect').onclick=()=>{model.feet.L.connection='disconnected';failPending('L');toast('已模拟左鞋断连，右鞋继续更新。');render();};
 $('demo-reconnect').onclick=()=>{for(const f of Object.values(model.feet))f.connection='connected';demoHeartbeat=true;$('demo-stale').textContent='暂停心跳';demoTick();render();};
 $('disconnect-device').onclick=()=>{if(mode==='demo'){for(const f of Object.values(model.feet))f.connection='disconnected';failPending();render();}else for(const link of Object.values(links))link.disconnect();};
 for(const side of ['L','R']){
  $('connect-'+side).onclick=()=>connectFoot(side);
  $('disconnect-'+side).onclick=()=>{if(mode==='demo'){model.feet[side].connection='disconnected';failPending(side);render();}else links[side]?.disconnect();};
  $('test-'+side).onclick=()=>deviceTest(side);
 }
 async function deviceTest(side){
  const f=model.feet[side],name=side==='L'?'左鞋':'右鞋';
  if(f.connection!=='connected'||!f.status){toast('请先连接'+name+'并等待有效数据。',true);return;}
  if(mode==='demo'){const p=demoPacket(side);p.type='event';p.event={id:'demo-test-'+Date.now().toString(36),kind:'test',uptime_ms:demoClock,test:true};receive(p);return;}
  if(!await message('发送'+name+'设备测试？','由这块 ESP32 返回带有“测试”标记的事件，用于验证真实蓝牙传输与反馈；不会模拟已检测到摔倒。',{confirm:'发送设备测试'}))return;
  try{await links[side].send({v:2,type:'test',foot:side,device_id:f.status.device_id,boot_id:f.status.boot_id,command_id:commandId()});toast('测试指令已写入，正在等待设备返回测试事件。');}catch(e){toast(errorText(e),true);}
 }
 function showAlert(key){
  const row=model.history.find(e=>e.key===key);if(!row||row.feedback!==null)return;
  if($('message-dialog').open)return;
  selectedEvent=key;$('alert-title').textContent=row.test?'测试提醒，请体验': '压力异常，请确认';
  $('alert-source').textContent=(row.foot==='L'?'左鞋 · ':row.foot==='R'?'右鞋 · ':'')+(row.mode==='demo'?'模拟事件':row.test?(row.origin==='device'?'真实设备链路测试':'本网页手动测试'):'设备异常事件');
  $('alert-description').textContent=row.mode==='demo'?'这是模拟事件，用于体验界面；没有连接真实设备。':row.test&&row.origin==='device'?'这是设备返回的测试事件，用于验证蓝牙收发；没有检测到真实异常。你的反馈会尝试发回对应鞋垫，并单独显示设备确认状态。':REASONS[row.kind];$('alert-time').textContent='本机收到时间 · '+isoTime(row.received_at);
  if(!$('alert-dialog').open)$('alert-dialog').showModal();
 }
 $('review-alert').onclick=()=>{const current=model.current();if(current)showAlert(current.key);};
 function closeAlert(){ignoredDialogKey=selectedEvent;$('alert-dialog').close();selectedEvent=null;render();}
 $('alert-later').onclick=closeAlert;$('alert-dialog').addEventListener('cancel',e=>{e.preventDefault();closeAlert();});
 function commandId(){return Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);}
 function localOnly(row){return row.test&&row.origin!=='device';}
 async function sendFeedback(row){
  if([...model.pendingCommands.values()].some(p=>p.key===row.key)){toast('正在等待这条反馈的设备确认，请稍候。');return;}
  if(localOnly(row)){row.device_ack='not_required';saveHistory();return;}
  if(mode==='demo'){row.device_ack='confirmed';saveHistory();render();return;}
  const f=model.feet[row.foot],ble=links[row.foot];
  if(!f||f.connection!=='connected'||!ble||f.identity!==row.device_id+':'+row.boot_id){row.device_ack='pending';saveHistory();toast('反馈已保存在本机；对应鞋垫未连接或启动已改变，未获得设备确认。',true);return;}
  const id=commandId(),pending={event_id:row.id,feedback:row.feedback,identity:f.identity,key:row.key};
  row.device_ack='pending';model.pendingCommands.set(id,pending);saveHistory();render();
  const timer=setTimeout(()=>{writeTimers.delete(id);if(model.pendingCommands.delete(id)){toast('反馈已保存在本机，尚未收到设备确认，可在记录中重试。',true);saveHistory();render();}},C.ackMs);writeTimers.set(id,timer);
  try{await ble.send({v:2,type:'feedback',foot:row.foot,device_id:row.device_id,command_id:id,event_id:row.id,boot_id:row.boot_id,feedback:row.feedback});}
  catch(error){clearTimeout(timer);writeTimers.delete(id);model.pendingCommands.delete(id);if(row.device_ack!=='confirmed')toast('本机已保存，蓝牙发送未完成：'+errorText(error),true);saveHistory();render();}
 }
 async function respond(value){
  if(!selectedEvent)return;const row=model.feedback(selectedEvent,value);$('alert-dialog').close();selectedEvent=null;ignoredDialogKey=null;saveHistory();render();
  sendFeedback(row);
  if(value==='help')await showContact(true);else toast(row.test?'测试反馈已记录。':'已记录“我没事”；设备确认状态可在提醒记录查看。');
 }
 $('feedback-okay').onclick=()=>respond('okay');$('feedback-help').onclick=()=>respond('help');
 async function showContact(needHelp=false){
  if(!contact){await message(needHelp?'已记录“需要帮助”':'设置紧急联系人',needHelp?'当前没有保存联系人，也没有自动通知任何人。你可以到帮助页面设置一个便于主动拨打的号码。':'联系人只保存在当前浏览器。设置后可在需要时主动点击拨打。',{confirm:'去设置',cancel:'稍后'}).then(go=>{if(go)navigate('help');});return;}
  const link=document.createElement('a');link.className='call-link';link.href='tel:'+contact.phone.replace(/[ ()-]/g,'');link.textContent='拨打 '+contact.name+' · '+contact.phone;
  await message(needHelp?'需要帮助时，请主动联系':'我的紧急联系人',needHelp?'反馈已保存在本机。当前没有远程通知服务，请点击下面的号码主动拨打。':'点击号码会交给手机拨号程序。不会自动拨号或发送消息。',{confirm:'关闭',cancel:null,extra:link});
 }
 $('contact-shortcut').onclick=()=>showContact();
 $('test-reminder').onclick=async()=>{if(await message('测试一次提醒','仅测试本网页的提醒和反馈流程，记录会标记为测试，不代表设备检测到异常。',{confirm:'开始测试'}))localTest();};
 $('contact-form').onsubmit=e=>{e.preventDefault();const name=$('contact-name').value.trim(),phone=$('contact-phone').value.trim();if(!name||name.length>24||!/^\+?[\d ()-]{3,24}$/.test(phone)||phone.replace(/\D/g,'').length<3){toast('请填写联系人称呼和有效号码。',true);return;}contact={name,phone};write('buheng.contact.v1',JSON.stringify(contact));toast(storageOkay?'联系人已保存到本机。':'存储不可用，联系人仅保留在本页。',!storageOkay);render();};
 $('delete-contact').onclick=async()=>{if(await message('删除本机联系人？','仅删除当前浏览器保存的联系人，不影响手机通讯录。',{confirm:'删除'})){contact=null;write('buheng.contact.v1','null');$('contact-name').value='';$('contact-phone').value='';render();}};
 $('sound-enabled').checked=prefs.sound;$('vibration-enabled').checked=prefs.vibration;
 $('sound-enabled').onchange=async()=>{prefs.sound=$('sound-enabled').checked;if(prefs.sound){try{const Context=window.AudioContext||window.webkitAudioContext;if(!Context)throw new Error();if(!audio)audio=new Context();await audio.resume();signal();}catch{toast('浏览器未能启用声音，文字提醒仍可使用。',true);}}write('buheng.preferences.v1',JSON.stringify(prefs));};
 $('vibration-enabled').onchange=()=>{prefs.vibration=$('vibration-enabled').checked;write('buheng.preferences.v1',JSON.stringify(prefs));if(prefs.vibration){if(navigator.vibrate)navigator.vibrate(100);else toast('当前浏览器不支持振动，文字提醒仍可使用。');}};
 function eventRow(row,compact=false){
  const article=document.createElement('article');article.className='event-row';
  const icon=document.createElement('span');icon.className='event-icon'+(row.test||row.mode==='demo'?' test':'');icon.innerHTML='<svg><use href="#ic-bell"/></svg>';
  const copy=document.createElement('div');copy.className='event-copy';const title=document.createElement('div');title.className='event-title';const strong=document.createElement('strong');strong.textContent=(row.foot==='L'?'左鞋 · ':row.foot==='R'?'右鞋 · ':'')+NAMES[row.kind];title.appendChild(strong);
  if(row.test||row.mode==='demo'){const tag=document.createElement('span');tag.className='tag test';tag.textContent=row.test?'测试':'模拟';title.appendChild(tag);}
  const tag=document.createElement('span');tag.className='tag'+(row.feedback===null?' pending':'');tag.textContent=row.feedback===null?'待确认':row.feedback==='okay'?'我没事':'需要帮助';title.appendChild(tag);
  const time=document.createElement('p');time.textContent=isoTime(row.received_at);copy.append(title,time);
  if(!compact&&row.feedback){const note=document.createElement('small');note.textContent=localOnly(row)?'界面测试，不向设备发送':row.device_ack==='confirmed'?(row.mode==='demo'?'模拟设备已确认':'设备已确认反馈'):row.device_ack==='rejected'?'设备未接受反馈，可重试':'本机已保存 · 设备确认待完成';copy.appendChild(note);}
  const button=document.createElement('button');button.className='button outline event-action';
  if(row.feedback===null){button.textContent='查看';button.onclick=()=>showAlert(row.key);}
  else if(!localOnly(row)&&row.device_ack!=='confirmed'){button.textContent='重发反馈';button.onclick=()=>sendFeedback(row);}
  else{button.textContent='详情';button.onclick=()=>message(NAMES[row.kind],(row.mode==='demo'?'模拟事件\n':row.test?(row.origin==='device'?'设备链路测试\n':'本网页测试\n'):'设备事件\n')+'收到时间：'+isoTime(row.received_at)+'\n反馈：'+(row.feedback==='okay'?'我没事':'需要帮助')+'\n'+(localOnly(row)?'本网页测试未向设备发送反馈。':row.device_ack==='confirmed'?'已取得设备确认。':'本机已保存，设备确认待完成。'),{cancel:null});}
  article.append(icon,copy,button);return article;
 }
 function empty(title,body){const div=document.createElement('div');div.className='empty-state';div.innerHTML='<svg><use href="#ic-bell"/></svg>';const strong=document.createElement('strong'),p=document.createElement('p');strong.textContent=title;p.textContent=body;div.append(strong,p);return div;}
 function renderHistory(){
  const key=mode+':'+filter+':'+JSON.stringify(model.history);if(key===renderKey)return;renderKey=key;
  $('recent-events').replaceChildren();const recent=model.history.slice(-2).reverse();if(!recent.length)$('recent-events').appendChild(empty('还没有提醒记录','连接后收到的提醒会保留在这里。'));else recent.forEach(row=>$('recent-events').appendChild(eventRow(row,true)));
  const list=$('history-list');list.replaceChildren();const filtered=model.history.filter(e=>filter==='all'||filter==='pending'&&e.feedback===null||filter==='answered'&&e.feedback!==null||filter==='test'&&e.test).slice().reverse();
  if(!filtered.length)list.appendChild(empty('这里暂时没有记录','当前筛选下还没有提醒，演示与测试记录会明确标注。'));else filtered.forEach(row=>list.appendChild(eventRow(row)));
  $('history-source').textContent=mode==='demo'?'演示记录':'真实设备 / 本页测试';$('history-total').textContent=model.history.length;
  $('history-pending').textContent=model.history.filter(e=>e.feedback===null).length;
  $('export-history').disabled=!model.history.length;$('clear-history').disabled=!model.history.some(e=>e.feedback!==null);
 }
 function render(){
  const health=model.health(Date.now(),!document.hidden,C.staleMs),s=model.status;
  const healthText={disconnected:'未连接',partial:'双鞋连接不完整',connecting:'连接中',waiting:'等待设备数据',stale:'数据更新超时',background:'页面在后台',unavailable:'数据范围 / 标定需检查',paused:'仅采样 · 算法未启用',receiving:'正在接收数据'};
  $('connection-pill').textContent=healthText[health];$('connection-pill').className='connection-pill'+(health==='receiving'?' connected':['stale','unavailable','background'].includes(health)?' stale':'');
  $('mode-label').textContent=mode==='demo'?'模拟演示':'设备模式';$('mode-label').className='mode-label'+(mode==='demo'?' demo':'');$('demo-banner').hidden=$('demo-panel').hidden=mode!=='demo';
  $('storage-warning').hidden=storageOkay;$('background-warning').hidden=!backgroundSeen||model.connection!=='connected';
  $('summary-link').textContent=Object.values(model.feet).filter(f=>f.connection==='connected').length+' / 2 只鞋已连接';
  const fresh=['receiving','paused','unavailable'].includes(health);
  $('summary-monitor').textContent=!fresh?'当前不可确认':!s.monitoring?'仅采样 · 算法未启用':s.quality!=='ok'?QUALITY[s.quality]:'设备报告已启用';
  $('summary-update').textContent=age();
  const hero={disconnected:['从连接开始','让鞋垫与你<br>保持连接','打开手机蓝牙，连接你的鞋垫。设备状态与异常提醒会显示在这里。'],connecting:['正在连接','等待设备<br>与你相连','请在系统弹窗中选择鞋垫。连接后，还需等待设备报告有效状态。'],waiting:['已建立蓝牙连接','正在等待<br>第一组数据','蓝牙已连接，但还没有收到符合协议的数据。请核对设备固件。'],stale:['请检查设备','数据更新<br>暂时中断','蓝牙连接可能仍在，但设备状态已超过 6 秒未更新。当前监测情况不可确认。'],background:['请保持网页前台','接收状态<br>需要重新核对','手机锁屏或页面进入后台可能暂停蓝牙接收。返回后请核对最近更新时间。'],unavailable:['需要检查设备','监测数据<br>暂时不可用','设备报告标定或传感器状态存在问题，请检查设备后再使用。'],paused:['设备已连接','正在采样<br>算法尚未启用','当前可查看真实压力并测试蓝牙提醒。配套固件尚未实现自动异常或摔倒识别。'],receiving:['正在接收设备状态','鞋垫已连接<br>数据正在更新','设备报告异常监测已启用。有新的压力异常时，会在这里提醒你确认。']}[health];
  const actualHero=health==='partial'?['分别连接双鞋','还有一只鞋<br>等待连接','到设备页分别连接左鞋和右鞋；已连接的一只会继续接收数据。']:hero;
  $('hero-label').lastChild.textContent=actualHero[0];$('hero-title').innerHTML=actualHero[1];$('hero-description').textContent=actualHero[2];
  document.querySelectorAll('.connect-trigger').forEach(button=>{button.disabled=model.connection==='connecting';const text=button.querySelector('span');if(text)text.textContent=model.connection==='connected'?'查看设备':'连接鞋垫';});
  $('start-demo').hidden=mode==='demo';
  const pending=model.history.filter(e=>e.feedback===null);$('pending-banner').hidden=!pending.length;$('pending-title').textContent='有 '+pending.length+' 条提醒等待确认';$('nav-count').textContent=pending.length;$('nav-count').hidden=!pending.length;
  $('disconnect-device').disabled=model.connection==='disconnected';
  for(const side of ['L','R']){
   const f=model.feet[side],h=f.health(Date.now(),!document.hidden,C.staleMs),p=f.status,valid=['receiving','paused','unavailable'].includes(h);
   $('shoe-name-'+side).textContent=f.device?.name||(side==='L'?'左鞋尚未连接':'右鞋尚未连接');
   $('shoe-state-'+side).textContent=healthText[h];
   $('shoe-id-'+side).textContent=f.device?.id||'等待设备身份';
   $('shoe-age-'+side).textContent=f.lastStatusAt===null?'尚未收到数据':Math.max(0,Math.floor((Date.now()-f.lastStatusAt)/1000))+' 秒前更新';
   $('shoe-monitor-'+side).textContent=!valid?'当前不可确认':p.monitoring?'设备报告已启用':'仅采样；自动异常算法未启用';
   $('shoe-quality-'+side).textContent=!valid?'当前未知':QUALITY[p.quality];
   $('connect-'+side).disabled=mode==='demo'||f.connection!=='disconnected';
   $('disconnect-'+side).disabled=f.connection==='disconnected';
   $('test-'+side).disabled=!valid;
   for(let i=0;i<4;i++){
    const node=$(`sensor-${side}-${i}`),value=valid?p.sensors[i]:null;
    node.className='sensor-chip'+(value===true?' good':value===false?' bad':'');
    node.querySelector('span').textContent=value===true?'量程内':value===false?'范围需检查':'未确认';
    node.querySelector('small').textContent=valid?'ADC '+p.adc[i]+(p.force_n[i]===null?' · 未标定':' · '+p.force_n[i].toFixed(1)+' N'):'等待数据';
   }
  }
  $('compat-secure').textContent=window.isSecureContext?'符合要求':'需要 HTTPS';$('compat-bluetooth').textContent=navigator.bluetooth?'浏览器提供接口':'当前不支持';$('compat-visible').textContent=document.hidden?'后台':'前台';
  $('contact-shortcut-label').textContent=contact?contact.name+' · '+contact.phone:'设置需要时可以拨打的号码';
  if(document.activeElement!==$('contact-name')&&document.activeElement!==$('contact-phone')){$('contact-name').value=contact?contact.name:'';$('contact-phone').value=contact?contact.phone:'';}
  $('history-limit').textContent=(model.dropped?'有 '+model.dropped+' 条较早记录超过容量未保留。':'最多保留 300 条。')+'清除浏览器数据会删除本机记录；需要保留时请先导出。';
  renderHistory();
 }
 function navigate(target){page=['home','history','device','help'].includes(target)?target:'home';document.querySelectorAll('[data-page]').forEach(node=>node.hidden=node.dataset.page!==page);document.querySelectorAll('[data-nav]').forEach(node=>{node.classList.toggle('active',node.dataset.nav===page);if(node.dataset.nav===page)node.setAttribute('aria-current','page');else node.removeAttribute('aria-current');});$('page-caption').textContent={home:'今天，也从容迈步',history:'提醒与回应，都留得下来',device:'连接的每个细节，清楚可见',help:'用得明白，更从容'}[page];if(location.hash!=='#'+page)location.hash=page;window.scrollTo({top:0,behavior:'instant'});render();}
 window.addEventListener('hashchange',()=>navigate(location.hash.slice(1)));
 document.querySelectorAll('[data-filter]').forEach(button=>button.onclick=()=>{filter=button.dataset.filter;document.querySelectorAll('[data-filter]').forEach(node=>{node.classList.toggle('selected',node===button);node.setAttribute('aria-pressed',String(node===button));});renderKey='';renderHistory();});
 $('export-history').onclick=()=>{const payload={format:'buheng-user-events-v1',source:mode,exported_at:new Date().toISOString(),notes:'本机收到时间不等于设备事件实际发生时刻。演示和手动测试不代表真实测量。',records:model.history};const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(mode==='demo'?'DEMO_':'')+'buheng-events-'+Date.now()+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);toast('已发起记录下载，请确认文件已保存。');};
 $('clear-history').onclick=async()=>{if(await message('清空已处理记录？','只删除当前来源中已经反馈的记录，待确认提醒会保留。需要留存时请先导出。',{confirm:'清空已处理记录'})){model.history=model.history.filter(e=>e.feedback===null);saveHistory();render();}};
 document.addEventListener('visibilitychange',()=>{if(document.hidden){backgroundSeen=true;}else if(model.connection==='connected'){toast('已返回前台，请核对设备更新状态。');}render();});
 window.addEventListener('pagehide',()=>{saveHistory();});
 for(const side of ['L','R'])for(let i=0;i<4;i++){const node=document.createElement('div');node.className='sensor-chip';node.id=`sensor-${side}-${i}`;node.innerHTML='<strong>H'+(i+1)+'</strong><span>未确认</span><small>等待数据</small>';$('sensors-'+side).appendChild(node);}
 $('today-label').textContent=new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
 navigate(location.hash.slice(1));setInterval(render,1000);
 if(prefs.sound)toast('声音偏好已保存；本次使用请重新勾选一次声音，允许浏览器启用播放。');
}());
