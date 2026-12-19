type Side = "patient" | "clinician";
type Signal = {
  state: "waiting" | "ended" | "open";
  roomId?: string;
  offer?: RTCSessionDescriptionInit;
  answer?: RTCSessionDescriptionInit;
};
type Command = { action: "offer" | "answer" | "end"; roomId?: string; sdp?: string };

export function localVideoPeer(options: {
  side: Side;
  signal: (command?: Command) => Promise<Signal>;
  state: (message: string) => void;
  local: (stream: MediaStream | null) => void;
  remote: (stream: MediaStream | null) => void;
}) {
  let pc: RTCPeerConnection | null = null;
  let media: MediaStream | null = null;
  let roomId: string | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let generation = 0, polling = false, busy = false;

  function dispose() {
    generation++;
    if (timer) clearInterval(timer);
    timer = undefined;
    pc?.close();
    pc = null;
    media?.getTracks().forEach(track => track.stop());
    media = null;
    roomId = undefined;
    options.local(null);
    options.remote(null);
  }

  async function gathered(peer: RTCPeerConnection) {
    if (peer.iceGatheringState !== "complete") {
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timeout);
          peer.removeEventListener("icegatheringstatechange", changed);
          resolve();
        };
        const changed = () => { if (peer.iceGatheringState === "complete") finish(); };
        const timeout = setTimeout(finish, 3500);
        peer.addEventListener("icegatheringstatechange", changed);
        changed();
      });
    }
    const sdp = peer.localDescription?.sdp;
    if (!sdp) throw new Error("Could not prepare video.");
    return sdp;
  }

  async function start() {
    if (busy || pc) return;
    busy = true;
    const attempt = ++generation;
    try {
      if (!["127.0.0.1", "localhost", "[::1]"].includes(location.hostname))
        throw new Error("Video rehearsal is loopback-only.");
      const before = await options.signal();
      if (attempt !== generation) return;
      if (options.side === "patient" && (before.state !== "open" || !before.offer || before.answer))
        throw new Error("Wait for the clinician to open video, then try again.");
      if (options.side === "clinician" && before.state === "open")
        throw new Error("A room is already open. Reset it before trying again.");
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (attempt !== generation) { stream.getTracks().forEach(track => track.stop()); return; }
      media = stream;
      options.local(stream);
      const peer = new RTCPeerConnection({ iceServers: [] });
      pc = peer;
      for (const track of stream.getTracks()) peer.addTrack(track, stream);
      peer.ontrack = (event) => { if (pc === peer && event.streams[0]) options.remote(event.streams[0]); };
      peer.onconnectionstatechange = () => {
        if (pc !== peer) return;
        if (peer.connectionState === "connected") options.state("Video connected.");
        if (peer.connectionState === "disconnected" || peer.connectionState === "failed")
          options.state("Video interrupted. End video and rejoin, or agree on another way to continue.");
      };
      if (options.side === "patient") await peer.setRemoteDescription(before.offer!);
      const desc = options.side === "clinician" ? await peer.createOffer() : await peer.createAnswer();
      await peer.setLocalDescription(desc);
      const sdp = await gathered(peer);
      if (attempt !== generation) return;
      const signal = await options.signal({
        action: options.side === "clinician" ? "offer" : "answer", roomId: before.roomId, sdp
      });
      if (attempt !== generation) {
        if (signal.roomId) await options.signal({ action: "end", roomId: signal.roomId }).catch(() => {});
        return;
      }
      if (signal.state !== "open" || !signal.roomId) throw new Error("Room is no longer available.");
      roomId = signal.roomId;
      if (peer.connectionState !== "connected")
        options.state(options.side === "clinician" ? "Waiting for the patient to join." : "Connecting video.");
      timer = setInterval(async () => {
        if (polling || pc !== peer) return;
        polling = true;
        try {
          const latest = await options.signal();
          if (pc !== peer) return;
          if (latest.state !== "open" || latest.roomId !== roomId) {
            dispose(); options.state("Video ended. The visit status has not been changed by video.");
          } else if (options.side === "clinician" && latest.answer && !peer.remoteDescription) {
            await peer.setRemoteDescription(latest.answer);
          } else if (peer.connectionState === "connected") {
            options.state("Video connected.");
          }
        } catch {
          if (pc === peer) {
            dispose();
            options.state("Video could not be verified. Reopen it if the visit is still active.");
          }
        } finally { polling = false; }
      }, 750);
    } catch (error) {
      if (attempt !== generation) return;
      dispose();
      options.state(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Camera or microphone permission was denied. No visit status changed."
        : error instanceof Error ? error.message : "Could not start video.");
    } finally { busy = false; }
  }

  async function stop(reset = false) {
    const known = roomId;
    dispose();
    try {
      const id = known ?? (reset ? (await options.signal()).roomId : undefined);
      if (id) await options.signal({ action: "end", roomId: id });
      options.state("Video ended. The visit status has not been changed by video.");
    } catch {
      options.state("Local camera and microphone stopped. Room closure wasn’t confirmed.");
    }
  }

  return { start, stop, dispose };
}
