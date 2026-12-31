import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  createDomainEventEnvelope,
  insertMessage,
  insertMessageThread,
  loadMessage,
  loadMessageThread,
  markMessageRead as markMessageReadRow,
  runTransactionalCommand,
  setMessageThreadStatus,
  touchMessageThread,
  type AuditSink,
  type CommandActor,
  type CommandAuditOutcome,
  type PersistedMessageThread
} from "@nelyohealth/database";
import {
  composeResourceAccessDecision,
  type ResolvedAuthorizationInputs,
  type ResourceAccessRequest
} from "./resource-authorization.js";
import {
  decideCapabilityWorkspaceAndAudit,
  recordCommandRejectionAudit,
  resolveDecideAndAuditAccess,
  type CapabilityWriteAccessContext
} from "./access-audit.js";
import type { AuthorizationPolicyDecisionDraft } from "./authorization-policy.js";

/**
 * Messaging service (roadmap M5.7 — Messages).
 *
 * The authoritative secure-messaging resource: threads between a patient and
 * their care circle. Lifecycle commands (start-thread, post, mark-read, close)
 * run as transactional commands: the state change, the canonical Message* event,
 * and the audit intent commit together or not at all (M3 pattern).
 *
 * Access uses the `message` Policy Decision Point resource. Sending is a
 * non-encounter WRITE — the `send` action deliberately does NOT trigger the ABAC
 * encounter constraint, because patients message providers between visits — and
 * is decided BEFORE any write against consent + ReBAC + break-glass. Reads decide
 * BEFORE loading. Each dimension is read live, so a consent withdrawal /
 * relationship revocation / break-glass expiry propagates to the very next
 * decision.
 *
 * PHI discipline: the thread subject and message bodies live only in the
 * access-controlled record; events and audit details carry references and
 * non-clinical metadata (sender role, operational status) only.
 */

const MESSAGE_RESOURCE = "message";
// Exact-visit conversations have a narrower authorization epoch than generic
// organization messaging; the clinical-release service alone mediates them.
async function isVisitScopedThread(pool: Pool, threadId: string): Promise<boolean> {
  return (
    (
      await pool.query(
        "SELECT 1 FROM nelyo_consultation.synthetic_visit_message_thread WHERE thread_ref=$1",
        [threadId]
      )
    ).rowCount === 1
  );
}

export type MessageAccessContext = Omit<
  ResourceAccessRequest,
  "requestedResource" | "requestedAction"
>;

export interface MessageSafeContext {
  requestId: string;
  correlationId: string;
  idempotencyKey: string;
  operationTag: string;
}

export interface MessagingServiceDeps {
  pool: Pool;
  transaction: PgTransactionAdapter;
  outbox: PgOutboxStore<Record<string, unknown>>;
  auditSink: AuditSink<PoolClient>;
  externalCallPolicy: ExternalCallPolicy;
}

export function createPgMessagingServiceDeps(pool: Pool): MessagingServiceDeps {
  return {
    pool,
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
}

// ---------- Start thread (decide-before-write) ----------

export interface StartMessageThreadInput {
  /** May reveal a condition; access-controlled; never in events. */
  subject?: string;
  /** First message body; access-controlled; never in events. */
  body: string;
  access: MessageAccessContext;
  actor: CommandActor;
  safeContext: MessageSafeContext;
  now?: () => Date;
}

export type StartMessageThreadOutcome =
  | { status: "started"; threadId: string; messageId: string }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft };

/**
 * Start a message thread with an opening message. Authorization is decided BEFORE
 * any write (send action — no encounter required). Emits MessageThreadStarted.
 */
export async function startMessageThread(
  deps: MessagingServiceDeps,
  input: StartMessageThreadInput
): Promise<StartMessageThreadOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();

  const decision = await resolveDecideAndAuditAccess(deps.pool, {
    ...input.access,
    requestedResource: MESSAGE_RESOURCE,
    requestedAction: "send"
  });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }

  const threadId = randomUUID();
  const messageId = randomUUID();
  const senderRole = String(input.access.actorRole);

  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "messaging.thread.start",
      aggregateId: threadId,
      action: "start-thread",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (ctx) => {
      await insertMessageThread(ctx.client, {
        threadId,
        patientRef: input.access.patientId,
        organizationRef: input.access.organizationId,
        subject: input.subject,
        startedByRef: input.access.actorId,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      await insertMessage(ctx.client, {
        messageId,
        threadRef: threadId,
        senderRef: input.access.actorId,
        senderRole,
        body: input.body,
        sentAt: nowIso,
        createdAt: nowIso
      });
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "MessageThreadStarted",
          aggregateId: threadId,
          safeContext: input.safeContext,
          payload: {
            threadRef: threadId,
            messageRef: messageId,
            patientRef: input.access.patientId,
            organizationRef: input.access.organizationId,
            startedByRef: input.access.actorId,
            senderRole
          }
        })
      );
      return {
        result: { status: "started" as const, threadId, messageId },
        audit: {
          outcome: "committed",
          safeDetails: {
            threadRef: threadId,
            messageRef: messageId,
            patientRef: input.access.patientId,
            organizationRef: input.access.organizationId,
            senderRole
          }
        }
      };
    }
  });

  return result;
}

// ---------- Post message (decide-before-write) ----------

export interface PostMessageInput {
  threadId: string;
  /** Access-controlled; never travels in events or audit detail. */
  body: string;
  access: MessageAccessContext;
  actor: CommandActor;
  safeContext: MessageSafeContext;
  now?: () => Date;
}

export type PostMessageOutcome =
  | { status: "posted"; messageId: string }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft }
  | { status: "not-found" }
  | { status: "thread-closed" };

/**
 * Post a message to an existing open thread. Decided BEFORE any write (send
 * action — no encounter required). Emits MessagePosted.
 */
export async function postMessage(
  deps: MessagingServiceDeps,
  input: PostMessageInput
): Promise<PostMessageOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();

  const decision = await resolveDecideAndAuditAccess(deps.pool, {
    ...input.access,
    requestedResource: MESSAGE_RESOURCE,
    requestedAction: "send"
  });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }

  if (await isVisitScopedThread(deps.pool, input.threadId)) return { status: "not-found" };
  const thread = await withClient(deps.pool, (client) => loadMessageThread(client, input.threadId));
  if (
    !thread ||
    thread.patientRef !== input.access.patientId ||
    thread.organizationRef !== input.access.organizationId
  ) {
    return { status: "not-found" };
  }
  if (thread.status !== "open") {
    return { status: "thread-closed" };
  }
  const messageId = randomUUID();
  const senderRole = String(input.access.actorRole);

  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "messaging.message.post",
      aggregateId: input.threadId,
      action: "post-message",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (ctx) => {
      await insertMessage(ctx.client, {
        messageId,
        threadRef: input.threadId,
        senderRef: input.access.actorId,
        senderRole,
        body: input.body,
        sentAt: nowIso,
        createdAt: nowIso
      });
      await touchMessageThread(ctx.client, {
        threadId: input.threadId,
        organizationRef: thread.organizationRef,
        updatedAt: nowIso
      });
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "MessagePosted",
          aggregateId: input.threadId,
          safeContext: input.safeContext,
          payload: {
            threadRef: input.threadId,
            patientRef: thread.patientRef,
            messageRef: messageId,
            senderRef: input.access.actorId,
            senderRole
          }
        })
      );
      return {
        result: { status: "posted" as const, messageId },
        audit: {
          outcome: "committed",
          safeDetails: {
            threadRef: input.threadId,
            patientRef: thread.patientRef,
            messageRef: messageId,
            senderRef: input.access.actorId,
            senderRole
          }
        }
      };
    }
  });

  return result;
}

// ---------- Mark read ----------

export interface MarkMessageReadInput {
  messageId: string;
  readByRef: string;
  actor: CommandActor;
  safeContext: MessageSafeContext;
  now?: () => Date;
}

export type MarkMessageReadOutcome =
  | { status: "read"; messageId: string }
  | { status: "not-found" }
  | { status: "already-read" };

/** Mark a message read (a read receipt). Emits MessageRead. */
export async function markMessageAsRead(
  deps: MessagingServiceDeps,
  input: MarkMessageReadInput
): Promise<MarkMessageReadOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();
  // SELF-SCOPED (ADR-0012): the reader must be a principal of the message's thread.
  // NON-ENUMERATING: a non-participant AND a nonexistent message id both get an
  // identical not-found (existence not disclosed); both are audited.
  const rejectNonRecipient = () =>
    recordCommandRejectionAudit(deps.pool, {
      actor: input.actor,
      safeContext: input.safeContext,
      aggregateId: input.messageId,
      resource: "message",
      action: "mark-read",
      outcome: "denied-not-recipient",
      reasonCode: "not-recipient-or-not-found"
    });

  const message = await withClient(deps.pool, (client) => loadMessage(client, input.messageId));
  if (!message) {
    await rejectNonRecipient();
    return { status: "not-found" };
  }
  if (await isVisitScopedThread(deps.pool, message.threadRef)) {
    await rejectNonRecipient();
    return { status: "not-found" };
  }
  const thread = await withClient(deps.pool, (client) =>
    loadMessageThread(client, message.threadRef)
  );
  const isPrincipal =
    !!thread && (input.readByRef === thread.patientRef || input.readByRef === thread.startedByRef);
  if (!isPrincipal) {
    await rejectNonRecipient();
    return { status: "not-found" };
  }

  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "messaging.message.mark-read",
      aggregateId: input.messageId,
      action: "mark-read",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (ctx): Promise<{ result: MarkMessageReadOutcome; audit: CommandAuditOutcome }> => {
      const marked = await markMessageReadRow(ctx.client, {
        messageId: input.messageId,
        readByRef: input.readByRef,
        readAt: nowIso
      });
      if (!marked) {
        return {
          result: { status: "already-read" as const },
          audit: { outcome: "noop", safeDetails: { messageRef: input.messageId } }
        };
      }
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "MessageRead",
          aggregateId: input.messageId,
          safeContext: input.safeContext,
          payload: {
            threadRef: message.threadRef,
            messageRef: input.messageId,
            readByRef: input.readByRef
          }
        })
      );
      return {
        result: { status: "read" as const, messageId: input.messageId },
        audit: {
          outcome: "committed",
          safeDetails: { messageRef: input.messageId, readByRef: input.readByRef }
        }
      };
    }
  });

  return result;
}

// ---------- Close thread ----------

export interface CloseMessageThreadInput {
  threadId: string;
  access: CapabilityWriteAccessContext;
  actor: CommandActor;
  safeContext: MessageSafeContext;
  now?: () => Date;
}

export type CloseMessageThreadOutcome =
  | { status: "closed"; threadId: string }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft }
  | { status: "not-participant" }
  | { status: "not-found" };

/** Close a message thread. DERIVED-AUTHORITY (ADR-0012) with NO consent chain (a
 * thread is not a consent-bearing artifact): capability + workspace, then an
 * artifact-relationship check (the actor must be a thread principal). Authz FIRST.
 * Emits MessageThreadClosed. */
export async function closeMessageThread(
  deps: MessagingServiceDeps,
  input: CloseMessageThreadInput
): Promise<CloseMessageThreadOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();
  if (await isVisitScopedThread(deps.pool, input.threadId)) return { status: "not-found" };
  const thread = await withClient(deps.pool, (client) => loadMessageThread(client, input.threadId));
  if (!thread) {
    return { status: "not-found" };
  }

  const decision = await decideCapabilityWorkspaceAndAudit(deps.pool, {
    ...input.access,
    subjectRef: thread.patientRef,
    organizationId: thread.organizationRef,
    requestedResource: "message",
    requestedAction: "close-thread"
  });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }
  // Artifact-relationship: only a thread principal may close it. Audited honestly.
  if (input.access.actorId !== thread.patientRef && input.access.actorId !== thread.startedByRef) {
    await recordCommandRejectionAudit(deps.pool, {
      actor: input.actor,
      safeContext: input.safeContext,
      aggregateId: input.threadId,
      resource: "message",
      action: "close-thread",
      outcome: "denied-not-participant",
      reasonCode: "not-thread-participant"
    });
    return { status: "not-participant" };
  }

  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "messaging.thread.close",
      aggregateId: input.threadId,
      action: "close-thread",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (ctx) => {
      await setMessageThreadStatus(ctx.client, {
        threadId: input.threadId,
        organizationRef: thread.organizationRef,
        status: "closed",
        updatedAt: nowIso
      });
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "MessageThreadClosed",
          aggregateId: input.threadId,
          safeContext: input.safeContext,
          payload: {
            threadRef: input.threadId,
            patientRef: thread.patientRef,
            organizationRef: thread.organizationRef
          }
        })
      );
      return {
        result: { status: "closed" as const, threadId: input.threadId },
        audit: { outcome: "committed", safeDetails: { threadRef: input.threadId } }
      };
    }
  });

  return result;
}

// ---------- Read (decide-before-load) ----------

export type ReadMessageThreadOutcome =
  | {
      status: "allowed";
      thread: PersistedMessageThread;
      decision: AuthorizationPolicyDecisionDraft;
    }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft }
  | { status: "not-found"; decision: AuthorizationPolicyDecisionDraft };

/**
 * Read a message thread (with its messages) through the full pipeline. The
 * decision is made BEFORE the thread is loaded, so a denied decision never leaks
 * the subject or any message body. Returned only if it belongs to the authorized
 * patient.
 */
export async function readMessageThread(
  deps: Pick<MessagingServiceDeps, "pool">,
  input: { threadId: string; access: MessageAccessContext }
): Promise<ReadMessageThreadOutcome> {
  const decision = await resolveDecideAndAuditAccess(deps.pool, {
    ...input.access,
    requestedResource: MESSAGE_RESOURCE,
    requestedAction: "read"
  });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }
  if (await isVisitScopedThread(deps.pool, input.threadId))
    return { status: "not-found", decision };
  const thread = await withClient(deps.pool, (client) => loadMessageThread(client, input.threadId));
  if (
    !thread ||
    thread.patientRef !== input.access.patientId ||
    thread.organizationRef !== input.access.organizationId
  ) {
    return { status: "not-found", decision };
  }
  return { status: "allowed", thread, decision };
}

/** Pure composition entry point for unit tests (no database). */
export function decideMessageAccessFrom(
  access: MessageAccessContext,
  requestedAction: string,
  resolved: ResolvedAuthorizationInputs
): AuthorizationPolicyDecisionDraft {
  return composeResourceAccessDecision(
    { ...access, requestedResource: MESSAGE_RESOURCE, requestedAction },
    resolved
  );
}

async function withClient<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
