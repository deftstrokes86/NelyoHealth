"use client";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  LayoutDashboard,
  CalendarDays,
  ClipboardList,
  FileHeart,
  Pill,
  FlaskConical,
  ArrowRightLeft,
  HeartHandshake,
  UsersRound,
  UserRound,
  LifeBuoy,
  Bell,
  ShieldCheck,
  Menu,
  X,
  LogOut,
  ArrowUpRight,
  Laptop,
  Building2,
  RefreshCw
} from "lucide-react";
import type { PortalContext, PortalNavItem } from "../../lib/portal-navigation";
import styles from "./portal-frame.module.css";

const icons = {
  overview: LayoutDashboard,
  calendar: CalendarDays,
  intake: ClipboardList,
  records: FileHeart,
  pharmacy: Pill,
  diagnostics: FlaskConical,
  referrals: ArrowRightLeft,
  family: UsersRound,
  caregiver: HeartHandshake,
  account: UserRound,
  support: LifeBuoy,
  notifications: Bell,
  onboarding: ShieldCheck,
  workspaces: ArrowRightLeft,
  sessions: Laptop,
  organization: Building2
};
export function PortalFrame({
  nav,
  context,
  local,
  presentation,
  children
}: {
  nav: PortalNavItem[];
  context: PortalContext;
  local: boolean;
  presentation?: { displayName: string; largeText: boolean; reducedMotion: boolean };
  children: ReactNode;
}) {
  useEffect(() => {
    if (!presentation) return;
    const root = document.documentElement;
    const oldSize = root.style.fontSize,
      oldMotion = root.getAttribute("data-nh-reduced-motion");
    if (presentation.largeText) root.style.fontSize = "112.5%";
    if (presentation.reducedMotion) root.setAttribute("data-nh-reduced-motion", "true");
    return () => {
      root.style.fontSize = oldSize;
      if (oldMotion === null) root.removeAttribute("data-nh-reduced-motion");
      else root.setAttribute("data-nh-reduced-motion", oldMotion);
    };
  }, [presentation?.largeText, presentation?.reducedMotion]);
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const home =
    context.workspace === "personal" && nav.some((item) => item.href === "/dashboard")
      ? "/dashboard"
      : nav.some((item) => item.href === "/account/organization")
        ? "/account/organization"
        : "/account";
  const active = nav.find((item) => item.href === pathname || item.href + "/" === pathname);
  const role = context.actorRole.replace(/[-_]/g, " ");
  function links(group: PortalNavItem["group"]) {
    return nav
      .filter((item) => item.group === group)
      .map((item) => {
        const Icon = icons[item.icon];
        const selected = active?.href === item.href;
        return (
          <Link
            className={styles.link}
            key={item.href}
            href={item.href}
            prefetch={false}
            aria-current={selected ? "page" : undefined}
            onClick={() => setOpen(false)}
          >
            <Icon size={20} strokeWidth={1.75} aria-hidden />
            <span>{item.label}</span>
            {selected && <span className={styles.activeMark} aria-hidden />}
          </Link>
        );
      });
  }
  const careLinks = links("care"),
    accountLinks = links("account");
  return (
    <div className={styles.frame}>
      <a className={styles.skip} href="#main">
        Skip to workspace content
      </a>
      <aside className={styles.sidebar} aria-label="Workspace sidebar">
        <div className={styles.brandRow}>
          <Link
            className={styles.brand}
            href={home}
            prefetch={false}
            onClick={() => setOpen(false)}
          >
            <span className={styles.brandMark}>
              <Activity size={24} strokeWidth={1.9} aria-hidden />
            </span>
            <span>
              <strong>NelyoHealth</strong>
              <small>Care, connected</small>
            </span>
          </Link>
          <button
            type="button"
            className={styles.menuButton}
            aria-label={open ? "Close care navigation" : "Open care navigation"}
            aria-controls="care-workspace-nav"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
          </button>
        </div>
        <nav
          id="care-workspace-nav"
          aria-label="Care workspace navigation"
          className={styles.nav}
          data-open={open}
        >
          {careLinks.length > 0 && (
            <div className={styles.navGroup}>
              <p>Your care</p>
              {careLinks}
            </div>
          )}
          {accountLinks.length > 0 && (
            <div className={styles.navGroup}>
              <p>Account</p>
              {accountLinks}
            </div>
          )}
          <div className={styles.safety}>
            <Link href="/emergency" prefetch={false} onClick={() => setOpen(false)}>
              Emergency information <ArrowUpRight size={16} aria-hidden />
            </Link>
          </div>
        </nav>
      </aside>
      <div className={styles.content}>
        <header className={styles.topbar}>
          <div className={styles.context}>
            <span className={styles.contextIcon}>
              <ShieldCheck size={21} strokeWidth={1.75} aria-hidden />
            </span>
            <div>
              <p className={styles.workspaceTitle}>
                {context.workspace === "personal"
                  ? "Your care workspace"
                  : "Your organization context"}
              </p>
              <p className={styles.workspaceMeta}>
                Acting as <span>{role}</span>
                {local ? " · Local rehearsal" : ""}
                {presentation?.displayName ? <span> · {presentation.displayName}</span> : null}
              </p>
            </div>
          </div>
          <form action="/api/auth/sign-out" method="post" className={styles.signOutForm}>
            <button className={styles.signOut} type="submit">
              <LogOut size={17} aria-hidden /> <span>Sign out</span>
            </button>
          </form>
        </header>
        <main id="main" className={styles.main} tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}

export function PortalUnavailable() {
  const router = useRouter();
  return (
    <main id="main" className={styles.unavailable}>
      <section className={styles.unavailableCard}>
        <ShieldCheck size={32} strokeWidth={1.75} aria-hidden />
        <h1>We couldn’t verify your workspace</h1>
        <p>
          Your information stays protected. Try again when your connection is available, or return
          to sign in.
        </p>
        <button type="button" className={styles.retry} onClick={() => router.refresh()}>
          <RefreshCw size={18} aria-hidden /> Try again
        </button>
        <Link href="/sign-in">Return to sign in</Link>
        <Link href="/emergency">Emergency information</Link>
      </section>
    </main>
  );
}
