import type { ContentEntry } from "../../schema.js";

const e = (slug: string, title: string, body: string): ContentEntry => ({
  id: `auth-reset-password.${slug}`,
  family: "auth-reset-password",
  status: "draft",
  contentClass: "public",
  surface: "public-site",
  title,
  body,
  evidence: ["DEC-P05-MKT-004"],
  syntheticOnly: true
});

export const authResetPasswordEntries: ContentEntry[] = [
  e("hero.headline", "Set a new password", "Contact support if you cannot sign in."),
  e(
    "hero.body",
    "Reset password overview",
    "An eligible reset link allows you to set a new password and ends existing sessions."
  ),
  e("field.new", "New password", "At least 12 characters. Mix letters, numbers, and a symbol."),
  e("field.confirm", "Confirm password", "Enter the same password again to catch typos."),
  e(
    "note.sessions",
    "Protect your account information.",
    "Never send a password or medical details in a support request."
  ),
  e("note.support", "Need help signing in?", "Contact support for help with account access.")
];
