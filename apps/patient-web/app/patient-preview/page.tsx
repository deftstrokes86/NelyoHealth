import { notFound } from "next/navigation";
import { localPatientUiEnabled } from "../../src/lib/local-patient-ui";
import { PatientWorkspace } from "./patient-preview";
import "./preview.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "NelyoHealth patient design preview",
  robots: { index: false, follow: false }
};

export default function PreviewPage() {
  if (!localPatientUiEnabled()) notFound();
  return <PatientWorkspace />;
}
