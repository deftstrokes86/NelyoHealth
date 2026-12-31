"use client";

import { useState, type FormEvent } from "react";
import { CircleCheck, Mail, User, HeartHandshake, BriefcaseMedical } from "lucide-react";
import styles from "../../src/components/auth/auth-experience.module.css";
import { Button, Checkbox, Link, useContent } from "@nelyohealth/ui-foundation";
import { AuthCard } from "../../src/components/auth/AuthCard";
import { AuthFooter } from "../../src/components/auth/AuthFooter";
import { AuthInput } from "../../src/components/auth/AuthInput";
import { AuthLayout } from "../../src/components/auth/AuthLayout";
import { useAuthReady } from "../../src/components/auth/useAuthReady";
import { registrationRequestSchema } from "../../src/lib/auth-schemas";

type SubmitState = "idle" | "submitting" | "success";
type Intent = "personal" | "supporter" | "professional";
const intentOptions = {
  personal: {
    label: "For myself",
    description: "Create your own care account and verify your email.",
    icon: User,
    detail:
      "Your personal care account is the starting point. Any identity or service eligibility review remains separate."
  },
  supporter: {
    label: "Support someone else",
    description: "Use your own identity to help a family member.",
    icon: HeartHandshake,
    detail:
      "Create your own account first. Family sponsorship or care access requires separate consent and relationship authorization.",
    href: "/family-health",
    link: "Understand family access"
  },
  professional: {
    label: "Professional or team member",
    description: "Start with one identity; professional access is reviewed.",
    icon: BriefcaseMedical,
    detail:
      "Account creation does not grant credentials or organization membership. Existing staff should sign in; new professional access requires the appropriate review.",
    href: "/doctors",
    link: "Review professional access"
  }
} as const;

export default function CreateAccountPage() {
  const ready = useAuthReady();
  const card = useContent("auth-create-account.card.title");
  const fieldName = useContent("auth-create-account.field.name");
  const fieldEmail = useContent("auth-create-account.field.email");
  const notePrivacy = useContent("auth-create-account.note.privacy");
  const linkTerms = useContent("auth-create-account.link.terms");
  const linkPrivacy = useContent("auth-create-account.link.privacy");
  const ctaCreate = useContent("auth-create-account.cta.create-account");
  const ctaCreating = useContent("auth-create-account.cta.creating-account");
  const footerHaveAccount = useContent("auth-create-account.footer.have-account");
  const footerSignIn = useContent("auth-create-account.footer.sign-in");
  const successCheckEmail = useContent("auth-create-account.success.check-email");
  const resendLink = useContent("auth-create-account.verification.resend");
  const errorGeneric = useContent("auth-create-account.error.generic");

  const [intent, setIntent] = useState<Intent>("personal");
  const entry = intentOptions[intent];
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    fullName?: string;
    email?: string;
    termsAccepted?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [state, setState] = useState<SubmitState>("idle");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    setFormError(null);

    const parsed = registrationRequestSchema.safeParse({
      fullName,
      email,
      termsAccepted
    });
    if (!parsed.success) {
      const flattened = parsed.error.flatten().fieldErrors;
      setFieldErrors({
        fullName: flattened.fullName?.[0],
        email: flattened.email?.[0],
        termsAccepted: flattened.termsAccepted?.[0]
      });
      return;
    }
    setFieldErrors({});
    setState("submitting");

    try {
      const response = await fetch("/api/auth/sign-up", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fullName: parsed.data.fullName,
          email: parsed.data.email
        })
      });
      await response.json();

      if (!response.ok) {
        setFormError(
          response.status === 503
            ? "Account email is temporarily unavailable. Please try again later."
            : errorGeneric.title
        );
        setState("idle");
        return;
      }

      setState("success");
    } catch {
      setFormError(errorGeneric.title);
      setState("idle");
    }
  }

  const isSubmitting = state === "submitting" || state === "success";

  if (state === "success") {
    return (
      <AuthLayout
        contextTitle="Start with one connected care account."
        contextDescription="Create your account, verify your email, and return to the care workspace available to you."
        trustPoints={[
          {
            title: "One care identity",
            body: "Your own care journey stays linked to your account."
          },
          {
            title: "Clear next steps",
            body: "Verify your email before setting your password and signing in."
          },
          {
            title: "Permissions, not assumptions",
            body: "Family or professional access is subject to the relevant account checks."
          }
        ]}
      >
        <AuthCard title={successCheckEmail.title} subtitle={successCheckEmail.body}>
          <div className="flex flex-col items-center gap-4 py-6 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-ds-brand-50 text-ds-brand-600">
              <CircleCheck size={28} strokeWidth={1.8} aria-hidden />
            </span>
            <Link className="underline" href="/verify-email?request=1">
              {resendLink.title}
            </Link>
          </div>
          <div className={styles.intentNote}>
            <strong>Next steps for your account</strong>
            <p>{entry.detail}</p>
            {"href" in entry && <Link href={entry.href}>{entry.link}</Link>}
          </div>
          <AuthFooter
            prompt={footerHaveAccount.title}
            linkLabel={footerSignIn.title}
            href="/sign-in"
          />
        </AuthCard>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      contextTitle="Start with one connected care account."
      contextDescription="Create your account, verify your email, and return to the care workspace available to you."
      trustPoints={[
        { title: "One care identity", body: "Your own care journey stays linked to your account." },
        {
          title: "Clear next steps",
          body: "Verify your email before setting your password and signing in."
        },
        {
          title: "Permissions, not assumptions",
          body: "Family or professional access is subject to the relevant account checks."
        }
      ]}
    >
      <AuthCard title={card.title} subtitle={card.body}>
        <form method="post" action="/api/auth/sign-up" onSubmit={handleSubmit} noValidate>
          <fieldset disabled={!ready} className="flex min-w-0 flex-col gap-5 border-0 p-0 m-0">
            <fieldset className={styles.accountIntent}>
              <legend>How do you plan to use your account?</legend>
              <p>
                Everyone starts with one identity. This choice guides your next steps, not your
                permissions.
              </p>
              <div className={styles.choiceGrid}>
                {(Object.keys(intentOptions) as Intent[]).map((key) => {
                  const option = intentOptions[key],
                    Icon = option.icon;
                  return (
                    <label key={key} className={styles.choiceCard}>
                      <input
                        type="radio"
                        name="account-intent"
                        value={key}
                        checked={intent === key}
                        onChange={() => setIntent(key)}
                      />
                      <Icon size={22} aria-hidden />
                      <span>
                        <strong>{option.label}</strong>
                        <small>{option.description}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className={styles.intentNote} aria-live="polite">
                <p>{entry.detail}</p>
                {"href" in entry && <Link href={entry.href}>{entry.link}</Link>}
              </div>
            </fieldset>
            <AuthInput
              label={fieldName.title}
              icon={<User size={16} strokeWidth={1.9} aria-hidden />}
              autoComplete="name"
              required
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              error={fieldErrors.fullName}
            />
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
            <div className="flex flex-col gap-2 rounded-2xl bg-ds-brand-50 px-4 py-3.5">
              <p className="text-body-sm font-medium text-ds-brand-800">{notePrivacy.title}</p>
              <p className="text-caption text-ds-brand-700">{notePrivacy.body}</p>
            </div>

            <div className="flex flex-col gap-1">
              <Checkbox
                checked={termsAccepted}
                onChange={(event) => setTermsAccepted(event.target.checked)}
                variant={fieldErrors.termsAccepted ? "error" : "default"}
                aria-label={`I agree to the ${linkTerms.title} and ${linkPrivacy.title}.`}
              >
                <span className="text-body-sm text-foreground">
                  I agree to the{" "}
                  <Link href="/legal-and-regulatory-notices" className="font-semibold">
                    {linkTerms.title}
                  </Link>{" "}
                  and{" "}
                  <Link href="/privacy-overview" className="font-semibold">
                    {linkPrivacy.title}
                  </Link>
                  .
                </span>
              </Checkbox>
              {fieldErrors.termsAccepted ? (
                <p role="alert" className="text-caption font-medium text-red-600">
                  {fieldErrors.termsAccepted}
                </p>
              ) : null}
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
                ? "Preparing secure registration…"
                : isSubmitting
                  ? ctaCreating.title
                  : ctaCreate.title}
            </Button>
          </fieldset>
          <noscript>JavaScript is required to submit this form securely.</noscript>
          <div className={styles.intentNote}>
            <strong>Not sure whether you already have an account?</strong>
            <p>
              For your privacy, registration doesn’t reveal whether an email belongs to an existing
              account.
            </p>
            <Link href="/forgot-password">Recover an existing account</Link>
          </div>
        </form>

        <AuthFooter
          prompt={footerHaveAccount.title}
          linkLabel={footerSignIn.title}
          href="/sign-in"
        />
      </AuthCard>
    </AuthLayout>
  );
}
