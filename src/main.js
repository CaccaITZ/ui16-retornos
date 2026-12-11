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
let masterOffset=0,ready=false,internal=false,sceneLoading=false,connected=false;

function dbText(v){
 if(v===null||Number.isNaN(v))return "--";
 if(!Number.isFinite(v)||v<=-79)return "-∞ dB";
 return Number(v).toFixed(1)+" dB";
}
function clamp(v){return Math.max(-100,Math.min(10,v));}

function updateSceneButtons(){
  for(const button of Object.values(sceneButtons)) button.disabled=false;
  const missing=Object.values(SNAPSHOTS).filter(name=>!availableSnapshots.includes(name));
  if(availableSnapshots.length===0){
   sceneStatus.textContent="Conectado à mesa. Aguardando lista de Snapshots...";
  }else if(missing.length){
   sceneStatus.textContent="Snapshots recebidos: "+availableSnapshots.join(" | ")+". Não localizados: "+missing.join(", ");
  }else{
   sceneStatus.textContent="Show CENA GERAL confirmado. Cena ativa: "+(currentSnapshot||"não identificada")+".";
  }
 }
async function loadScene(snapshotName){
  if(!connected){sceneStatus.textContent="A conexão com a mesa não está ativa.";return;}
  sceneLoading=true;
  console.log("[Ui16] Solicitando Snapshot:",SHOW_NAME,snapshotName);
  updateSceneButtons();
  sceneStatus.textContent="Enviando comando para carregar "+snapshotName+"...";
  try{
   await conn.shows.loadSnapshot(SHOW_NAME,snapshotName);
   sceneStatus.textContent="Comando enviado para carregar "+snapshotName+". Confira a cena ativa na mesa.";
   console.log("[Ui16] loadSnapshot concluído:",snapshotName);
  }catch(error){
   sceneStatus.textContent="Erro ao enviar "+snapshotName+": "+(error?.message||error);
   console.error("[Ui16] Falha no loadSnapshot:",error);
  }finally{
   sceneLoading=false;
   updateSceneButtons();
   console.log("[Ui16] Botões liberados novamente.");
  }
 }
sceneButtons["LOUVOR"].addEventListener("click",()=>loadScene(SNAPSHOTS.louvor));
sceneButtons["MENSAGEM"].addEventListener("click",()=>loadScene(SNAPSHOTS.mensagem));

conn.shows.shows$.subscribe(shows=>{
 const show=shows?.[SHOW_NAME];
 availableSnapshots=show?.snapshots||[];
 updateSceneButtons();
});
conn.shows.currentSnapshot$.subscribe(snapshot=>{
 currentSnapshot=snapshot||null;
 if(currentSnapshot)sceneStatus.textContent="Cena ativa na mesa: "+currentSnapshot;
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
  status.textContent=ready?"CONECTADO — Ui16 "+IP:"CONECTADO — lendo AUX...";
  status.style.color="#7f7";
 }else if(s.type==="ERROR"){
  connected=false;
  status.textContent="ERRO DE CONEXÃO";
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
