"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, Building2, HeartPulse, ShieldCheck, RefreshCw } from "lucide-react";
import Link from "next/link";
import styles from "./workspace-chooser.module.css";

type Option = {
  tenantRef: string | null;
  label: string;
  roles: string[];
  current: boolean;
  available: boolean;
  reason: string | null;
};
export function WorkspaceChooser({
  organizationOverviewEnabled = false
}: {
  organizationOverviewEnabled?: boolean;
}) {
  const [options, setOptions] = useState<Option[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setOptions(null);
    fetch("/api/workspaces", { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error("Unavailable");
        const data = await r.json();
        if (!Array.isArray(data.options)) throw Error("Unavailable");
        setOptions(data.options);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("We couldn’t load your workspaces. Please try again.");
      });
    return () => controller.abort();
  }, [attempt]);
  async function choose(option: Option) {
    if (pending || !option.available || option.current) return;
    setPending(true);
    setError("");
    try {
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetTenantId: option.tenantRef,
          idempotencyKey: crypto.randomUUID()
        })
      });
      if (!res.ok) throw Error("Unavailable");
      const data = await res.json();
      if (data.status !== "switched" && data.status !== "unchanged") throw Error("Unavailable");
      window.location.assign(
        option.tenantRef !== null && organizationOverviewEnabled
          ? "/account/organization"
          : "/account"
      );
    } catch {
      setError(
        "We couldn’t confirm the change. Return to your account to check your current workspace before trying again."
      );
      setPending(false);
    }
  }
  return (
    <section className={styles.page}>
      <Link href="/account" className={styles.back}>
        ← Your account
      </Link>
      <div className={styles.intro}>
        <span className={styles.eyebrow}>ACCOUNT & ACCESS</span>
        <h1>One account. Your workspaces.</h1>
        <p>
          Choose the context you want to work in. Access and permissions are always checked for that
          workspace.
        </p>
      </div>
      <aside className={styles.security}>
        <ShieldCheck aria-hidden size={24} />
        <div>
          <strong>Your access stays separate</strong>
          <p>Switching replaces your current session. It never grants new permissions.</p>
        </div>
      </aside>
      {error && (
        <div className={styles.feedback} role="alert">
          {error} <Link href="/account">Check my account</Link>
        </div>
      )}
      {!options && !error && <p role="status">Loading your authorized workspaces…</p>}
      {!options && error && (
        <button type="button" className={styles.button} onClick={() => setAttempt((x) => x + 1)}>
          <RefreshCw size={20} aria-hidden /> Retry
        </button>
      )}
      {options?.length === 0 && (
        <p role="status">No eligible workspaces are available for this account.</p>
      )}
      <div className={styles.options} aria-busy={pending}>
        {options?.map((o) => {
          const Icon = o.tenantRef ? Building2 : HeartPulse;
          return (
            <article key={o.tenantRef ?? "personal"} className={styles.option}>
              <div className={styles.icon}>
                <Icon size={28} aria-hidden />
              </div>
              <div className={styles.details}>
                <h2>{o.label}</h2>
                <p>{o.roles.map((r) => r.replaceAll("-", " ")).join(" · ")}</p>
                {!o.available && !o.current && (
                  <p>
                    Additional sign-in verification is required.{" "}
                    <Link href="/account">Account security</Link>
                  </p>
                )}
              </div>
              {o.current ? (
                <span className={styles.current}>Current workspace</span>
              ) : o.available ? (
                <button
                  className={styles.button}
                  type="button"
                  disabled={pending}
                  onClick={() => choose(o)}
                >
                  Open workspace <ArrowUpRight size={20} aria-hidden />
                </button>
              ) : (
                <span className={styles.current}>Verification required</span>
              )}
            </article>
          );
        })}
      </div>
      {pending && <p role="status">Switching securely…</p>}
    </section>
  );
}
