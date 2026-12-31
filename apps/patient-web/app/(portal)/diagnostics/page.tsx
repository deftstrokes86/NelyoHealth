import { notFound } from "next/navigation";
import { DiagnosticsWorkspace } from "./workspace";
export const dynamic = "force-dynamic";
export default function Page() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_DIAGNOSTICS !== "1" ||
    process.env.RENDER
  )
    notFound();
  return <DiagnosticsWorkspace />;
}
