"use client";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import {
  isAuthEntryPath,
  isAuthenticatedPortalPath,
  isPrivatePathDescendant
} from "../../lib/portal-navigation";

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
  if (pathname === "/_not-found" || isAuthEntryPath(pathname) || isPrivatePathDescendant(pathname))
    return <main id="main">{children}</main>;
  return (
    <>
      {publicBefore}
      <main id="main">{children}</main>
      {publicAfter}
    </>
  );
}
