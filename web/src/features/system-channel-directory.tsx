import { toast } from "sonner";
import { useState } from "react";
import { ChevronRight, PanelRightOpen, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { ConfirmDialog, Drawer } from "../components/ui/overlay";
import { useAdminChannels, type AdminChannel } from "../lib/api/admin";
import { useDeleteChannel } from "../lib/api/channel";
import { useServiceGroupCatalog } from "../lib/api/service-group";
import { useRoutingSyncStatus } from "../lib/api/routing-sync";
import {
  browseSystemChannels,
  channelGroups,
  knownChannelResources,
  type DirectoryRow,
} from "../lib/system-channel-directory";
import { channelTypeOption } from "../lib/channel-types";
import { ChannelProbeControls } from "./channel-probe-controls";
import { ChannelStatusControl } from "./channel-status-control";
import { ModelRowMenu } from "./model-row-menu";
import { useSettingsText } from "./settings-text";
import "./system-channel-directory.css";
import { ChannelInstances } from "./channel-instances";
import { NativeChannelEditor } from "./native-channel-editor";
import { NativeChannelResourceRow } from "./native-channel-resource-row";
import { newChannelDraft, savedChannelDraft } from "../lib/channel-editor";

export function SystemChannelDirectory({
  refreshResources,
}: {
  refreshResources: () => Promise<unknown>;
}) {
  const { text } = useSettingsText();
  const query = useAdminChannels(),
    groupQuery = useServiceGroupCatalog(true),
    routingQuery = useRoutingSyncStatus();
  const [view, setView] = useState<"channel" | "model">("channel"),
    [search, setSearch] = useState(""),
    [group, setGroup] = useState(""),
    [status, setStatus] = useState(""),
    [page, setPage] = useState(0),
    [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState("");
  const [instances, setInstances] = useState<{
    channel: AdminChannel;
    model?: string;
  } | null>(null);
  const [editor, setEditor] = useState<{ channel?: AdminChannel } | null>(null);
  const notify = (message: string, failed = false) => {
    setNotice(message);
    if (failed) toast.error(message, { position: "top-center" });
    else toast.success(message, { position: "top-center" });
  };
  const channels = query.isError ? undefined : query.data;
  const routing = routingQuery.isError ? undefined : routingQuery.data;
  const names = new Map(
    groupQuery.isError
      ? []
      : groupQuery.data?.groups.map((g) => [g.group_id, g.name]),
  );
  const groupIDs = [
    ...new Set([
      ...(channels ?? []).flatMap(channelGroups),
      ...(channels ?? []).flatMap((channel) =>
        (knownChannelResources(channel)?.rows ?? []).flatMap((resource) =>
          Array.isArray(resource.groups)
            ? resource.groups.filter(
                (id) => typeof id === "string" && !!id.trim(),
              )
            : [],
        ),
      ),
      ...(group ? [group] : []),
    ]),
  ].sort();
  const rows = browseSystemChannels(
    channels ?? [],
    view,
    search,
    group,
    status,
  );
  const pages = Math.max(1, Math.ceil(rows.length / 20)),
    currentPage = Math.min(page, pages - 1);
  const refresh = async () => {
    setRefreshing(true);
    setNotice("");
    try {
      await Promise.allSettled([
        query.refetch(),
        groupQuery.refetch(),
        routingQuery.refetch(),
        refreshResources(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };
  const filter = (action: () => void) => {
    action();
    setPage(0);
  };
  const unknown = text("未确认", "Unconfirmed", "غير مؤكد");
  return (
    <div className="system-channel-directory" data-channel-directory>
      <div className="scd-source-strip">
        <span>
          {text("资源目录", "Resource directory", "دليل الموارد")}{" "}
          <strong>
            {text("本地网关", "Local gateway", "البوابة المحلية")}
          </strong>
        </span>
        <span>
          {text("路由快照来源", "Routing snapshot", "لقطة التوجيه")}{" "}
          <strong>
            {!routing
              ? unknown
              : routing.loaded_snapshot
                ? text("服务端快照", "Server snapshot", "لقطة الخادم")
                : text(
                    "未加载快照",
                    "No loaded snapshot",
                    "لا توجد لقطة محملة",
                  )}
          </strong>
        </span>
        <span>
          {text("当前路由", "Routing state", "حالة التوجيه")}{" "}
          <strong>
            {!routing
              ? unknown
              : routing.synchronization.serving_process.stale
                ? text(
                    "快照待同步",
                    "Snapshot awaiting sync",
                    "اللقطة تنتظر المزامنة",
                  )
                : text("服务端规则", "Server rules", "قواعد الخادم")}
          </strong>
        </span>
      </div>
      <section className="scd-card">
        <div className="scd-toolbar">
          <div
            className="system-segments scd-segments"
            role="group"
            aria-label={text("渠道浏览方式", "Channel view", "عرض القنوات")}
          >
            {(["channel", "model"] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-pressed={view === mode}
                onClick={() => filter(() => setView(mode))}
              >
                {mode === "channel"
                  ? text("按渠道查看", "By channel", "حسب القناة")
                  : text("按模型查看", "By model", "حسب النموذج")}
              </button>
            ))}
          </div>
          <label className="scd-search">
            <Search size={14} aria-hidden="true" />
            <input
              aria-label={text(
                "搜索渠道、模型或资源编号",
                "Search channels, models or resource IDs",
                "ابحث عن القنوات أو النماذج أو معرفات الموارد",
              )}
              placeholder={text(
                "搜索渠道、模型或资源编号",
                "Search channels, models or resource IDs",
                "ابحث عن القنوات أو النماذج أو معرفات الموارد",
              )}
              value={search}
              onChange={(e) => filter(() => setSearch(e.target.value))}
            />
          </label>
          <select
            aria-label={text("服务分组", "Service group", "مجموعة الخدمة")}
            value={group}
            onChange={(e) => filter(() => setGroup(e.target.value))}
          >
            <option value="">
              {text("全部服务分组", "All groups", "كل المجموعات")}
            </option>
            {groupIDs.map((id) => (
              <option key={id} value={id}>
                {names.get(id) || id}
              </option>
            ))}
          </select>
          <select
            aria-label={text("渠道状态", "Channel status", "حالة القناة")}
            value={status}
            onChange={(e) => filter(() => setStatus(e.target.value))}
          >
            {[
              ["", text("全部状态", "All statuses", "كل الحالات")],
              ["enabled", text("全部启用", "Enabled", "مفعلة")],
              ["partial", text("部分启用", "Partial", "جزئية")],
              ["closed", text("关闭", "Closed", "متوقفة")],
              ["unknown", unknown],
            ].map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <div className="scd-toolbar-actions">
            <Button
              size="small"
              disabled={refreshing || query.isFetching}
              onClick={() => void refresh()}
            >
              {text("刷新", "Refresh", "تحديث")}
            </Button>
            <Button
              size="small"
              variant="primary"
              onClick={() => setEditor({})}
            >
              {text("新增渠道", "New channel", "قناة جديدة")}
            </Button>
          </div>
        </div>
        {notice && (
          <p className="scd-notice sr-only" role="status">
            {notice}
          </p>
        )}
        {query.isError && (
          <p className="scd-notice" role="alert">
            {text(
              "渠道读取失败，旧数据已隐藏，请刷新重试。",
              "Channels could not be read. Cached data is hidden; refresh to retry.",
              "تعذرت قراءة القنوات. أُخفيت البيانات السابقة؛ حدّث للمحاولة.",
            )}
          </p>
        )}
        {rows.slice(currentPage * 20, (currentPage + 1) * 20).map((row) => (
          <ChannelDirectoryRow
            key={row.key}
            row={row}
            groupNames={names}
            onNotice={notify}
            onEdit={(channel) => setEditor({ channel })}
            onInstances={(channel, model) => setInstances({ channel, model })}
          />
        ))}
        {!rows.length && (
          <p className="scd-empty" role="status">
            {query.isPending
              ? text(
                  "正在读取渠道…",
                  "Loading channels…",
                  "جارٍ تحميل القنوات…",
                )
              : channels
                ? text(
                    "没有匹配的渠道资源",
                    "No matching channel resources",
                    "لا توجد موارد قنوات مطابقة",
                  )
                : unknown}
          </p>
        )}
        {pages > 1 && (
          <div className="system-list-pagination">
            <span>
              {currentPage + 1} / {pages}
            </span>
            <Button
              size="small"
              disabled={!currentPage}
              onClick={() => setPage(currentPage - 1)}
            >
              {text("上一页", "Previous", "السابق")}
            </Button>
            <Button
              size="small"
              disabled={currentPage >= pages - 1}
              onClick={() => setPage(currentPage + 1)}
            >
              {text("下一页", "Next", "التالي")}
            </Button>
          </div>
        )}
      </section>
      {instances && (
        <ChannelInstances
          key={instances.channel.id}
          channel={instances.channel}
          model={instances.model}
          onClose={() => setInstances(null)}
        />
      )}
      {editor && (
        <NativeChannelEditor
          initialValue={
            editor.channel
              ? savedChannelDraft(editor.channel)
              : newChannelDraft()
          }
          channel={editor.channel}
          onClose={() => setEditor(null)}
        />
      )}
    </div>
  );
}
function ChannelDirectoryRow({
  row,
  groupNames,
  onNotice,
  onEdit,
  onInstances,
}: {
  row: DirectoryRow;
  groupNames: Map<string, string>;
  onNotice: (message: string, failed?: boolean) => void;
  onEdit: (channel: AdminChannel) => void;
  onInstances: (channel: AdminChannel, model?: string) => void;
}) {
  const { text } = useSettingsText();
  const [details, setDetails] = useState(false);
  const [open, setOpen] = useState(false),
    [page, setPage] = useState(0),
    [deleting, setDeleting] = useState(false),
    [error, setError] = useState("");
  const deletion = useDeleteChannel();
  const channel = row.channel,
    type = channel && channelTypeOption(channel.type);
  const category = channel?.category
    ? (
        {
          official: ["原厂", "Official provider", "المزوّد الأصلي"],
          cloud: ["云平台", "Cloud platform", "منصة سحابية"],
          self_hosted: ["自建", "Self-hosted", "استضافة ذاتية"],
          reseller: ["中转服务", "Reseller", "خدمة وسيطة"],
        } as const
      )[channel.category]
    : undefined;
  const pages = Math.max(1, Math.ceil(row.resources.length / 20)),
    currentPage = Math.min(page, pages - 1);
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotice(
        text("已复制到剪贴板", "Copied to clipboard", "نُسخ إلى الحافظة"),
      );
    } catch {
      onNotice(
        text(
          "复制失败，请重试或手动复制。",
          "Copy failed. Retry or copy manually.",
          "فشل النسخ. أعد المحاولة أو انسخ يدويًا.",
        ),
        true,
      );
    }
  };
  return (
    <section
      className="scd-row"
      data-gateway-channel={channel?.id}
      data-directory-row={row.key}
    >
      <div className="scd-channel-grid">
        <button
          type="button"
          className="scd-channel-name"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          aria-label={`${text("展开资源", "Expand resources", "عرض الموارد")} ${row.name}`}
        >
          <ChevronRight size={14} aria-hidden="true" />
          <span>
            <strong>
              <bdi>{row.name}</bdi>
            </strong>
            <small>
              {channel ? (
                <>
                  <bdi>#{channel.id}</bdi> ·{" "}
                  {text("沿用渠道协议", "Channel protocol", "بروتوكول القناة")}
                </>
              ) : (
                text(
                  "标准模型 · 跨渠道资源",
                  "Standard model · channel resources",
                  "نموذج قياسي · موارد القنوات",
                )
              )}
            </small>
          </span>
        </button>
        <span className="scd-type">
          {category
            ? text(category[0], category[1], category[2])
            : type
              ? text(...type.label)
              : channel
                ? `Type ${channel.type}`
                : text("标准模型", "Standard model", "نموذج قياسي")}
        </span>
        <span className="system-badges scd-groups">
          {row.groups.map((id) => (
            <span key={id} title={id}>
              <bdi>{groupNames.get(id) || id}</bdi>
            </span>
          ))}
        </span>
        <span className="scd-count">
          {text("启用实例", "Enabled instances", "موارد مفعلة")}{" "}
          <bdi>
            {row.summary
              ? `${row.summary.enabled} / ${row.summary.total}`
              : "—"}
          </bdi>
        </span>
        <div className="scd-row-actions">
          <Button
            size="icon"
            variant="ghost"
            aria-label={`${channel ? text("渠道详情", "Channel details", "تفاصيل القناة") : text("查看资源", "View resources", "عرض الموارد")} ${row.name}`}
            aria-expanded={channel ? details : open}
            onClick={() => (channel ? setDetails(true) : setOpen(!open))}
          >
            <PanelRightOpen size={15} aria-hidden="true" />
          </Button>
          {channel && (
            <>
              <ChannelProbeControls channel={channel} compact />
              {row.status === "unknown" ? (
                <span
                  className="scd-unknown-status"
                  title={text(
                    "资源状态未确认，请刷新",
                    "Resource status unconfirmed; refresh",
                    "حالة الموارد غير مؤكدة؛ حدّث",
                  )}
                >
                  —
                </span>
              ) : (
                <ChannelStatusControl channel={channel} compact />
              )}
              <ModelRowMenu
                model={row.name}
                triggerLabel={`${text("更多渠道操作", "More channel actions", "المزيد من إجراءات القناة")} ${row.name}`}
                actions={[
                  {
                    label: text("编辑渠道", "Edit channel", "تحرير القناة"),
                    run: () => onEdit(channel),
                  },
                  {
                    label: text(
                      "复制渠道编号",
                      "Copy channel ID",
                      "نسخ معرف القناة",
                    ),
                    run: () => void copy(String(channel.id)),
                  },
                  {
                    label: text(
                      "复制上游地址",
                      "Copy upstream URL",
                      "نسخ عنوان المزود",
                    ),
                    run: () => void copy(channel.base_url),
                    disabled: !channel.base_url,
                  },
                  {
                    label: text("删除渠道", "Delete channel", "حذف القناة"),
                    run: () => {
                      deletion.reset();
                      setError("");
                      setDeleting(true);
                    },
                    danger: true,
                  },
                ]}
              >
                <small>
                  {text(
                    "优先级 / 权重",
                    "Priority / weight",
                    "الأولوية / الوزن",
                  )}
                  :{" "}
                  <bdi>
                    {channel.priority} / {channel.weight}
                  </bdi>
                </small>
              </ModelRowMenu>
            </>
          )}
        </div>
      </div>
      {open && (
        <div className="scd-resources">
          {!!row.resources.length && (
            <div className="scd-resource-head" aria-hidden="true">
              <span>
                {channel
                  ? text("上游模型", "Upstream model", "نموذج المزود")
                  : text("渠道", "Channel", "القناة")}
              </span>
              <span>
                {text("映射标准模型", "Standard model", "النموذج القياسي")}
              </span>
              <span>
                {text("服务分组", "Service groups", "مجموعات الخدمة")}
              </span>
              <span>{text("探活状态", "Probe status", "حالة الفحص")}</span>
              <span>{text("操作", "Actions", "الإجراءات")}</span>
            </div>
          )}
          {row.resources
            .slice(currentPage * 20, (currentPage + 1) * 20)
            .map((resource) => (
              <NativeChannelResourceRow
                key={`${resource.channel.id}:${resource.model}`}
                resource={resource}
                groupNames={groupNames}
                byChannel={!!channel}
                onNotice={onNotice}
                onEdit={() => onEdit(resource.channel)}
                onInstances={() =>
                  onInstances(resource.channel, resource.model)
                }
              />
            ))}
          {!row.resources.length && (
            <p>
              {text(
                "此渠道尚无模型资源。",
                "This channel has no model resources.",
                "لا توجد موارد نماذج لهذه القناة.",
              )}
            </p>
          )}
          {pages > 1 && (
            <div className="system-list-pagination">
              <span>
                {currentPage + 1} / {pages}
              </span>
              <Button
                size="small"
                disabled={!currentPage}
                onClick={() => setPage(currentPage - 1)}
              >
                {text("上一页", "Previous", "السابق")}
              </Button>
              <Button
                size="small"
                disabled={currentPage >= pages - 1}
                onClick={() => setPage(currentPage + 1)}
              >
                {text("下一页", "Next", "التالي")}
              </Button>
            </div>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="scd-notice">
          {error}
        </p>
      )}
      {channel && (
        <Drawer
          open={details}
          onOpenChange={setDetails}
          title={text("渠道详情", "Channel details", "تفاصيل القناة")}
          description={`#${channel.id} · ${channel.name}`}
          footer={
            <>
              <Button
                onClick={() => {
                  setDetails(false);
                  setOpen(true);
                }}
              >
                {text("查看资源", "View resources", "عرض الموارد")}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setDetails(false);
                  onEdit(channel);
                }}
              >
                {text("编辑渠道", "Edit channel", "تحرير القناة")}
              </Button>
              <Button
                onClick={() => {
                  setDetails(false);
                  onInstances(channel);
                }}
              >
                {text(
                  "管理资源实例",
                  "Manage resource instances",
                  "إدارة مثيلات الموارد",
                )}
              </Button>
            </>
          }
        >
          <h3>{text("渠道资料", "Channel profile", "بيانات القناة")}</h3>
          <dl className="scd-facts">
            {[
              [
                text("性质", "Category", "الفئة"),
                category ? text(category[0], category[1], category[2]) : "—",
              ],
              [text("厂商", "Vendor", "المزوّد"), channel.vendor],
              [
                text("适配器", "Adapter", "المحول"),
                type ? text(...type.label) : channel.type,
              ],
              [
                text("客户端协议", "Client protocols", "البروتوكولات"),
                channel.supported_protocols?.join(" · ") ||
                  text("适配器默认", "Adapter defaults", "افتراضي"),
              ],
              [
                text("上游地址（仅域名）", "Upstream origin", "نطاق المنبع"),
                (() => {
                  try {
                    const u = new URL(channel.base_url);
                    return /^https?:$/.test(u.protocol) ? u.origin : "—";
                  } catch {
                    return "—";
                  }
                })(),
              ],
              [
                text(
                  "启用资源 / 总数",
                  "Enabled / total",
                  "المفعلة / الإجمالي",
                ),
                row.summary
                  ? `${row.summary.enabled} / ${row.summary.total}`
                  : "—",
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>
                  <bdi>{v || "—"}</bdi>
                </dd>
              </div>
            ))}
          </dl>
          <h3>{text("路由设置", "Routing settings", "إعدادات التوجيه")}</h3>
          <dl className="scd-facts">
            <dt>{text("分组", "Groups", "المجموعات")}</dt>
            <dd>
              {row.groups.map((id) => groupNames.get(id) || id).join(" · ") ||
                "—"}
            </dd>
            <dt>
              {text("优先级 / 权重", "Priority / weight", "الأولوية / الوزن")}
            </dt>
            <dd>
              {channel.priority} / {channel.weight}
            </dd>
          </dl>
          <details className="scd-trace-details">
            <summary>
              {text("追踪与核对", "Trace and verification", "التتبع والتحقق")}
            </summary>
            <dl className="scd-facts">
              <dt>
                {text(
                  "外部编号 / 端点",
                  "External ID / endpoint",
                  "المعرّف / النقطة",
                )}
              </dt>
              <dd>
                {channel.external_channel_id || "—"} /{" "}
                {channel.endpoint_code || "—"}
              </dd>
              <dt>{text("运行时路由", "Runtime route", "مسار التشغيل")}</dt>
              <dd>{text("未确认", "Unconfirmed", "غير مؤكد")}</dd>
            </dl>
          </details>
        </Drawer>
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={(next) => {
          if (!deletion.isPending) setDeleting(next);
        }}
        title={text("删除渠道？", "Delete channel?", "حذف القناة؟")}
        description={text(
          `确认删除 ${row.name}（#${channel?.id}）？这会移除网关渠道及其服务能力。`,
          `Delete ${row.name} (#${channel?.id})? This removes the gateway channel and its serving capability.`,
          `حذف ${row.name} (#${channel?.id})؟ سيؤدي هذا إلى إزالة قناة البوابة وإمكانية الخدمة.`,
        )}
        onConfirm={() => {
          if (!channel || deletion.isPending) return;
          deletion.mutate(channel.id, {
            onSuccess: () =>
              onNotice(text("渠道已删除", "Channel deleted", "حُذفت القناة")),
            onError: () =>
              setError(
                text(
                  "删除结果未确认，请刷新核对后重试。",
                  "Deletion is unconfirmed. Refresh to verify before retrying.",
                  "الحذف غير مؤكد. حدّث للتحقق قبل المحاولة.",
                ),
              ),
          });
        }}
      />
    </section>
  );
}
