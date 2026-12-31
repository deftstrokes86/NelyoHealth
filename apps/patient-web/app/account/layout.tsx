import type { ReactNode } from "react";
import { AuthenticatedPortal } from "../../src/components/portal/authenticated-portal";
export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };
export default function Layout({ children }: { children: ReactNode }) {
  return <AuthenticatedPortal>{children}</AuthenticatedPortal>;
}
