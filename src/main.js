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

<div class="master">
<h2>CANAL DO MÓDULO HOLYRICS</h2>
<div class="pcRow">
<label for="pcChannel">Canal do PC (não mutar)</label>
<input id="pcChannel" type="number" min="0" max="16" step="1" value="0">
</div>
<div id="pcStatus" class="combinedMuteNote">Informe o canal do PC controlado pelo módulo Holyrics para o app não interferir nele.</div>
</div>

<div class="master triggerPanel">
<h2>GATILHO DE VÍDEO (HOLYRICS)</h2>
<div class="triggerRow">
<label for="holyricsUrl">Endereço do Holyrics</label>
<input id="holyricsUrl" type="text" placeholder="http://127.0.0.1:8088">
</div>
<div class="triggerRow">
<label for="holyricsToken">Token</label>
<input id="holyricsToken" type="text" placeholder="token do API Server">
</div>
<button id="triggerToggle" class="combinedMuteButton">LIGAR GATILHO DE VÍDEO</button>
<div id="triggerStatus" class="combinedMuteNote">Desligado. Ligando, o app muta o PA e os retornos no começo de um vídeo com * na frente do nome e devolve 5 segundos antes do fim.</div>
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
// --- Gatilho de vídeo (Holyrics) ---
const TRIGGER_POLL_MS=1000;  // de quanto em quanto tempo perguntar ao Holyrics
const TRIGGER_END_MS=5000;   // devolve o PA 5 s antes do fim do vídeo
const TRIGGER_MARK="*";      // marcação exigida na frente do nome do vídeo
let triggerEnabled=false;
let triggerTimer=null;
let triggerBusy=false;
let triggerMuted=false;
let triggerMutedKeys=[];
let triggerGroupOn=false;
let triggerEndpoint="";
let triggerFailures=0;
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
// Restaurado do teste validado na Ui16 física (commit 5a79058) e adaptado:
//  - o canal do módulo Holyrics fica FORA do escopo (o módulo é dono dele)
//  - confirmação em dois toques (mutar o PA inteiro é decisão do operador)
//  - o botão reflete o estado real lido da mesa
//  - avisa quando o Mute Group 01 pode silenciar o canal do vídeo
const MUTE_CHANNELS=[1,2,5,6,7,8,9,10,11,12];
const auxInputMutes=[];
const auxMuteStates=new Map();
let muteGroupState=null;
let muteActionPending=false;
let muteArmed=false,muteArmTimer=null;
let pcChannel=0;
let pcChannelMuted=null;
const muteGroup1=conn.muteGroup(1);
const combinedMuteButton=document.getElementById("combinedMuteButton");
const combinedMuteStatus=document.getElementById("combinedMuteStatus");
const pcChannelInput=document.getElementById("pcChannel");
const pcStatus=document.getElementById("pcStatus");

function readPcChannel(){
 try{
  const v=parseInt(localStorage.getItem("ui16.pcChannel")||"0",10);
  return Number.isFinite(v)&&v>=0&&v<=16?v:0;
 }catch(e){return 0;}
}
pcChannel=readPcChannel();
if(pcChannelInput)pcChannelInput.value=String(pcChannel);
if(pcChannelInput)pcChannelInput.addEventListener("change",()=>{
 const v=parseInt(pcChannelInput.value,10);
 pcChannel=Number.isFinite(v)&&v>=0&&v<=16?v:0;
 try{localStorage.setItem("ui16.pcChannel",String(pcChannel));}catch(e){}
 console.log("[Ui16] Canal do módulo Holyrics:",pcChannel||"(nenhum)");
 updatePcStatus();
 syncCombinedMuteButton();
});
function isPcChannel(channelNo){return pcChannel>0&&channelNo===pcChannel;}
function activeTargets(){return auxInputMutes.filter(t=>!isPcChannel(t.channelNo));}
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
function updatePcStatus(){
 if(!pcStatus)return;
 if(pcChannel<1){
  pcStatus.textContent="Informe o canal do PC controlado pelo módulo Holyrics para o app não interferir nele.";
  pcStatus.className="combinedMuteNote";
  return;
 }
 if(pcChannelMuted===null){
  pcStatus.textContent="Canal do PC ("+pcChannel+") — aguardando o estado da mesa...";
  pcStatus.className="combinedMuteNote";
  return;
 }
 pcStatus.textContent="Canal do PC ("+pcChannel+"): "+(pcChannelMuted?"MUTADO":"ABERTO")+(pcChannelMuted?"":" — o módulo Holyrics abriu o canal");
 pcStatus.className="combinedMuteNote"+(pcChannelMuted?"":" pcWarn");
}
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
 const skipped=total!==auxInputMutes.length;
 if(muteArmed){
  combinedMuteButton.textContent=complete?"CONFIRMAR DESATIVAÇÃO — PA + AUX":"CONFIRMAR MUTE — PA + AUX";
  combinedMuteButton.style.background=complete?"#a22":"#a66";
  return;
 }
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
  combinedMuteStatus.textContent="Conjunto desativado: Grupo 01 do PA inativo e "+count+"/"+total+" mutes AUX ativos. Toque para ativar todos."+(skipped?" (O canal "+pcChannel+" do módulo Holyrics fica de fora.)":"");
 }
 if(groupOn&&pcChannel>0&&pcChannelMuted===false){
  combinedMuteStatus.textContent+=" ATENÇÃO: o canal do PC ("+pcChannel+") está ABERTO e o Mute Group 01 do PA está ativo. Se esse canal estiver no Mute Group 01, o vídeo vai ficar mudo.";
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
 const shouldClear=Boolean(muteGroupState)&&allActiveTargetsMuted();
 if(!muteArmed){
  // Primeiro toque só arma: mutar o PA inteiro é decisão do operador.
  muteArmed=true;
  clearTimeout(muteArmTimer);
  muteArmTimer=setTimeout(()=>{muteArmed=false;syncCombinedMuteButton();},6000);
  syncCombinedMuteButton();
  combinedMuteStatus.textContent=(shouldClear
   ?"Vai DESATIVAR o Mute Group 01 do PA e desmutar os canais selecionados dos AUX."
   :"Vai MUTAR o Mute Group 01 do PA e os canais selecionados dos AUX.")+" Toque de novo para confirmar.";
  return;
 }
 clearTimeout(muteArmTimer);
 muteArmed=false;
 muteActionPending=true;
 combinedMuteButton.disabled=true;
 try{
  if(shouldClear){
   for(const {key,channel} of activeTargets()){
    if(auxMuteStates.get(key)===true) channel.unmute();
   }
   if(muteGroupState) muteGroup1.unmute();
   combinedMuteStatus.textContent="Enviando desativação do Grupo 01 e dos mutes AUX selecionados...";
  }else{
   for(const {key,channel} of activeTargets()){
    if(auxMuteStates.get(key)!==true) channel.mute();
   }
   if(!muteGroupState) muteGroup1.mute();
   combinedMuteStatus.textContent="Completando o mute do Grupo 01 e dos AUX selecionados...";
  }
 }catch(err){
  combinedMuteStatus.textContent="Falha ao enviar os comandos. Confira a conexão com a Ui16.";
 }finally{
  setTimeout(()=>{
   muteActionPending=false;
   syncCombinedMuteButton();
  },1000);
 }
});
// O mute do canal do PA fica em "i.<canal-1>.mute" no estado da mesa.
// É esse campo que o módulo Holyrics escreve ao abrir o canal do vídeo.
try{
 const store=conn.store;
 if(store&&store.state$){
  store.state$.subscribe(state=>{
   if(pcChannel<1)return;
   const raw=state["i."+(pcChannel-1)+".mute"];
   if(raw===undefined)return; // a mesa ainda não informou esse canal
   const muted=Boolean(raw);
   if(muted!==pcChannelMuted){
    pcChannelMuted=muted;
    updatePcStatus();
    syncCombinedMuteButton();
   }
  });
 }else{
  console.warn("[Ui16] O estado do canal do PC não está disponível nesta biblioteca.");
 }
}catch(e){console.warn("[Ui16] Não foi possível ler o estado do canal do PC:",e);}

// ===================== GATILHO DE VÍDEO (HOLYRICS) =====================
// Regras pedidas:
//   - o mute é ACIONADO na hora em que o vídeo começa a ser exibido;
//   - é DESACIONADO 5 segundos antes do término do vídeo;
//   - só vale para vídeos com "*" na frente do nome.
// O app pergunta ao Holyrics (API Server) o que está tocando e aplica o
// MUTE GERAL sozinho. O canal do módulo Holyrics nunca é tocado.
const holyricsUrlInput=document.getElementById("holyricsUrl");
const holyricsTokenInput=document.getElementById("holyricsToken");
const triggerToggle=document.getElementById("triggerToggle");
const triggerStatus=document.getElementById("triggerStatus");

function triggerConfig(){
 let url="",token="";
 try{
  url=String(localStorage.getItem("ui16.holyricsUrl")||"").trim();
  token=String(localStorage.getItem("ui16.holyricsToken")||"").trim();
 }catch(e){}
 // O que está digitado no campo tem prioridade: o operator pode colar o
 // endereço e o token e apertar o botão sem antes sair do campo.
 if(holyricsUrlInput&&holyricsUrlInput.value)url=String(holyricsUrlInput.value).trim();
 if(holyricsTokenInput&&holyricsTokenInput.value)token=String(holyricsTokenInput.value).trim();
 return {url,token};
}
function normalizeBaseUrl(value){
 let v=String(value||"").trim();
 if(!v)return "";
 if(!/^https?:\/\//i.test(v))v="http://"+v;
 return v.replace(/\/+$/,"");
}
function setTriggerStatus(text){if(triggerStatus)triggerStatus.textContent=text;}
// Endereços possíveis, na ordem de preferência:
//   1. a ponte local (bridge.mjs): mesma origem, o navegador não bloqueia;
//   2. direto no endereço informado (funciona se o Holyrics liberar o acesso).
function triggerCandidates(action){
 const {url,token}=triggerConfig();
 const query="?token="+encodeURIComponent(token);
 const list=[];
 const onWeb=typeof location!=="undefined"&&location&&/^https?:$/.test(location.protocol||"");
 if(onWeb){
  list.push({id:"ponte",url:"/api/"+action+query+"&target="+encodeURIComponent(url||"")});
 }
 const direct=normalizeBaseUrl(url);
 if(direct)list.push({id:"direto",url:direct+"/api/"+action+query});
 return list;
}
async function holyricsCall(action){
 const candidates=triggerCandidates(action);
 if(!candidates.length)throw new Error("endereço e token não informados");
 const order=triggerEndpoint
  ?candidates.filter(c=>c.id===triggerEndpoint).concat(candidates.filter(c=>c.id!==triggerEndpoint))
  :candidates;
 let lastError=null;
 for(const candidate of order){
  try{
   const response=await fetch(candidate.url,{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:"{}"
   });
   const json=await response.json();
   if(!json||json.status==="error")throw new Error((json&&json.error)||"o Holyrics respondeu com erro");
   if(!json.data)throw new Error("resposta inesperada do Holyrics");
   triggerEndpoint=candidate.id;
   return json.data;
  }catch(err){lastError=err;}
 }
 throw lastError||new Error("não consegui falar com o Holyrics");
}
// Aplica o mute do conjunto (grupo do PA + canais dos AUX), guardando o que
// o próprio gatilho mudou para devolver exatamente o que era dele.
function triggerEngage(){
 if(triggerMuted)return;
 const changed=[];
 for(const {key,channel} of activeTargets()){
  if(auxMuteStates.get(key)!==true){channel.mute();changed.push(key);}
 }
 let group=false;
 if(!muteGroupState){muteGroup1.mute();group=true;}
 triggerMuted=true;
 triggerMutedKeys=changed;
 triggerGroupOn=group;
 console.log("[Ui16] Gatilho de vídeo: mute aplicado.");
}
function triggerRelease(){
 if(!triggerMuted)return;
 for(const key of triggerMutedKeys){
  const target=auxInputMutes.find(t=>t.key===key);
  if(target)target.channel.unmute();
 }
 if(triggerGroupOn)muteGroup1.unmute();
 triggerMuted=false;
 triggerMutedKeys=[];
 triggerGroupOn=false;
 console.log("[Ui16] Gatilho de vídeo: mute devolvido.");
}
function applyTriggerInfo(info){
 const name=String(info.name||"").trim();
 const playing=Boolean(info.playing);
 const duration=Number(info.duration_ms)||0;
 const time=Number(info.time_ms);
 const marked=name.startsWith(TRIGGER_MARK);
 const remaining=(duration>0&&Number.isFinite(time)&&time>=0)?duration-time:Infinity;
 if(!playing){
  if(triggerMuted){triggerRelease();setTriggerStatus("O Holyrics parou o vídeo — o PA voltou.");}
  else setTriggerStatus("Ligado. Esperando um vídeo com * na frente do nome...");
  return;
 }
 if(!marked){
  if(triggerMuted){triggerRelease();setTriggerStatus("Vídeo sem * — o app não mexe no mute.");}
  else setTriggerStatus("Ligado. Tocando \""+name+"\" (sem *) — o mute fica como está.");
  return;
 }
 if(remaining<=TRIGGER_END_MS){
  if(triggerMuted){
   triggerRelease();
   setTriggerStatus("Faltam "+Math.max(0,Math.ceil(remaining/1000))+" s do vídeo — o PA voltou 5 s antes do fim.");
  }else{
   setTriggerStatus("Vídeo \""+name+"\" está nos últimos 5 segundos — o mute fica como está.");
  }
  return;
 }
 if(!triggerMuted){
  triggerEngage();
  setTriggerStatus("Vídeo \""+name+"\" — PA e retornos MUTADOS.");
 }
}
async function triggerPoll(){
 if(!triggerEnabled||triggerBusy)return;
 triggerBusy=true;
 try{
  const info=await holyricsCall("GetMediaPlayerInfo");
  triggerFailures=0;
  applyTriggerInfo(info);
 }catch(err){
  triggerFailures++;
  const message=(err&&err.message)||String(err);
  if(triggerFailures===1){
   setTriggerStatus("Não consegui falar com o Holyrics: "+message+" — tentando de novo a cada segundo.");
  }
  // Se a resposta sumiu no meio do vídeo, devolve o PA: melhor o PA aberto
  // do que deixar a igreja inteira no silêncio.
  if(triggerFailures>=3&&triggerMuted){
   triggerRelease();
   setTriggerStatus("Perdi a comunicação com o Holyrics — devolvi o PA para não deixar tudo mudo.");
  }
 }finally{triggerBusy=false;}
}
function stopTrigger(){
 triggerEnabled=false;
 if(triggerTimer){clearTimeout(triggerTimer);triggerTimer=null;}
 if(triggerMuted){
  triggerRelease();
  setTriggerStatus("Gatilho desligado — o mute que ele tinha feito foi devolvido.");
 }else{
  setTriggerStatus("Gatilho desligado.");
 }
 triggerToggle.textContent="LIGAR GATILHO DE VÍDEO";
 triggerToggle.style.background="#333";
}
triggerToggle.addEventListener("click",()=>{
 if(triggerEnabled){stopTrigger();return;}
 const {url,token}=triggerConfig();
 if(!normalizeBaseUrl(url)){
  setTriggerStatus("Informe o endereço do Holyrics (ex.: http://127.0.0.1:8088) no campo acima.");
  return;
 }
 if(!token){
  setTriggerStatus("Informe o token do API Server (Holyrics > Arquivo > Configurações > API Server > gerenciar permissões).");
  return;
 }
 triggerEnabled=true;
 triggerEndpoint="";
 triggerFailures=0;
 triggerToggle.textContent="DESLIGAR GATILHO DE VÍDEO";
 triggerToggle.style.background="#a22";
 triggerTimer=setTimeout(function tick(){
  if(!triggerEnabled)return;
  triggerPoll();
  triggerTimer=setTimeout(tick,TRIGGER_POLL_MS);
 },TRIGGER_POLL_MS);
 triggerPoll();
});
if(holyricsUrlInput){
 holyricsUrlInput.value=triggerConfig().url;
 holyricsUrlInput.addEventListener("change",()=>{
  const value=holyricsUrlInput.value.trim();
  try{localStorage.setItem("ui16.holyricsUrl",value);}catch(e){}
  triggerEndpoint="";
 });
}
if(holyricsTokenInput){
 holyricsTokenInput.value=triggerConfig().token;
 holyricsTokenInput.addEventListener("change",()=>{
  const value=holyricsTokenInput.value.trim();
  try{localStorage.setItem("ui16.holyricsToken",value);}catch(e){}
  triggerEndpoint="";
 });
}
// Se a página fechar no meio de um vídeo, o PA não pode ficar mudo.
if(typeof window!=="undefined"&&window&&window.addEventListener){
 window.addEventListener("beforeunload",()=>{if(triggerMuted)triggerRelease();});
}
setTriggerStatus("Desligado. Ligando, o app muta o PA e os retornos no começo de um vídeo com * na frente do nome e devolve 5 segundos antes do fim.");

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
