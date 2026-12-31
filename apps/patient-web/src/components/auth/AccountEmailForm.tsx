"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useAuthReady } from "./useAuthReady";

type Mode = "activate" | "activation-requests" | "password-resets" | "password-reset-requests";

export function AccountEmailForm({ mode }: { mode: Mode }) {
  const ready = useAuthReady();
  const requestLink = mode.endsWith("requests");
  const activate = mode === "activate" || mode === "activation-requests";
  const [token, setToken] = useState("");
  const [status, setStatus] = useState<
    "idle" | "sending" | "success" | "invalid" | "mismatch" | "unavailable" | "error"
  >("idle");

  useEffect(() => {
    if (requestLink) return;
    const readToken = () => {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
      if (value) {
        setToken(value);
        setStatus("idle");
        window.history.replaceState(null, "", window.location.pathname);
      }
    };
    readToken();
    window.addEventListener("hashchange", readToken);
    return () => window.removeEventListener("hashchange", readToken);
  }, [requestLink]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || status === "sending") return;
    const form = new FormData(event.currentTarget);
    if (!requestLink && form.get("password") !== form.get("confirm")) {
      setStatus("mismatch");
      return;
    }
    setStatus("sending");
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          requestLink ? { email: form.get("email") } : { token, password: form.get("password") }
        )
      });
      setStatus(
        res.ok
          ? "success"
          : res.status === 422
            ? "invalid"
            : res.status === 503 && requestLink
              ? "unavailable"
              : "error"
      );
      if (res.ok) setToken("");
    } catch {
      setStatus("error");
    }
  }

  if (status === "success") {
    return (
      <div role="status">
        <p>
          {requestLink
            ? "If the account is eligible, look for an email with your link."
            : activate
              ? "Email verified. You can now sign in."
              : "Password changed. Sign in with your new password."}
        </p>
        <a className="underline" href="/sign-in">
          Go to sign in
        </a>
      </div>
    );
  }

  if (!ready && !requestLink) return <p role="status">Preparing secure account verification…</p>;
  if (!requestLink && !token)
    return (
      <p>
        Open the link from your email, or{" "}
        <a className="underline" href={activate ? "/verify-email?request=1" : "/forgot-password"}>
          request a new link
        </a>
        .
      </p>
    );

  return (
    <form method="post" action={`/api/auth/${mode}`} onSubmit={submit}>
      <fieldset disabled={!ready} className="flex min-w-0 flex-col gap-4 border-0 p-0 m-0">
        {requestLink ? (
          <label>
            Email address
            <input
              className="block w-full rounded border p-2"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
            />
          </label>
        ) : (
          <>
            <label>
              {activate ? "Choose a password" : "New password"}
              <input
                className="block w-full rounded border p-2"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={128}
              />
            </label>
            <label>
              Confirm password
              <input
                className="block w-full rounded border p-2"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={128}
              />
            </label>
            <p>Use at least 12 characters.</p>
          </>
        )}
        {status === "mismatch" && <p role="alert">The passwords don’t match.</p>}
        {status === "invalid" && (
          <p role="alert">
            This link is invalid or expired.{" "}
            <a
              className="underline"
              href={activate ? "/verify-email?request=1" : "/forgot-password"}
            >
              Request a new link
            </a>
            .
          </p>
        )}
        {status === "unavailable" && (
          <p role="alert">Account email is temporarily unavailable. Please try again later.</p>
        )}
        {status === "error" && (
          <p role="alert">We couldn’t process the request. Try again shortly.</p>
        )}
        <button
          className="nh-button nh-button--primary"
          disabled={!ready || status === "sending"}
          type="submit"
        >
          {!ready
            ? "Preparing secure form…"
            : status === "sending"
              ? "Please wait…"
              : requestLink
                ? "Send email link"
                : activate
                  ? "Verify and activate"
                  : "Set new password"}
        </button>
      </fieldset>
      <noscript>JavaScript is required to submit this form securely.</noscript>
    </form>
  );
}
