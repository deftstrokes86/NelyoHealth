import { marketingContentById } from "@nelyohealth/content-registry";
import { AccountEmailForm } from "../../src/components/auth/AccountEmailForm";
import { AuthLayout } from "../../src/components/auth/AuthLayout";
import { AuthCard } from "../../src/components/auth/AuthCard";

export const metadata = {
  title: "Verify your email | NelyoHealth",
  robots: { index: false, follow: false }
};

export default async function VerifyEmailPage({
  searchParams
}: {
  searchParams: Promise<{ request?: string }>;
}) {
  const request = (await searchParams).request === "1";
  return (
    <AuthLayout
      contextTitle="Verify your email"
      contextDescription="Complete account activation using the email link you requested."
    >
      <AuthCard
        title={
          marketingContentById.get("auth-create-account.verification.title")?.title ??
          "Verify your email"
        }
        subtitle="Complete account activation using the email link you requested."
      >
        <AccountEmailForm mode={request ? "activation-requests" : "activate"} />
      </AuthCard>
    </AuthLayout>
  );
}
