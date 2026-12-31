import { createHmac, createHash, timingSafeEqual } from "node:crypto";
/** Synthetic transport contract only. No clinical/FHIR payload, real partner or external callback. */
export type PartnerState = "acknowledged-fixture" | "completed-fixture";
export type PartnerEnvelope = {
  version: 1;
  eventId: string;
  partnerId: string;
  tenantId: string;
  resourceRef: string;
  sequence: number;
  issuedAt: string;
  state: PartnerState;
};
type Scope = Pick<PartnerEnvelope, "partnerId" | "tenantId" | "resourceRef">;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const canonical = (event: PartnerEnvelope) =>
  JSON.stringify([
    event.version,
    event.eventId,
    event.partnerId,
    event.tenantId,
    event.resourceRef,
    event.sequence,
    event.issuedAt,
    event.state
  ]);
export function fixtureSignature(event: PartnerEnvelope, key: Buffer) {
  return createHmac("sha256", key).update(canonical(event)).digest("hex");
}
export function fixtureDigest(event: PartnerEnvelope) {
  return createHash("sha256").update(canonical(event)).digest("hex");
}
export function verifyFixtureEnvelope(
  value: unknown,
  signature: unknown,
  key: Buffer,
  scope: Scope,
  asOf: string
): PartnerEnvelope | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !Buffer.isBuffer(key) ||
    key.length < 32 ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return null;
  const row = value as Record<string, unknown>;
  const keys = [
    "version",
    "eventId",
    "partnerId",
    "tenantId",
    "resourceRef",
    "sequence",
    "issuedAt",
    "state"
  ];
  if (
    Object.keys(row).length !== keys.length ||
    Object.keys(row).some((k) => !keys.includes(k)) ||
    row.version !== 1 ||
    ![row.eventId, row.partnerId, row.tenantId, row.resourceRef].every(
      (x) => typeof x === "string" && uuid.test(x)
    ) ||
    row.partnerId !== scope.partnerId ||
    row.tenantId !== scope.tenantId ||
    row.resourceRef !== scope.resourceRef ||
    !Number.isSafeInteger(row.sequence) ||
    Number(row.sequence) < 1 ||
    Number(row.sequence) > 2147483647 ||
    typeof row.issuedAt !== "string" ||
    (row.state !== "acknowledged-fixture" && row.state !== "completed-fixture")
  )
    return null;
  const when = Date.parse(row.issuedAt),
    now = Date.parse(asOf);
  if (
    !Number.isFinite(when) ||
    !Number.isFinite(now) ||
    new Date(when).toISOString() !== row.issuedAt ||
    Math.abs(now - when) > 5 * 60_000
  )
    return null;
  const event = row as unknown as PartnerEnvelope;
  return timingSafeEqual(
    Buffer.from(signature, "hex"),
    Buffer.from(fixtureSignature(event, key), "hex")
  )
    ? event
    : null;
}
export function nextPartnerState(
  current: PartnerState | null,
  sequence: number,
  event: PartnerEnvelope
): PartnerState | null {
  if (event.sequence !== sequence + 1) return null;
  if (current === null && sequence === 0 && event.state === "acknowledged-fixture")
    return event.state;
  if (current === "acknowledged-fixture" && event.state === "completed-fixture") return event.state;
  return null;
}
