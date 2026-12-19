import Link from "next/link";
import { localPatientUiEnabled } from "../../src/lib/local-patient-ui";
import { patientPath } from "../../src/lib/patient-preview-model";

export function LocalWorkspaceLink({ screen }: { screen: "dashboard" | "availability" | "account" }) {
  if (!localPatientUiEnabled()) return null;
  return (
    <aside aria-label="Local synthetic patient workspace" className="rounded border p-3 text-sm">
      <Link href={patientPath(screen)!} prefetch={false} className="underline">
        Open synthetic patient workspace
      </Link>
      <p>Separate demo. No account or appointment information is copied into it.</p>
    </aside>
  );
}
