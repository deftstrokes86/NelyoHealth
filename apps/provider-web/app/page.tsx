import { ProfessionalEntry, type EntryOption } from "@nelyohealth/ui-foundation";
import { clinicianMfaEnabled, localClinicianSignInEnabled } from "../src/lib/portal";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Professional workspaces | NelyoHealth",
  robots: { index: false, follow: false }
};
export default function ProviderWebHomePage() {
  const local = process.env.NELYO_DEPLOYMENT_ENV === "local" && !process.env.RENDER;
  const clinician = clinicianMfaEnabled() || (local && localClinicianSignInEnabled());
  const pharma = local && process.env.NELYO_LOCAL_PHARMACY === "1";
  const diagnostics = local && process.env.NELYO_LOCAL_DIAGNOSTICS === "1";
  const options: EntryOption[] = [
    {
      kind: "clinical",
      title: "Clinician",
      description: "Review your assigned schedule, consultations and care records.",
      ...(clinician
        ? { href: "/sign-in" }
        : { unavailable: "Clinician sign-in is not configured here." })
    },
    {
      kind: "laboratory",
      title: "Laboratory",
      description: "Access your authorized diagnostic orders and result workflows.",
      ...(diagnostics
        ? { href: "/diagnostics" }
        : { unavailable: "Laboratory access is not configured here." })
    },
    {
      kind: "pharmacy",
      title: "Pharmacist",
      description: "Work with authorized prescriptions and dispensing activity.",
      ...(pharma
        ? { href: "/pharmacy-workspace" }
        : { unavailable: "Pharmacist access is not configured here." })
    },
    {
      kind: "pharmacy",
      title: "Pharmacy management",
      description: "Manage approved branch-level pharmacy workflows.",
      ...(pharma
        ? { href: "/pharmacy-management" }
        : { unavailable: "Pharmacy management access is not configured here." })
    },
    {
      kind: "pharmacy",
      title: "Pharmacy operations",
      description: "Work with inventory and operational tasks within your assigned role.",
      ...(pharma
        ? { href: "/pharmacy-operations" }
        : { unavailable: "Pharmacy operations access is not configured here." })
    }
  ];
  return (
    <ProfessionalEntry
      eyebrow="For care professionals"
      headline="Care, connected through your work."
      description="A focused workspace for clinicians, laboratory teams and pharmacy professionals. Start with your assigned role."
      options={options}
      footer="Development and test access only. This entry does not authorize real patient care or reveal private records."
    />
  );
}
