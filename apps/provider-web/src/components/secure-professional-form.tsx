"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import styles from "./secure-professional-form.module.css";
export function SecureProfessionalForm({
  children,
  onSubmit,
  busy,
  className
}: {
  children: ReactNode;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  busy: boolean;
  className?: string;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <form
      method="post"
      className={[className, styles.form].filter(Boolean).join(" ")}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) onSubmit(e);
      }}
    >
      <fieldset disabled={!ready || busy} className={styles.fields}>
        {children}
      </fieldset>
      {!ready && <p role="status">Preparing secure sign-in…</p>}
      <noscript>JavaScript is required to submit credentials securely.</noscript>
    </form>
  );
}
