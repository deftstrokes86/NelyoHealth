import type { ContentEntry } from "../../schema.js";

const e = (slug: string, title: string, body: string): ContentEntry => ({
  id: `auth-forgot-password.${slug}`,
  family: "auth-forgot-password",
  status: "draft",
  contentClass: "public",
  surface: "public-site",
  title,
  body,
  evidence: ["DEC-P05-MKT-004"],
  syntheticOnly: true
});

export const authForgotPasswordEntries: ContentEntry[] = [
  e("hero.headline", "Recover access to your account", "Request a link to set a new password."),
  e(
    "hero.body",
    "Recover access",
    "If your account is eligible, we will send a password reset link."
  ),
  e("field.email", "Email address", "The email you used when you signed up."),
  e(
    "note.privacy",
    "We don't confirm whether an email is registered.",
    "Never share your password or patient information in a support request."
  ),
  e(
    "note.support",
    "Still locked out?",
    "Tell support that you cannot sign in. Do not include your password or medical details."
  )
];
