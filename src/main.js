import { SoundcraftUI } from "soundcraft-ui-connection";
import "./style.css";

const app = document.getElementById("app");
app.innerHTML = `<h1>RETORNOS — Ui16</h1>
<div id="status">Conectando à Ui16...</div>

<div class="master">
<h2>RETORNOS — CONTROLE GERAL</h2>
<div id="masterValue" class="value">0.0 dB</div>
<input id="master" type="range" min="-100" max="10" step="0.1" value="0">
<small>Este controle sobe/baixa FRENTE, BATERIA e TECLADO juntos. 0 dB = sem alteração.</small>
<button id="reset">VOLTAR AO EQUILÍBRIO</button>
</div>

<div class="master combinedMutePanel">
<h2>MUTE GERAL — PA + AUXILIARES</h2>
<button id="combinedMuteButton" class="combinedMuteButton" disabled>LENDO ESTADO DOS MUTES...</button>
<div id="combinedMuteStatus" class="combinedMuteNote">Acompanha o Mute Group 01 do PA e os canais 1, 2 e 5–12 dos AUX 1, 2 e 3. Mutes individuais do PA são independentes do grupo.</div>
</div>

<div class="individuals">
<div class="card">
<h2>FRENTE</h2><div id="v1" class="value">--</div>
<input id="f1" type="range" min="-100" max="10" step="0.1">
</div>
<div class="card">
<h2>BATERIA</h2><div id="v2" class="value">--</div>
<input id="f2" type="range" min="-100" max="10" step="0.1">
</div>
<div class="card">
<h2>TECLADO</h2><div id="v3" class="value">--</div>
<input id="f3" type="range" min="-100" max="10" step="0.1">
</div>
</div>`;

const IP="192.168.10.101";
const conn=new SoundcraftUI(IP);
const aux=[conn.master.aux(1),conn.master.aux(2),conn.master.aux(3)];

const vals=[
 document.getElementById("v1"),
 document.getElementById("v2"),
 document.getElementById("v3")
];
const sliders=[
 document.getElementById("f1"),
 document.getElementById("f2"),
 document.getElementById("f3")
];
const status=document.getElementById("status");
const master=document.getElementById("master");
const masterValue=document.getElementById("masterValue");
const muteGroup1=conn.muteGroup(1);
const combinedMuteButton=document.getElementById("combinedMuteButton");
const combinedMuteStatus=document.getElementById("combinedMuteStatus");

// Combined mute behavior copied from the HTML test that was validated on the physical Ui16.
// PA mute group is tracked separately from individual channel mutes.
// AUX mute state is tracked for each channel in each AUX, so a partial state is never
// incorrectly displayed as if all target sends were muted.
const auxInputMutes=[];
const auxMuteStates=new Map();
let muteGroupState=null;
let muteActionPending=false;
const channelsToMute=[1,2,5,6,7,8,9,10,11,12];

function auxMutedCount(){
 return Array.from(auxMuteStates.values()).filter(v=>v===true).length;
}
function auxStatesReady(){
 return auxMuteStates.size===30 && Array.from(auxMuteStates.values()).every(v=>v!==null);
}
function allMuteStatesReady(){
 return auxStatesReady() && muteGroupState!==null;
}
function allAuxTargetsMuted(){
 return auxStatesReady() && auxMutedCount()===auxMuteStates.size;
}
function syncCombinedMuteButton(){
 if(!allMuteStatesReady()){
  combinedMuteButton.disabled=true;
  combinedMuteButton.textContent="LENDO ESTADO DOS MUTES...";
  return;
 }
 combinedMuteButton.disabled=muteActionPending;
 const count=auxMutedCount();
 const total=auxMuteStates.size;
 const groupOn=Boolean(muteGroupState);
 const auxAll=count===total;
 const complete=groupOn && auxAll;

 if(complete){
  combinedMuteButton.textContent="DESATIVAR MUTE — PA + AUX";
  combinedMuteButton.style.background="#a22";
  combinedMuteStatus.textContent=`Conjunto completo: Mute Group 01 do PA ativo e ${count}/${total} mutes AUX ativos. Clique para desativar o grupo e desmutar os canais selecionados dos AUX. Mutes individuais do PA permanecem independentes.`;
 }else if(groupOn || count>0){
  combinedMuteButton.textContent="COMPLETAR MUTE — PA + AUX";
  combinedMuteButton.style.background="#a66";
  combinedMuteStatus.textContent=`ESTADO PARCIAL: Grupo 01 do PA ${groupOn?"ATIVO":"inativo"}; ${count}/${total} mutes AUX ativos. Clique para completar o conjunto.`;
 }else{
  combinedMuteButton.textContent="MUTAR PA + AUXILIARES";
  combinedMuteButton.style.background="#333";
  combinedMuteStatus.textContent=`Conjunto desativado: Grupo 01 do PA inativo e ${count}/${total} mutes AUX ativos. Clique para ativar todos.`;
 }
}

for(let auxNo=1;auxNo<=3;auxNo++){
 for(const channelNo of channelsToMute){
  const channel=conn.aux(auxNo).input(channelNo);
  const key=`${auxNo}-${channelNo}`;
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

combinedMuteButton.addEventListener("click",()=>{
 if(!allMuteStatesReady() || muteActionPending)return;
 muteActionPending=true;
 combinedMuteButton.disabled=true;

 // Only clear the combined set when the group and every monitored AUX send are active.
 // If the state is partial, complete the set instead.
 const shouldClear=Boolean(muteGroupState) && allAuxTargetsMuted();
 try{
  if(shouldClear){
   for(const {key,channel} of auxInputMutes){
    if(auxMuteStates.get(key)===true) channel.unmute();
   }
   if(muteGroupState) muteGroup1.toggle();
   combinedMuteStatus.textContent="Enviando desativação do Grupo 01 e dos mutes AUX selecionados...";
  }else{
   for(const {key,channel} of auxInputMutes){
    if(auxMuteStates.get(key)!==true) channel.mute();
   }
   if(!muteGroupState) muteGroup1.toggle();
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

let current=[null,null,null];
let base=[null,null,null];
let initialBase=[null,null,null]; // níveis originais lidos da mesa ao conectar
let masterOffset=0;
let ready=false;
let internal=false;

function dbText(v){
 if(v===null || Number.isNaN(v)) return "--";
 if(!Number.isFinite(v) || v<=-79) return "-∞ dB";
 return Number(v).toFixed(1)+" dB";
}
function clamp(v){return Math.max(-100,Math.min(10,v));}

aux.forEach((a,i)=>{
 a.faderLevelDB$.subscribe(v=>{
   current[i]=Number(v);
   vals[i].textContent=dbText(current[i]);
   if(!internal && !ready && current.every(v=>v!==null && !Number.isNaN(v))){
     base=[...current];
     initialBase=[...current];
     sliders.forEach((s,j)=>s.value=Number.isFinite(base[j])?base[j]:-100);
     ready=true;
     status.textContent="CONECTADO — FRENTE, BATERIA e TECLADO";
     status.style.color="#7f7";
   }
   if(!internal && ready){
     base[i]=current[i];
     sliders[i].value=Number.isFinite(current[i])?current[i]:-100;
   }
 });
});

conn.status$.subscribe(s=>{
 if(s.type==="OPEN"){
   status.textContent=ready?"CONECTADO — Ui16 192.168.10.101":"CONECTADO — lendo AUX...";
   status.style.color="#7f7";
 }else if(s.type==="ERROR"){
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
 // Restaura os três níveis AUX registrados na conexão inicial, além de zerar o master.
 masterOffset=0;
 master.value=0;
 masterValue.textContent="0.0 dB";
 base=[...initialBase];
 sliders.forEach((slider,i)=>slider.value=Number.isFinite(base[i])?base[i]:-100);
 applyMaster();
 vals.forEach((el,i)=>el.textContent=dbText(base[i]));
});
