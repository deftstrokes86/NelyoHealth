import { notFound } from "next/navigation";
import { WorkspaceChooser } from "./workspace-chooser";
export const metadata = {
  title: "Your workspaces — NelyoHealth",
  robots: { index: false, follow: false }
};
export default function WorkspacePage() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_WORKSPACE_SWITCH !== "1"
  )
    notFound();
  return (
    <WorkspaceChooser
      organizationOverviewEnabled={process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW === "1"}
    />
  );
}
