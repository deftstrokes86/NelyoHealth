"use client";
import { ProfessionalAccountPreferences } from "@nelyohealth/ui-foundation";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, ShieldCheck, MapPin, RefreshCw, ArrowRightLeft } from "lucide-react";
import styles from "./organization-overview.module.css";
type Overview = {
  organizationLabel: string;
  organizationType: string;
  roles: string[];
  facilities: { label: string; status: "active" }[];
};
export function OrganizationOverview({ switchEnabled }: { switchEnabled: boolean }) {
  const [data, setData] = useState<Overview | null>(null),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setData(null);
    setError("");
    fetch("/api/organization-overview", { cache: "no-store", signal: c.signal })
      .then(async (r) => {
        if (!r.ok) {
          if ([401, 403, 404].includes(r.status)) throw Error("access");
          throw Error("unavailable");
        }
        setData(await r.json());
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          setData(null);
          setError(
            e.message === "access"
              ? "This organization workspace is no longer available to your current account. Check your workspace or sign in again."
              : "We couldn’t review your organization access. Please try again."
          );
        }
      });
    return () => c.abort();
  }, [attempt]);
  useEffect(() => {
    const refresh = (e: PageTransitionEvent) => {
      if (e.persisted) setAttempt((a) => a + 1);
    };
    window.addEventListener("pageshow", refresh);
    return () => window.removeEventListener("pageshow", refresh);
  }, []);
  return (
    <section className={styles.page}>
      <Link href="/account" className={styles.back}>
        ← Your account
      </Link>
      <header className={styles.heading}>
        <div>
          <span>ORGANIZATION WORKSPACE</span>
          <h1>{data ? data.organizationLabel : "Organization overview"}</h1>
          <p>
            {data
              ? "Your authorized professional context, separate from your personal care."
              : "Review the role and facilities available to your current membership."}
          </p>
        </div>
        <button className={styles.secondary} type="button" onClick={() => setAttempt((a) => a + 1)}>
          <RefreshCw size={20} aria-hidden /> Refresh access
        </button>
      </header>
      {!data && !error && <p role="status">Checking your organization access…</p>}
      {error && (
        <div className={styles.message} role="alert">
          {error}{" "}
          <Link href={switchEnabled ? "/account/workspaces" : "/account"}>
            Check my account context
          </Link>
        </div>
      )}
      {data && (
        <>
          <ProfessionalAccountPreferences endpoint="/api/local-account-settings" />
          <section className={styles.identity} aria-labelledby="context-title">
            <div className={styles.icon}>
              <Building2 size={36} aria-hidden />
            </div>
            <div>
              <h2 id="context-title">{data.organizationType.replaceAll("-", " ")} workspace</h2>
              <p>
                <ShieldCheck size={20} aria-hidden /> Current organization membership verified
              </p>
            </div>
            <span className={styles.badge}>Your current context</span>
          </section>
          <section className={styles.group} aria-labelledby="roles-title">
            <h2 id="roles-title">Your assigned roles</h2>
            <p>
              These roles are read from your active membership. Choosing a workspace does not grant
              additional access.
            </p>
            <div className={styles.roles}>
              {data.roles.map((r) => (
                <span key={r}>{r.replaceAll("-", " ")}</span>
              ))}
            </div>
          </section>
          <section className={styles.group} aria-labelledby="facility-title">
            <h2 id="facility-title">Facilities in your scope</h2>
            <p>Only active facilities allowed by your current role appear here.</p>
            {!data.facilities.length && (
              <p className={styles.message}>No active facilities are assigned to this role.</p>
            )}
            <div className={styles.facilities}>
              {data.facilities.map((f, i) => (
                <article key={i} className={styles.facility}>
                  <MapPin size={26} aria-hidden />
                  <div>
                    <h3>{f.label}</h3>
                    <p>Active facility</p>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </>
      )}
      {switchEnabled && (
        <Link href="/account/workspaces" className={styles.primary}>
          <ArrowRightLeft size={20} aria-hidden /> Switch workspace
        </Link>
      )}
    </section>
  );
}
