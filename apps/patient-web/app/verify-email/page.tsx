import { marketingContentById } from "@nelyohealth/content-registry";
import { AccountEmailForm } from "../../src/components/auth/AccountEmailForm";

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
    <section className="mx-auto max-w-lg px-6 py-12">
      <h1 className="mb-4 text-h4 font-semibold">
        {marketingContentById.get("auth-create-account.verification.title")?.title}
      </h1>
      <AccountEmailForm mode={request ? "activation-requests" : "activate"} />
    </section>
  );
}
