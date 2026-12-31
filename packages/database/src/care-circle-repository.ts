import type { ClientBase, Pool } from "pg";
import { loadRelationship } from "./relationship-repository.js";
import type { DomainEventConsumer, OutboxEventRecord } from "./transaction-outbox.js";

/**
 * Care Circle read model + projection consumer (roadmap M6.1).
 *
 * A DERIVED projection of the relationship graph: one care_circle_member row per
 * source relationship, denormalized for bidirectional lookup (circle of a
 * patient; wards of an actor). It is maintained by `createCareCircleProjectionConsumer`,
 * a dispatcher subscriber that, on each Relationship* domain event, loads the
 * authoritative relationship and upserts the membership to reflect its CURRENT
 * state (or deletes it if the relationship is gone).
 *
 * This "load-current-state on event" strategy makes the consumer idempotent and
 * order-insensitive under at-least-once redelivery (re-applying re-reads the same
 * authoritative state), satisfying the dispatcher's all-consumers-accept-or-retry
 * contract. Membership effective-ness (expiry) is derived at read time by the api
 * layer — never cached as an authorization decision.
 */

export type CareCircleMembershipStatus = "active" | "revoked" | "expired";

export interface PersistedCareCircleMember {
  relationshipRef: string;
  patientRef: string;
  actorRef: string;
  organizationRef: string;
  relationshipType: string;
  membershipStatus: CareCircleMembershipStatus;
  verificationMethod?: string;
  effectiveDate?: string;
  expiryDate?: string;
  permittedActions: string[];
  projectedAt: string;
  createdAt: string;
  updatedAt: string;
}

interface MemberRow {
  relationship_ref: string;
  patient_ref: string;
  actor_ref: string;
  organization_ref: string;
  relationship_type: string;
  membership_status: CareCircleMembershipStatus;
  verification_method: string | null;
  effective_date: string | Date | null;
  expiry_date: string | Date | null;
  permitted_actions: string[];
  projected_at: string | Date;
  created_at: string | Date;
  updated_at: string | Date;
}

function toIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoOrUndefined(value: string | Date | null): string | undefined {
  return value === null ? undefined : toIso(value);
}

const MEMBER_COLUMNS =
  "relationship_ref, patient_ref, actor_ref, organization_ref, relationship_type, " +
  "membership_status, verification_method, effective_date, expiry_date, permitted_actions, " +
  "projected_at, created_at, updated_at";

function mapMember(row: MemberRow): PersistedCareCircleMember {
  return {
    relationshipRef: row.relationship_ref,
    patientRef: row.patient_ref,
    actorRef: row.actor_ref,
    organizationRef: row.organization_ref,
    relationshipType: row.relationship_type,
    membershipStatus: row.membership_status,
    verificationMethod: row.verification_method ?? undefined,
    effectiveDate: toIsoOrUndefined(row.effective_date),
    expiryDate: toIsoOrUndefined(row.expiry_date),
    permittedActions: [...row.permitted_actions],
    projectedAt: toIso(row.projected_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

// ---------- Projection mutations (run by the consumer, outside any command TX) ----------

export async function upsertCareCircleMember(
  client: ClientBase | Pool,
  input: {
    relationshipRef: string;
    patientRef: string;
    actorRef: string;
    organizationRef: string;
    relationshipType: string;
    membershipStatus: CareCircleMembershipStatus;
    verificationMethod?: string;
    effectiveDate?: string;
    expiryDate?: string;
    permittedActions: string[];
    lastEventId?: string;
    projectedAt: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO nelyo_care_circle.care_circle_member
       (relationship_ref, patient_ref, actor_ref, organization_ref, relationship_type,
        membership_status, verification_method, effective_date, expiry_date, permitted_actions,
        last_event_id, projected_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $12)
     ON CONFLICT (relationship_ref) DO UPDATE SET
        patient_ref = EXCLUDED.patient_ref,
        actor_ref = EXCLUDED.actor_ref,
        organization_ref = EXCLUDED.organization_ref,
        relationship_type = EXCLUDED.relationship_type,
        membership_status = EXCLUDED.membership_status,
        verification_method = EXCLUDED.verification_method,
        effective_date = EXCLUDED.effective_date,
        expiry_date = EXCLUDED.expiry_date,
        permitted_actions = EXCLUDED.permitted_actions,
        last_event_id = EXCLUDED.last_event_id,
        projected_at = EXCLUDED.projected_at,
        updated_at = EXCLUDED.projected_at`,
    [
      input.relationshipRef,
      input.patientRef,
      input.actorRef,
      input.organizationRef,
      input.relationshipType,
      input.membershipStatus,
      input.verificationMethod ?? null,
      input.effectiveDate ?? null,
      input.expiryDate ?? null,
      input.permittedActions,
      input.lastEventId ?? null,
      input.projectedAt
    ]
  );
}

export async function deleteCareCircleMember(
  client: ClientBase | Pool,
  relationshipRef: string
): Promise<void> {
  await client.query(
    `DELETE FROM nelyo_care_circle.care_circle_member WHERE relationship_ref = $1`,
    [relationshipRef]
  );
}

// ---------- Reads ----------

export async function listCareCircleForPatient(
  client: ClientBase | Pool,
  input: { patientRef: string; organizationRef: string }
): Promise<PersistedCareCircleMember[]> {
  const result = await client.query<MemberRow>(
    `SELECT ${MEMBER_COLUMNS} FROM nelyo_care_circle.care_circle_member
      WHERE patient_ref = $1 AND organization_ref = $2
      ORDER BY relationship_type ASC`,
    [input.patientRef, input.organizationRef]
  );
  return result.rows.map(mapMember);
}

export async function listWardsForActor(
  client: ClientBase | Pool,
  input: { actorRef: string; organizationRef: string }
): Promise<PersistedCareCircleMember[]> {
  const result = await client.query<MemberRow>(
    `SELECT ${MEMBER_COLUMNS} FROM nelyo_care_circle.care_circle_member
      WHERE actor_ref = $1 AND organization_ref = $2
      ORDER BY patient_ref ASC`,
    [input.actorRef, input.organizationRef]
  );
  return result.rows.map(mapMember);
}

/**
 * Current coordination view uses the authoritative relationship, not delayed projection
 * delivery. The materialized projection remains available for reconciliation and history.
 * No clinical data is joined. An absent projection timestamp falls back to source update.
 */
export async function listCurrentCareCircleMembers(
  client: ClientBase | Pool,
  input: {
    subjectRef: string;
    organizationRef: string;
    scope: "patient" | "actor";
    evaluatedAt: string;
  }
): Promise<PersistedCareCircleMember[]> {
  if (!Number.isFinite(Date.parse(input.evaluatedAt))) return [];
  const result = await client.query<MemberRow>(
    `SELECT r.relationship_id AS relationship_ref,r.patient_ref,r.actor_ref,r.organization_ref,
      r.relationship_type,r.status AS membership_status,r.verification_method,
      r.effective_date,r.expiry_date,r.permitted_actions,
      COALESCE(p.projected_at,r.updated_at) AS projected_at,r.created_at,r.updated_at
      FROM nelyo_relationship.relationship r
      LEFT JOIN nelyo_care_circle.care_circle_member p ON p.relationship_ref=r.relationship_id
        AND p.patient_ref=r.patient_ref AND p.actor_ref=r.actor_ref AND p.organization_ref=r.organization_ref
      WHERE r.organization_ref=$2
        AND (($4='patient' AND r.patient_ref=$1) OR ($4='actor' AND r.actor_ref=$1))
        AND r.status='active' AND r.revoked_at IS NULL AND r.effective_date <= $3
        AND (r.expiry_date IS NULL OR r.expiry_date > $3)
      ORDER BY r.relationship_type,r.patient_ref,r.relationship_id`,
    [input.subjectRef, input.organizationRef, input.evaluatedAt, input.scope]
  );
  return result.rows.map(mapMember);
}

// ---------- Rebuild (batch reconcile from the authoritative source) ----------

/**
 * Rebuild the Care Circle projection from the authoritative relationship table —
 * the BATCH analog of the per-event consumer's `loadRelationship`. Because the
 * projection mirrors current state (it is not an event-sourced fold), rebuilding
 * from the source produces state identical to incremental projection.
 *
 * Non-destructive reconcile (safe to run any time, incl. to correct a stale or
 * dead-lettered projection): upsert every relationship's membership, then drop
 * any membership whose relationship no longer exists. This is the recovery path
 * that bounds projection staleness to "never hours" when a consumer falls behind
 * or dead-letters — invoked by an operator/scheduled job, never on the read path.
 */
export async function rebuildCareCircleProjection(
  client: ClientBase | Pool
): Promise<{ upserted: number; deleted: number }> {
  const upserted = await client.query(
    `INSERT INTO nelyo_care_circle.care_circle_member
       (relationship_ref, patient_ref, actor_ref, organization_ref, relationship_type,
        membership_status, verification_method, effective_date, expiry_date, permitted_actions,
        last_event_id, projected_at, created_at, updated_at)
     SELECT relationship_id, patient_ref, actor_ref, organization_ref, relationship_type,
            status, verification_method, effective_date, expiry_date, permitted_actions,
            NULL, NOW(), NOW(), NOW()
       FROM nelyo_relationship.relationship
     ON CONFLICT (relationship_ref) DO UPDATE SET
        patient_ref = EXCLUDED.patient_ref,
        actor_ref = EXCLUDED.actor_ref,
        organization_ref = EXCLUDED.organization_ref,
        relationship_type = EXCLUDED.relationship_type,
        membership_status = EXCLUDED.membership_status,
        verification_method = EXCLUDED.verification_method,
        effective_date = EXCLUDED.effective_date,
        expiry_date = EXCLUDED.expiry_date,
        permitted_actions = EXCLUDED.permitted_actions,
        projected_at = EXCLUDED.projected_at,
        updated_at = EXCLUDED.projected_at`
  );
  const deleted = await client.query(
    `DELETE FROM nelyo_care_circle.care_circle_member
      WHERE relationship_ref NOT IN (SELECT relationship_id FROM nelyo_relationship.relationship)`
  );
  return { upserted: upserted.rowCount ?? 0, deleted: deleted.rowCount ?? 0 };
}

// ---------- Projection consumer (dispatcher subscriber) ----------

const RELATIONSHIP_EVENT_TYPES = new Set([
  "RelationshipEstablished",
  "RelationshipVerified",
  "RelationshipRevoked"
]);

/**
 * The dispatcher's Care Circle subscriber (M6.1). On each Relationship* event it
 * loads the authoritative relationship (by aggregateId = relationshipId) and
 * upserts the membership to reflect current state, or deletes it if the
 * relationship is gone. Idempotent by construction (projects current state);
 * no-ops on every other event type.
 */
export function createCareCircleProjectionConsumer(
  pool: Pool
): DomainEventConsumer<Record<string, unknown>> {
  return {
    name: "care-circle-projection",
    consume: async (event: OutboxEventRecord<Record<string, unknown>>) => {
      if (!RELATIONSHIP_EVENT_TYPES.has(event.eventType)) {
        return;
      }
      const client = await pool.connect();
      try {
        const relationship = await loadRelationship(client, event.aggregateId);
        if (!relationship) {
          await deleteCareCircleMember(client, event.aggregateId);
          return;
        }
        await upsertCareCircleMember(client, {
          relationshipRef: relationship.relationshipId,
          patientRef: relationship.patientRef,
          actorRef: relationship.actorRef,
          organizationRef: relationship.organizationRef,
          relationshipType: relationship.relationshipType,
          membershipStatus: relationship.status,
          verificationMethod: relationship.verificationMethod,
          effectiveDate: relationship.effectiveDate,
          expiryDate: relationship.expiryDate,
          permittedActions: relationship.permittedActions,
          lastEventId: event.eventId,
          projectedAt: new Date().toISOString()
        });
      } finally {
        client.release();
      }
    }
  };
}
