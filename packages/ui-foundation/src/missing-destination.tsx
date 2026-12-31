import { Compass } from "lucide-react";
export function MissingDestination({
  workspaceHref,
  workspaceLabel = "Open your workspace",
  signInHref,
  helpHref
}: {
  workspaceHref: string;
  workspaceLabel?: string;
  signInHref?: string;
  helpHref?: string;
}) {
  return (
    <section className="nh-missing-destination" aria-labelledby="missing-title">
      <span className="nh-missing-destination__icon">
        <Compass size={36} aria-hidden />
      </span>
      <span className="nh-missing-destination__kicker">NELYOHEALTH · PAGE NOT FOUND</span>
      <h1 id="missing-title">This page couldn’t be found</h1>
      <p>
        The address may have changed, or the page may not exist. Choose a safe destination to
        continue.
      </p>
      <div className="nh-missing-destination__actions">
        <a className="nh-missing-destination__primary" href={workspaceHref}>
          {workspaceLabel}
        </a>
        {signInHref && <a href={signInHref}>Sign in</a>}
        {helpHref && <a href={helpHref}>Find help</a>}
        {workspaceHref !== "/" && <a href="/">Return to home</a>}
      </div>
    </section>
  );
}
