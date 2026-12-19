import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import type { ResourceCatalog } from "../lib/resource-catalog";
import { useSettingsText } from "./settings-text";

export function SystemChannelList({
  catalog,
  refresh,
  refreshing,
  onDetail,
  onPlacement,
}: {
  catalog?: ResourceCatalog;
  refresh: () => void;
  refreshing: boolean;
  onDetail: (id: string) => void;
  onPlacement: (id: string, mode: "groups" | "mapping") => void;
}) {
  const { text } = useSettingsText();
  const [mode, setMode] = useState("channel");
  const [groupPage, setGroupPage] = useState(0);
  const [resourcePages, setResourcePages] = useState<Record<string, number>>(
    {},
  );
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [state, setState] = useState("");
  const snapshot = catalog?.snapshot;
  const channels = new Map(snapshot?.channels.map((row) => [row.id, row]));
  const groups = [
    ...new Set(
      Object.values(catalog?.placements ?? {}).flatMap((row) => row.groupIds),
    ),
  ].sort();
  const rows = (snapshot?.instances ?? []).filter(
    (row) =>
      (!group || catalog?.placements[row.id]?.groupIds.includes(group)) &&
      (!state || row.status === state) &&
      `${row.canonicalModel} ${row.upstreamModel} ${row.id} ${channels.get(row.channelId)?.name ?? ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = mode === "channel" ? row.channelId : row.canonicalModel;
    const bucket = grouped.get(key);
    if (bucket) bucket.push(row);
    else grouped.set(key, [row]);
  }
  if (!search && !group && !state && mode === "channel")
    for (const channel of snapshot?.channels ?? [])
      if (!grouped.has(channel.id)) grouped.set(channel.id, []);
  return (
    <div className="system-table-card" data-system-channel-list>
      <div className="system-channel-toolbar">
        <div className="system-segments">
          {["channel", "model"].map((value) => (
            <button
              key={value}
              aria-pressed={mode === value}
              onClick={() => {
                setMode(value);
                setGroupPage(0);
                setResourcePages({});
              }}
            >
              {value === "channel"
                ? text("按渠道查看", "By channel", "حسب القناة")
                : text("按模型查看", "By model", "حسب النموذج")}
            </button>
          ))}
        </div>
        <label className="system-channel-search">
          <Search size={14} aria-hidden="true" />
          <input
            aria-label={text(
              "搜索渠道、模型或资源",
              "Search channels, models or resources",
              "بحث القنوات أو النماذج أو الموارد",
            )}
            placeholder={text(
              "搜索渠道、模型或资源",
              "Search channels, models or resources",
              "بحث القنوات أو النماذج أو الموارد",
            )}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setGroupPage(0);
              setResourcePages({});
            }}
          />
        </label>
        <select
          aria-label={text("服务分组", "Service group", "مجموعة الخدمة")}
          value={group}
          onChange={(event) => {
            setGroup(event.target.value);
            setGroupPage(0);
            setResourcePages({});
          }}
        >
          <option value="">
            {text("全部服务分组", "All groups", "كل المجموعات")}
          </option>
          {groups.map((id) => (
            <option key={id}>{id}</option>
          ))}
        </select>
        <select
          aria-label={text("来源状态", "Source status", "حالة المصدر")}
          value={state}
          onChange={(event) => {
            setState(event.target.value);
            setGroupPage(0);
            setResourcePages({});
          }}
        >
          <option value="">
            {text("全部状态", "All statuses", "كل الحالات")}
          </option>
          <option value="available">
            {text("来源可用", "Available", "متاح")}
          </option>
          <option value="unavailable">
            {text("来源不可用", "Unavailable", "غير متاح")}
          </option>
          <option value="retired">
            {text("来源已下架", "Retired", "مسحوب")}
          </option>
        </select>
        <Button size="small" disabled={refreshing} onClick={refresh}>
          {text("刷新", "Refresh", "تحديث")}
        </Button>
        <Button size="small" variant="primary" asChild>
          <Link to="/admin?tab=channels">
            {text("渠道管理", "Manage channels", "إدارة القنوات")}
          </Link>
        </Button>
      </div>
      {[...grouped]
        .slice(
          Math.min(groupPage, Math.max(0, Math.ceil(grouped.size / 20) - 1)) *
            20,
          (Math.min(groupPage, Math.max(0, Math.ceil(grouped.size / 20) - 1)) +
            1) *
            20,
        )
        .map(([id, instances]) => {
          const sectionKey = `${mode}:${id}`;
          const resourcePage = Math.min(
            resourcePages[sectionKey] ?? 0,
            Math.max(0, Math.ceil(instances.length / 20) - 1),
          );
          const channel = mode === "channel" ? channels.get(id) : undefined;
          const groupIds = [
            ...new Set(
              instances.flatMap(
                (row) => catalog?.placements[row.id]?.groupIds ?? [],
              ),
            ),
          ];
          const enabled = instances.filter(
            (row) =>
              catalog?.placements[row.id]?.enabled &&
              channels.get(row.channelId)?.enabled &&
              row.status === "available",
          ).length;
          return (
            <details
              className="system-channel-row"
              key={sectionKey}
              onToggle={(event) => {
                const open = event.currentTarget.open;
                setExpanded((previous) => ({
                  ...previous,
                  [sectionKey]: open,
                }));
              }}
            >
              <summary>
                <span>
                  <strong>
                    <ChevronRight size={14} aria-hidden="true" />{" "}
                    {channel?.name ?? id}
                  </strong>
                  <small>
                    <bdi>{id}</bdi>
                    {channel ? ` · ${channel.provider}` : ""}
                  </small>
                </span>
                <span>
                  {channel?.provider ??
                    text("资源模型", "Resource model", "نموذج المورد")}
                </span>
                <span className="system-badges">
                  {groupIds.map((value) => (
                    <span key={value}>
                      <bdi>{value}</bdi>
                    </span>
                  ))}
                </span>
                <span>
                  {text("启用实例", "Enabled instances", "موارد مفعلة")}{" "}
                  <bdi>
                    {enabled} / {instances.length}
                  </bdi>
                </span>
              </summary>
              <div className="system-channel-children">
                {expanded[sectionKey] &&
                  instances
                    .slice(resourcePage * 20, (resourcePage + 1) * 20)
                    .map((row) => (
                      <div
                        className="system-channel-resource"
                        key={row.id}
                        data-resource-id={row.id}
                      >
                        <div>
                          <strong>
                            <bdi>
                              {mode === "channel"
                                ? row.canonicalModel
                                : (channels.get(row.channelId)?.name ??
                                  row.channelId)}
                            </bdi>
                          </strong>
                          <code>
                            {row.upstreamModel} · {row.id}
                          </code>
                          <small>
                            {row.status === "available"
                              ? text(
                                  "来源可用",
                                  "Source available",
                                  "المصدر متاح",
                                )
                              : row.status === "retired"
                                ? text(
                                    "来源已下架",
                                    "Source retired",
                                    "المصدر مسحوب",
                                  )
                                : text(
                                    "来源不可用",
                                    "Source unavailable",
                                    "المصدر غير متاح",
                                  )}
                          </small>
                        </div>
                        <span className="system-row-actions">
                          <Button size="small" onClick={() => onDetail(row.id)}>
                            {text("详情", "Details", "التفاصيل")}
                          </Button>
                          <Button
                            size="small"
                            onClick={() => onPlacement(row.id, "mapping")}
                          >
                            {text(
                              "配置资源",
                              "Configure resource",
                              "إعداد المورد",
                            )}
                          </Button>
                        </span>
                      </div>
                    ))}
                {expanded[sectionKey] && instances.length > 20 && (
                  <div className="system-list-pagination">
                    <Button
                      size="small"
                      disabled={resourcePage === 0}
                      onClick={() =>
                        setResourcePages((previous) => ({
                          ...previous,
                          [sectionKey]: resourcePage - 1,
                        }))
                      }
                    >
                      {text("上一页", "Previous", "السابق")}
                    </Button>
                    <span>
                      {resourcePage + 1} / {Math.ceil(instances.length / 20)}
                    </span>
                    <Button
                      size="small"
                      disabled={(resourcePage + 1) * 20 >= instances.length}
                      onClick={() =>
                        setResourcePages((previous) => ({
                          ...previous,
                          [sectionKey]: resourcePage + 1,
                        }))
                      }
                    >
                      {text("下一页", "Next", "التالي")}
                    </Button>
                  </div>
                )}
              </div>
            </details>
          );
        })}
      {grouped.size > 20 && (
        <div className="system-list-pagination">
          <Button
            size="small"
            disabled={groupPage <= 0}
            onClick={() => setGroupPage(Math.max(0, groupPage - 1))}
          >
            {text("上一页", "Previous", "السابق")}
          </Button>
          <span>
            {Math.min(groupPage + 1, Math.ceil(grouped.size / 20))} /{" "}
            {Math.ceil(grouped.size / 20)}
          </span>
          <Button
            size="small"
            disabled={(groupPage + 1) * 20 >= grouped.size}
            onClick={() => setGroupPage(groupPage + 1)}
          >
            {text("下一页", "Next", "التالي")}
          </Button>
        </div>
      )}
      {catalog && !grouped.size && (
        <p className="system-empty">
          {text("没有匹配的资源", "No matching resources", "لا موارد مطابقة")}
        </p>
      )}
    </div>
  );
}
