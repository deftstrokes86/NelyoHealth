"use client";
import { useRef, useState } from "react";
import { useContent } from "@nelyohealth/ui-foundation";
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  HeartPulse,
  UsersRound,
  ShieldCheck,
  LockKeyhole,
  FileHeart,
  Stethoscope,
  FlaskConical,
  Pill,
  Globe2,
  BriefcaseBusiness,
  HandHeart,
  Hospital
} from "lucide-react";
import { carePathways, publicCareStages, publicProfessionalPaths } from "./care-thread-model";
import styles from "./care-thread-home.module.css";
const stagesIcons = [Stethoscope, FlaskConical, Pill, FileHeart];
const professionalIcons = [Stethoscope, Hospital, ShieldCheck, BriefcaseBusiness, HandHeart];
export function CareThreadHome() {
  const copy = useContent("marketing-home.experience.hero.headline");
  const accent = useContent("marketing-home.experience.hero.accent");
  const preview = useContent("marketing-home.experience.hero.preview");
  const [audience, setAudience] = useState(0);
  const [step, setStep] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const picked = carePathways[audience];
  const pathIcon = audience === 0 ? HeartPulse : UsersRound;
  const PathIcon = pathIcon;
  const select = (n: number) => {
    setAudience(n);
    setStep(0);
  };
  function tabKeyboard(event: React.KeyboardEvent<HTMLButtonElement>, i: number) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const n =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? carePathways.length - 1
          : (i + (event.key === "ArrowRight" ? 1 : -1) + carePathways.length) % carePathways.length;
    select(n);
    tabs.current[n]?.focus();
  }
  return (
    <div className={styles.home} data-care-thread-home="true">
      <section className={styles.hero} aria-labelledby="care-home-heading">
        <div className={styles.heroCopy}>
          <div className={styles.label}>
            <span className={styles.indicator} />
            Designed for Nigeria and the diaspora
          </div>
          <h1 id="care-home-heading">
            {copy.title} <em>{accent.title}</em>
          </h1>
          <p className={styles.lead}>{copy.body}</p>
          <div className={styles.heroActions}>
            <a className={styles.primary} href="/create-account">
              Create an account <ArrowUpRight aria-hidden size={22} />
            </a>
            <a className={styles.secondary} href="/how-it-works">
              How care connects <ArrowDownRight aria-hidden size={22} />
            </a>
          </div>
          <p className={styles.preview}>
            {preview.title} {preview.body} <a href="/help-centre">Get help</a>.
          </p>
        </div>
        <div className={styles.pathway}>
          <div className={styles.pathwayTop}>
            <span>
              <PathIcon size={26} aria-hidden /> Your care pathway
            </span>
            <span>Choose a journey</span>
          </div>
          <div className={styles.tabs} role="tablist" aria-label="Choose your care pathway">
            {carePathways.map((p, i) => (
              <button
                key={p.id}
                id={"care-path-tab-" + p.id}
                type="button"
                role="tab"
                tabIndex={audience === i ? 0 : -1}
                aria-selected={audience === i}
                aria-controls="care-path-panel"
                onKeyDown={(e) => tabKeyboard(e, i)}
                ref={(el) => {
                  tabs.current[i] = el;
                }}
                onClick={() => select(i)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div
            key={picked.id}
            id="care-path-panel"
            role="tabpanel"
            aria-labelledby={"care-path-tab-" + picked.id}
            className={styles.panel}
          >
            <div className={styles.panelIntro}>
              <h2>{picked.heading}</h2>
              <p>{picked.description}</p>
            </div>
            <div className={styles.minithread} aria-label="Journey steps">
              {picked.steps.map((s, i) => (
                <button
                  key={s.label}
                  type="button"
                  aria-pressed={step === i}
                  className={styles.pathStep}
                  onClick={() => setStep(i)}
                >
                  <span>{i + 1}</span>
                  <strong>{s.label}</strong>
                  <ArrowRight size={18} aria-hidden />
                </button>
              ))}
            </div>
            <div className={styles.stepDetail} aria-live="polite">
              <p>{picked.steps[step].description}</p>
              <a href={picked.steps[step].href}>
                Explore this step <ArrowUpRight size={18} aria-hidden />
              </a>
            </div>
            <div className={styles.pathFooter}>
              <a href={picked.primaryHref}>
                {picked.primaryLabel} <ArrowUpRight size={18} aria-hidden />
              </a>
              <a href={picked.secondaryHref}>{picked.secondaryLabel}</a>
            </div>
          </div>
        </div>
      </section>
      <section className={styles.threadSection} aria-labelledby="journey-heading">
        <header>
          <span className={styles.overline}>THE CARE THREAD</span>
          <h2 id="journey-heading">Four moments. One connected idea.</h2>
          <p>
            Explore how the planned platform brings consultation, diagnostics, medication and
            follow-up together.
          </p>
        </header>
        <div className={styles.stages}>
          {publicCareStages.map((c, i) => {
            const Icon = stagesIcons[i];
            return (
              <article key={c.id} className={styles.stage}>
                <div className={styles.stageHead}>
                  <span>{c.number}</span>
                  <Icon size={32} aria-hidden />
                </div>
                <h3>{c.title}</h3>
                <p>{c.description}</p>
                <a href={c.href}>
                  Explore {c.title.toLowerCase()} <ArrowUpRight size={18} aria-hidden />
                </a>
              </article>
            );
          })}
        </div>
      </section>
      <section className={styles.trust} aria-labelledby="family-heading">
        <div>
          <div className={styles.trustIcon}>
            <Globe2 size={36} aria-hidden />
          </div>
          <span className={styles.overline}>FOR FAMILIES, NEAR AND FAR</span>
          <h2 id="family-heading">Support is not the same as access.</h2>
          <p>
            Family funding and care coordination are designed to respect the patient’s choices.
            Paying for care does not give someone permission to see a medical record.
          </p>
          <a className={styles.trustLink} href="/family-health">
            Explore family support <ArrowUpRight size={20} aria-hidden />
          </a>
        </div>
        <div className={styles.trustRules}>
          <article>
            <LockKeyhole size={28} aria-hidden />
            <div>
              <h3>Consent matters</h3>
              <p>Understand the boundaries around information shared with another person.</p>
              <a href="/consent-policy">
                Read about consent <ArrowUpRight size={18} aria-hidden />
              </a>
            </div>
          </article>
          <article>
            <ShieldCheck size={28} aria-hidden />
            <div>
              <h3>Care decisions are clinical</h3>
              <p>
                Qualified care professionals make clinical decisions. Platform tools support, not
                replace, their judgment.
              </p>
              <a href="/trust-and-safety">
                Explore trust and safety <ArrowUpRight size={18} aria-hidden />
              </a>
            </div>
          </article>
        </div>
      </section>
      <section className={styles.professional} aria-labelledby="pro-heading">
        <header>
          <span className={styles.overline}>FOR THE TEAMS BEHIND CARE</span>
          <h2 id="pro-heading">Connected workspaces, distinct responsibilities.</h2>
          <p>Discover how NelyoHealth is being designed for each role.</p>
        </header>
        <div className={styles.proGrid}>
          {publicProfessionalPaths.map((p, i) => {
            const Icon = professionalIcons[i];
            return (
              <a key={p.id} className={styles.proCard} href={p.href}>
                <Icon size={28} aria-hidden />
                <span>
                  <strong>{p.title}</strong>
                  <span>{p.description}</span>
                </span>
                <ArrowUpRight size={20} aria-hidden />
              </a>
            );
          })}
        </div>
      </section>
      <section className={styles.questions} aria-labelledby="questions-heading">
        <div>
          <span className={styles.overline}>GOOD TO KNOW</span>
          <h2 id="questions-heading">Questions worth asking.</h2>
          <p>Clarity before you take the next step.</p>
        </div>
        <div className={styles.accordions}>
          <details>
            <summary>Is NelyoHealth providing live healthcare now?</summary>
            <p>
              The platform is still in development. Explore how the planned workflows connect; live
              clinical services require separate approval and operational readiness.
            </p>
            <a href="/status">
              See platform status <ArrowUpRight size={18} aria-hidden />
            </a>
          </details>
          <details>
            <summary>Can I support someone without accessing their medical records?</summary>
            <p>
              Yes, the intended funding and consent models keep financial support separate from
              clinical-record access. The patient’s authorized choices matter.
            </p>
            <a href="/family-health">
              Explore family support <ArrowUpRight size={18} aria-hidden />
            </a>
          </details>
          <details>
            <summary>Who makes medical decisions?</summary>
            <p>
              Clinical decisions belong to qualified care professionals. Platform and automation
              tools should assist, not replace, their judgment.
            </p>
            <a href="/trust-and-safety">
              Read about trust and safety <ArrowUpRight size={18} aria-hidden />
            </a>
          </details>
          <details>
            <summary>What if someone needs emergency care?</summary>
            <p>
              Do not use this development platform for urgent or emergency care. Seek appropriate
              local emergency assistance.
            </p>
            <a href="/emergency">
              Emergency guidance <ArrowUpRight size={18} aria-hidden />
            </a>
          </details>
        </div>
      </section>
      <section className={styles.final}>
        <div>
          <h2>Make the next step easier to understand.</h2>
          <p>Explore the care pathways or return to your NelyoHealth account.</p>
        </div>
        <div>
          <a className={styles.primary} href="/create-account">
            Create an account <ArrowUpRight size={22} aria-hidden />
          </a>
          <a className={styles.secondary} href="/sign-in">
            Sign in <ArrowRight size={20} aria-hidden />
          </a>
        </div>
      </section>
    </div>
  );
}
