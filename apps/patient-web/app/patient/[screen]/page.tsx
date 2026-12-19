import { notFound } from "next/navigation";
import { findScreen } from "../../../src/lib/patient-preview-model";
import { localPatientUiEnabled } from "../../../src/lib/local-patient-ui";

type Props = { params: Promise<{ screen: string }> };

export async function generateMetadata({ params }: Props) {
  const screen = localPatientUiEnabled() ? findScreen((await params).screen) : undefined;
  return screen
    ? { title: screen.title + " · Local patient workspace", robots: { index: false, follow: false } }
    : { robots: { index: false, follow: false } };
}

/** Reject unknown slugs and disabled environments on the server.
 * The parent layout renders the selected workflow across route changes.
 */
export default async function PatientScreenPage({ params }: Props) {
  if (!localPatientUiEnabled()) notFound();
  if (!findScreen((await params).screen)) notFound();
  return null;
}
