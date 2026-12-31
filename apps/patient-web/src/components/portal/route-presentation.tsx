"use client";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { isAuthenticatedPortalPath } from "../../lib/portal-navigation";

/** Marketing components remain on public routes; private layouts own their own landmark. */
export function RoutePresentation({
  publicBefore,
  publicAfter,
  children
}: {
  publicBefore: ReactNode;
  publicAfter: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  if (isAuthenticatedPortalPath(pathname)) return children;
  return (
    <>
      {publicBefore}
      <main id="main">{children}</main>
      {publicAfter}
    </>
  );
}
