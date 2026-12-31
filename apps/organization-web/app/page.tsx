import { ProfessionalEntry } from "@nelyohealth/ui-foundation";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Organization access | NelyoHealth",
  robots: { index: false, follow: false }
};
export default function OrganizationWebHomePage() {
  return (
    <ProfessionalEntry
      eyebrow="For healthcare organizations"
      headline="One clear place to coordinate your team."
      description="The organization workspace is being developed around verified facility membership, scope and access."
      options={[
        {
          kind: "organization",
          title: "Organization workspace",
          description:
            "Future authenticated facility and team coordination will be connected to verified organization membership.",
          unavailable:
            "This workspace is not yet available. No organization portal has been activated."
        }
      ]}
      footer="Development status only. This is not an operational portal or an invitation to submit private information."
    />
  );
}
