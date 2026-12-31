import type { ReactNode } from "react";
import styles from "./auth-experience.module.css";
export interface AuthCardProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}
export function AuthCard({ title, subtitle, children }: AuthCardProps) {
  return (
    <section className={styles.card}>
      <div className={styles.cardIntro}>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}
