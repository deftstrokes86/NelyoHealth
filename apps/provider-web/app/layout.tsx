import type { Metadata } from "next";
import "@nelyohealth/ui-foundation/styles.css";
import "@nelyohealth/ui-foundation/professional-entry.css";
import "./portal.css";
import "./pharmacy-dashboard.css";

export const metadata: Metadata = {
  title: "NelyoHealth Provider Web",
  description: "Synthetic-only provider shell for P02-ISS-012"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
