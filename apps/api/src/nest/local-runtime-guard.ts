type DatabaseBoundary = { host?: string; database?: string; ssl?: unknown };
const enabled = (value: string | undefined) =>
  ["1", "true", "yes", "on"].includes(value?.trim().toLowerCase() ?? "");
// Future local feature flags are covered automatically; configuration values are not feature toggles.
const featureName = /^NELYO_LOCAL_(?!POSTGRES_)[A-Z0-9_]+$/;
const configurationSuffix =
  /_(TENANT|REVIEWER|KEY|ID|PORT|HOST|PASSWORD|SSL|DB|URL|ENDPOINT|BEARER)$/;
function isLoopbackMailEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
export function evaluateLocalSyntheticActivation(env: NodeJS.ProcessEnv, db: DatabaseBoundary) {
  const enabledFeatures = Object.keys(env)
    .filter((k) => featureName.test(k) && !configurationSuffix.test(k) && enabled(env[k]))
    .sort();
  const reasons: string[] = [];
  if (enabledFeatures.length) {
    if (env.NELYO_DEPLOYMENT_ENV !== "local") reasons.push("non-local-deployment");
    if (![undefined, "127.0.0.1", "::1"].includes(env.HOST)) reasons.push("non-loopback-listener");
    if (env.RENDER) reasons.push("external-host");
    if (db.host !== "127.0.0.1") reasons.push("non-loopback-database");
    if (!/^nelyohealth_synthetic_[a-z0-9_]+$/.test(db.database ?? ""))
      reasons.push("non-synthetic-database");
    if (db.ssl) reasons.push("database-tls-enabled");
    if (enabled(env.NELYO_FEATURE_PAYMENTS_ENABLED)) reasons.push("live-payment-flag");
    if (enabled(env.NELYO_FEATURE_PROVIDER_DISCLOSURE_ENABLED))
      reasons.push("live-disclosure-flag");
    if (env.NELYO_AUTH_MAIL_ENDPOINT && !isLoopbackMailEndpoint(env.NELYO_AUTH_MAIL_ENDPOINT))
      reasons.push("external-mail-endpoint");
  }
  return { safe: reasons.length === 0, enabledFeatures, reasons };
}
export function assertLocalSyntheticActivation(env: NodeJS.ProcessEnv, db: DatabaseBoundary): void {
  const result = evaluateLocalSyntheticActivation(env, db);
  if (!result.safe) throw new Error("local-fixture-runtime-unsafe: " + result.reasons.join(","));
}
