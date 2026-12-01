import { Link, useNavigate } from "react-router-dom";
import { VendorMark } from "../components/vendor-mark";
import { catalogModels } from "../config/models";
import { type LogRow, resolveVendor } from "../lib/api/usage";
import { callReference } from "../lib/call-reference";
import { formatMoney, quotaMoneyNano } from "../lib/money";
import { isSmartModelId } from "../lib/smart-model";

type Copy = (zh: string, en: string, ar: string, ko: string) => string;
const groups: Record<string, string> = {
  ultra: "Ultra",
  pro: "Pro",
  standard: "Standard",
  lite: "Lite",
};

export function OverviewRecentCalls({
  rows,
  text,
}: {
  rows: LogRow[];
  text: Copy;
}) {
  const navigate = useNavigate();
  return (
    <table>
      <thead>
        <tr>
          {[
            text("时间", "Time", "الوقت", "시간"),
            text("模型", "Model", "النموذج", "모델"),
            text("密钥", "Key", "المفتاح", "키"),
            text("分组", "Group", "المجموعة", "그룹"),
            text("结果", "Result", "النتيجة", "결과"),
            text("费用", "Cost", "التكلفة", "비용"),
          ].map((label) => (
            <th key={label} scope="col">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, 7).map((log) => {
          const model = log.actual_model || log.model;
          const name =
            catalogModels.find((item) => item.id === model)?.name ?? model;
          const detail = `/console/usage/logs?trace=${callReference(log.id)}`;
          const auto = Boolean(
            log.actual_model && isSmartModelId(log.requested_model ?? ""),
          );
          const group = log.request_group;
          const status =
            log.status === 1
              ? "success"
              : log.status === 2
                ? "error"
                : log.status === 3
                  ? "cancelled"
                  : "unknown";
          return (
            <tr
              key={log.id}
              onClick={(event) => {
                if (!(event.target as HTMLElement).closest("a"))
                  navigate(detail);
              }}
            >
              <td>
                <time dir="ltr" dateTime={new Date(log.created_at * 1000).toISOString()}>
                  {new Date(log.created_at * 1000)
                    .toISOString()
                    .slice(5, 19)
                    .replace("T", " ")}
                </time>
              </td>
              <td>
                <Link
                  className="overview-recent-model"
                  to={detail}
                  title={model}
                >
                  <VendorMark
                    vendor={log.actual_vendor || resolveVendor(model)}
                  />
                  <span>
                    {name ||
                      text(
                        "未知模型",
                        "Unknown model",
                        "نموذج غير معروف",
                        "알 수 없는 모델",
                      )}
                  </span>
                  {auto && (
                    <small className="overview-auto-badge">
                      {text("自动", "Auto", "تلقائي", "자동")}
                    </small>
                  )}
                </Link>
              </td>
              <td title={log.token_name}>{log.token_name || "—"}</td>
              <td>
                {group ? (
                  <span
                    className="overview-group-badge"
                    data-group={Object.hasOwn(groups, group) ? group : "custom"}
                    title={group}
                  >
                    {Object.hasOwn(groups, group) ? groups[group] : group}
                  </span>
                ) : (
                  <span
                    className="overview-group-unknown"
                    title={text(
                      "历史分组未知",
                      "Historical group unknown",
                      "المجموعة التاريخية غير معروفة",
                      "이전 그룹 알 수 없음",
                    )}
                  >
                    —
                  </span>
                )}
              </td>
              <td>
                <span
                  className={`overview-result is-${status}`}
                  title={log.status === 2 ? log.error_code : undefined}
                >
                  {log.status === 1
                    ? text("成功", "Success", "نجاح", "성공")
                    : log.status === 2
                      ? log.error_code || text("失败", "Failed", "فشل", "실패")
                      : log.status === 3
                        ? text("已取消", "Cancelled", "ملغى", "취소됨")
                        : text(
                            "状态未知",
                            "Unknown status",
                            "حالة غير معروفة",
                            "상태 알 수 없음",
                          )}
                </span>
              </td>
              <td dir="ltr">
                {formatMoney(quotaMoneyNano(log.quota_nano, log.quota), "call")}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
