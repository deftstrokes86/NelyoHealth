import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  HeartHandshake,
  Route,
  ShieldCheck
} from "lucide-react";
import type { ReactNode } from "react";
import styles from "./auth-experience.module.css";

export interface AuthLayoutProps {
  contextTitle: string;
  contextDescription?: string;
  trustPoints?: { title: string; body?: string }[];
  children: ReactNode;
}
/** Working forms come first in DOM and on mobile. The care-thread motif is an
 * illustrative brand element, not a representation of a patient's health or progress. */
export function AuthLayout({
  contextTitle,
  contextDescription,
  trustPoints = [],
  children
}: AuthLayoutProps) {
  const icons = [ShieldCheck, Route, HeartHandshake];
  return (
    <div className={styles.experience}>
      <section className={styles.formSide} aria-label="Account access">
        <div className={styles.brandRow}>
          <Link href="/" className={styles.brand}>
            <span className={styles.brandMark}>
              <Activity aria-hidden size={25} strokeWidth={1.9} />
            </span>
            <span>
              <strong>NelyoHealth</strong>
              <small>Care, connected</small>
            </span>
          </Link>
          <Link href="/contact" className={styles.help}>
            Get help <ArrowUpRight size={16} aria-hidden />
          </Link>
        </div>
        <div className={styles.formContent}>{children}</div>
        <div className={styles.legalLinks}>
          <Link href="/privacy-overview">Privacy</Link>
          <Link href="/accessibility">Accessibility</Link>
          <Link href="/emergency">Emergency information</Link>
        </div>
      </section>
      <aside className={styles.story} aria-label="How NelyoHealth supports connected care">
        <span className={styles.eyebrow}>The living care thread</span>
        <h2>{contextTitle}</h2>
        {contextDescription && <p className={styles.storyLead}>{contextDescription}</p>}
        <svg className={styles.threadArt} viewBox="0 0 460 142" fill="none" aria-hidden="true">
          <path
            d="M4 101H70C118 101 114 35 162 35H225C271 35 269 109 316 109H453"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M4 101H70C118 101 114 35 162 35H225C271 35 269 109 316 109H453"
            stroke="currentColor"
            strokeOpacity=".15"
            strokeWidth="10"
            strokeLinecap="round"
          />
          {[
            { cx: 70, cy: 101 },
            { cx: 162, cy: 35 },
            { cx: 316, cy: 109 }
          ].map((node) => (
            <g key={node.cx}>
              <circle
                cx={node.cx}
                cy={node.cy}
                r="11"
                fill="var(--auth-story)"
                stroke="currentColor"
                strokeWidth="2"
              />
              <circle cx={node.cx} cy={node.cy} r="4" fill="currentColor" />
            </g>
          ))}
        </svg>
        {trustPoints.length > 0 ? (
          <ul className={styles.trustPoints}>
            {trustPoints.map((point, i) => {
              const Icon = icons[i] ?? CheckCircle2;
              return (
                <li key={point.title}>
                  <Icon aria-hidden size={22} strokeWidth={1.6} />
                  <div>
                    <strong>{point.title}</strong>
                    {point.body && <p>{point.body}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={styles.storyNote}>
            Use the verified account workflow to securely return to your own workspace.
          </p>
        )}
      </aside>
    </div>
  );
}
