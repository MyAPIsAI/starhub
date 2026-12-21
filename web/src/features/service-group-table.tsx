import { useResourceCatalog } from "../lib/api/resource";
import { Button } from "../components/ui/button";
import {
  configuredGroupRatio,
  validGroupDefinitionID,
  validGroupMultiplier,
  type ServiceGroupCatalog,
} from "../lib/service-group-config";
import { useSettingsText } from "./settings-text";

export function ServiceGroupTable({
  data,
  ids,
  writable,
  onEdit,
  onToggle,
  loading,
}: {
  data?: ServiceGroupCatalog;
  ids: string[];
  writable: boolean;
  onEdit: (id: string) => void;
  onToggle: (id: string) => void;
  loading?: boolean;
}) {
  const { text } = useSettingsText();
  const resourceQuery = useResourceCatalog();
  const resources = resourceQuery.isError ? undefined : resourceQuery.data;
  const groups = new Map(data?.groups.map((group) => [group.group_id, group]));
  const counts = new Map<string, { enabled: number; total: number }>();
  const channels = new Map(
    resources?.snapshot?.channels.map((channel) => [
      channel.id,
      channel.enabled,
    ]),
  );
  for (const row of resources?.snapshot?.instances ?? []) {
    const placement = resources?.placements[row.id];
    for (const id of placement?.groupIds ?? []) {
      const count = counts.get(id) ?? { enabled: 0, total: 0 };
      count.total++;
      if (
        placement?.enabled &&
        channels.get(row.channelId) &&
        row.status === "available"
      )
        count.enabled++;
      counts.set(id, count);
    }
  }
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
        <colgroup>
          {[22, 13, 22.7, 28.3, 7.5, 6.5].map((width, index) => (
            <col key={index} style={{ width: `${width}%` }} />
          ))}
        </colgroup>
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
            const ratio = data && configuredGroupRatio(data, id);
            const editable =
              writable &&
              validGroupDefinitionID(id) &&
              (!group || group.revision < Number.MAX_SAFE_INTEGER);
            const count = resources?.snapshot
              ? (counts.get(id) ?? { enabled: 0, total: 0 })
              : undefined;
            return (
              <tr
                key={id}
                data-config-group={id}
                className={group && !group.enabled ? "sgm-disabled" : undefined}
              >
                <td>
                  <button
                    type="button"
                    className="sgm-group-name"
                    disabled={!editable}
                    onClick={() => onEdit(id)}
                    title={`${id} · ${group ? `v${group.revision}` : text("未登记定义", "No definition", "دون تعريف")}`}
                  >
                    <bdi>{group?.name || id}</bdi>
                  </button>
                  {!group && (
                    <small className="sgm-muted">
                      {text(
                        "仅有倍率，未登记定义",
                        "Ratio only; no definition",
                        "معامل فقط دون تعريف",
                      )}
                    </small>
                  )}
                </td>
                <td>
                  <bdi className="sgm-ratio">
                    {ratio === undefined
                      ? "—"
                      : `${Number.isInteger(ratio) ? ratio.toFixed(1) : ratio}×`}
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
                    group.visibility === "common" ? (
                      text("通用", "Common", "عام")
                    ) : (
                      <span>
                        {text("指定账号", "Selected accounts", "حسابات محددة")}{" "}
                        · <bdi>{group.account_ids.length}</bdi>
                      </span>
                    )
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {count ? (
                    <>
                      <span>
                        {text("启用实例", "Enabled", "مفعلة")}{" "}
                        <bdi>
                          {count.enabled} / {count.total}
                        </bdi>
                      </span>
                      {count.enabled === 0 && (
                        <small className="sgm-resource-hint">
                          {text(
                            "请检查实例的分组、标准模型映射和启用状态。",
                            "Check instance groups, standard-model mapping and enabled state.",
                            "تحقق من مجموعات الموارد وربط النماذج القياسية وحالة التفعيل.",
                          )}
                        </small>
                      )}
                    </>
                  ) : (
                    <span
                      className="sgm-muted"
                      title={text(
                        "资源目录未确认或尚未导入",
                        "Resource directory unconfirmed or not imported",
                        "دليل الموارد غير مؤكد أو لم يُستورد",
                      )}
                    >
                      —
                    </span>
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
                        !editable || !validGroupMultiplier(group.multiplier)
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
                    size="small"
                    variant="secondary"
                    className="sgm-row-edit"
                    aria-label={`${text("编辑分组", "Edit group", "تحرير المجموعة")} ${id}`}
                    disabled={!editable}
                    onClick={() => onEdit(id)}
                  >
                    {text("编辑", "Edit", "تحرير")}
                  </Button>
                </td>
              </tr>
            );
          })}
          {!ids.length && (
            <tr>
              <td colSpan={6}>
                {loading
                  ? text(
                      "正在读取分组配置…",
                      "Loading group configuration…",
                      "جارٍ تحميل إعدادات المجموعات…",
                    )
                  : !data
                    ? text(
                        "分组配置未确认",
                        "Group configuration unconfirmed",
                        "إعداد المجموعة غير مؤكد",
                      )
                    : text(
                        "暂无服务分组",
                        "No service groups",
                        "لا توجد مجموعات خدمة",
                      )}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
