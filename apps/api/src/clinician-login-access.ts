import type { Pool } from "pg";
import {
  findUserAccountByLoginEmail,
  getDeviceById,
  getOrganizationById,
  listMembershipsForPerson,
  listRoleAssignmentsForMembership
} from "@nelyohealth/database";
import { personaIdForRoleCode } from "./acting-context-resolver.js";

export interface LocalClinicianContext {
  accountId: string;
  tenantId: string;
  trustedDeviceId: string;
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOCAL_NAMES = new Set(["127.0.0.1", "localhost", "::1"]);
const LOCAL_ADDRESSES = new Set(["127.0.0.1", "::ffff:127.0.0.1", "::1"]);
const SYNTHETIC_ADDRESS = /^[^\s@]+@(?:[a-z0-9-]+\.)*example\.(?:test|invalid)$/i;

export function localClinicianLoginTenant(
  env: NodeJS.ProcessEnv,
  input: { remoteAddress?: string; loginEmail: string; deviceProof: string }
): string | null {
  const tenantId = env.NELYO_LOCAL_CARE_JOURNEY_TENANT;
  if (
    env.NELYO_DEPLOYMENT_ENV !== "local" ||
    !tenantId ||
    !UUID_V4.test(tenantId) ||
    !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(env.NELYO_LOCAL_POSTGRES_DB ?? "") ||
    !LOCAL_NAMES.has(env.NELYO_LOCAL_POSTGRES_HOST ?? "127.0.0.1") ||
    !LOCAL_ADDRESSES.has(input.remoteAddress ?? "") ||
    !SYNTHETIC_ADDRESS.test(input.loginEmail) ||
    !UUID_V4.test(input.deviceProof)
  ) {
    return null;
  }
  return tenantId;
}

/**
 * Local fixture adapter for device proof. This credential is provisioned out
 * of band for an owned, synthetic device; no account or URL endpoint reveals
 * it. It intentionally does not substitute for actual device enrollment or
 * MFA in a deployed environment.
 */
export function createPgClinicianLoginAccess(pool: Pool) {
  return async (input: {
    loginEmail: string;
    deviceProof: string;
    remoteAddress?: string;
  }): Promise<LocalClinicianContext | null> => {
    const tenantId = localClinicianLoginTenant(process.env, input);
    if (!tenantId) return null;
    const client = await pool.connect();
    try {
      const account = await findUserAccountByLoginEmail(client, input.loginEmail);
      if (!account || account.status !== "active") return null;
      const device = await getDeviceById(client, input.deviceProof);
      if (!device?.trusted || device.userAccountId !== account.id) return null;
      const organization = await getOrganizationById(client, tenantId);
      if (organization?.status !== "active") return null;
      const memberships = await listMembershipsForPerson(client, account.personId);
      const membership = memberships.find(
        (candidate) => candidate.organizationId === tenantId && candidate.status === "active"
      );
      if (!membership) return null;
      const assignments = await listRoleAssignmentsForMembership(client, membership.id);
      const clinician = assignments.some(
        (assignment) =>
          assignment.status === "active" &&
          personaIdForRoleCode(assignment.roleCode) === "clinician"
      );
      return clinician ? { accountId: account.id, tenantId, trustedDeviceId: device.id } : null;
    } finally {
      client.release();
    }
  };
}
export type ClinicianLoginAccess = ReturnType<typeof createPgClinicianLoginAccess>;
