import { SoundcraftUI } from "soundcraft-ui-connection";
import "./style.css";

const app = document.getElementById("app");
app.innerHTML = `<h1>RETORNOS — Ui16</h1>
<div id="status">Conectando à Ui16...</div>

<div class="master">
<h2>CENAS DA MESA</h2>
<div class="sceneButtons">
<button id="sceneLouvor" disabled>LOUVOR</button>
<button id="sceneMensagem" disabled>MENSAGEM</button>
</div>
<button id="saveScene" class="wideButton" disabled>SALVAR CENA ATUAL</button>
<div id="sceneStatus" class="sceneStatus">Aguardando confirmação das cenas na mesa...</div>
</div>

<div class="master">
<h2>RETORNOS — CONTROLE GERAL</h2>
<div id="masterValue" class="value">0.0 dB</div>
<input id="master" type="range" min="-100" max="10" step="0.1" value="0">
<small>Este controle sobe/baixa FRENTE, BATERIA e TECLADO juntos. 0 dB = sem alteração.</small>
<small>VOLTAR AO EQUILÍBRIO devolve os três retornos aos valores salvos na cena ativa.</small>
<button id="reset">VOLTAR AO EQUILÍBRIO</button>
</div>

<div class="master combinedMutePanel">
<h2>MUTE GERAL — PA + AUXILIARES</h2>
<button id="combinedMuteButton" class="combinedMuteButton" disabled>LENDO ESTADO DOS MUTES...</button>
<div id="combinedMuteStatus" class="combinedMuteNote">Acompanha o Mute Group 01 do PA e os canais 1, 2 e 5-12 dos AUX 1, 2 e 3.</div>
</div>

<div class="master triggerPanel">
<h2>GATILHO DE VÍDEO (HOLYRICS)</h2>
<div class="triggerRow">
<label for="holyricsUrl">Endereço do Holyrics</label>
<input id="holyricsUrl" type="text" placeholder="http://127.0.0.1:8091">
</div>
<div class="triggerRow">
<label for="holyricsToken">Token</label>
<input id="holyricsToken" type="text" placeholder="token do API Server">
</div>
<button id="triggerToggle" class="combinedMuteButton">LIGAR GATILHO DE VÍDEO</button>
<div id="triggerStatus" class="combinedMuteNote">Desligado. Ligando, o app muta o PA e os retornos no começo de um vídeo com # na frente do nome e devolve 5 segundos antes do fim.</div>
</div>

<div class="individuals">
<div class="card"><h2>FRENTE</h2><div id="v1" class="value">--</div><input id="f1" type="range" min="-100" max="10" step="0.1"></div>
<div class="card"><h2>BATERIA</h2><div id="v2" class="value">--</div><input id="f2" type="range" min="-100" max="10" step="0.1"></div>
<div class="card"><h2>TECLADO</h2><div id="v3" class="value">--</div><input id="f3" type="range" min="-100" max="10" step="0.1"></div>
</div>`;

const IP="192.168.10.101";
const SHOW_NAME="CENA GERAL";
const SNAPSHOTS={louvor:"LOUVOR",mensagem:"MENSAGEM"};
// Tempo limite para a mesa confirmar a carga da cena (currentSnapshot$).
const SCENE_CONFIRM_TIMEOUT=5000;
// Tempo de espera pela lista de Shows antes de avisar que ela não chegou.
const SHOW_LIST_TIMEOUT=8000;
// Tempo para a mesa assentar a cena antes de capturar os níveis de equilíbrio.
const SCENE_SETTLE_MS=900;
// Tempo limite para a mesa confirmar o retorno ao equilíbrio.
const RESTORE_CONFIRM_TIMEOUT=5000;
// Janela para confirmar a gravação da cena (toque duplo).
const SAVE_CONFIRM_WINDOW=6000;
const conn=new SoundcraftUI(IP);
const aux=[conn.master.aux(1),conn.master.aux(2),conn.master.aux(3)];
const vals=[1,2,3].map(i=>document.getElementById("v"+i));
const sliders=[1,2,3].map(i=>document.getElementById("f"+i));
const status=document.getElementById("status");
const master=document.getElementById("master");
const masterValue=document.getElementById("masterValue");
const sceneStatus=document.getElementById("sceneStatus");
const sceneButtons={
 "LOUVOR":document.getElementById("sceneLouvor"),
 "MENSAGEM":document.getElementById("sceneMensagem")
};
const saveButton=document.getElementById("saveScene");
let availableSnapshots=[];
let currentSnapshot=null;
let current=[null,null,null],base=[null,null,null],initialBase=[null,null,null];
let masterOffset=0,ready=false,connected=false;
// pendingScene: nome da cena cujo comando foi enviado e ainda aguarda confirmação da mesa.
let pendingScene=null,pendingTimer=null,listTimer=null;
// confirmedScene: última cena confirmada pela mesa (mantém a mensagem visível).
let confirmedScene=null;
// equilibrium: níveis de referência — os valores salvos na cena ativa.
let equilibrium=[null,null,null],equilibriumTimer=null;
// pendingRestore: restauração de equilíbrio aguardando confirmação da mesa.
let pendingRestore=null,restoreTimer=null;
// saveArmed: primeira toque em SALVAR arma a gravação; o segundo confirma.
let saveArmed=false,saveTimer=null;
let showNames=[],showsReceived=false;

function dbText(v){
 if(v===null||Number.isNaN(v))return "--";
 if(!Number.isFinite(v)||v<=-79)return "-∞ dB";
 return Number(v).toFixed(1)+" dB";
}
function clamp(v){return Math.max(-100,Math.min(10,v));}

// --- Proteção contra toque acidental nos faders ---------------------------
// O <input type="range"> do Chromium muda o valor quando o dedo apenas encosta
// no controle. Ao rolar a tela (ou no gesto de fechar o app) o dedo escorrega
// e "toca" no fader, mudando o volume sem a pessoa querer.
// Aqui a alteração só vale quando o dedo realmente ARRASTOU. Um toque seco —
// ou o gesto de rolagem que o navegador cancela — é descartado e o valor
// volta ao que estava antes.
// Retorna uma função que deve ser chamada no handler de "input": devolve
// false quando a alteração foi acidental (e já desfez a mudança no slider).
const DRAG_SLOP=6; // px: abaixo disso o dedo só encostou
function protectSlider(slider){
 let armed=false,dragged=false,cancelled=false,before=0,startX=0,startY=0;
 slider.addEventListener("pointerdown",e=>{
  armed=true;dragged=false;cancelled=false;before=slider.value;
  startX=e.clientX||0;startY=e.clientY||0;
  slider.classList.add("grabbed");
 });
 slider.addEventListener("pointermove",e=>{
  if(!armed)return;
  const dx=Math.abs((e.clientX||0)-startX),dy=Math.abs((e.clientY||0)-startY);
  if(dx>DRAG_SLOP||dy>DRAG_SLOP)dragged=true;
 });
 // pointercancel chega quando o navegador assume o gesto para rolar a página.
 slider.addEventListener("pointercancel",()=>{
  armed=false;dragged=false;cancelled=true;
  slider.classList.remove("grabbed");
 });
 slider.addEventListener("pointerup",()=>{
  slider.classList.remove("grabbed");
  // O "click"/"input" do mesmo toque vem logo depois do pointerup, ainda na
  // mesma tarefa: por isso a limpeza é adiada para o próximo ciclo.
  setTimeout(()=>{armed=false;dragged=false;},0);
 });
 return function accept(){
  // Alteração vinda de um gesto que o navegador cancelou (rolagem).
  if(cancelled){
   slider.value=before;cancelled=false;armed=false;dragged=false;
   return false;
  }
  // Toque sem arrasto: o Chromium pulou o valor, então desfaz.
  if(armed&&!dragged){
   slider.value=before;armed=false;dragged=false;
   return false;
  }
  armed=false;dragged=false;
  return true;
 };
}
function setSceneStatus(text){sceneStatus.textContent=text;}
// Comparação tolerant a maiúsculas/minúsculas e espaços: a mesa pode gravar
// "Louvor" enquanto o app pede "LOUVOR".
function sameName(a,b){
 return String(a==null?"":a).trim().toUpperCase()===String(b==null?"":b).trim().toUpperCase();
}
function updateSceneButtons(){
 // Os botões ficam sempre habilitados; o bloqueio de clique é feito por pendingScene.
 for(const button of Object.values(sceneButtons))button.disabled=false;
 // Só dá para salvar quando há uma cena carregada na mesa.
 if(saveButton)saveButton.disabled=!currentSnapshot;
}
function refreshSceneStatus(){
 // Não sobrescreve a mensagem enquanto há um comando em andamento.
 if(pendingScene)return;
 if(!connected){setSceneStatus("Sem conexão com a mesa.");return;}
 if(showNames.length&&!showNames.includes(SHOW_NAME)){
  setSceneStatus("Show '"+SHOW_NAME+"' não encontrado na mesa. Shows disponíveis: "+showNames.join(" | "));
  return;
 }
 if(!availableSnapshots.length){
  setSceneStatus("Conectado à mesa. Aguardando lista de Snapshots...");
  return;
 }
 const missing=Object.values(SNAPSHOTS).filter(name=>!availableSnapshots.some(s=>sameName(s,name)));
 if(missing.length){
  setSceneStatus("Snapshots recebidos: "+availableSnapshots.join(" | ")+". Não localizados: "+missing.join(", "));
  return;
 }
 // Mantém a confirmação visível enquanto a cena confirmada continuar ativa.
 if(confirmedScene&&sameName(currentSnapshot,confirmedScene)){
  setSceneStatus("Cena carregada: "+currentSnapshot);
  return;
 }
 setSceneStatus("Show "+SHOW_NAME+" confirmado. Cena ativa: "+(currentSnapshot||"não identificada")+".");
}
// Descobre o nome real do snapshot na mesa (respeita a grafia que ela gravou).
function resolveSnapshotName(label){
 if(availableSnapshots.includes(label))return label;
 const hit=availableSnapshots.find(s=>sameName(s,label));
 return hit||null;
}
function clearPending(){
 if(pendingTimer){clearTimeout(pendingTimer);pendingTimer=null;}
 pendingScene=null;
}
async function loadScene(snapshotName){
 if(!connected){setSceneStatus("A conexão com a mesa não está ativa.");return;}
 if(pendingScene){setSceneStatus("Aguarde: comando de '"+pendingScene+"' em andamento.");return;}
 let target=resolveSnapshotName(snapshotName);
 if(!target){
  if(showsReceived&&showNames.includes(SHOW_NAME)){
   setSceneStatus("Snapshot '"+snapshotName+"' não existe em "+SHOW_NAME+". Disponíveis: "+(availableSnapshots.join(" | ")||"(nenhum)"));
   console.warn("[Ui16] Snapshot não encontrado:",snapshotName,"| lista:",availableSnapshots);
   return;
  }
  // Lista ainda não chegou: envia o nome configurado para permitir o diagnóstico.
  target=snapshotName;
  console.warn("[Ui16] Lista de snapshots indisponível — enviando o nome configurado:",target);
 }
 pendingScene=target;
 confirmedScene=null;
 updateSceneButtons();
 setSceneStatus("Enviando comando para carregar "+target+"...");
 console.log("[Ui16] Solicitando Snapshot:",SHOW_NAME,target);
 try{
  // loadSnapshot não devolve promessa: o comando é apenas enviado ao mixer.
  conn.shows.loadSnapshot(SHOW_NAME,target);
 }catch(error){
  clearPending();
  setSceneStatus("Erro ao enviar "+target+": "+(error?.message||error));
  console.error("[Ui16] Falha no loadSnapshot:",error);
  updateSceneButtons();
  return;
 }
 console.log("[Ui16] Comando LOADSNAPSHOT enviado. Aguardando confirmação da mesa...");
 clearTimeout(pendingTimer);
 pendingTimer=setTimeout(()=>{
  if(pendingScene!==target)return;
  clearPending();
  const already=sameName(currentSnapshot,target);
  setSceneStatus("A mesa não confirmou a carga de "+target+(already?" (esta cena já era a ativa)":"")+". Verifique o nome da cena na mesa.");
  console.warn("[Ui16] Sem confirmação da mesa para:",target,"| cena atual:",currentSnapshot);
  updateSceneButtons();
 },SCENE_CONFIRM_TIMEOUT);
}
sceneButtons["LOUVOR"].addEventListener("click",()=>loadScene(SNAPSHOTS.louvor));
sceneButtons["MENSAGEM"].addEventListener("click",()=>loadScene(SNAPSHOTS.mensagem));

// A cena ativa é a referência do "equilíbrio": quando a mesa termina de
// aplicar a cena, os níveis dos retornos viram o ponto de retorno do botão.
function captureEquilibrium(){
 clearTimeout(equilibriumTimer);
 equilibriumTimer=setTimeout(()=>{
  if(current.every(v=>v!==null&&!Number.isNaN(v))){
   equilibrium=[...current];
   console.log("[Ui16] Equilíbrio capturado da cena:",currentSnapshot,equilibrium);
  }
 },SCENE_SETTLE_MS);
}
function isSilence(v){return !Number.isFinite(v)||v<=-79;}
function levelsMatch(target){
 return target.every((v,i)=>{
  const c=current[i];
  if(isSilence(v)&&isSilence(c))return true;
  if(isSilence(v)||isSilence(c))return false;
  return Math.abs(c-v)<0.5;
 });
}
async function restoreEquilibrium(){
 if(!connected){setSceneStatus("A conexão com a mesa não está ativa.");return;}
 if(!ready){setSceneStatus("Aguarde a leitura dos retornos antes de restaurar.");return;}
 if(!equilibrium.every(v=>v!==null&&!Number.isNaN(v))){
  setSceneStatus("Ainda não há níveis de referência salvos para restaurar.");
  return;
 }
 const target=[...equilibrium];
 setSceneStatus("Voltando ao equilíbrio da cena...");
 console.log("[Ui16] Restaurando equilíbrio:",target);
 // O equilíbrio são níveis absolutos: o controle geral volta para 0 dB.
 masterOffset=0;master.value=0;masterValue.textContent="0.0 dB";
 aux.forEach((a,i)=>{
  const v=target[i];
  a.setFaderLevelDB(isSilence(v)?-Infinity:v);
 });
 pendingRestore={target};
 clearTimeout(restoreTimer);
 restoreTimer=setTimeout(()=>{
  if(!pendingRestore)return;
  pendingRestore=null;
  setSceneStatus("A mesa não confirmou o retorno ao equilíbrio.");
  console.warn("[Ui16] Sem confirmação do equilíbrio:",target,"| atual:",current);
 },RESTORE_CONFIRM_TIMEOUT);
}
async function saveCurrentScene(){
 if(!connected){setSceneStatus("A conexão com a mesa não está ativa.");return;}
 if(!ready){setSceneStatus("Aguarde a leitura dos retornos antes de salvar.");return;}
 const snap=currentSnapshot;
 if(!snap){setSceneStatus("Nenhuma cena está carregada na mesa — não há o que salvar.");return;}
 if(!saveArmed){
  // Primeiro toque só arma: a gravação sobrescreve a cena, então pede confirmação.
  saveArmed=true;
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{saveArmed=false;},SAVE_CONFIRM_WINDOW);
  setSceneStatus("SALVAR CENA ATUAL vai SOBRESCREVER a cena '"+snap+"' com o estado atual da mesa. Toque de novo para confirmar.");
  console.warn("[Ui16] Gravação armada para o snapshot:",snap);
  return;
 }
 clearTimeout(saveTimer);
 saveArmed=false;
 try{
  // saveSnapshot SOBRESCREVE o snapshot existente — não cria uma cena nova.
  conn.shows.saveSnapshot(SHOW_NAME,snap);
  equilibrium=[...current];
  setSceneStatus("Cena '"+snap+"' sobrescrita com os valores atuais.");
  console.log("[Ui16] Snapshot salvo:",SHOW_NAME,snap,"| níveis:",current);
 }catch(error){
  setSceneStatus("Erro ao salvar a cena: "+(error?.message||error));
  console.error("[Ui16] Falha no saveSnapshot:",error);
 }
}
saveButton.addEventListener("click",()=>saveCurrentScene());

// ===================== MUTE GERAL — PA + AUXILIARES =====================
// Restaurado do teste validado na Ui16 física (commit 5a79058):
//  - UM TOQUE muta (ou desmuta) o conjunto inteiro, igual ao app antigo
//  - o botão reflete o estado real lido da mesa, nunca o que o app acha que mandou
const MUTE_CHANNELS=[1,2,5,6,7,8,9,10,11,12];
const auxInputMutes=[];
const auxMuteStates=new Map();
let muteGroupState=null;
let muteActionPending=false;
const muteGroup1=conn.muteGroup(1);
const combinedMuteButton=document.getElementById("combinedMuteButton");
const combinedMuteStatus=document.getElementById("combinedMuteStatus");
function activeTargets(){return auxInputMutes;}
function auxMutedCount(){
 let n=0;
 for(const t of activeTargets())if(auxMuteStates.get(t.key)===true)n++;
 return n;
}
function activeTargetCount(){return activeTargets().length;}
function auxStatesReady(){
 return auxMuteStates.size===30&&Array.from(auxMuteStates.values()).every(v=>v!==null);
}
function allMuteStatesReady(){return auxStatesReady()&&muteGroupState!==null;}
function allActiveTargetsMuted(){return auxStatesReady()&&auxMutedCount()===activeTargetCount();}
function syncCombinedMuteButton(){
 if(!allMuteStatesReady()){
  combinedMuteButton.disabled=true;
  combinedMuteButton.textContent="LENDO ESTADO DOS MUTES...";
  return;
 }
 const count=auxMutedCount();
 const total=activeTargetCount();
 const groupOn=Boolean(muteGroupState);
 const complete=groupOn&&total>0&&count===total;
 combinedMuteButton.disabled=muteActionPending;
 if(complete){
  combinedMuteButton.textContent="DESATIVAR MUTE — PA + AUX";
  combinedMuteButton.style.background="#a22";
  combinedMuteStatus.textContent="Conjunto completo: Mute Group 01 do PA ativo e "+count+"/"+total+" mutes AUX ativos. Toque para desativar o grupo e desmutar os canais selecionados dos AUX.";
 }else if(groupOn||count>0){
  combinedMuteButton.textContent="COMPLETAR MUTE — PA + AUX";
  combinedMuteButton.style.background="#a66";
  combinedMuteStatus.textContent="ESTADO PARCIAL: Grupo 01 do PA "+(groupOn?"ATIVO":"inativo")+"; "+count+"/"+total+" mutes AUX ativos. Toque para completar o conjunto.";
 }else{
  combinedMuteButton.textContent="MUTAR PA + AUXILIARES";
  combinedMuteButton.style.background="#333";
  combinedMuteStatus.textContent="Conjunto desativado: Grupo 01 do PA inativo e "+count+"/"+total+" mutes AUX ativos. Toque para ativar todos.";
 }
 if(triggerMuted){
  combinedMuteStatus.textContent+=" (O gatilho de vídeo está controlando este mute.)";
 }
}
for(let auxNo=1;auxNo<=3;auxNo++){
 for(const channelNo of MUTE_CHANNELS){
  const channel=conn.aux(auxNo).input(channelNo);
  const key=auxNo+"-"+channelNo;
  auxInputMutes.push({auxNo,channelNo,key,channel});
  auxMuteStates.set(key,null);
  channel.mute$.subscribe(state=>{
   auxMuteStates.set(key,Boolean(state));
   syncCombinedMuteButton();
  });
 }
}
muteGroup1.state$.subscribe(state=>{
 muteGroupState=Boolean(state);
 syncCombinedMuteButton();
});
// Trava o botão enquanto o estado real da mesa não chegou: só habilita
// quando o app sabe, de fato, o que está mutado.
syncCombinedMuteButton();
combinedMuteButton.addEventListener("click",()=>{
 if(!allMuteStatesReady()||muteActionPending)return;
 if(!connected){
  combinedMuteStatus.textContent="Sem conexão com a mesa — o mute só funciona com a Ui16 ligada na rede.";
  return;
 }
 // Um toque: se o conjunto inteiro está mutado, desmuta; se está solto (ou
 // parcial), completa o mute. É o comportamento do app antigo, que funciona.
 const shouldClear=Boolean(muteGroupState)&&allActiveTargetsMuted();
 muteActionPending=true;
 combinedMuteButton.disabled=true;
 try{
  if(shouldClear){
   for(const {key,channel} of activeTargets()){
    if(auxMuteStates.get(key)===true) channel.unmute();
   }
   if(muteGroupState) muteGroup1.unmute();
   combinedMuteStatus.textContent="Desligando o Mute Group 01 do PA e desmuteando os canais selecionados dos AUX...";
  }else{
   for(const {key,channel} of activeTargets()){
    if(auxMuteStates.get(key)!==true) channel.mute();
   }
   if(!muteGroupState) muteGroup1.mute();
   combinedMuteStatus.textContent="Ligando o Mute Group 01 do PA e mutando os canais selecionados dos AUX...";
  }
 }catch(err){
  combinedMuteStatus.textContent="Falha ao enviar os comandos. Confira a conexão com a Ui16.";
  console.error("[Ui16] Falha ao enviar o mute:",err);
 }finally{
  setTimeout(()=>{
   muteActionPending=false;
   syncCombinedMuteButton();
  },800);
 }
});
// ===================== GATILHO DE VÍDEO (HOLYRICS / NODE.JS) =====================
const TRIGGER_DEFAULT_URL="http://127.0.0.1:4455";
const TRIGGER_BRIDGE="http://127.0.0.1:3000";
const holyricsUrlInput=document.getElementById("holyricsUrl");
const holyricsTokenInput=document.getElementById("holyricsToken");
const triggerToggle=document.getElementById("triggerToggle");
const triggerStatus=document.getElementById("triggerStatus");
let triggerEnabled=false,triggerRequestBusy=false,triggerStatusTimer=null;

function triggerConfig(){
 let url="",token="";
 try{url=String(localStorage.getItem("ui16.holyricsUrl")||"").trim();token=String(localStorage.getItem("ui16.holyricsToken")||"").trim()}catch{}
 if(holyricsUrlInput&&holyricsUrlInput.value)url=String(holyricsUrlInput.value).trim();
 if(holyricsTokenInput&&holyricsTokenInput.value)token=String(holyricsTokenInput.value).trim();
 return {url:url||TRIGGER_DEFAULT_URL,token};
}
function triggerBridgeBase(){
 try{
  if(typeof location!=="undefined"&&/^https?:$/.test(location.protocol||"")){
   const parsed=new URL(location.href);
   if(parsed.port==="3000")return location.origin;
  }
 }catch{}
 return TRIGGER_BRIDGE;
}
function setTriggerStatus(message){if(triggerStatus)triggerStatus.textContent=message}
function renderTriggerState(state){
 triggerEnabled=Boolean(state&&state.enabled);
 triggerToggle.textContent=triggerEnabled?"DESLIGAR GATILHO DE VÍDEO":"LIGAR GATILHO DE VÍDEO";
 triggerToggle.style.background=triggerEnabled?"#a22":"#333";
 triggerToggle.disabled=false;
 if(state&&state.message)setTriggerStatus(state.message);
 else if(!triggerEnabled)setTriggerStatus("Gatilho desligado.");
}
async function triggerApi(path,payload){
 const options=payload===undefined?{method:"GET",cache:"no-store"}:
  {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)};
 const response=await fetch(triggerBridgeBase()+path,options);
 let json;
 try{json=await response.json()}catch{throw new Error("Resposta inválida da ponte Node.js.")}
 if(!response.ok||!json||json.ok===false)throw new Error((json&&json.error)||("Ponte Node.js respondeu HTTP "+response.status+"."));
 return json;
}
async function refreshTriggerStatus(){
 try{const result=await triggerApi("/trigger/status");renderTriggerState(result.state||result)}
 catch{if(!triggerEnabled)setTriggerStatus("Ponte Node.js indisponível. Inicie com node bridge.mjs para ativar o gatilho.")}
 finally{triggerStatusTimer=setTimeout(refreshTriggerStatus,2000)}
}
async function toggleVideoTrigger(){
 if(triggerRequestBusy)return;
 triggerRequestBusy=true;triggerToggle.disabled=true;
 try{
  if(triggerEnabled){
   const result=await triggerApi("/trigger/stop",{});
   renderTriggerState(result.state||result);
  }else{
   const config=triggerConfig();
   const result=await triggerApi("/trigger/start",{holyricsUrl:config.url,token:config.token,mixerIp:IP});
   renderTriggerState(result.state||result);
  }
 }catch(error){
  setTriggerStatus((error&&error.message?error.message:String(error))+" Confira se o Node.js está rodando com node bridge.mjs.");
 }finally{triggerRequestBusy=false;triggerToggle.disabled=false}
}
triggerToggle.addEventListener("click",toggleVideoTrigger);
if(holyricsUrlInput){
 holyricsUrlInput.value=triggerConfig().url;
 holyricsUrlInput.addEventListener("change",()=>{try{localStorage.setItem("ui16.holyricsUrl",holyricsUrlInput.value.trim())}catch{}});
}
if(holyricsTokenInput){
 holyricsTokenInput.value=triggerConfig().token;
 holyricsTokenInput.addEventListener("change",()=>{try{localStorage.setItem("ui16.holyricsToken",holyricsTokenInput.value.trim())}catch{}});
}
// O polling de mídia e o controle da mesa acontecem no Node.js, não nesta aba.
refreshTriggerStatus();

conn.shows.shows$.subscribe(shows=>{
 console.log("[Ui16] Shows/Snapshots recebidos:",shows);
 showNames=Object.keys(shows||{});
 if(showNames.length)showsReceived=true;
 const show=shows?.[SHOW_NAME];
 availableSnapshots=Array.isArray(show?.snapshots)?show.snapshots:[];
 updateSceneButtons();
 refreshSceneStatus();
});

conn.shows.currentSnapshot$.subscribe(snapshot=>{
 currentSnapshot=snapshot||null;
 if(pendingScene&&sameName(currentSnapshot,pendingScene)){
  clearPending();
  confirmedScene=currentSnapshot;
  console.log("[Ui16] Cena confirmada pela mesa:",currentSnapshot);
 }
 updateSceneButtons();
 if(currentSnapshot){
  // a cena ativa passa a ser a referência do equilíbrio
  captureEquilibrium();
  if(confirmedScene&&sameName(currentSnapshot,confirmedScene))setSceneStatus("Cena carregada: "+currentSnapshot);
  else setSceneStatus("Cena ativa na mesa: "+currentSnapshot);
 }
});

aux.forEach((a,i)=>{
 a.faderLevelDB$.subscribe(v=>{
  current[i]=Number(v);
  vals[i].textContent=dbText(current[i]);
  if(!ready&&current.every(v=>v!==null&&!Number.isNaN(v))){
   base=current.map(v=>v-masterOffset);initialBase=[...current];
   // Sem cena carregada, o equilíbrio é o nível com que o app abriu.
   equilibrium=[...current];
   sliders.forEach((s,j)=>s.value=Number.isFinite(base[j])?base[j]:-100);
   ready=true;
   status.textContent="CONECTADO — FRENTE, BATERIA e TECLADO";
   status.style.color="#7f7";
  }
  if(ready){
   // O eco da mesa é a fonte da verdade: o app sempre acompanha a mesa.
   // `base` guarda o nível SEM o deslocamento do controle geral. Guardar o
   // valor absoluto aqui fazia o offset do master se somar a cada eco, e os
   // níveis iam "deslocando" sozinhos a cada movimento do master.
   base[i]=current[i]-masterOffset;
   sliders[i].value=Number.isFinite(current[i])?current[i]:-100;
  }
  if(pendingRestore&&levelsMatch(pendingRestore.target)){
   clearTimeout(restoreTimer);pendingRestore=null;
   setSceneStatus("Equilíbrio restaurado.");
   console.log("[Ui16] Equilíbrio confirmado pela mesa.");
  }
 });
});
conn.status$.subscribe(s=>{
 if(s.type==="OPEN"){
  connected=true;
  updateSceneButtons();
  refreshSceneStatus();
  status.textContent=ready?"CONECTADO — Ui16 "+IP:"CONECTADO — lendo AUX...";
  status.style.color="#7f7";
  clearTimeout(listTimer);
  listTimer=setTimeout(()=>{
   if(!showsReceived&&connected){
    setSceneStatus("A mesa ainda não listou Shows. Confirme se existe um Show chamado '"+SHOW_NAME+"' na Ui16.");
    console.warn("[Ui16] Nenhum Show recebido da mesa em "+SHOW_LIST_TIMEOUT+"ms.");
   }
  },SHOW_LIST_TIMEOUT);
  // Pede a lista de Shows de novo: a mesa às vezes responde só depois do
  // primeiro contato, e sem essa lista o app não sabe os nomes das cenas.
  setTimeout(()=>{try{conn.shows.refreshShows();console.log("[Ui16] Solicitada atualização da lista de Shows/Snapshots")}catch(e){console.error("[Ui16] Erro ao atualizar Shows:",e)}},700);
 }else if(s.type==="ERROR"||s.type==="CLOSE"||s.type==="CLOSING"){
  connected=false;
  // Sem mesa não dá para manter o mute do gatilho: devolve tudo.
  if(triggerMuted){
   triggerRelease();
   setTriggerStatus("A mesa desconectou — o mute do gatilho foi devolvido.");
  }
  const lost=pendingScene;
  clearPending();
  clearTimeout(listTimer);
  updateSceneButtons();
  refreshSceneStatus();
  if(lost)setSceneStatus("Conexão com a mesa perdida durante o comando de '"+lost+"'.");
  status.textContent=s.type==="ERROR"?"ERRO DE CONEXÃO":"DESCONECTADO";
  status.style.color="#f77";
 }
});
conn.connect();

function applyMaster(){
 if(!ready)return;
 aux.forEach((a,i)=>{
  let target=base[i]===-Infinity?-Infinity:(Number.isFinite(base[i])?base[i]+masterOffset:masterOffset);
  target=clamp(target);
  a.setFaderLevelDB(target<=-79?-Infinity:target);
 });
}
const acceptMaster=protectSlider(master);
master.addEventListener("input",()=>{
 if(!acceptMaster())return; // toque acidental: descarta e devolve o valor anterior
 masterOffset=Number(master.value);
 masterValue.textContent=(masterOffset>=0?"+":"")+masterOffset.toFixed(1)+" dB";
 applyMaster();
});
sliders.forEach((s,i)=>{
 const accept=protectSlider(s);
 s.addEventListener("input",()=>{
  if(!ready)return;
  if(!accept())return; // toque acidental: descarta e devolve o valor anterior
  const target=Number(s.value);
  base[i]=target-masterOffset;
  aux[i].setFaderLevelDB(target<=-79?-Infinity:target);
  vals[i].textContent=dbText(target);
 });
});
document.getElementById("reset").addEventListener("click",()=>{restoreEquilibrium();});
