const CHANNELS=[1,2,5,6,7,8,9,10,11,12];
const POLL_MS=1000, END_MS=5000, REQUEST_TIMEOUT_MS=2500, READY_TIMEOUT_MS=10000;
const bool=v=>v===true||v===1||v==="1";
function normalizeUrl(value){
 let s=String(value||"").trim();
 if(!s)throw new Error("Endereço do Holyrics não informado.");
 if(!/^https?:\/\//i.test(s))s="http://"+s;
 const u=new URL(s);
 if(!["http:","https:"].includes(u.protocol))throw new Error("O endereço precisa usar HTTP ou HTTPS.");
 return u.toString().replace(/\/+$/,"");
}
export class VideoTriggerController{
 constructor({createMixer,fetchImpl=globalThis.fetch,onStatus=()=>{}}){
  if(typeof createMixer!=="function")throw new Error("createMixer é obrigatório.");
  this.createMixer=createMixer;this.fetchImpl=fetchImpl;this.onStatus=onStatus;
  this.enabled=false;this.connected=false;this.ready=false;this.message="Gatilho desligado.";
  this.conn=null;this.group=null;this.channels=new Map();this.states=new Map();this.groupState=null;this.subs=[];
  this.url="";this.token="";this.mixerIp="";this.timer=null;this.abort=null;this.busy=false;this.failures=0;
  this.videoName="";this.stopCount=0;this.released=false;this.lastTime=NaN;
  this.muted=false;this.changed=[];this.groupChanged=false;this.readyResolve=null;this.releasing=false;this.releasePending=false;this.stopRequested=false;
 }
 snapshot(){return {enabled:this.enabled,connected:this.connected,ready:this.ready,message:this.message,videoName:this.videoName,muted:this.muted,failures:this.failures}}
 status(message){this.message=String(message);try{this.onStatus(this.snapshot())}catch{}}
 async start({holyricsUrl,token="",mixerIp}){
  if(this.stopRequested)throw new Error("Aguardando reconexão da Ui16 para devolver os mutes pendentes.");
  if(this.enabled)return this.snapshot();
  this.url=normalizeUrl(holyricsUrl);this.token=String(token||"").trim();this.mixerIp=String(mixerIp||"").trim();
  if(!this.mixerIp)throw new Error("Endereço da Ui16 não informado.");
  this.states.clear();this.channels.clear();this.groupState=null;this.ready=false;this.connected=false;
  this.failures=0;this.videoName="";this.stopCount=0;this.released=false;this.lastTime=NaN;this.muted=false;this.changed=[];this.groupChanged=false;this.releasePending=false;this.stopRequested=false;
  this.conn=this.createMixer(this.mixerIp);this.group=this.conn.muteGroup(1);
  for(let bus=1;bus<=3;bus++)for(const chNo of CHANNELS){
   const key=bus+"-"+chNo,channel=this.conn.aux(bus).input(chNo);
   this.channels.set(key,channel);this.states.set(key,null);
   this.subs.push(channel.mute$.subscribe(v=>{this.states.set(key,bool(v));this.checkReady()}));
  }
  this.subs.push(this.group.state$.subscribe(v=>{this.groupState=bool(v);this.checkReady()}));
  this.subs.push(this.conn.status$.subscribe(s=>{
   if(s?.type==="OPEN"){this.connected=true;this.checkReady();if(this.enabled)this.status("Conexão com a Ui16 restabelecida.")}
   if(["ERROR","CLOSE","CLOSING"].includes(s?.type)){this.connected=false;if(this.enabled)this.status(this.muted?"Ui16 desconectada durante o vídeo. Aguardando reconexão para devolver os mutes.":"Ui16 desconectada; o Node.js continua monitorando o Holyrics.")}
  }));
  try{
   let connectTimer;
   try{await Promise.race([Promise.resolve(this.conn.connect()),new Promise((_,reject)=>{connectTimer=setTimeout(()=>reject(new Error("Tempo esgotado ao conectar à Ui16.")),READY_TIMEOUT_MS)})])}
   finally{clearTimeout(connectTimer)}
   if(!this.ready)await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{this.readyResolve=null;reject(new Error("A Ui16 conectou, mas não enviou o estado inicial dos mutes."))},READY_TIMEOUT_MS);
    this.readyResolve=()=>{clearTimeout(timer);resolve()};
    this.checkReady();
   });
  }catch(e){this.cleanup();throw e}
  this.enabled=true;this.status("Gatilho ativo. Node.js monitorando o Holyrics independentemente do navegador.");
  await this.poll();return this.snapshot();
 }
 checkReady(){
  this.ready=this.groupState!==null&&[...this.states.values()].every(v=>v!==null);
  if(this.ready&&this.readyResolve){const fn=this.readyResolve;this.readyResolve=null;fn()}
  if(this.ready&&this.muted&&this.connected&&!this.releasing){
   if(this.releasePending){
    const released=this.release();
    if(released&&this.stopRequested){this.stopRequested=false;this.cleanup();this.status("Gatilho desligado. Os mutes pendentes foram devolvidos após a reconexão.")}
   }else this.reconcile();
  }
 }
 async requestInfo(){
  const u=new URL(this.url+"/api/GetMediaPlayerInfo");if(this.token)u.searchParams.set("token",this.token);
  const ac=new AbortController();this.abort=ac;const timeout=setTimeout(()=>ac.abort(),REQUEST_TIMEOUT_MS);
  try{
   const r=await this.fetchImpl(u,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}",signal:ac.signal});
   if(!r.ok)throw new Error("Holyrics respondeu HTTP "+r.status+".");
   const j=await r.json();if(!j||j.status==="error")throw new Error(j?.error||"Holyrics respondeu com erro.");
   if(!j.data)throw new Error("Resposta inesperada do Holyrics.");return j.data;
  }finally{clearTimeout(timeout);if(this.abort===ac)this.abort=null}
 }
 async poll(){
  if(!this.enabled||this.busy)return this.snapshot();this.busy=true;
  try{this.processInfo(await this.requestInfo());this.failures=0}
  catch(e){
   this.failures++;if(this.failures===1)this.status("Não consegui falar com o Holyrics: "+(e?.message||e)+(this.token?"":" Crie um token com a permissão GetMediaPlayerInfo."));
   if(this.failures>=3&&this.muted){
    const released=this.release();
    this.status(released
     ?"Perdi a comunicação com o Holyrics — devolvi o PA e os retornos para não deixar tudo mudo."
     :"Perdi a comunicação com o Holyrics, mas a Ui16 está desconectada; a devolução ficará pendente até a reconexão.");
   }
  }finally{this.busy=false;if(this.enabled){clearTimeout(this.timer);this.timer=setTimeout(()=>this.poll(),POLL_MS)}}
  return this.snapshot();
 }
 processInfo(info){
  const name=String(info?.name||"").trim(),playing=Boolean(info?.playing),duration=Number(info?.duration_ms)||0,time=Number(info?.time_ms);
  const marked=name.startsWith("#"),remaining=duration>0&&Number.isFinite(time)&&time>=0?duration-time:Infinity;
  if(playing&&marked){
   const restarted=Number.isFinite(time)&&Number.isFinite(this.lastTime)&&time+1500<this.lastTime;
   if(this.videoName!==name||restarted){this.videoName=name;this.released=false;this.stopCount=0}
   if(Number.isFinite(time))this.lastTime=time;this.stopCount=0;
   if(remaining<=END_MS){if(this.muted)this.release();this.released=true;this.status('Vídeo "'+name+'" nos últimos 5 segundos — PA e retornos liberados.');return}
   if(!this.released&&!this.muted&&this.engage())this.status('Vídeo "'+name+'" — PA e retornos MUTADOS.');
   return;
  }
  if(this.videoName){
   if(++this.stopCount<2){this.status("Aguardando confirmação do término do vídeo...");return}
   const ended=this.videoName;if(this.muted)this.release();
   this.videoName="";this.stopCount=0;this.released=false;this.lastTime=NaN;
   this.status(!playing?'O Holyrics confirmou o fim do vídeo "'+ended+'" — o PA voltou.':"Vídeo sem # — o mute anterior foi devolvido.");return;
  }
  this.status(!playing?"Ligado. Esperando um vídeo com # na frente do nome.":'Vídeo "'+name+'" (sem #) — o mute fica como está.');
 }
 engage(){
  if(this.muted)return true;
  if(!this.connected||!this.ready){this.status("Ui16 desconectada ou ainda lendo os mutes — não apliquei o mute.");return false}
  const changed=[];
  for(const [key,ch] of this.channels)if(this.states.get(key)!==true){ch.mute();changed.push(key)}
  const groupChanged=this.groupState!==true;if(groupChanged)this.group.mute();
  this.changed=changed;this.groupChanged=groupChanged;this.muted=true;return true;
 }
 release(){
  if(!this.muted){this.releasePending=false;return true}
  if(!this.connected||!this.ready){
   this.releasePending=true;
   this.status("Ui16 desconectada. Os mutes alterados estão guardados para devolução após reconexão.");
   return false;
  }
  this.releasing=true;
  try{
   for(const key of this.changed){const ch=this.channels.get(key);if(ch&&this.states.get(key)!==false)ch.unmute()}
   if(this.groupChanged&&this.groupState!==false)this.group.unmute();
  }finally{this.releasing=false}
  this.muted=false;this.changed=[];this.groupChanged=false;this.releasePending=false;
  return true;
 }
 reconcile(){
  if(!this.muted||!this.connected||!this.ready)return;
  for(const key of this.changed)if(this.states.get(key)===false)this.channels.get(key).mute();
  if(this.groupChanged&&this.groupState===false)this.group.mute();
 }
 async stop(){
  this.enabled=false;clearTimeout(this.timer);this.timer=null;if(this.abort)this.abort.abort();
  this.stopRequested=true;
  const released=this.release();
  if(released){this.stopRequested=false;this.cleanup();this.status("Gatilho desligado. O mute que ele controlava foi devolvido.")}
  else this.status("Gatilho desligado. Aguardando a reconexão da Ui16 para devolver os mutes pendentes.");
  return this.snapshot();
 }
 cleanup(){
  for(const s of this.subs)try{s.unsubscribe?.()}catch{}this.subs=[];
  try{this.conn?.disconnect()}catch{}this.conn=null;this.group=null;this.connected=false;this.ready=false;this.channels.clear();this.states.clear();
 }
}
