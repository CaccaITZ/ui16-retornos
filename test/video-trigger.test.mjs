import assert from "node:assert/strict";
import { VideoTriggerController } from "../video-trigger.mjs";
class Subject{obs=[];subscribe(fn){this.obs.push(fn);return{unsubscribe:()=>this.obs=this.obs.filter(x=>x!==fn)}}next(v){for(const fn of [...this.obs])fn(v)}}
class Channel{mute$=new Subject();calls=[];muted=false;mute(){this.calls.push("mute");this.muted=true;this.mute$.next(true)}unmute(){this.calls.push("unmute");this.muted=false;this.mute$.next(false)}}
class Bus{constructor(n,map){this.n=n;this.map=map}input(ch){const k=this.n+"-"+ch;if(!this.map.has(k))this.map.set(k,new Channel());return this.map.get(k)}}
class Group{state$=new Subject();calls=[];muted=false;mute(){this.calls.push("mute");this.muted=true;this.state$.next(true)}unmute(){this.calls.push("unmute");this.muted=false;this.state$.next(false)}}
class Mixer{status$=new Subject();channels=new Map();group=new Group();aux(n){return new Bus(n,this.channels)}muteGroup(){return this.group}async connect(){this.status$.next({type:"OPEN"});for(const c of this.channels.values())c.mute$.next(c.muted);this.group.state$.next(this.group.muted)}disconnect(){this.status$.next({type:"CLOSE"})}}
const flush=()=>new Promise(r=>setTimeout(r,0));
let media={name:"#louvor.mp4",playing:true,duration_ms:120000,time_ms:1000},mixer;
const c=new VideoTriggerController({createMixer:()=>mixer=new Mixer(),fetchImpl:async()=>({ok:true,status:200,json:async()=>({status:"ok",data:media})})});
await c.start({holyricsUrl:"http://127.0.0.1:4455",token:"abc",mixerIp:"192.168.10.101"});await flush();
assert.equal(mixer.group.calls.includes("mute"),true);
assert.equal([...mixer.channels.values()].filter(x=>x.calls.includes("mute")).length,30);
media={name:"#louvor.mp4",playing:true,duration_ms:120000,time_ms:116000};await c.poll();
assert.equal(mixer.group.calls.includes("unmute"),true);
assert.equal([...mixer.channels.values()].filter(x=>x.muted).length,0);
await c.stop();assert.equal(c.snapshot().enabled,false);
let preserved;
const c2=new VideoTriggerController({createMixer:()=>{preserved=new Mixer();preserved.aux(1).input(1).muted=true;return preserved},
fetchImpl:async()=>({ok:true,status:200,json:async()=>({status:"ok",data:{name:"#x.mp4",playing:true,duration_ms:90000,time_ms:1000}})})});
await c2.start({holyricsUrl:"127.0.0.1:4455",mixerIp:"192.168.10.101"});await flush();
assert.equal(preserved.aux(1).input(1).calls.includes("mute"),false);
await c2.stop();assert.equal(preserved.aux(1).input(1).muted,true);
console.log("Testes do controlador Node.js passaram.");
