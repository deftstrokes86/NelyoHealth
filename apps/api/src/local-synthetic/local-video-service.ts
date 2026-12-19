import type { Pool } from "pg";
import { canUseLocalVideo } from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { configuredCareTenant } from "../portal-visit-service.js";
import { isPatient, localUuid } from "./synthetic-identity-rules.js";
import { createLocalVideoRooms } from "./local-video-room.js";

export function createLocalVideoService(pool: Pool) {
  const tenant = process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    !process.env.RENDER && process.env.NELYO_LOCAL_SYNTHETIC_VIDEO === "1" &&
    process.env.NELYO_CLINICIAN_MFA_ENABLED === "1" &&
    [undefined, "127.0.0.1", "::1"].includes(process.env.HOST)
    ? configuredCareTenant(process.env, pool.options) : null;
  const rooms = createLocalVideoRooms();

  return async (context: ActingContext, id: string, input?: Record<string, unknown>) => {
    if (!tenant || !localUuid.test(id) || context.sessionStatus !== "active") return null;
    const side = isPatient(context) ? "patient" :
      context.workspace === "organization" && context.activeTenantValid &&
      context.activeTenantId === tenant && context.authLevel === "elevated" &&
      context.persona.actorRoles.includes("clinician") ? "clinician" : null;
    if (!side) return null;
    const client = await pool.connect();
    try {
      if (!await canUseLocalVideo(client, {
        organizationRef: tenant, personRef: context.identity.personId, appointmentId: id
      }, side)) return null;
      const key = `${tenant}:${id}`;
      return input === undefined ? rooms.read(key) : rooms.write(key, side, input);
    } finally { client.release(); }
  };
}
export type LocalVideoService = ReturnType<typeof createLocalVideoService>;
