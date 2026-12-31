/** Synthetic-only workflow model. The supplied authority is a server-side fixture fact,
 * not an API payload, credential check, clinical plan, or production admission. */
export type State =
  | "requested"
  | "scheduling"
  | "assignment-pending"
  | "assigned"
  | "en-route"
  | "checked-in"
  | "in-progress"
  | "completed"
  | "supervisor-review"
  | "closed"
  | "missed"
  | "cancelled"
  | "incident-open";
export type Authority = {
  actor: string;
  tenant: string;
  patient: string;
  role: "coordinator" | "worker" | "supervisor";
  active: boolean;
  consentCurrent: boolean;
  credentialCurrent: boolean;
  scopeApproved: boolean;
};
type History = {
  key: string;
  action: string;
  actor: string;
  version: number;
  state: State;
  binding: string;
};
export type Visit = {
  id: string;
  tenant: string;
  patient: string;
  state: State;
  version: number;
  assignedWorker: string | null;
  history: History[];
};
type Command = {
  action: string;
  expectedVersion: number;
  idempotencyKey: string;
  workerRef?: string;
  workerTenant?: string;
  workerCredentialVerified?: boolean;
};
type Result =
  | { status: "applied" | "replay"; visit: Visit }
  | { status: "denied" | "conflict"; visit?: never };
export function applyFixtureVisitCommand(v: Visit, a: Authority, c: Command): Result {
  if (!a.active || a.tenant !== v.tenant || a.patient !== v.patient || !a.actor)
    return { status: "denied" };
  if (
    !Number.isSafeInteger(c.expectedVersion) ||
    c.expectedVersion < 1 ||
    !c.idempotencyKey ||
    c.idempotencyKey.length > 128
  )
    return { status: "conflict" };
  const binding = JSON.stringify([
    c.action,
    c.expectedVersion,
    c.workerRef ?? null,
    c.workerTenant ?? null,
    c.workerCredentialVerified ?? null
  ]);
  if (a.role === "worker" && v.assignedWorker !== a.actor) return { status: "denied" };
  if (
    c.action !== "incident" &&
    c.action !== "cancel" &&
    (!a.consentCurrent || !a.credentialCurrent || !a.scopeApproved)
  )
    return { status: "denied" };
  const previous = v.history.find((h) => h.key === c.idempotencyKey);
  if (previous)
    return previous.actor === a.actor && previous.binding === binding
      ? { status: "replay", visit: v }
      : { status: "conflict" };
  if (c.expectedVersion !== v.version) return { status: "conflict" };
  if (["closed", "cancelled", "incident-open"].includes(v.state)) return { status: "denied" };
  const isWorker = a.role === "worker";
  const assigned = isWorker && v.assignedWorker === a.actor;
  const office = a.role === "coordinator";
  let state: State | undefined,
    worker = v.assignedWorker;
  // Emergency/incident recognition is an explicit staff report, not autonomous triage.
  if (c.action === "incident" && (office || a.role === "supervisor" || assigned))
    state = "incident-open";
  else if (
    c.action === "cancel" &&
    office &&
    ["requested", "scheduling", "assignment-pending", "assigned", "en-route", "missed"].includes(
      v.state
    )
  )
    state = "cancelled";
  else if (a.consentCurrent && a.credentialCurrent && a.scopeApproved) {
    if (office && v.state === "requested" && c.action === "schedule") state = "scheduling";
    if (office && v.state === "scheduling" && c.action === "request-assignment")
      state = "assignment-pending";
    if (
      office &&
      ["assignment-pending", "missed"].includes(v.state) &&
      c.action === "assign" &&
      c.workerRef &&
      c.workerTenant === v.tenant &&
      c.workerCredentialVerified === true
    ) {
      state = "assigned";
      worker = c.workerRef;
    }
    if (office && ["assigned", "en-route"].includes(v.state) && c.action === "missed")
      state = "missed";
    if (assigned) {
      const workerSteps: Record<string, [State, State]> = {
        "en-route": ["assigned", "en-route"],
        "check-in": ["en-route", "checked-in"],
        start: ["checked-in", "in-progress"],
        complete: ["in-progress", "completed"]
      };
      const step = workerSteps[c.action];
      if (step && step[0] === v.state) state = step[1];
    }
    if (office && v.state === "completed" && c.action === "request-review")
      state = "supervisor-review";
    if (
      a.role === "supervisor" &&
      v.state === "supervisor-review" &&
      a.actor !== v.assignedWorker &&
      c.action === "close"
    )
      state = "closed";
  }
  if (!state) return { status: "denied" };
  const version = v.version + 1;
  return {
    status: "applied",
    visit: {
      ...v,
      state,
      version,
      assignedWorker: worker,
      history: [
        ...v.history,
        { key: c.idempotencyKey, action: c.action, actor: a.actor, version, state, binding }
      ]
    }
  };
}
