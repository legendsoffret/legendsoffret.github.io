const assert = require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../js/vocals.js'),'utf8');
const range=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const settings={deviceId:'',device2Id:'auto_stereo',lowLatencyMic:false};
const singers=[{pitchHistory:[]},{pitchHistory:[]}],requests=[],tracks=[],statuses=[];
let channels=2, fallback=false, devices=[{kind:'audioinput',label:'USB Mic Serial # 123',deviceId:'usb'}];
const page={settings,singers,window:{AudioEngine:{ensureContext:()=>({createMediaStreamSource:s=>s})}},navigator:{mediaDevices:{
 enumerateDevices:async()=>devices,
 async getUserMedia({audio}){requests.push(audio);if(fallback && audio.channelCount?.exact){const e=new Error('exact unavailable');e.name='OverconstrainedError';e.constraint='channelCount';throw e;}const track={readyState:'live',stop(){this.readyState='ended'},addEventListener(){},getSettings:()=>({deviceId:audio.deviceId?.exact||'default',channelCount:channels})};tracks.push(track);return{getTracks:()=>[track],getAudioTracks:()=>[track]};}
}},createPlayerAudioStrip:(c,s,channel)=>({channel,disconnect(){}}),setMicStatusDOM:(i,msg)=>statuses.push(msg),refreshMicDeviceList(){},updateMicTunerDOM(){}};
vm.runInNewContext('let micGeneration=0;'+range('  function buildMicConstraints','  function setMicStatusDOM'),page);
(async()=>{assert(await page.enableMicrophone());assert.equal(requests[0].deviceId.exact,'usb');assert.equal(requests[0].channelCount.exact,2);assert.equal(requests[0].echoCancellation,false);assert.equal(singers[0].stream,singers[1].stream);assert.deepEqual(singers.map(x=>x.strip.channel),[0,1]);fallback=true;settings.swapMics=true;assert(await page.enableMicrophone());assert.equal(requests.at(-1).channelCount.ideal,2);assert.deepEqual(singers.map(x=>x.strip.channel),[1,0]);channels=1;assert.equal(await page.enableMicrophone(),false);assert(singers.every(x=>!x.active));assert(statuses.some(s=>s.includes('only mono')));assert(tracks.every(t=>t.readyState==='ended'));console.log('PASS automatic adapter discovery, exact stereo, fallback, swapped channels, truthful mono rejection and stream cleanup');})().catch(err=>{console.error(err);process.exitCode=1;});
