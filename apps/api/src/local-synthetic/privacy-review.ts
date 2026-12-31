/** Internal fictional privacy-request review, not a legal decision or data-rights fulfilment. */
type State =
  | "submitted"
  | "identity-verified-fixture"
  | "blocked-hold"
  | "ready-for-controlled-review";
type History = {
  key: string;
  actor: string;
  action: string;
  version: number;
  binding: string;
  state: State;
};
export type PrivacyCase = {
  id: string;
  tenant: string;
  subject: string;
  requester: string;
  kind: "access" | "correction" | "restriction" | "erase";
  state: State;
  version: number;
  legalHold: boolean;
  identityReviewer: string | null;
  reviewedBy: string | null;
  history: History[];
};
export type Reviewer = {
  actor: string;
  tenant: string;
  subject: string;
  role: "identity-reviewer" | "privacy-reviewer";
  active: boolean;
};
type Command = {
  action: string;
  expectedVersion: number;
  idempotencyKey: string;
  evidenceRef?: string;
};
const boundary = {
  mayErase: false,
  mayExport: false,
  mayDisclose: false,
  mayAlterClinicalHistory: false
} as const;
type Result = (
  | { status: "applied" | "replay"; case: PrivacyCase }
  | { status: "denied" | "conflict"; case?: never }
) &
  typeof boundary;
export function advancePrivacyCase(c: PrivacyCase, a: Reviewer, x: Command): Result {
  const deny = { status: "denied", ...boundary } as const,
    conflict = { status: "conflict", ...boundary } as const;
  if (
    !a.active ||
    a.tenant !== c.tenant ||
    a.subject !== c.subject ||
    a.actor === c.requester ||
    !a.actor
  )
    return deny;
  if (
    !Number.isSafeInteger(x.expectedVersion) ||
    x.expectedVersion < 1 ||
    !x.idempotencyKey ||
    x.idempotencyKey.length > 128
  )
    return conflict;
  const binding = JSON.stringify([x.action, x.expectedVersion, x.evidenceRef ?? null]);
  const previous = c.history.find((h) => h.key === x.idempotencyKey);
  if (previous)
    return previous.actor === a.actor && previous.binding === binding
      ? { status: "replay", case: c, ...boundary }
      : conflict;
  if (x.expectedVersion !== c.version) return conflict;
  let patch: Partial<PrivacyCase> | undefined;
  if (
    c.state === "submitted" &&
    x.action === "verify-identity" &&
    a.role === "identity-reviewer" &&
    x.evidenceRef
  )
    patch = { state: "identity-verified-fixture", identityReviewer: a.actor };
  if (
    c.state === "identity-verified-fixture" &&
    x.action === "review" &&
    a.role === "privacy-reviewer" &&
    a.actor !== c.identityReviewer
  )
    patch = {
      state: c.kind === "erase" && c.legalHold ? "blocked-hold" : "ready-for-controlled-review",
      reviewedBy: a.actor
    };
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
        {
          key: x.idempotencyKey,
          actor: a.actor,
          action: x.action,
          version,
          binding,
          state: patch.state!
        }
      ]
    },
    ...boundary
  };
}
