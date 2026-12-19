import type { ContentEntry } from "../../schema.js";

const e = (slug: string, title: string, body: string): ContentEntry => ({
  id: `auth-create-account.${slug}`,
  family: "auth-create-account",
  status: "draft",
  contentClass: "public",
  surface: "public-site",
  title,
  body,
  evidence: ["DEC-P05-MKT-004"],
  syntheticOnly: true
});

export const authCreateAccountEntries: ContentEntry[] = [
  e(
    "hero.headline",
    "Let's get you started.",
    "Create a patient account with your name and email."
  ),
  e(
    "trust.essentials",
    "Start with the essentials.",
    "Start with your name and email. Choose a password after verifying your email."
  ),
  e(
    "trust.control",
    "You're in control.",
    "Email verification lets you sign in. Identity review is separate."
  ),
  e(
    "trust.every-role",
    "Patient accounts.",
    "This registration is for patients. Staff and partner roles are assigned separately."
  ),
  e("card.title", "Create your account", "Start your care journey with NelyoHealth."),
  e("field.name", "Full name", "Your legal or preferred name."),
  e("field.email", "Email address", "We use this to verify and secure your account."),
  e(
    "field.phone",
    "Phone number",
    "Optional. Used for account recovery and two-factor verification only."
  ),
  e("field.password", "Password", "Choose a password you don't reuse elsewhere."),
  e("field.confirm-password", "Confirm password", "Re-enter your password to confirm it."),
  e(
    "note.privacy",
    "We ask for your name and email to start.",
    "Do not enter identity documents or medical information on this form."
  ),
  e(
    "terms.agreement",
    "I agree to the Terms of Use and Privacy Policy.",
    "Required to create an account."
  ),
  e("verification.title", "Verify your email", "Patient email verification screen title."),
  e(
    "verification.resend",
    "Request another verification link",
    "Patient activation resend action."
  ),
  e("link.terms", "Terms of Use", "Terms of Use link."),
  e("link.privacy", "Privacy Policy", "Privacy Policy link."),
  e("cta.create-account", "Create account", "Primary create-account action."),
  e("cta.creating-account", "Creating account…", "Create-account action while submitting."),
  e("footer.have-account", "Already have an account?", "Prompt before the sign-in link."),
  e("footer.sign-in", "Sign in", "Sign-in link label."),
  e("badge.ndpr", "NDPR compliant", "Compliant with the Nigeria Data Protection Regulation."),
  e(
    "note.consent-settings",
    "You can change your consent settings at any time from your account settings.",
    "Reassurance note shown near the consent notice."
  ),
  e(
    "success.check-email",
    "Check your email to continue.",
    "If this address can be registered, use the link to verify your email and choose your password."
  ),
  e(
    "error.invalid-full-name",
    "Please enter your full name.",
    "Validation error: full name too short."
  ),
  e("error.invalid-email", "Please enter a valid email address.", "Validation error: bad email."),
  e(
    "error.weak-password",
    "Password must be at least 8 characters.",
    "Validation error: password too short."
  ),
  e(
    "error.passwords-must-match",
    "Passwords don't match.",
    "Validation error: confirm-password mismatch."
  ),
  e(
    "error.terms-required",
    "You must agree to the Terms of Use and Privacy Policy.",
    "Validation error: terms checkbox not checked."
  ),
  e(
    "error.generic",
    "We couldn't create your account. Please try again.",
    "Fallback create-account error for unexpected failures."
  )
];
