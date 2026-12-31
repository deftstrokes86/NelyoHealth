import {
  ArrowUpRight,
  ShieldCheck,
  Network,
  Stethoscope,
  FlaskConical,
  Pill,
  Building2,
  ClipboardCheck
} from "lucide-react";
import type { ReactNode } from "react";

type EntryKind = "clinical" | "laboratory" | "pharmacy" | "organization" | "operations";
type EntryOption = {
  kind: EntryKind;
  title: string;
  description: string;
  href?: string;
  unavailable?: string;
};
const symbols = {
  clinical: Stethoscope,
  laboratory: FlaskConical,
  pharmacy: Pill,
  organization: Building2,
  operations: ClipboardCheck
};
/** Present a real entry point only when the host application has configured its route. */
export function ProfessionalEntry({
  eyebrow,
  headline,
  description,
  options,
  footer
}: {
  eyebrow: string;
  headline: string;
  description: string;
  options: readonly EntryOption[];
  footer: ReactNode;
}) {
  return (
    <main className="nh-pro-entry">
      <header className="nh-pro-entry__masthead">
        <div className="nh-pro-entry__brand">
          <Network size={28} aria-hidden />
          <span>NelyoHealth</span>
        </div>
        <span className="nh-pro-entry__private">
          <ShieldCheck size={20} aria-hidden /> Professional access
        </span>
      </header>
      <div className="nh-pro-entry__layout">
        <section className="nh-pro-entry__intro">
          <div className="nh-pro-entry__kicker">{eyebrow}</div>
          <h1>{headline}</h1>
          <p>{description}</p>
          <div className="nh-pro-entry__thread" aria-hidden>
            <span />
            <span />
            <span />
            <span />
          </div>
          <div className="nh-pro-entry__privacy">
            <ShieldCheck size={28} aria-hidden />
            <p>
              Access is verified against your assigned role before any private information is shown.
            </p>
          </div>
        </section>
        <section aria-labelledby="nh-pro-entry-workspaces" className="nh-pro-entry__choices">
          <header>
            <p className="nh-pro-entry__kicker">YOUR NEXT STEP</p>
            <h2 id="nh-pro-entry-workspaces">Choose your workspace</h2>
            <p>
              Use the role your organization has assigned. Each workspace has its own permission
              checks.
            </p>
          </header>
          <div className="nh-pro-entry__list">
            {options.map((item) => {
              const Icon = symbols[item.kind];
              return (
                <article key={item.title} className="nh-pro-entry__option">
                  <span className="nh-pro-entry__icon">
                    <Icon size={26} aria-hidden />
                  </span>
                  <div>
                    <h3>{item.title}</h3>
                    <p>{item.description}</p>
                    {item.href ? (
                      <a className="nh-pro-entry__action" href={item.href}>
                        Open {item.title.toLowerCase()} <ArrowUpRight size={20} aria-hidden />
                      </a>
                    ) : (
                      <p className="nh-pro-entry__unavailable" role="status">
                        {item.unavailable ?? "Access is not configured."}
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>
      <footer className="nh-pro-entry__footer">{footer}</footer>
    </main>
  );
}
export type { EntryOption, EntryKind };
