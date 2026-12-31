/** Fictional benefit limit ledger, not employee medical data, cash or coverage authorization. */
export type Plan = {
  id: string;
  tenant: string;
  budgetMinor: number;
  memberCapMinor: number;
  active: boolean;
};
export type Member = {
  id: string;
  planId: string;
  active: boolean;
  participationApproved: boolean;
};
export type Allocation = {
  memberId: string;
  planId: string;
  serviceRef: string;
  amountMinor: number;
  key: string;
  state: "reserved" | "released";
};
const boundary = { fundingSecured: false, clinicalAccess: false, livePayment: false } as const;
const minor = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 1000000000;
export type AllocationResult =
  | ({ status: "reserved" | "replay"; allocation: Allocation } & typeof boundary)
  | ({ status: "denied" | "conflict"; allocation?: never } & typeof boundary);
export function reserveBenefit(
  plan: Plan,
  member: Member,
  allocations: Allocation[],
  serviceRef: string,
  amountMinor: number,
  key: string
): AllocationResult {
  if (
    !plan.active ||
    !member.active ||
    !member.participationApproved ||
    member.planId !== plan.id ||
    !minor(plan.budgetMinor) ||
    !minor(plan.memberCapMinor) ||
    !minor(amountMinor) ||
    !serviceRef ||
    !key
  )
    return { status: "denied", ...boundary };
  const found = allocations.find((a) => a.planId === plan.id && a.key === key);
  if (found)
    return found.memberId === member.id &&
      found.serviceRef === serviceRef &&
      found.amountMinor === amountMinor &&
      found.state === "reserved"
      ? { status: "replay", allocation: found, ...boundary }
      : { status: "conflict", ...boundary };
  if (allocations.some((a) => a.planId === plan.id && a.serviceRef === serviceRef))
    return { status: "conflict", ...boundary };
  const current = allocations.filter((a) => a.planId === plan.id && a.state === "reserved");
  const total = current.reduce((s, a) => s + a.amountMinor, 0),
    memberTotal = current
      .filter((a) => a.memberId === member.id)
      .reduce((s, a) => s + a.amountMinor, 0);
  if (aggregateBenefits(plan, allocations).reviewRequired) return { status: "denied", ...boundary };
  if (
    !Number.isSafeInteger(total + amountMinor) ||
    total + amountMinor > plan.budgetMinor ||
    memberTotal + amountMinor > plan.memberCapMinor
  )
    return { status: "denied", ...boundary };
  return {
    status: "reserved",
    allocation: {
      memberId: member.id,
      planId: plan.id,
      serviceRef,
      amountMinor,
      key,
      state: "reserved"
    },
    ...boundary
  };
}
export function releaseBenefit(a: Allocation): Allocation {
  return { ...a, state: "released" };
}
export function aggregateBenefits(plan: Plan, allocations: Allocation[]) {
  const reserved = allocations.filter((a) => a.planId === plan.id && a.state === "reserved"),
    allocatedMinor = reserved.reduce((s, a) => s + a.amountMinor, 0);
  return {
    budgetMinor: plan.budgetMinor,
    allocatedMinor,
    remainingMinor: Math.max(0, plan.budgetMinor - allocatedMinor),
    reservedCount: reserved.length,
    reviewRequired:
      !Number.isSafeInteger(allocatedMinor) ||
      allocatedMinor > plan.budgetMinor ||
      [...new Set(reserved.map((a) => a.memberId))].some(
        (member) =>
          reserved.filter((a) => a.memberId === member).reduce((s, a) => s + a.amountMinor, 0) >
          plan.memberCapMinor
      ),
    fundingSecured: false,
    livePayment: false
  };
}
