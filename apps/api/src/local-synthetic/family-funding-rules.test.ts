import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  parseFamilyFundingCommand,
  allocationState,
  localFamilyFundingScope
} from "./family-funding-rules.js";

describe("adult financial-only family and diaspora fixture commands", () => {
  it("requires explicit non-clinical acceptance and rejects altered payer/clinical/currency data", () => {
    const idempotencyKey = randomUUID(),
      memberId = randomUUID();
    const accepted = {
      action: "respond",
      idempotencyKey,
      memberId,
      accept: true,
      fundingOnlyConsent: true
    };
    expect(parseFamilyFundingCommand(accepted)).toEqual(accepted);
    for (const command of [
      { ...accepted, fundingOnlyConsent: false },
      { ...accepted, relationshipType: "guardian" },
      { ...accepted, clinicalAccess: true },
      { ...accepted, accept: 1 },
      { ...accepted, memberId: "wrong" },
      { action: "request", idempotencyKey, memberId, paymentId: randomUUID(), amountMinor: 1 },
      {
        action: "create",
        idempotencyKey,
        kind: "family",
        budgetMinor: 100,
        autoApproveUpToMinor: 101,
        periodDays: 30
      },
      {
        action: "create",
        idempotencyKey,
        kind: "diaspora",
        budgetMinor: 100,
        autoApproveUpToMinor: 0,
        periodDays: 365,
        currency: "USD"
      },
      {
        action: "create",
        idempotencyKey,
        kind: "family",
        budgetMinor: 1.5,
        autoApproveUpToMinor: 0,
        periodDays: 30
      }
    ])
      expect(parseFamilyFundingCommand(command)).toBeNull();
    expect(
      parseFamilyFundingCommand({
        action: "respond",
        idempotencyKey,
        memberId,
        accept: false,
        fundingOnlyConsent: false
      })?.action
    ).toBe("respond");
  });
  it("reserves only within budget and requires review above the agreed amount", () => {
    expect(allocationState(100, 0, 100, 100)).toBe("approved-fixture");
    expect(allocationState(101, 0, 100, 1000)).toBe("pending-review");
    expect(allocationState(200, 900, 200, 1000)).toBeNull();
    expect(allocationState(100, 1000, 100, 1000)).toBeNull();
    expect(allocationState(100, 900, 100, 1000)).toBe("approved-fixture");
    expect(allocationState(1.5, 0, 100, 1000)).toBeNull();
  });
  it("is independently guarded from deployed, remote, shared or production environments", () => {
    const env = {
      NODE_ENV: "test" as const,
      NELYO_LOCAL_FAMILY_FUNDING: "1",
      NELYO_DEPLOYMENT_ENV: "local",
      NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
      NELYO_LOCAL_CARE_JOURNEY_TENANT: randomUUID(),
      NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: randomUUID()
    };
    const db = { host: "127.0.0.1", database: "nelyohealth_synthetic_stage5", ssl: false };
    expect(localFamilyFundingScope(env, db)).not.toBeNull();
    expect(localFamilyFundingScope({ ...env, NELYO_LOCAL_FAMILY_FUNDING: "0" }, db)).toBeNull();
    expect(localFamilyFundingScope({ ...env, NELYO_DEPLOYMENT_ENV: "production" }, db)).toBeNull();
    expect(localFamilyFundingScope(env, { ...db, database: "real" })).toBeNull();
    expect(localFamilyFundingScope(env, { ...db, host: "private.db" })).toBeNull();
    expect(localFamilyFundingScope(env, { ...db, ssl: true })).toBeNull();
    expect(localFamilyFundingScope({ ...env, HOST: "0.0.0.0" }, db)).toBeNull();
  });
});
