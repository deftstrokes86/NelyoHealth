import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const dbName = "nelyohealth_synthetic_render_review";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function reviewEnvironment(source, role) {
  if (source.RENDER !== "true" || source.RENDER_EXTERNAL_HOSTNAME || source.RENDER_EXTERNAL_URL) {
    throw new Error("The review runtime requires a Render private service.");
  }
  if (source.IS_PULL_REQUEST === "true") {
    throw new Error("The review runtime cannot run on an ad hoc pull-request preview.");
  }
  if (
    !/^[0-9a-f]{40}$/.test(source.NELYO_RENDER_CANDIDATE_SHA ?? "") ||
    source.NELYO_RENDER_CANDIDATE_SHA !== source.RENDER_GIT_COMMIT
  ) {
    throw new Error("The serving build must match the approved candidate SHA.");
  }
  const port = source.PORT ?? "10000";
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535) {
    throw new Error("Unexpected Render application port.");
  }
  const env = {
    ...source,
    NODE_ENV: "production",
    HOST: "0.0.0.0",
    PORT: String(Number(port)),
    NELYO_DEPLOYMENT_ENV: "staging",
    NELYO_RENDER_SYNTHETIC_STAGING: "1",
    NELYO_CLINICIAN_MFA_ENABLED: "1"
  };
  for (const key of [
    "NELYO_PATIENT_EMAIL_ORIGIN",
    "NELYO_AUTH_MAIL_ENDPOINT",
    "NELYO_AUTH_MAIL_BEARER",
    "NELYO_SYNTHETIC_AUTH_MAIL_FILE"
  ]) {
    // Nothing sends mail on the first reviewer-only staging version.
    delete env[key];
  }
  if (["api", "migrate", "seed"].includes(role)) {
    const db = new URL(source.NELYO_RENDER_DATABASE_URL ?? "");
    const cache = new URL(source.NELYO_RENDER_KEY_VALUE_URL ?? "");
    if (
      db.protocol !== "postgresql:" ||
      !/^dpg-[a-z0-9-]+$/.test(db.hostname) ||
      db.pathname !== "/" + dbName ||
      !db.username ||
      !db.password ||
      db.search ||
      db.hash
    ) {
      throw new Error("Only the named synthetic Render private database is allowed.");
    }
    if (
      cache.protocol !== "redis:" ||
      !/^red-[a-z0-9-]+$/.test(cache.hostname) ||
      cache.username ||
      cache.password ||
      cache.hash ||
      cache.search ||
      (cache.pathname && cache.pathname !== "/")
    ) {
      throw new Error("The reviewed Render private rate-limiter service is required.");
    }
    Object.assign(env, {
      NELYO_LOCAL_POSTGRES_HOST: db.hostname,
      NELYO_LOCAL_POSTGRES_PORT: db.port || "5432",
      NELYO_LOCAL_POSTGRES_USER: decodeURIComponent(db.username),
      NELYO_LOCAL_POSTGRES_PASSWORD: decodeURIComponent(db.password),
      NELYO_LOCAL_POSTGRES_DB: dbName,
      NELYO_LOCAL_POSTGRES_SSL: "false",
      NELYO_VALKEY_HOST: cache.hostname,
      NELYO_LOCAL_VALKEY_PORT: cache.port || "6379"
    });
    if (role === "migrate") {
      if (source.NELYO_RENDER_MIGRATION_CONFIRM !== dbName)
        throw new Error("Name the synthetic database to approve migration.");
      // Normal db-cli refuses production mode. Scope and destination were independently checked above.
      env.NODE_ENV = "development";
    } else if (role === "seed") {
      if (
        source.NELYO_RENDER_SEED_CONFIRM !== dbName ||
        source.NELYO_RENDER_REVIEW_APPROVED === "1" ||
        !/^[0-9a-f]{64}$/i.test(source.NELYO_CLINICIAN_MFA_KEY ?? "")
      ) {
        throw new Error(
          "Explicit one-time approval and an inactive synthetic review API are required."
        );
      }
      env.NELYO_RENDER_SYNTHETIC_SEED = "1";
    } else if (source.NELYO_RENDER_REVIEW_APPROVED === "0") {
      env.NELYO_RENDER_REVIEW_PARKED = "1";
    } else {
      if (
        source.NELYO_RENDER_REVIEW_APPROVED !== "1" ||
        !uuid.test(source.NELYO_CLINICIAN_MFA_TENANT_ID ?? "") ||
        !/^[0-9a-f]{64}$/i.test(source.NELYO_CLINICIAN_MFA_KEY ?? "")
      ) {
        throw new Error(
          "Reviewer ingress, tenant and MFA must be approved before enabling the API."
        );
      }
      env.NELYO_RENDER_INTERNAL_DATASTORES = "1";
    }
  } else if (role === "patient" || role === "clinician") {
    // Render injects this exact service reference for both portals. Its private
    // DNS label may include a generated hash; never synthesize a public fallback.
    const hostport = source.NELYO_RENDER_API_HOSTPORT;
    const binding = /^nelyo-review-api(?:-[a-z0-9]{1,46})?:10000$/.exec(hostport ?? "");
    if (!binding || binding[0] !== hostport) {
      throw new Error("The portal requires the named Render private API on port 10000.");
    }
    env.NELYO_API_BASE_URL = "http://" + hostport;
    if (role === "clinician") {
      const origin = new URL(source.NELYO_PROVIDER_WEB_ORIGIN ?? "");
      if (origin.protocol !== "https:" || origin.origin !== source.NELYO_PROVIDER_WEB_ORIGIN) {
        throw new Error("Set the exact protected HTTPS clinician origin.");
      }
    }
  } else {
    throw new Error("Unknown review role.");
  }
  return env;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const role = process.argv[2];
    const env = reviewEnvironment(process.env, role);
    const port = env.PORT;
    if (role === "api" && env.NELYO_RENDER_REVIEW_PARKED === "1") {
      const parked = createServer((req, res) => {
        const health = req.method === "GET" && req.url === "/api/health";
        res.writeHead(health ? 200 : 503, {
          "content-type": "application/json",
          "cache-control": "no-store"
        });
        res.end(JSON.stringify({ status: "review-disabled" }));
      });
      parked.listen(Number(port), "0.0.0.0");
    } else {
      const web = role === "patient" ? "patient" : "provider";
      const args =
        role === "api"
          ? ["apps/api/lib/nest/main.js"]
          : role === "migrate"
            ? ["packages/database/scripts/db-cli.mjs", "migrate"]
            : role === "seed"
              ? ["tests/care-portal/seed.mjs"]
              : [
                  `apps/${web}-web/node_modules/next/dist/bin/next`,
                  "start",
                  "-H",
                  "0.0.0.0",
                  "-p",
                  port,
                  `apps/${web}-web`
                ];
      const child = spawn(process.execPath, args, { env, stdio: "inherit" });
      for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => child.kill(signal));
      child.on("exit", (code) => {
        process.exitCode = code ?? 1;
      });
      child.on("error", () => {
        console.error("Render review child did not start.");
        process.exitCode = 1;
      });
    }
  } catch {
    // Wrapped URL parsing/validation errors may contain sensitive connection details.
    console.error(
      "Render review launch refused. Verify the private service and synthetic staging configuration."
    );
    process.exitCode = 1;
  }
}
