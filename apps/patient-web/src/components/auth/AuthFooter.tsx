import { Link } from "@nelyohealth/ui-foundation";
import styles from "./auth-experience.module.css";

export interface AuthFooterProps {
  prompt: string;
  linkLabel: string;
  href: string;
}

export function AuthFooter({ prompt, linkLabel, href }: AuthFooterProps) {
  return (
    <p className={styles.authFooter}>
      {prompt}{" "}
      <Link href={href} className={styles.authFooterLink}>
        {linkLabel}
      </Link>
    </p>
  );
}
