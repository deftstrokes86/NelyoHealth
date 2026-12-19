import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { localPatientUiEnabled } from "../../src/lib/local-patient-ui";
import { PatientWorkspace } from "../patient-preview/patient-preview";
import "../patient-preview/preview.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "NelyoHealth · Local patient workspace",
  robots: { index: false, follow: false }
};

/** Persistent layout keeps fictional state in memory during named-route navigation. */
export default function PatientLayout({ children }: { children: ReactNode }) {
  if (!localPatientUiEnabled()) notFound();
  return <>
    <PatientWorkspace mode="app" />
    {children}
  </>;
}
