import type { Metadata } from "next";
import { ProfessionalPasswordRecovery } from "@nelyohealth/ui-foundation";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Recover operator access | NelyoHealth",
  robots: { index: false, follow: false }
};
export default function Page() {
  return (
    <ProfessionalPasswordRecovery
      workspace="operator"
      returnPath="/operations"
      roleLabel="Operator"
    />
  );
}
