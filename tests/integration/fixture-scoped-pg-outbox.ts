import {
  PgOutboxStore,
  createDatabasePool,
  type OutboxEventRecord
} from "../../packages/database/src/index.js";

/**
 * Test-only adapter: exercise PostgreSQL persistence and real dispatch bookkeeping
 * for one test's aggregate without consuming other suites' queued messages.
 * Production selection remains the ordinary global FIFO batch.
 */
export class FixtureScopedPgOutboxStore extends PgOutboxStore<Record<string, unknown>> {
  constructor(
    private readonly fixturePool: ReturnType<typeof createDatabasePool>,
    private readonly aggregateRef: string
  ) {
    super(fixturePool);
  }

  override async listPending(limit: number): Promise<OutboxEventRecord<Record<string, unknown>>[]> {
    const { rows } = await this.fixturePool.query<{ event_id: string }>(
      `SELECT event_id FROM nelyo_foundation.transactional_outbox
       WHERE aggregate_id = $1 AND dispatch_status = 'pending'
       ORDER BY created_at ASC, event_id ASC LIMIT $2`,
      [this.aggregateRef, limit]
    );
    const records = await Promise.all(rows.map((row) => this.readByEventId(row.event_id)));
    return records.filter(
      (record): record is OutboxEventRecord<Record<string, unknown>> =>
        record !== null && record.dispatchStatus === "pending"
    );
  }
}
