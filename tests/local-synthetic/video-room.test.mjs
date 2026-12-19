import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createLocalVideoRooms } from "../../apps/api/src/local-synthetic/local-video-room.ts";
import { canUseLocalVideo } from "../../packages/database/src/portal-visit-repository.ts";

test("isolates two rooms and rejects wrong sides, stale answers and repeat offers", () => {
  const service = createLocalVideoRooms(() => 10);
  assert.equal(service.write("A", "patient", {action:"offer",sdp:"v=0"}),"denied");
  const first = service.write("A","clinician",{action:"offer",sdp:"v=0"});
  assert.equal(service.read("B").state,"waiting");
  assert.equal(service.write("A","clinician",{action:"offer",sdp:"v=0"}),"conflict");
  assert.equal(service.write("A","clinician",{action:"answer",roomId:first.roomId,sdp:"v=0"}),"denied");
  assert.equal(service.write("A","patient",{action:"answer",roomId:"old",sdp:"v=0"}),"conflict");
  assert.equal(service.write("A","patient",{action:"answer",roomId:first.roomId,sdp:"v=0"}).answer.type,"answer");
  assert.equal(service.write("A","patient",{action:"answer",roomId:first.roomId,sdp:"v=0"}),"conflict");
  assert.equal(service.write("A","patient",{action:"end",roomId:first.roomId}).state,"ended");
  const reopened = service.write("A","clinician",{action:"offer",sdp:"v=0"});
  assert.notEqual(reopened.roomId,first.roomId);
  assert.equal(service.write("A","patient",{action:"end",roomId:first.roomId}),"conflict");
});

test("hang-up releases one active slot immediately and notifies the other participant", () => {
  let time = 1000;
  const rooms = createLocalVideoRooms(() => time);
  const offer = {action:"offer",sdp:"v=0\r\nfixture"};
  const first = rooms.write("visit-0","clinician",offer);
  for (let i=1;i<24;i++) assert.equal(rooms.write("visit-"+i,"clinician",offer).state,"open");
  assert.equal(rooms.write("visit-24","clinician",offer),"conflict");
  const end={action:"end",roomId:first.roomId};
  assert.equal(rooms.write("visit-0","patient",end).state,"ended");
  assert.deepEqual(rooms.read("visit-0"),{state:"ended"});
  assert.equal(rooms.write("visit-0","clinician",end).state,"ended");
  assert.equal(rooms.write("visit-24","clinician",offer).state,"open");
  assert.equal(rooms.write("visit-0","clinician",offer),"conflict");
  assert.equal(rooms.write("visit-0","patient",{action:"answer",roomId:first.roomId,sdp:"v=0"}),"conflict");
  time+=30*60000;
  assert.deepEqual(rooms.read("visit-0"),{state:"waiting"});
  assert.equal(rooms.write("visit-0","clinician",offer).state,"open");
});

test("ended markers are bounded and never evict active calls", () => {
  const rooms=createLocalVideoRooms(()=>1000);
  const offer={action:"offer",sdp:"v=0"};
  const active=rooms.write("active","clinician",offer);
  for(let i=0;i<300;i++){
    const key="finished-"+i;
    const room=rooms.write(key,"clinician",offer);
    assert.equal(room.state,"open");
    assert.equal(rooms.write(key,"patient",{action:"end",roomId:room.roomId}).state,"ended");
  }
  assert.equal(rooms.read("finished-0").state,"waiting");
  assert.equal(rooms.read("finished-299").state,"ended");
  assert.equal(rooms.read("active").roomId,active.roomId);
});

test("room expiry removes old signaling, without writing clinical state", () => {
  let time = 1000;
  const rooms = createLocalVideoRooms(() => time);
  rooms.write("A","clinician",{action:"offer",sdp:"v=0"});
  time += 30*60000;
  assert.deepEqual(rooms.read("A"),{state:"waiting"});
});

test("appointment gate requires the same patient/clinician, tenant and in-progress visit", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`ATTACH ':memory:' AS nelyo_appointment; ATTACH ':memory:' AS nelyo_consultation;
      CREATE TABLE nelyo_appointment.appointment(appointment_id TEXT,organization_ref TEXT,patient_ref TEXT,clinician_ref TEXT,status TEXT);
      CREATE TABLE nelyo_consultation.portal_visit(appointment_ref TEXT,consultation_ref TEXT);
      CREATE TABLE nelyo_consultation.consultation(consultation_id TEXT,appointment_ref TEXT,organization_ref TEXT,patient_ref TEXT,clinician_ref TEXT,status TEXT);
      INSERT INTO nelyo_appointment.appointment VALUES('a','tenant','patient','clinician','confirmed');
      INSERT INTO nelyo_consultation.portal_visit VALUES('a','c');
      INSERT INTO nelyo_consultation.consultation VALUES('c','a','tenant','patient','clinician','in-progress');`);
    const adapter={async query(sql,values) {
      const args=[];
      const query=sql.replace(/\$(\d+)/g,(_,n)=>{args.push(values[Number(n)-1]);return "?";});
      return {rowCount:db.prepare(query).all(...args).length};
    }};
    const p={appointmentId:"a",organizationRef:"tenant",personRef:"patient"};
    const c={...p,personRef:"clinician"};
    assert.equal(await canUseLocalVideo(adapter,p,"patient"),false);
    db.exec("UPDATE nelyo_appointment.appointment SET status='checked-in'");
    assert.equal(await canUseLocalVideo(adapter,p,"patient"),true);
    assert.equal(await canUseLocalVideo(adapter,c,"clinician"),true);
    assert.equal(await canUseLocalVideo(adapter,c,"patient"),false);
    assert.equal(await canUseLocalVideo(adapter,{...p,organizationRef:"other"},"patient"),false);
    assert.equal(await canUseLocalVideo(adapter,{...c,personRef:"unassigned"},"clinician"),false);
    db.exec("UPDATE nelyo_consultation.consultation SET status='completed'");
    assert.equal(await canUseLocalVideo(adapter,p,"patient"),false);
  } finally { db.close(); }
});
