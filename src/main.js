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
<div id="sceneStatus" class="sceneStatus">Aguardando confirmação das cenas na mesa...</div>
</div>

<div class="master">
<h2>RETORNOS — CONTROLE GERAL</h2>
<div id="masterValue" class="value">0.0 dB</div>
<input id="master" type="range" min="-100" max="10" step="0.1" value="0">
<small>Este controle sobe/baixa FRENTE, BATERIA e TECLADO juntos. 0 dB = sem alteração.</small>
<button id="reset">VOLTAR AO EQUILÍBRIO</button>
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
let availableSnapshots=[];
let currentSnapshot=null;
let current=[null,null,null],base=[null,null,null],initialBase=[null,null,null];
let masterOffset=0,ready=false,internal=false,connected=false;
// pendingScene: nome da cena cujo comando foi enviado e ainda aguarda confirmação da mesa.
let pendingScene=null,pendingTimer=null,listTimer=null;
// confirmedScene: última cena confirmada pela mesa (mantém a mensagem visível).
let confirmedScene=null;
let showNames=[],showsReceived=false;

function dbText(v){
 if(v===null||Number.isNaN(v))return "--";
 if(!Number.isFinite(v)||v<=-79)return "-∞ dB";
 return Number(v).toFixed(1)+" dB";
}
function clamp(v){return Math.max(-100,Math.min(10,v));}
function setSceneStatus(text){sceneStatus.textContent=text;}
// Comparação tolerant a maiúsculas/minúsculas e espaços: a mesa pode gravar
// "Louvor" enquanto o app pede "LOUVOR".
function sameName(a,b){
 return String(a==null?"":a).trim().toUpperCase()===String(b==null?"":b).trim().toUpperCase();
}
function updateSceneButtons(){
 // Os botões ficam sempre habilitados; o bloqueio de clique é feito por pendingScene.
 for(const button of Object.values(sceneButtons))button.disabled=false;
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
 if(pendingScene){
  if(sameName(currentSnapshot,pendingScene)){
   clearPending();
   confirmedScene=currentSnapshot;
   setSceneStatus("Cena carregada: "+currentSnapshot);
   console.log("[Ui16] Cena confirmada pela mesa:",currentSnapshot);
   updateSceneButtons();
  }
  return;
 }
 if(currentSnapshot)setSceneStatus("Cena ativa na mesa: "+currentSnapshot);
});

aux.forEach((a,i)=>{
 a.faderLevelDB$.subscribe(v=>{
  current[i]=Number(v);
  vals[i].textContent=dbText(current[i]);
  if(!internal&&!ready&&current.every(v=>v!==null&&!Number.isNaN(v))){
   base=[...current];initialBase=[...current];
   sliders.forEach((s,j)=>s.value=Number.isFinite(base[j])?base[j]:-100);
   ready=true;
   status.textContent="CONECTADO — FRENTE, BATERIA e TECLADO";
   status.style.color="#7f7";
  }
  if(!internal&&ready){
   base[i]=current[i];
   sliders[i].value=Number.isFinite(current[i])?current[i]:-100;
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
 internal=true;
 aux.forEach((a,i)=>{
  let target=base[i]===-Infinity?-Infinity:(Number.isFinite(base[i])?base[i]+masterOffset:masterOffset);
  target=clamp(target);
  a.setFaderLevelDB(target<=-79?-Infinity:target);
 });
 setTimeout(()=>internal=false,60);
}
master.addEventListener("input",()=>{
 masterOffset=Number(master.value);
 masterValue.textContent=(masterOffset>=0?"+":"")+masterOffset.toFixed(1)+" dB";
 applyMaster();
});
sliders.forEach((s,i)=>{
 s.addEventListener("input",()=>{
  if(!ready)return;
  const target=Number(s.value);
  base[i]=target-masterOffset;
  internal=true;
  aux[i].setFaderLevelDB(target<=-79?-Infinity:target);
  setTimeout(()=>internal=false,60);
  vals[i].textContent=dbText(target);
 });
});
document.getElementById("reset").addEventListener("click",()=>{
 if(!ready)return;
 masterOffset=0;master.value=0;masterValue.textContent="0.0 dB";
 base=[...initialBase];
 sliders.forEach((slider,i)=>slider.value=Number.isFinite(base[i])?base[i]:-100);
 applyMaster();
 vals.forEach((el,i)=>el.textContent=dbText(base[i]));
});
