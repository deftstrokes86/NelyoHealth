import type { Metadata } from "next";
import { ProfessionalPasswordRecovery } from "@nelyohealth/ui-foundation";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Recover professional access | NelyoHealth",
  robots: { index: false, follow: false }
};
const roles: Record<string, { path: string; label: string }> = {
  clinician: { path: "/sign-in", label: "Clinician" },
  pharmacist: { path: "/pharmacy-workspace", label: "Pharmacist" },
  pharmacyOperations: { path: "/pharmacy-operations", label: "Pharmacy operations" },
  pharmacyManagement: { path: "/pharmacy-management", label: "Pharmacy management" },
  labStaff: { path: "/diagnostics", label: "Laboratory staff" },
  labManagement: { path: "/diagnostics/management", label: "Laboratory management" }
};
export default async function Page({
  searchParams
}: {
  searchParams: Promise<{ workspace?: string }>;
}) {
  const query = await searchParams;
  const workspace = query.workspace ?? "";
  if (!Object.hasOwn(roles, workspace))
    return (
      <main className="nh-credential-recovery">
        <section className="nh-credential-recovery__panel">
          <h1>Choose your workspace first</h1>
          <p>Open your assigned professional sign-in to recover access.</p>
          <a className="nh-recovery-link" href="/">
            Return to provider home
          </a>
        </section>
      </main>
    );
  const role = roles[workspace]!;
  return (
    <ProfessionalPasswordRecovery
      workspace={workspace}
      returnPath={role.path}
      roleLabel={role.label}
    />
  );
}
