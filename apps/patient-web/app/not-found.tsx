import { MissingDestination } from "@nelyohealth/ui-foundation";
export default function NotFound() {
  return (
    <MissingDestination workspaceHref="/dashboard" signInHref="/sign-in" helpHref="/help-centre" />
  );
}
