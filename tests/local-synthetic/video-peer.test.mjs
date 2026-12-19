import assert from "node:assert/strict";
import { test } from "node:test";
import { localVideoPeer } from "../../packages/ui-foundation/src/local-video-peer.ts";
import { createLocalVideoRooms } from "../../apps/api/src/local-synthetic/local-video-room.ts";

test("peer orchestration starts, joins, stops both local captures and reopens using mock media", async () => {
  const saved = Object.fromEntries(["location","navigator","RTCPeerConnection","setInterval","clearInterval"]
    .map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const intervals=new Map(), tracks=[], peers=[];
  let tick=0, permissionDenied=false;
  class MockPeer {
    constructor(options) { assert.deepEqual(options,{iceServers:[]});peers.push(this); }
    iceGatheringState="complete";
    connectionState="new";
    remoteDescription=null;
    localDescription=null;
    addTrack() {}
    async createOffer(){return {type:"offer",sdp:"v=0 offer"};}
    async createAnswer(){return {type:"answer",sdp:"v=0 answer"};}
    async setLocalDescription(desc){this.localDescription=desc;}
    async setRemoteDescription(desc){this.remoteDescription=desc;}
    close(){this.closed=true;}
  }
  const override=(key,value)=>Object.defineProperty(globalThis,key,{value,configurable:true});
  override("location",{hostname:"127.0.0.1"});
  override("navigator",{mediaDevices:{async getUserMedia(){
    if(permissionDenied) throw new DOMException("Denied","NotAllowedError");
    const track={stopped:false,stop(){this.stopped=true;}};
    tracks.push(track);
    return {getTracks:()=>[track]};
  }}});
  override("RTCPeerConnection",MockPeer);
  override("setInterval",fn=>{const id=++tick;intervals.set(id,fn);return id;});
  override("clearInterval",id=>intervals.delete(id));
  const state={}, local={};
  const rooms=createLocalVideoRooms();
  const fixture=(side)=>localVideoPeer({side,state:m=>state[side]=m,local:m=>local[side]=m,remote:()=>{},
    signal:async command=>command?rooms.write("appointment-A",side,command):rooms.read("appointment-A")});
  const clinician=fixture("clinician"),patient=fixture("patient");
  try {
    await patient.start(); assert.match(state.patient,/wait for the clinician/i);
    permissionDenied=true; await clinician.start(); assert.match(state.clinician,/permission was denied/i);
    assert.equal(rooms.read("appointment-A").state,"waiting");
    permissionDenied=false;
    await clinician.start(); assert.match(state.clinician,/waiting for the patient/i);
    await patient.start();assert.match(state.patient,/connecting/i);
    for(const fn of [...intervals.values()]) await fn();
    assert.equal(peers[0].remoteDescription.type,"answer");
    assert.equal(peers[1].remoteDescription.type,"offer");
    await patient.stop();
    for(const fn of [...intervals.values()]) await fn();
    assert.match(state.clinician,/Video ended/);
    assert.ok(tracks.every(t=>t.stopped));
    assert.equal(local.patient,null);
    assert.equal(local.clinician,null);
    await clinician.start();
    assert.equal(rooms.read("appointment-A").state,"open");
    assert.equal(rooms.read("appointment-B").state,"waiting");
  } finally {
    clinician.dispose();patient.dispose();
    for(const [key,desc] of Object.entries(saved))
      if (desc) Object.defineProperty(globalThis,key,desc); else delete globalThis[key];
  }
});
