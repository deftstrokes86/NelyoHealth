import { ProfessionalEntry } from "@nelyohealth/ui-foundation";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Organization access | NelyoHealth",
  robots: { index: false, follow: false }
};
function localAccountEntry() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_WORKSPACE_SWITCH !== "1" ||
    process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW !== "1"
  )
    return undefined;
  try {
    const base = new URL(process.env.NELYO_PATIENT_WEB_ORIGIN ?? "");
    if (
      base.protocol !== "http:" ||
      base.hostname !== "127.0.0.1" ||
      !base.port ||
      base.username ||
      base.password ||
      base.pathname !== "/" ||
      base.search ||
      base.hash
    )
      return undefined;
    return new URL("/account/workspaces", base).href;
  } catch {
    return undefined;
  }
}
export default function OrganizationWebHomePage() {
  const href = localAccountEntry();
  return (
    <ProfessionalEntry
      eyebrow="For healthcare organizations"
      headline="One clear place to coordinate your team."
      description="The organization workspace is built around verified facility membership, scope and access."
      options={[
        {
          kind: "organization",
          title: "Organization workspace",
          description:
            "Review the role and facilities allowed by your current membership using your shared NelyoHealth account.",
          ...(href
            ? { href }
            : {
                unavailable:
                  "This workspace is not yet available. No organization portal has been activated."
              })
        }
      ]}
      footer="Development and test access only. The shared account verifies membership before any organization details are shown. No operational clinical service is activated."
    />
  );
}
