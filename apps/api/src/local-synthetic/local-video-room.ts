import { randomUUID } from "node:crypto";

type Side = "patient" | "clinician";
type Description = { type: "offer" | "answer"; sdp: string };
type RoomRef = { id: string; expires: number };
type Room = RoomRef & { offer: Description; answer?: Description };

const ACTIVE_LIMIT = 24;
const ENDED_LIMIT = 256;
const ROOM_LIFETIME_MS = 30 * 60_000;

export function createLocalVideoRooms(now = Date.now) {
  const rooms = new Map<string, Room>();
  // Keep only a small, expiring marker for the other participant's poll and
  // repeated hang-up. No SDP survives hang-up and no marker holds an active slot.
  const endedRooms = new Map<string, RoomRef>();
  function current<T extends RoomRef>(map: Map<string, T>, key: string, at: number) {
    const room = map.get(key);
    if (room && room.expires <= at) { map.delete(key); return undefined; }
    return room;
  }
  function read(key: string) {
    const at = now();
    const room = current(rooms, key, at);
    if (!room) {
      return current(endedRooms, key, at)
        ? { state: "ended" as const } : { state: "waiting" as const };
    }
    return {
      state: "open" as const, roomId: room.id, offer: room.offer,
      ...(room.answer ? { answer: room.answer } : {})
    };
  }
  return {
    read,
    write(key: string, side: Side, input: Record<string, unknown>) {
      const at = now();
      const room = current(rooms, key, at);
      if (input.action === "end") {
        if (!room) {
          const ended = current(endedRooms, key, at);
          return ended && ended.id === input.roomId ? { state: "ended" as const } : "conflict";
        }
        if (room.id !== input.roomId) return "conflict";
        rooms.delete(key);
        for (const stale of endedRooms.keys()) current(endedRooms, stale, at);
        if (endedRooms.size >= ENDED_LIMIT) {
          const oldest = endedRooms.keys().next();
          if (!oldest.done) endedRooms.delete(oldest.value);
        }
        endedRooms.set(key, { id: room.id, expires: room.expires });
        return { state: "ended" as const };
      }
      const sdp = input.sdp;
      if (typeof sdp !== "string" || !sdp.startsWith("v=0") || sdp.length > 24000)
        return "invalid";
      if (input.action === "offer" && side === "clinician") {
        if (room) return "conflict";
        for (const stale of rooms.keys()) current(rooms, stale, at);
        if (rooms.size >= ACTIVE_LIMIT) return "conflict";
        endedRooms.delete(key);
        rooms.set(key, { id: randomUUID(), expires: at + ROOM_LIFETIME_MS,
          offer: { type: "offer", sdp } });
        return read(key);
      }
      if (input.action === "answer" && side === "patient") {
        if (!room || room.id !== input.roomId || room.answer)
          return "conflict";
        room.answer = { type: "answer", sdp };
        return read(key);
      }
      return "denied";
    }
  };
}
