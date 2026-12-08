import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Boxes, Network } from "lucide-react";
import { Button } from "../components/ui/button";
import { VendorMark } from "../components/vendor-mark";
import type { ResourceInstance } from "../config/models";
import type { ResourceCatalog } from "../lib/resource-catalog";
import { resolveVendor } from "../lib/api/usage";
import { useServiceGroupCatalog } from "../lib/api/service-group";
import {
  groupResourceInventory,
  type ResourceInventoryMode,
} from "../lib/resource-inventory-browser";
import { useSettingsText } from "./settings-text";
import "./resource-inventory-browser.css";

export function ResourceInventoryBrowser({
  catalog,
  rows,
  filterKey,
  filtered,
  onDetail,
  onPlacement,
}: {
  catalog: ResourceCatalog;
  rows: ResourceInstance[];
  filterKey: string;
  filtered: boolean;
  onDetail: (id: string) => void;
  onPlacement: (id: string, mode: "groups" | "mapping") => void;
}) {
  const { text } = useSettingsText();
  const groupCatalog = useServiceGroupCatalog(true);
  const groupNames = new Map(
    groupCatalog.data?.groups.map((group) => [group.group_id, group.name]),
  );
  const [mode, setMode] = useState<ResourceInventoryMode>("model");
  const [selection, setSelection] = useState({ model: "", channel: "" });
  const [pagination, setPagination] = useState({ key: "", page: 0 });
  const index = useRef<HTMLDivElement>(null);
  const channels = catalog.snapshot?.channels ?? [];
  const channelMap = new Map(channels.map((channel) => [channel.id, channel]));
  const groups = groupResourceInventory(mode, rows, channels, !filtered);
  const selected =
    groups.find((group) => group.id === selection[mode]) ?? groups[0];
  const selectedRows = selected?.rows ?? [];
  const channelCounts = new Map<string, number>();
  for (const row of selectedRows)
    channelCounts.set(
      row.channelId,
      (channelCounts.get(row.channelId) ?? 0) + 1,
    );
  const pageKey = JSON.stringify([mode, selected?.id, filterKey]);
  useEffect(() => {
    setPagination({ key: pageKey, page: 0 });
  }, [pageKey]);
  const pages = Math.max(1, Math.ceil(selectedRows.length / 20));
  const page = Math.min(
    pagination.key === pageKey ? pagination.page : 0,
    pages - 1,
  );
  const pageRows = selectedRows.slice(page * 20, page * 20 + 20);
  const sections =
    mode === "model"
      ? groupResourceInventory("channel", pageRows, channels)
      : [
          {
            id: selected?.id ?? "",
            name: selected?.name ?? "",
            rows: pageRows,
          },
        ];
  const selectedChannel =
    mode === "channel" ? channelMap.get(selected?.id ?? "") : undefined;
  const count = (amount: number) =>
    text(
      `${amount} 个资源实例`,
      `${amount} resource instances`,
      `${amount} موارد`,
    );
  const statusLabel = (value: ResourceInstance["status"]) =>
    value === "available"
      ? text("来源可用", "Source available", "المصدر متاح")
      : value === "retired"
        ? text("来源已下架", "Source retired", "أزيل من المصدر")
        : text("来源不可用", "Source unavailable", "المصدر غير متاح");
  const channelState = (enabled: boolean) =>
    enabled
      ? text("渠道启用", "Channel enabled", "القناة مفعلة")
      : text("渠道停用", "Channel disabled", "القناة معطلة");
  const choose = (id: string) =>
    setSelection((previous) => ({ ...previous, [mode]: id }));
  const navigateIndex = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [
      ...(index.current?.querySelectorAll<HTMLButtonElement>("button") ?? []),
    ];
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    if (current < 0) return;
    const target =
      event.key === "ArrowDown"
        ? Math.min(current + 1, buttons.length - 1)
        : event.key === "ArrowUp"
          ? Math.max(0, current - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : -1;
    if (target < 0) return;
    event.preventDefault();
    buttons[target]?.focus();
    buttons[target]?.click();
  };
  const resourceCard = (row: ResourceInstance) => {
    const placement = catalog.placements[row.id];
    const channel = channelMap.get(row.channelId);
    return (
      <article
        key={row.id}
        className="ri-resource-card"
        data-resource-id={row.id}
      >
        <header>
          <div>
            <h3>
              <bdi>{row.canonicalModel}</bdi>
            </h3>
            <p className="ri-card-channel">
              {text("所属渠道", "Channel", "القناة")}:{" "}
              <bdi>{channel?.name ?? row.channelId}</bdi>
            </p>
            <code className="ri-card-id" dir="ltr">
              {row.id}
            </code>
          </div>
          <span
            className={`ri-resource-badge ${row.status === "available" ? "is-available" : "is-muted"}`}
          >
            {statusLabel(row.status)}
          </span>
        </header>
        <div className="ri-card-placement">
          <p>
            {placement?.enabled
              ? text(
                  `已投放分组 ${placement.groupIds.length} 个`,
                  `${placement.groupIds.length} placement groups`,
                  `${placement.groupIds.length} مجموعات نشر`,
                )
              : text(
                  `已配置分组 ${placement?.groupIds.length ?? 0} 个 · 投放停用`,
                  `${placement?.groupIds.length ?? 0} configured groups · Placement disabled`,
                  `${placement?.groupIds.length ?? 0} مجموعات مُعدة · النشر معطل`,
                )}
          </p>
          <div className="ri-resource-tags">
            {(placement?.groupIds ?? []).map((id) => (
              <span key={id}>
                <bdi>{groupNames.get(id) ?? id}</bdi>
              </span>
            ))}
            {!placement?.groupIds.length && (
              <span>
                {text(
                  "尚未配置分组",
                  "No groups configured",
                  "لم يتم إعداد مجموعات",
                )}
              </span>
            )}
          </div>
          <div className="ri-card-actions">
            <Button onClick={() => onPlacement(row.id, "groups")}>
              {text("管理分组", "Manage groups", "إدارة المجموعات")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => onPlacement(row.id, "mapping")}
            >
              {text("管理映射", "Manage mapping", "إدارة الربط")}
            </Button>
          </div>
        </div>
        <details className="ri-resource-technical">
          <summary>
            {text(
              "资源技术详情",
              "Resource technical details",
              "التفاصيل التقنية للمورد",
            )}
          </summary>
          <dl>
            {[
              [
                text("上游模型", "Upstream model", "نموذج المنبع"),
                row.upstreamModel,
              ],
              [
                text("协议", "Protocols", "البروتوكولات"),
                row.protocols.join(" / ") || "—",
              ],
              [
                text("能力", "Capabilities", "القدرات"),
                row.capabilities.join(" / ") || "—",
              ],
              [
                text("上下文长度", "Context length", "طول السياق"),
                row.contextLength.toLocaleString(),
              ],
              [
                text("区域", "Region", "المنطقة"),
                catalog.regions[row.region]?.name ??
                  (row.region ||
                    text("未知区域", "Unknown region", "منطقة غير معروفة")),
              ],
              [
                text("来源延迟", "Source latency", "زمن استجابة المصدر"),
                `${row.latencyMs} ms`,
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
          <Button variant="ghost" onClick={() => onDetail(row.id)}>
            {text("资源详情", "Resource details", "تفاصيل المورد")}
          </Button>
        </details>
      </article>
    );
  };
  return (
    <section
      className="ri-browser"
      aria-label={text("服务器资源列表", "Server inventory", "مخزون الخادم")}
    >
      <div
        className="ri-browser-toolbar"
        role="group"
        aria-label={text("资源查看方式", "Resource view", "طريقة عرض الموارد")}
      >
        <Button
          variant={mode === "model" ? "primary" : "secondary"}
          aria-pressed={mode === "model"}
          onClick={() => setMode("model")}
        >
          <Boxes size={15} aria-hidden="true" />
          {text("按模型展示", "By model", "حسب النموذج")}
        </Button>
        <Button
          variant={mode === "channel" ? "primary" : "secondary"}
          aria-pressed={mode === "channel"}
          onClick={() => setMode("channel")}
        >
          <Network size={15} aria-hidden="true" />
          {text("按渠道展示", "By channel", "حسب القناة")}
        </Button>
      </div>
      <div className="ri-browser-layout">
        <aside
          className="ri-browser-index"
          aria-label={
            mode === "model"
              ? text("模型目录", "Model index", "دليل النماذج")
              : text("渠道目录", "Channel index", "دليل القنوات")
          }
        >
          <div className="ri-browser-index-heading">
            {mode === "model"
              ? text("模型", "Models", "النماذج")
              : text("渠道", "Channels", "القنوات")}{" "}
            · {groups.length}
          </div>
          <div
            ref={index}
            className="ri-browser-options"
            onKeyDown={navigateIndex}
          >
            {groups.map((group) => (
              <button
                key={group.id}
                type="button"
                data-inventory-group={group.id}
                aria-pressed={group.id === selected?.id}
                onClick={() => choose(group.id)}
              >
                {mode === "model" ? (
                  <VendorMark vendor={resolveVendor(group.id)} />
                ) : (
                  <span className="ri-resource-icon" aria-hidden="true">
                    <Network size={17} />
                  </span>
                )}
                <span>
                  <strong>
                    <bdi>{group.name}</bdi>
                  </strong>
                  {mode === "channel" && <code dir="ltr">{group.id}</code>}
                  <small>{count(group.rows.length)}</small>
                </span>
              </button>
            ))}
          </div>
        </aside>
        <div className="ri-browser-content">
          {selected && (
            <section className="ri-browser-summary">
              <div className="ri-browser-title">
                {mode === "model" ? (
                  <VendorMark
                    key={selected.id}
                    vendor={resolveVendor(selected.id)}
                  />
                ) : (
                  <span className="ri-resource-icon" aria-hidden="true">
                    <Network size={20} />
                  </span>
                )}
                <h2>
                  <bdi>{selected.name}</bdi>
                </h2>
              </div>
              <div className="ri-resource-tags">
                <span>{count(selectedRows.length)}</span>
                {mode === "model" && (
                  <span>
                    {text(
                      `${channelCounts.size} 个渠道`,
                      `${channelCounts.size} channels`,
                      `${channelCounts.size} قنوات`,
                    )}
                  </span>
                )}
                {selectedChannel && (
                  <span
                    className={
                      selectedChannel.enabled ? "is-available" : "is-muted"
                    }
                  >
                    {channelState(selectedChannel.enabled)}
                  </span>
                )}
                {selectedChannel?.provider && (
                  <span>
                    <bdi>{selectedChannel.provider}</bdi>
                  </span>
                )}
              </div>
              <p>
                {text(
                  "投放配置仅作用于所选资源实例，保存后仍需单独预览和发布。",
                  "Placements apply to individual resource instances. Preview and publication remain separate after saving.",
                  "تطبق إعدادات النشر على كل مورد على حدة. تبقى المعاينة والتفعيل خطوتين منفصلتين بعد الحفظ.",
                )}
              </p>
            </section>
          )}
          {sections.map((section) => (
            <section className="ri-resource-section" key={section.id}>
              {mode === "model" && (
                <header className="ri-resource-section-heading">
                  <div>
                    <strong>
                      <bdi>{section.name}</bdi>
                    </strong>
                    <span
                      className={
                        channelMap.get(section.id)?.enabled
                          ? "is-available"
                          : "is-muted"
                      }
                    >
                      {channelState(
                        Boolean(channelMap.get(section.id)?.enabled),
                      )}
                    </span>
                  </div>
                  <small>{count(channelCounts.get(section.id) ?? 0)}</small>
                </header>
              )}
              {section.rows.map(resourceCard)}
            </section>
          ))}
          {!selectedRows.length && (
            <p className="ri-empty">
              {text(
                "没有匹配资源。",
                "No matching resources.",
                "لا توجد موارد مطابقة.",
              )}
            </p>
          )}
          <nav
            className="ri-pagination"
            aria-label={text(
              "资源分页",
              "Inventory pagination",
              "صفحات المخزون",
            )}
          >
            <Button
              disabled={page === 0}
              onClick={() => setPagination({ key: pageKey, page: page - 1 })}
            >
              {text("上一页", "Previous", "السابق")}
            </Button>
            <span>
              {page + 1} / {pages} · {selectedRows.length}
            </span>
            <Button
              disabled={page >= pages - 1}
              onClick={() => setPagination({ key: pageKey, page: page + 1 })}
            >
              {text("下一页", "Next", "التالي")}
            </Button>
          </nav>
        </div>
      </div>
    </section>
  );
}
