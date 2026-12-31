import { MissingDestination } from "@nelyohealth/ui-foundation";
export default function NotFound() {
  return (
    <main>
      <MissingDestination
        workspaceHref="/schedule"
        workspaceLabel="Open clinician schedule"
        signInHref="/sign-in"
      />
    </main>
  );
}
