"use client";

import { useEffect, useRef, useState } from "react";
import { localVideoPeer } from "./local-video-peer.js";

export function LocalVideoPanel({ appointmentId, side }: {
  appointmentId: string; side: "patient" | "clinician"
}) {
  const local = useRef<HTMLVideoElement>(null);
  const remote = useRef<HTMLVideoElement>(null);
  const engine = useRef<ReturnType<typeof localVideoPeer> | null>(null);
  const [state, setState] = useState("Camera and microphone are off.");
  useEffect(() => {
    const instance = localVideoPeer({
      side, state: setState,
      local: stream => { if (local.current) local.current.srcObject = stream; },
      remote: stream => { if (remote.current) remote.current.srcObject = stream; },
      signal: async command => {
        const res = await fetch("/api/local-video/" + appointmentId, {
          method: command ? "POST" : "GET",
          ...(command ? { headers: { "content-type": "application/json" }, body: JSON.stringify(command) } : {}),
          cache: "no-store", signal: AbortSignal.timeout(5000)
        });
        if (!res.ok) throw new Error("Video is unavailable for this appointment.");
        return (await res.json()).data;
      }
    });
    engine.current = instance;
    return () => { instance.dispose(); engine.current = null; };
  }, [appointmentId, side]);

  return <section aria-label="Local appointment video">
    <h4>Local video rehearsal</h4>
    <p>Test camera and microphone on this computer only. Video does not complete the visit.</p>
    <p role="status">{state}</p>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem" }}>
      <video ref={local} aria-label="Your camera" muted autoPlay playsInline width={220} />
      <video ref={remote} aria-label="Other participant" autoPlay playsInline controls width={260} />
    </div>
    <button type="button" onClick={() => void engine.current?.start()}>
      {side === "clinician" ? "Open video" : "Join video"}
    </button>{" "}
    <button type="button" onClick={() => void engine.current?.stop()}>End video</button>{" "}
    {side === "clinician" && <button type="button" onClick={() => void engine.current?.stop(true)}>Reset video room</button>}
  </section>;
}
