import { marketingContentById } from "@nelyohealth/content-registry";
import { AccountEmailForm } from "../../src/components/auth/AccountEmailForm";
import { AuthLayout } from "../../src/components/auth/AuthLayout";
import { AuthCard } from "../../src/components/auth/AuthCard";

export const metadata = {
  title: "Recover access | NelyoHealth",
  robots: { index: false, follow: false }
};

export default function ForgotPasswordPage() {
  return (
    <AuthLayout
      contextTitle="Recover your account"
      contextDescription="We will help you safely return to your account. Use the email address associated with it."
    >
      <AuthCard
        title={
          marketingContentById.get("auth-forgot-password.hero.headline")?.title ??
          "Recover your account"
        }
        subtitle="We will help you safely return to your account. Use the email address associated with it."
      >
        <AccountEmailForm mode="password-reset-requests" />
      </AuthCard>
    </AuthLayout>
  );
}
