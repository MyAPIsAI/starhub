import { QualityReport } from "./quality-report";
import { QualityContracts } from "./quality-contracts";
import { useLocation } from "react-router-dom";
export default function ServiceQuality() {
  const detail = /\/quality\/[^/]+\/?$/.test(useLocation().pathname);
  return (
    <div>
      <QualityReport />
      {!detail && <QualityContracts />}
    </div>
  );
}
