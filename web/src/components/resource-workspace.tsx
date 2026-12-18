import { Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { WorkspaceLayout } from "./workspace-layout";
import { WorkspaceNavigation } from "./workspace-navigation";

export default function ResourceWorkspace() {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const title = pathname.startsWith("/models")
    ? t("navModels")
    : pathname.startsWith("/docs")
      ? t("navDocs")
      : t("navStatus");
  return (
    <WorkspaceLayout navigation={<WorkspaceNavigation />} title={title}>
      <div className="workspace-resource">
        <Outlet context={{ inConsole: true }} />
      </div>
    </WorkspaceLayout>
  );
}
