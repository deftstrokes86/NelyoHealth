import { marketingContentById } from "@nelyohealth/content-registry";
import { AccountEmailForm } from "../../src/components/auth/AccountEmailForm";
import { AuthLayout } from "../../src/components/auth/AuthLayout";
import { AuthCard } from "../../src/components/auth/AuthCard";

export const metadata = {
  title: "Reset your password | NelyoHealth",
  robots: { index: false, follow: false }
};

export default function ResetPasswordPage() {
  return (
    <AuthLayout
      contextTitle="Set a new password"
      contextDescription="Use your verified recovery link. Never share your password or recovery link."
    >
      <AuthCard
        title={
          marketingContentById.get("auth-reset-password.hero.headline")?.title ??
          "Set a new password"
        }
        subtitle="Use your verified recovery link. Never share your password or recovery link."
      >
        <AccountEmailForm mode="password-resets" />
      </AuthCard>
    </AuthLayout>
  );
}
