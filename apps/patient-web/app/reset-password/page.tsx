import { marketingContentById } from "@nelyohealth/content-registry";
import { AccountEmailForm } from "../../src/components/auth/AccountEmailForm";

export const metadata = {
  title: "Reset your password | NelyoHealth",
  robots: { index: false, follow: false }
};

export default function ResetPasswordPage() {
  return (
    <section className="mx-auto max-w-lg px-6 py-12">
      <h1 className="mb-4 text-h4 font-semibold">
        {marketingContentById.get("auth-reset-password.hero.headline")?.title}
      </h1>
      <AccountEmailForm mode="password-resets" />
    </section>
  );
}
