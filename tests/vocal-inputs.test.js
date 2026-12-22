// node tests/vocal-inputs.test.js — exercise the game's real routing without microphones.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../js/vocals.js'), 'utf8');
const range = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const settings = { deviceId:'usb', device2Id:'stereo_split', lowLatencyMic:false };
const singers = [{pitchHistory:[]},{pitchHistory:[]}];
const tracks = [];
const requests = [];
const ctx = { createMediaStreamSource:stream=>stream };
const page = {
  settings, singers, window:{AudioEngine:{ensureContext:()=>ctx}},
  navigator:{ mediaDevices:{ async getUserMedia({audio}) {
    requests.push(audio);
    const id = audio.deviceId?.exact || 'a';
    if (id==='missing') throw Error('unavailable');
    const track = {
      readyState:'live', stop(){ this.readyState='ended'; },
      addEventListener(type, cb){ this[type]=cb; },
      getSettings:()=>({deviceId:id,channelCount:id==='usb'?2:1})
    };
    tracks.push(track);
    return {getTracks:()=>[track],getAudioTracks:()=>[track]};
  }}},
  createPlayerAudioStrip:(context,stream,channel)=>({channel,disconnect(){}}),
  setMicStatusDOM(){}, refreshMicDeviceList(){}, updateMicTunerDOM(){}
};
vm.runInNewContext('let micGeneration=0;'+range('  function buildMicConstraints','  function setMicStatusDOM'),page);
const live=()=>tracks.filter(t=>t.readyState==='live').length;
async function test(){
  assert(await page.enableMicrophone());
  assert.equal(requests[0].channelCount.exact,2);
  assert.equal(requests[0].echoCancellation,false);
  assert.equal(live(),1);
  assert.deepEqual(singers.map(s=>s.strip.channel),[0,1]);
  settings.swapMics=true;
  assert(await page.enableMicrophone());
  assert.deepEqual(singers.map(s=>s.strip.channel),[1,0]);
  for(const [deviceId,device2Id] of [['mono','stereo_split'],['a','a'],['','a'],['a','missing']]){
    Object.assign(settings,{deviceId,device2Id});
    assert.equal(await page.enableMicrophone(),false);
    assert.equal(live(),0);
    assert(singers.every(s=>!s.active));
  }
  Object.assign(settings,{deviceId:'a',device2Id:'b'});
  assert(await page.enableMicrophone());
  assert.equal(live(),2);
  assert.notEqual(singers[0].stream,singers[1].stream);
  tracks.at(-1).ended();
  assert.equal(live(),0);
  settings.device2Id='none';
  assert(await page.enableMicrophone());
  assert.equal(live(),1);
  assert.equal(singers[1].active,false);
  const pending=page.enableMicrophone();
  page.stopMics();
  assert.equal(await pending,false);
  assert.equal(live(),0);
  console.log('Stereo, swap, mono, duplicate, separate devices, disconnect, single mic and cancellation passed');
}
test().catch(err=>{console.error(err);process.exitCode=1;});
