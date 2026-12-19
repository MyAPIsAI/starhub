import { useResourceCatalog } from "../lib/api/resource";
import { Pencil } from "lucide-react";
import { Button } from "../components/ui/button";
import { ServiceGroupRoutingControl } from "./service-group-routing-control";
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
  const resourceQuery = useResourceCatalog();
  const resources = resourceQuery.isError ? undefined : resourceQuery.data;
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
              text("服务分组", "Service group", "مجموعة الخدمة"),
              text("倍率", "Multiplier", "المعامل"),
              text("可见范围", "Visibility", "النطاق"),
              text("关联资源实例数", "Resource instances", "الموارد المرتبطة"),
              text("状态", "Status", "الحالة"),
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
                  <details className="system-row-more">
                    <summary>
                      {text("更多配置", "More settings", "إعدادات أخرى")}
                    </summary>
                    <ServiceGroupRoutingControl
                      group={id}
                      id={group?.id ?? 0}
                      writable={writable}
                      policy={stats?.routing_policy}
                    />

                    <span className="sgm-targets">
                      {sla?.targets ? (
                        <bdi>
                          {sla.targets.success_rate_ppm !== null && (
                            <>
                              ≥{successPercent(sla.targets.success_rate_ppm)}%
                            </>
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

                    <bdi>{stats?.available_models ?? "—"}</bdi>

                    <bdi>{stats?.bound_keys ?? "—"}</bdi>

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
                  </details>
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
                  {resources?.snapshot
                    ? (() => {
                        const linked = resources.snapshot.instances.filter(
                          (row) =>
                            resources.placements[row.id]?.groupIds.includes(id),
                        );
                        const channels = new Map(
                          resources.snapshot.channels.map((channel) => [
                            channel.id,
                            channel.enabled,
                          ]),
                        );
                        const enabled = linked.filter(
                          (row) =>
                            resources.placements[row.id]?.enabled &&
                            channels.get(row.channelId) &&
                            row.status === "available",
                        ).length;
                        return (
                          <span>
                            {text("启用实例", "Enabled", "مفعلة")}{" "}
                            <bdi>
                              {enabled} / {linked.length}
                            </bdi>
                          </span>
                        );
                      })()
                    : "—"}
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
              <td colSpan={6}>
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
