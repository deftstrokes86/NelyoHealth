/** Internal fictional eligibility/claims model. No insurance coverage, clinical access,
 * provider disclosure, settlement, custody or real payment authorization is inferred. */
export type CoverageActor = {
  actor: string;
  tenant: string;
  payer: string;
  patient: string;
  role: "provider" | "payer-reviewer" | "finance";
  active: boolean;
};
type History = { key: string; actor: string; binding: string; action: string; version: number };
export type CoverageCase = {
  caseId: string;
  tenant: string;
  payer: string;
  patient: string;
  service: string;
  version: number;
  eligibility: "unknown" | "verified-fixture" | "ineligible-fixture";
  eligibilityUntil: string | null;
  priorAuth: "not-requested" | "requested" | "approved-fixture" | "denied";
  claim: "none" | "submitted" | "adjudicated-approved" | "denied" | "remittance-recorded";
  claimAmountMinor: number | null;
  approvedAmountMinor: number | null;
  remittanceRef: string | null;
  requestedBy: string | null;
  claimSubmittedBy: string | null;
  history: History[];
};
type Command = {
  action: string;
  expectedVersion: number;
  idempotencyKey: string;
  validUntil?: string;
  amountMinor?: number;
  completedServiceFixture?: boolean;
  approvedAmountMinor?: number;
  remittanceRef?: string;
};
const noAuthority = { clinicalAccess: false, fundingSecured: false, livePayment: false } as const;
const deny = { status: "denied" as const, ...noAuthority },
  conflict = { status: "conflict" as const, ...noAuthority };
type Result =
  | ((typeof deny | typeof conflict) & { case?: never })
  | ({ status: "applied" | "replay"; case: CoverageCase } & typeof noAuthority);
const money = (amount: number | undefined) =>
  Number.isSafeInteger(amount) && Number(amount) > 0 && Number(amount) <= 100000000;
export function applyCoverageCommand(
  c: CoverageCase,
  a: CoverageActor,
  x: Command,
  asOf: string
): Result {
  if (
    !a.active ||
    a.tenant !== c.tenant ||
    a.payer !== c.payer ||
    a.patient !== c.patient ||
    !a.actor
  )
    return deny;
  const time = Date.parse(asOf);
  if (!Number.isFinite(time)) return deny;
  if (
    !Number.isSafeInteger(x.expectedVersion) ||
    x.expectedVersion < 1 ||
    !x.idempotencyKey ||
    x.idempotencyKey.length > 128
  )
    return conflict;
  const binding = JSON.stringify([
    x.action,
    x.expectedVersion,
    x.validUntil ?? null,
    x.amountMinor ?? null,
    x.completedServiceFixture ?? null,
    x.approvedAmountMinor ?? null,
    x.remittanceRef ?? null
  ]);
  const previous = c.history.find((h) => h.key === x.idempotencyKey);
  if (previous)
    return previous.actor === a.actor && previous.binding === binding
      ? { status: "replay", case: c, ...noAuthority }
      : conflict;
  if (c.version !== x.expectedVersion) return conflict;
  const current =
    c.eligibility === "verified-fixture" &&
    c.eligibilityUntil !== null &&
    Date.parse(c.eligibilityUntil) > time;
  const reviewer = a.role === "payer-reviewer",
    provider = a.role === "provider";
  let patch: Partial<CoverageCase> | undefined;
  if (
    reviewer &&
    c.eligibility === "unknown" &&
    x.action === "verify-eligibility" &&
    x.validUntil &&
    Date.parse(x.validUntil) > time
  )
    patch = { eligibility: "verified-fixture", eligibilityUntil: x.validUntil };
  if (reviewer && c.eligibility === "unknown" && x.action === "deny-eligibility")
    patch = { eligibility: "ineligible-fixture" };
  if (
    current &&
    provider &&
    c.priorAuth === "not-requested" &&
    x.action === "request-authorization"
  )
    patch = { priorAuth: "requested", requestedBy: a.actor };
  if (
    current &&
    reviewer &&
    c.priorAuth === "requested" &&
    c.requestedBy !== a.actor &&
    ["approve-authorization", "deny-authorization"].includes(x.action)
  )
    patch = { priorAuth: x.action === "approve-authorization" ? "approved-fixture" : "denied" };
  if (
    current &&
    provider &&
    c.priorAuth === "approved-fixture" &&
    c.claim === "none" &&
    x.action === "submit-claim" &&
    x.completedServiceFixture === true &&
    money(x.amountMinor)
  )
    patch = { claim: "submitted", claimAmountMinor: x.amountMinor!, claimSubmittedBy: a.actor };
  if (
    reviewer &&
    c.claim === "submitted" &&
    a.actor !== c.requestedBy &&
    a.actor !== c.claimSubmittedBy &&
    x.action === "adjudicate" &&
    money(x.approvedAmountMinor) &&
    x.approvedAmountMinor! <= c.claimAmountMinor!
  )
    patch = { claim: "adjudicated-approved", approvedAmountMinor: x.approvedAmountMinor! };
  if (
    reviewer &&
    c.claim === "submitted" &&
    a.actor !== c.requestedBy &&
    a.actor !== c.claimSubmittedBy &&
    x.action === "deny-claim"
  )
    patch = { claim: "denied" };
  if (
    a.role === "finance" &&
    c.claim === "adjudicated-approved" &&
    x.action === "record-remittance" &&
    money(x.amountMinor) &&
    x.amountMinor === c.approvedAmountMinor &&
    /^SYN-[A-Z0-9-]{1,60}$/.test(x.remittanceRef ?? "")
  )
    patch = { claim: "remittance-recorded", remittanceRef: x.remittanceRef! };
  if (!patch) return deny;
  const version = c.version + 1;
  return {
    status: "applied",
    case: {
      ...c,
      ...patch,
      version,
      history: [
        ...c.history,
        { key: x.idempotencyKey, actor: a.actor, binding, action: x.action, version }
      ]
    },
    ...noAuthority
  };
}
