import type { Pool } from "pg";
import { localReviewScope, localUuid } from "./synthetic-identity-rules.js";

export const maxFamilyFundingMinor = 1_000_000_000_000;
const minor = (v: unknown, min = 1): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= maxFamilyFundingMinor;
const uuid = (v: unknown): v is string => typeof v === "string" && localUuid.test(v);

type Base = { idempotencyKey: string };
export type FamilyFundingCommand =
  | (Base & {
      action: "create";
      kind: "family" | "diaspora";
      budgetMinor: number;
      autoApproveUpToMinor: number;
      periodDays: 30 | 365;
    })
  | (Base & { action: "invite"; planId: string; beneficiaryAccountId: string })
  | (Base & { action: "respond"; memberId: string; accept: boolean; fundingOnlyConsent: boolean })
  | (Base & { action: "revoke"; memberId: string })
  | (Base & { action: "close"; planId: string })
  | (Base & { action: "request"; memberId: string; paymentId: string })
  | (Base & { action: "decide"; requestId: string; approve: boolean })
  | (Base & { action: "withdraw"; requestId: string });

export function parseFamilyFundingCommand(value: unknown): FamilyFundingCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const b = value as Record<string, unknown>;
  const only = (...keys: string[]) =>
    Object.keys(b).length === keys.length + 2 &&
    Object.keys(b).every((key) => ["action", "idempotencyKey", ...keys].includes(key));
  if (!uuid(b.idempotencyKey)) return null;
  const base = { idempotencyKey: b.idempotencyKey.toLowerCase() };
  switch (b.action) {
    case "create":
      return only("kind", "budgetMinor", "autoApproveUpToMinor", "periodDays") &&
        (b.kind === "family" || b.kind === "diaspora") &&
        minor(b.budgetMinor) &&
        minor(b.autoApproveUpToMinor, 0) &&
        b.autoApproveUpToMinor <= b.budgetMinor &&
        (b.periodDays === 30 || b.periodDays === 365)
        ? {
            ...base,
            action: b.action,
            kind: b.kind,
            budgetMinor: b.budgetMinor,
            autoApproveUpToMinor: b.autoApproveUpToMinor,
            periodDays: b.periodDays
          }
        : null;
    case "invite":
      return only("planId", "beneficiaryAccountId") &&
        uuid(b.planId) &&
        uuid(b.beneficiaryAccountId)
        ? {
            ...base,
            action: b.action,
            planId: b.planId.toLowerCase(),
            beneficiaryAccountId: b.beneficiaryAccountId.toLowerCase()
          }
        : null;
    case "respond":
      return only("memberId", "accept", "fundingOnlyConsent") &&
        uuid(b.memberId) &&
        typeof b.accept === "boolean" &&
        b.fundingOnlyConsent === b.accept
        ? {
            ...base,
            action: b.action,
            memberId: b.memberId.toLowerCase(),
            accept: b.accept,
            fundingOnlyConsent: b.fundingOnlyConsent
          }
        : null;
    case "revoke":
      return only("memberId") && uuid(b.memberId)
        ? { ...base, action: b.action, memberId: b.memberId.toLowerCase() }
        : null;
    case "close":
      return only("planId") && uuid(b.planId)
        ? { ...base, action: b.action, planId: b.planId.toLowerCase() }
        : null;
    case "request":
      return only("memberId", "paymentId") && uuid(b.memberId) && uuid(b.paymentId)
        ? {
            ...base,
            action: b.action,
            memberId: b.memberId.toLowerCase(),
            paymentId: b.paymentId.toLowerCase()
          }
        : null;
    case "decide":
      return only("requestId", "approve") && uuid(b.requestId) && typeof b.approve === "boolean"
        ? { ...base, action: b.action, requestId: b.requestId.toLowerCase(), approve: b.approve }
        : null;
    case "withdraw":
      return only("requestId") && uuid(b.requestId)
        ? { ...base, action: b.action, requestId: b.requestId.toLowerCase() }
        : null;
    default:
      return null;
  }
}

export function allocationState(
  amount: number,
  reserved: number,
  autoApproveUpTo: number,
  budget: number
) {
  if (
    !minor(amount) ||
    !minor(reserved, 0) ||
    !minor(autoApproveUpTo, 0) ||
    !minor(budget) ||
    autoApproveUpTo > budget ||
    amount > budget - reserved
  )
    return null;
  return amount <= autoApproveUpTo ? "approved-fixture" : "pending-review";
}

export function localFamilyFundingScope(
  env: NodeJS.ProcessEnv,
  db: Pick<Pool["options"], "host" | "database" | "ssl">
) {
  return env.NELYO_LOCAL_FAMILY_FUNDING === "1" ? localReviewScope(env, db) : null;
}
