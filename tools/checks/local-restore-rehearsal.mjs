import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const databaseName = /^nelyohealth_synthetic_[a-z0-9_]{1,30}$/;
export function validateRehearsal(env, target) {
  const source = env.NELYO_LOCAL_POSTGRES_DB;
  const port = Number(env.NELYO_LOCAL_POSTGRES_PORT);
  if (
    env.NELYO_DEPLOYMENT_ENV !== "local" ||
    env.RENDER ||
    env.NELYO_LOCAL_POSTGRES_HOST !== "127.0.0.1" ||
    env.NELYO_LOCAL_POSTGRES_SSL !== "false" ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    !databaseName.test(source ?? "") ||
    !databaseName.test(target ?? "") ||
    source === target ||
    !/^[a-z_][a-z0-9_]{0,30}$/.test(env.NELYO_LOCAL_POSTGRES_USER ?? "")
  )
    throw Error("Distinct disposable loopback synthetic databases required");
  return { source, target, port, user: env.NELYO_LOCAL_POSTGRES_USER };
}
export function rehearse(env, target) {
  const c = validateRehearsal(env, target);
  const bin = env.NELYO_LOCAL_POSTGRES_BIN;
  if (!bin) throw Error("Explicit PostgreSQL binary directory required");
  const clientEnv = {
    PATH: env.PATH,
    LD_LIBRARY_PATH: env.LD_LIBRARY_PATH,
    LANG: "C",
    PGSSLMODE: "disable",
    PGPASSWORD: env.NELYO_LOCAL_POSTGRES_PASSWORD ?? ""
  };
  const conn = ["-h", "127.0.0.1", "-p", String(c.port), "-U", c.user];
  const run = (name, args) =>
    execFileSync(join(bin, name), [...conn, ...args], {
      env: clientEnv,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024
    });
  const query = (db, sql) =>
    run("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", "-d", db, "-c", sql]).trim();
  // Explicit marker records are required; never run this against an operational DB.
  const fingerprint = (db) => ({
    migrations: query(
      db,
      "SELECT count(*) || ':' || md5(string_agg(migration_id || ':' || checksum, ',' ORDER BY migration_id)) FROM nelyo_meta.schema_migrations"
    ),
    fixture: query(
      db,
      "SELECT count(*) || ':' || md5(string_agg(id::text || ':' || label, ',' ORDER BY id)) FROM nelyo_recovery_fixture.marker"
    ),
    tableCount: query(
      db,
      "SELECT count(*) FROM information_schema.tables WHERE table_schema LIKE 'nelyo_%' AND table_type='BASE TABLE'"
    )
  });
  const before = fingerprint(c.source);
  if (
    !/^([1-9][0-9]*):[a-f0-9]{32}$/.test(before.migrations) ||
    !/^3:[a-f0-9]{32}$/.test(before.fixture)
  )
    throw Error("Synthetic fixture or migration proof absent");
  const dir = mkdtempSync(join(tmpdir(), "nelyo-restore-"));
  try {
    const archive = join(dir, "recovery.dump");
    run("pg_dump", [
      "--format=custom",
      "--no-owner",
      "--no-privileges",
      "--file",
      archive,
      c.source
    ]);
    // createdb refuses any pre-existing target. Never drop, overwrite or clean an existing DB.
    run("createdb", ["--template=template0", c.target]);
    run("pg_restore", [
      "--exit-on-error",
      "--no-owner",
      "--no-privileges",
      "--dbname",
      c.target,
      archive
    ]);
    const after = fingerprint(c.target);
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw Error("Restore failed reconciliation");
    return {
      status: "passed",
      migrationCount: Number(before.migrations.split(":")[0]),
      fixtureCount: 3,
      tableCount: Number(before.tableCount)
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  console.log(JSON.stringify(rehearse(process.env, process.argv[2])));
