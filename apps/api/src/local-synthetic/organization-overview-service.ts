import type { Pool } from "pg";
import { localUuid } from "./synthetic-identity-rules.js";
type Scope = { accountId: string; sessionId: string };
type Row = {
  organization_label: string;
  organization_type: string;
  role_code: string;
  facility_label: string | null;
  facility_ref: string | null;
};
export function createLocalOrganizationOverviewService(
  pool: Pool,
  env: Readonly<Record<string, string | undefined>> = process.env
) {
  const enabled = () =>
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_ORGANIZATION_OVERVIEW === "1" &&
    !env.RENDER &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "");
  return {
    async overview(scope: Scope) {
      if (!enabled() || !localUuid.test(scope.accountId) || !localUuid.test(scope.sessionId))
        return null;
      // One scoped statement revalidates every authorization relationship against the
      // current session. No tenant, role or facility is accepted from the caller.
      const { rows } = await pool.query<Row>(
        `WITH verified_scope AS (
    SELECT o.id,o.display_name,o.organization_type,r.role_code,r.facility_id
    FROM nelyo_identity.session s
    JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
    JOIN nelyo_tenancy.organization o ON o.id=s.active_tenant_id
    JOIN nelyo_tenancy.organization_membership m ON m.organization_id=o.id AND m.person_id=a.person_id
    JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
    WHERE s.id=$1 AND s.user_account_id=$2 AND s.status='active' AND s.expires_at>NOW()
     AND s.auth_level='elevated' AND a.status='active' AND o.status='active' AND m.status='active' AND r.status='active'
     AND (r.facility_id IS NULL OR EXISTS(SELECT 1 FROM nelyo_tenancy.facility x WHERE x.id=r.facility_id AND x.organization_id=o.id AND x.status='active'))
   )
   SELECT DISTINCT v.display_name AS organization_label,v.organization_type,v.role_code,f.display_name AS facility_label,f.id AS facility_ref
   FROM verified_scope v LEFT JOIN nelyo_tenancy.facility f ON f.organization_id=v.id AND f.status='active'
    AND (f.id=v.facility_id OR (v.facility_id IS NULL AND v.role_code='organization-admin'))
   ORDER BY v.role_code,f.display_name,f.id`,
        [scope.sessionId, scope.accountId]
      );
      if (!rows.length) return null;
      return {
        organizationLabel: rows[0].organization_label,
        organizationType: rows[0].organization_type,
        roles: [...new Set(rows.map((r) => r.role_code))],
        facilities: [
          ...new Map(
            rows.flatMap((r) =>
              r.facility_ref && r.facility_label
                ? [[r.facility_ref, r.facility_label] as const]
                : []
            )
          ).values()
        ].map((label) => ({ label, status: "active" as const }))
      };
    }
  };
}
