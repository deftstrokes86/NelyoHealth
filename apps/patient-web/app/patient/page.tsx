import { notFound, redirect } from "next/navigation";
import { localPatientUiEnabled } from "../../src/lib/local-patient-ui";

export default function PatientEntry() {
  if (!localPatientUiEnabled()) notFound();
  redirect("/patient/dashboard");
}
