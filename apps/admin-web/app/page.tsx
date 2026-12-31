import { ProfessionalEntry } from "@nelyohealth/ui-foundation";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Operations access | NelyoHealth",
  robots: { index: false, follow: false }
};
export default function AdminWebHomePage() {
  const enabled =
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    process.env.NELYO_LOCAL_OPERATOR_MFA === "1" &&
    !process.env.RENDER;
  return (
    <ProfessionalEntry
      eyebrow="Restricted operations"
      headline="A clearer view of what needs attention."
      description="Review authorized operational exceptions, handoffs and account support without stepping into clinical decisions."
      options={[
        {
          kind: "operations",
          title: "Operations control centre",
          description:
            "Authenticate using your assigned operator credentials to access your permitted queues.",
          ...(enabled
            ? { href: "/operations" }
            : { unavailable: "Operator sign-in is not configured in this environment." })
        }
      ]}
      footer="Restricted development and test access only. No patient records, clinical controls or real financial processing are exposed by this entry."
    />
  );
}
