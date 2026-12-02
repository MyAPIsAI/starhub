import { Pencil } from "lucide-react";
import { Button } from "../components/ui/button";
import {
  configuredGroupRatio,
  validGroupDefinitionID,
  type ServiceGroupCatalog,
} from "../lib/service-group-config";
import { readServiceLevel, successPercent } from "../lib/service-level";
import { useSettingsText } from "./settings-text";

export function ServiceGroupTable({
  data,
  ids,
  writable,
  onEdit,
  onToggle,
}: {
  data: ServiceGroupCatalog;
  ids: string[];
  writable: boolean;
  onEdit: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const { text } = useSettingsText();
  const groups = new Map(data.groups.map((group) => [group.group_id, group]));
  return (
    <div
      className="cm-table sgm-table"
      role="region"
      tabIndex={0}
      aria-label={text(
        "分组配置表，可横向滚动",
        "Group configuration table, horizontally scrollable",
        "جدول إعدادات المجموعات قابل للتمرير أفقيًا",
      )}
    >
      <table>
        <thead>
          <tr>
            {[
              text("分组", "Group", "المجموعة"),
              text("可见范围", "Visibility", "النطاق"),
              text("售价倍率", "Price multiplier", "معامل السعر"),
              text("档位 / 质量", "Tier / quality", "المستوى / الجودة"),
              text("公开指标", "Published targets", "الأهداف المنشورة"),
              text("可用模型", "Available models", "النماذج المتاحة"),
              text("绑定密钥", "Bound keys", "المفاتيح المرتبطة"),
              text("状态页", "Status page", "صفحة الحالة"),
              text("启用", "Enabled", "مفعلة"),
              text("操作", "Actions", "الإجراءات"),
            ].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ids.map((id) => {
            const group = groups.get(id);
            const ratio = configuredGroupRatio(data, id);
            const stats =
              data.overview &&
              Object.prototype.hasOwnProperty.call(data.overview, id)
                ? data.overview[id]
                : undefined;
            const sla = readServiceLevel(group?.sla);
            const editable =
              writable &&
              validGroupDefinitionID(id) &&
              (!group || group.revision < Number.MAX_SAFE_INTEGER);
            return (
              <tr
                key={id}
                data-config-group={id}
                className={group && !group.enabled ? "sgm-disabled" : undefined}
              >
                <td>
                  <button
                    className="sgm-group-name"
                    disabled={!editable}
                    onClick={() => onEdit(id)}
                    title={`${id} · ${group ? `v${group.revision}` : text("未登记定义", "No definition", "دون تعريف")}`}
                  >
                    <span
                      className={`sgm-group-badge ${group?.visibility === "custom" ? "is-custom" : ""}`}
                    >
                      <bdi>{group?.name || id}</bdi>
                    </span>
                    {group?.description && (
                      <span className="sgm-description">
                        {group.description}
                      </span>
                    )}
                  </button>
                  {!group && (
                    <small>
                      {text(
                        "仅有倍率，未登记定义",
                        "Ratio only; no definition",
                        "معامل فقط دون تعريف",
                      )}
                    </small>
                  )}
                </td>
                <td>
                  {group ? (
                    <span
                      className={`sgm-scope ${group.visibility === "custom" ? "is-custom" : ""}`}
                    >
                      {group.visibility === "common" ? (
                        text("通用", "Common", "عام")
                      ) : (
                        <>
                          {text("定制", "Custom", "مخصص")} ·{" "}
                          {group.account_ids.length}
                        </>
                      )}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <bdi className="sgm-ratio">
                    {ratio === undefined ? "—" : `${ratio}×`}
                  </bdi>
                  {group &&
                    (ratio === undefined ||
                      Number(group.multiplier) !== ratio) && (
                      <small className="sgm-ratio-difference">
                        {text("定义", "Stored", "التعريف")}:{" "}
                        <bdi>{group.multiplier}×</bdi>
                      </small>
                    )}
                </td>
                <td>
                  <span
                    className="sgm-muted"
                    title={text(
                      "服务器尚未提供独立档位和质量配置",
                      "Separate tier and quality settings are not available on this server",
                      "لا توجد إعدادات مستقلة للمستوى والجودة",
                    )}
                  >
                    —
                  </span>
                </td>
                <td>
                  <span className="sgm-targets">
                    {sla?.targets ? (
                      <bdi>
                        {sla.targets.success_rate_ppm !== null && (
                          <>≥{successPercent(sla.targets.success_rate_ppm)}%</>
                        )}
                        {sla.targets.success_rate_ppm !== null &&
                          sla.targets.p95_latency_ms !== null &&
                          " · "}
                        {sla.targets.p95_latency_ms !== null && (
                          <>≤{sla.targets.p95_latency_ms} ms</>
                        )}
                      </bdi>
                    ) : (
                      "—"
                    )}
                  </span>
                </td>
                <td className="sgm-number">
                  <bdi>{stats?.available_models ?? "—"}</bdi>
                </td>
                <td className="sgm-number">
                  <bdi>{stats?.bound_keys ?? "—"}</bdi>
                </td>
                <td>
                  {stats ? (
                    <span
                      className={
                        stats.status_included
                          ? "sgm-status-included"
                          : "sgm-muted"
                      }
                    >
                      {stats.status_included
                        ? text("计入", "Included", "مدرجة")
                        : text("不计入", "Excluded", "غير مدرجة")}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {group ? (
                    <button
                      type="button"
                      className="sgm-toggle"
                      role="switch"
                      aria-checked={group.enabled}
                      aria-label={`${text("启用服务分组", "Enable service group", "تفعيل مجموعة الخدمة")} ${group.name}`}
                      disabled={
                        !editable ||
                        !Number.isFinite(Number(group.multiplier)) ||
                        Number(group.multiplier) <= 0 ||
                        Number(group.multiplier) > 100
                      }
                      onClick={() => onToggle(id)}
                    >
                      <span />
                    </button>
                  ) : (
                    <span className="sgm-muted">—</span>
                  )}
                </td>
                <td>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`${text("编辑分组", "Edit group", "تحرير المجموعة")} ${id}`}
                    disabled={!editable}
                    onClick={() => onEdit(id)}
                  >
                    <Pencil size={15} />
                  </Button>
                </td>
              </tr>
            );
          })}
          {!ids.length && (
            <tr>
              <td colSpan={10}>
                {text(
                  "暂无匹配分组",
                  "No matching groups",
                  "لا مجموعات مطابقة",
                )}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
