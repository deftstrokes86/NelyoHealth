"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LifeBuoy, Mail } from "lucide-react";
import { Button, useContent } from "@nelyohealth/ui-foundation";
import { AuthCard } from "../../src/components/auth/AuthCard";
import { AuthFooter } from "../../src/components/auth/AuthFooter";
import { AuthInput } from "../../src/components/auth/AuthInput";
import { AuthLayout } from "../../src/components/auth/AuthLayout";
import { useAuthReady } from "../../src/components/auth/useAuthReady";
import styles from "../../src/components/auth/auth-experience.module.css";
import { PasswordInput } from "../../src/components/auth/PasswordInput";
import { signInSchema } from "../../src/lib/auth-schemas";

type SubmitState = "idle" | "submitting" | "success";

export default function SignInClient({
  sessionEnded = false,
  recoveryEnabled = false
}: {
  sessionEnded?: boolean;
  recoveryEnabled?: boolean;
}) {
  const router = useRouter();
  const ready = useAuthReady();
  const card = useContent("auth-signin.card.title");
  const fieldEmail = useContent("auth-signin.field.email");
  const fieldPassword = useContent("auth-signin.field.password");
  const fieldAuthenticator = useContent("auth-signin.field.authenticator");
  const forgotPassword = useContent("auth-signin.link.forgot-password");
  const ctaSignIn = useContent("auth-signin.cta.sign-in");
  const ctaSigningIn = useContent("auth-signin.cta.signing-in");
  const footerNoAccount = useContent("auth-signin.footer.no-account");
  const notePrivacy = useContent("auth-signin.note.privacy");
  const noteRecovery = useContent("auth-signin.note.recovery");
  const linkContactSupport = useContent("auth-signin.link.contact-support");
  const errorCredentialsInvalid = useContent("auth-signin.error.credentials-invalid");
  const errorRateLimit = useContent("auth-signin.error.rate-limit-exceeded");
  const errorGeneric = useContent("auth-signin.error.generic");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [patientTotpCode, setPatientTotpCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false),
    [recoveryCode, setRecoveryCode] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [state, setState] = useState<SubmitState>("idle");

  function handleAuthenticatorChange(event: React.ChangeEvent<HTMLInputElement>) {
    setPatientTotpCode(event.target.value.replace(/[^0-9]/g, ""));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    setFormError(null);

    const parsed = signInSchema.safeParse({ email, password });
    if (!parsed.success) {
      const flattened = parsed.error.flatten().fieldErrors;
      setFieldErrors({ email: flattened.email?.[0], password: flattened.password?.[0] });
      return;
    }
    setFieldErrors({});
    setState("submitting");

    try {
      const response = await fetch("/api/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: parsed.data.email,
          password: parsed.data.password,
          patientTotpCode: useRecovery ? undefined : patientTotpCode || undefined,
          patientRecoveryCode: useRecovery ? recoveryCode || undefined : undefined
        })
      });
      const body = await response.json();

      if (!response.ok) {
        const reasonCode = body.error as string;
        if (reasonCode === "rate-limit-exceeded") {
          setFormError(errorRateLimit.title);
        } else if (reasonCode === "credentials-invalid") {
          setFormError(errorCredentialsInvalid.title);
        } else {
          setFormError(errorGeneric.title);
        }
        setState("idle");
        return;
      }

      setState("success");
      router.push(body.redirectPath ?? "/account");
    } catch {
      setFormError(errorGeneric.title);
      setState("idle");
    }
  }

  const isSubmitting = state === "submitting" || state === "success";

  return (
    <AuthLayout
      contextTitle="Your next step in care is here."
      contextDescription="Return to your own care workspace. Family and professional access follows the permissions associated with your account."
      trustPoints={[
        {
          title: "One care identity",
          body: "Follow your own care appointments and updates in one place."
        },
        {
          title: "Access follows your role",
          body: "Your account context determines which views and actions are available."
        },
        {
          title: "Your permissions matter",
          body: "Protected actions are checked against your current access and consent."
        }
      ]}
    >
      <AuthCard title={card.title} subtitle={card.body}>
        {sessionEnded && (
          <div className={styles.intentNote} role="status">
            <strong>Your session ended or your access changed.</strong>
            <p>
              Sign in again to verify your current account permissions. No private information is
              shown until access is confirmed.
            </p>
          </div>
        )}
        <form method="post" action="/api/auth/sign-in" onSubmit={handleSubmit} noValidate>
          <fieldset disabled={!ready} className="flex min-w-0 flex-col gap-5 border-0 p-0 m-0">
            <AuthInput
              label={fieldEmail.title}
              icon={<Mail size={16} strokeWidth={1.9} aria-hidden />}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              error={fieldErrors.email}
            />
            <PasswordInput
              label={fieldPassword.title}
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={fieldErrors.password}
            />
            {useRecovery ? (
              <AuthInput
                label="One-time recovery code"
                type="password"
                autoComplete="one-time-code"
                maxLength={32}
                required
                value={recoveryCode}
                onChange={(e) =>
                  setRecoveryCode(e.target.value.toLowerCase().replace(/[^a-f0-9]/g, ""))
                }
              />
            ) : (
              <AuthInput
                label={fieldAuthenticator.title}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={patientTotpCode}
                onChange={handleAuthenticatorChange}
              />
            )}
            {recoveryEnabled && (
              <button
                type="button"
                className={styles.supportLink}
                onClick={() => {
                  setUseRecovery((v) => !v);
                  setPatientTotpCode("");
                  setRecoveryCode("");
                }}
              >
                {useRecovery ? "Use authenticator code" : "Use a recovery code"}
              </button>
            )}
            <div className="flex justify-end">
              <a href="/forgot-password" className={styles.supportLink}>
                {forgotPassword.title}
              </a>
            </div>

            {formError ? (
              <p role="alert" aria-live="polite" className="text-body-sm font-medium text-red-600">
                {formError}
              </p>
            ) : null}

            <Button
              type="submit"
              disabled={!ready || isSubmitting}
              className="w-full justify-center"
            >
              {!ready
                ? "Preparing secure sign-in…"
                : isSubmitting
                  ? ctaSigningIn.title
                  : ctaSignIn.title}
            </Button>
          </fieldset>
          <noscript>JavaScript is required to submit this form securely.</noscript>
        </form>

        <AuthFooter
          prompt={footerNoAccount.title}
          linkLabel="Create account"
          href="/create-account"
        />

        <div className="mt-6 flex flex-col gap-3 border-t border-border pt-5">
          <p className="text-caption text-muted-foreground">{notePrivacy.title}</p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <a href="/contact" className={styles.supportLink}>
              <LifeBuoy size={14} strokeWidth={1.9} aria-hidden />
              {noteRecovery.title} {linkContactSupport.title}
            </a>
          </div>
        </div>
      </AuthCard>
    </AuthLayout>
  );
}
