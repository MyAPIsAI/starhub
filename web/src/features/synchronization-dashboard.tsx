import { useConsoleTime as useConsoleClock } from "../components/console-time";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, RefreshCw, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import { useResourceCatalog } from "../lib/api/resource";
import { useRoutingSyncStatus } from "../lib/api/routing-sync";
import { usePublicationContext } from "../lib/api/resource-publication";
import { useResourceWindow } from "../lib/routing-resource-window";
import { RoutingFleet } from "./routing-fleet";
import { RoutingTierEvents } from "./routing-tier-events";
import {
  isAdmin,
  useSessionQueryIdentity,
  useSystemAccess,
} from "../lib/system-access";
import {
  snapshotAge,
  matchesSyncResourceState,
  syncResourceRows,
  type SyncResourceRow,
} from "../lib/routing-sync-observation";
import { useSettingsText } from "./settings-text";
import "./synchronization-dashboard.css";

export function SynchronizationDashboard() {
  const identity = useSessionQueryIdentity();
  return <SynchronizationView key={JSON.stringify(identity)} />;
}

function SynchronizationView() {
  const consoleClock = useConsoleClock();
  const { text } = useSettingsText();
  const role = useSystemAccess((s) => s.role);
  const routing = useRoutingSyncStatus();
  const inventory = useResourceCatalog();
  const channels = usePublicationContext(isAdmin(role));
  const resourceQuery = useResourceWindow();
  const resourceWindow = resourceQuery.isError ? undefined : resourceQuery.data;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<SyncResourceRow | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const status = routing.error ? undefined : routing.data;
  const catalog = inventory.error ? undefined : inventory.data;
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return syncResourceRows(
      status,
      catalog,
      channels.error ? [] : channels.data?.channels,
    ).filter(
      (row) =>
        (!needle ||
          `${row.id} ${row.model} ${row.channel} ${row.channelName ?? ""}`
            .toLowerCase()
            .includes(needle)) &&
        matchesSyncResourceState(row, filter),
    );
  }, [status, catalog, channels.data, channels.error, search, filter]);
  if (!isAdmin(role)) return null;
  const sync = status?.synchronization;
  const loaded = status?.loaded_snapshot;
  const process = sync?.serving_process;
  const age = snapshotAge(loaded?.published_at, now);
  const stale = age !== null ? age > 180 : undefined;
  const aligned = Boolean(
    loaded &&
    sync?.received &&
    loaded.snapshot_version === sync.received.snapshot_version &&
    loaded.checksum === sync.received.checksum,
  );
  const directory = sync?.directory_receipt;
  const applied = sync?.inventory;
  const directoryAligned =
    directory && applied
      ? directory.snapshot_id === applied.id &&
        directory.sequence === applied.sequence &&
        directory.resource_revision === applied.revision
      : undefined;
  const pages = Math.max(1, Math.ceil(rows.length / 30));
  const current = Math.min(page, pages - 1);
  const date = (value?: string | number) => {
    if (!value || (typeof value === "string" && value.startsWith("0001-")))
      return "—";
    return typeof value === "number"
      ? consoleClock.seconds(value)
      : consoleClock.format(value);
  };
  const stateLabel = (value?: string) =>
    ({
      hot: text("热", "Hot", "نشط"),
      warm: text("温", "Warm", "دافئ"),
      cold: text("冷", "Cold", "بارد"),
      cold_new: text("冷 · 新资源", "Cold · new", "بارد · جديد"),
      cold_silent: text("冷 · 静默", "Cold · silent", "بارد · صامت"),
      bad: text("异常", "Unhealthy", "غير سليم"),
      disabled: text("停用", "Disabled", "معطل"),
      normal: text("正常", "Normal", "طبيعي"),
      circuit: text("熔断中", "Circuit open", "الدائرة مفتوحة"),
      recovering: text("待恢复", "Recovery pending", "بانتظار التعافي"),
      downweight: text("降权中", "Reduced weight", "وزن مخفض"),
      unknown: text("未上报", "Not reported", "لم يتم الإبلاغ"),
      stable: text("稳定", "Stable", "مستقر"),
      up: text("上升", "Rising", "صاعد"),
      degraded: text("降级", "Degraded", "متدهور"),
      degrading: text("持续下降", "Degrading", "يتدهور"),
    })[value ?? ""] ?? "—";
  const failures = (status?.events ?? []).filter((event) => event.last_error);
  const alerts: string[] = [];
  if (routing.error)
    alerts.push(
      text(
        "路由状态读取失败，当前状态未知。",
        "Routing status unavailable; current state is unknown.",
        "تعذرت قراءة حالة التوجيه؛ الحالة الحالية غير معروفة.",
      ),
    );
  if (inventory.error)
    alerts.push(
      text(
        "资源目录读取失败，目录状态未知。",
        "Resource inventory unavailable; inventory state is unknown.",
        "تعذرت قراءة دليل الموارد؛ حالته غير معروفة.",
      ),
    );
  if (channels.error)
    alerts.push(
      text(
        "渠道名称读取失败，暂显示渠道标识。",
        "Channel names unavailable; channel IDs are shown instead.",
        "أسماء القنوات غير متاحة؛ تُعرض المعرفات بدلاً منها.",
      ),
    );
  if (sync && !loaded)
    alerts.push(
      text(
        "本进程未提供已加载快照，路由状态待核对。",
        "No loaded snapshot observation from this process; routing needs verification.",
        "لا تتوفر ملاحظة لقطة محملة من هذه العملية؛ يلزم التحقق من التوجيه.",
      ),
    );
  if (loaded && stale)
    alerts.push(
      text(
        "已加载快照超过 180 秒，请核对发布端。",
        "Loaded snapshot is older than 180 seconds; check the publisher.",
        "عمر اللقطة المحملة يتجاوز 180 ثانية؛ تحقق من الناشر.",
      ),
    );
  if (loaded && sync?.received && !aligned)
    alerts.push(
      text(
        "数据库回执与本进程快照版本或校验和不同。",
        "Database receipt and process snapshot differ in version or checksum.",
        "يختلف إيصال قاعدة البيانات عن لقطة العملية في الإصدار أو المجموع الاختباري.",
      ),
    );
  if (directoryAligned === false)
    alerts.push(
      text(
        "目录回执与已保存目录尚未对齐；回执不代表已发布。",
        "Directory receipt differs from saved inventory; receipt does not mean publication.",
        "يختلف إيصال الدليل عن الدليل المحفوظ؛ الاستلام لا يعني النشر.",
      ),
    );
  if (process?.last_error)
    alerts.push(
      text(
        "本进程最近一次路由加载失败。",
        "The latest routing load on this process failed.",
        "فشلت آخر عملية تحميل للتوجيه في هذه العملية.",
      ),
    );
  if (status?.pending_events)
    alerts.push(
      text(
        `尚有 ${status.pending_events} 条事件等待回执。`,
        `${status.pending_events} events await acknowledgment.`,
        `${status.pending_events} أحداث بانتظار الإقرار.`,
      ),
    );
  const openResource = (row: SyncResourceRow) => (
    <Button variant="secondary" size="small" onClick={() => setSelected(row)}>
      {text("查看资源实例", "View resource", "عرض المورد")}
    </Button>
  );
  return (
    <div className="sync-dashboard">
      <div className="sync-context">
        <span>
          {text(
            "运维 · 服务器状态",
            "Operations · Server status",
            "العمليات · حالة الخادم",
          )}
        </span>
        <span>
          {text(
            "管理员会话 · 真实配置",
            "Administrator session · Live configuration",
            "جلسة مسؤول · إعدادات فعلية",
          )}
        </span>
      </div>
      <header className="sync-heading">
        <div>
          <small>
            {text(
              "管理范围：当前响应进程与已上报实例",
              "Scope: serving process and reporting instances",
              "النطاق: العملية المستجيبة والعمليات المبلغة",
            )}
          </small>
          <h1>
            {text(
              "同步与路由状态",
              "Synchronization and routing status",
              "حالة المزامنة والتوجيه",
            )}
          </h1>
          <p>
            {text(
              "资源目录、数据库回执与进程加载分别核对；近期心跳不代表全部实例已同步。",
              "Inventory, database receipts and process loads are checked separately; recent heartbeats do not confirm fleet synchronization.",
              "يتم التحقق من الدليل وإيصالات قاعدة البيانات وتحميل العمليات بشكل منفصل؛ النبضات الحديثة لا تثبت مزامنة جميع العمليات.",
            )}
          </p>
        </div>
        <div className="sync-actions">
          <Button variant="ghost" asChild>
            <Link to="/console/system/upstream">
              {text(
                "上游与路由状态",
                "Upstream and routing",
                "المنبع والتوجيه",
              )}
            </Link>
          </Button>
          <Button
            variant="secondary"
            disabled={
              routing.isFetching || inventory.isFetching || channels.isFetching
            }
            onClick={() => {
              void routing.refetch();
              void inventory.refetch();
              void channels.refetch();
              void resourceQuery.refetch();
            }}
          >
            <RefreshCw size={15} />
            {text("刷新状态", "Refresh status", "تحديث الحالة")}
          </Button>
        </div>
      </header>
      {(routing.isLoading || inventory.isLoading) && (
        <p role="status">
          {text(
            "正在读取同步与目录状态…",
            "Loading synchronization and inventory…",
            "جارٍ تحميل حالة المزامنة والدليل…",
          )}
        </p>
      )}
      <div className="sync-summary">
        <section className="sync-card">
          <header>
            <h2>{text("资源目录", "Resource inventory", "دليل الموارد")}</h2>
            <span
              className="sync-badge"
              data-tone={
                directoryAligned === true
                  ? "ok"
                  : directoryAligned === false
                    ? "warn"
                    : "neutral"
              }
            >
              {directoryAligned === true
                ? text("已对齐", "Aligned", "متطابق")
                : directoryAligned === false
                  ? text("待核对", "Needs review", "يلزم التحقق")
                  : text("待确认", "Unconfirmed", "غير مؤكد")}
            </span>
          </header>
          <dl>
            <div>
              <dt>{text("已保存目录", "Saved inventory", "الدليل المحفوظ")}</dt>
              <dd>
                <bdi>{applied?.id ?? "—"}</bdi>
              </dd>
            </div>
            <div>
              <dt>
                {text(
                  "已保存序号 / 修订",
                  "Saved sequence / revision",
                  "التسلسل / المراجعة المحفوظة",
                )}
              </dt>
              <dd>
                {applied ? `#${applied.sequence} / r${applied.revision}` : "—"}
              </dd>
            </div>
            <div>
              <dt>
                {text(
                  "最近目录回执",
                  "Latest directory receipt",
                  "آخر إيصال للدليل",
                )}
              </dt>
              <dd>
                <bdi>{directory?.snapshot_id ?? "—"}</bdi>
              </dd>
            </div>
            <div>
              <dt>
                {text(
                  "回执序号 / 修订",
                  "Receipt sequence / revision",
                  "تسلسل / مراجعة الإيصال",
                )}
              </dt>
              <dd>
                {directory
                  ? `#${directory.sequence} / r${directory.resource_revision}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>{text("校验和", "Checksum", "المجموع الاختباري")}</dt>
              <dd>
                <code title={directory?.checksum}>
                  {directory?.checksum ?? "—"}
                </code>
              </dd>
            </div>
            <div>
              <dt>{text("最近接收", "Last received", "آخر استلام")}</dt>
              <dd>{date(directory?.received_at)}</dd>
            </div>
          </dl>
        </section>
        <section className="sync-card">
          <header>
            <h2>{text("路由快照", "Routing snapshot", "لقطة التوجيه")}</h2>
            <span
              className="sync-badge"
              data-tone={
                loaded && age !== null ? (stale ? "bad" : "ok") : "neutral"
              }
            >
              {status?.loaded_snapshot === undefined || (loaded && age === null)
                ? text("待确认", "Unconfirmed", "غير مؤكد")
                : loaded
                  ? stale
                    ? text("已过期", "Stale", "قديمة")
                    : text("有效", "Current", "صالحة")
                  : text("未加载", "Not loaded", "غير محملة")}
            </span>
          </header>
          <div className="sync-age" data-stale={stale === true}>
            <strong>{age ?? "—"}</strong>{" "}
            <span>{text("秒", "seconds", "ثانية")}</span>
          </div>
          <p className="sync-caption">
            {text(
              "快照年龄 · 超过 180 秒标红",
              "Snapshot age · red after 180 seconds",
              "عمر اللقطة · أحمر بعد 180 ثانية",
            )}
          </p>
          <dl>
            <div>
              <dt>{text("快照版本", "Snapshot version", "إصدار اللقطة")}</dt>
              <dd>
                <bdi>{loaded?.snapshot_version ?? "—"}</bdi>
              </dd>
            </div>
            <div>
              <dt>{text("发布时间", "Published at", "وقت النشر")}</dt>
              <dd>{date(loaded?.published_at)}</dd>
            </div>
            <div>
              <dt>
                {text("数据库回执", "Database receipt", "إيصال قاعدة البيانات")}
              </dt>
              <dd>
                <bdi>{sync?.received?.snapshot_version ?? "—"}</bdi>
              </dd>
            </div>
          </dl>
        </section>
        <section className="sync-card sync-alerts">
          <header>
            <h2>{text("告警", "Alerts", "التنبيهات")}</h2>
          </header>
          <ul role={routing.error || inventory.error ? "alert" : undefined}>
            {alerts.map((message) => (
              <li key={message}>
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{message}</span>
              </li>
            ))}
            {status && !alerts.length && (
              <li data-clear>
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>
                  {text(
                    "当前可观测范围内未发现同步告警。",
                    "No synchronization alerts in the observed scope.",
                    "لا توجد تنبيهات مزامنة ضمن النطاق المرصود.",
                  )}
                </span>
              </li>
            )}
          </ul>
          <RoutingFleet />
        </section>
      </div>
      <section className="sync-resource-card">
        <p className="sync-caption">
          {text(
            "近五分钟按共享账本中已完成请求的资源尝试计数，不含在途请求。缺失路由证据或超过十万条时仅展示下界（≥），成功率带 * 表示已归属样本。",
            "Five-minute resource attempts use completed requests in the shared journal and exclude in-flight calls. Missing traces or more than 100000 records produce lower bounds (≥); * marks success rates among attributed samples.",
            "محاولات خمس دقائق من الطلبات المكتملة في السجل المشترك دون الطلبات الجارية. تشير ≥ إلى حد أدنى و * إلى عينات منسوبة فقط.",
          )}
          {resourceQuery.isError && (
            <span role="alert">
              {text(
                "资源指标未确认。",
                "Resource metrics unconfirmed.",
                "مقاييس الموارد غير مؤكدة.",
              )}
            </span>
          )}
        </p>
        <header>
          <div>
            <h2>
              {text(
                "资源实例状态",
                "Resource instance status",
                "حالة مثيلات الموارد",
              )}
            </h2>
            <p>
              {text(
                "评分来自本进程已加载快照；保护状态为响应进程读取的记录，不提供逐网关观测。",
                "Scores come from this process's loaded snapshot; protection records read by this process are not per-gateway observations.",
                "تأتي التقييمات من لقطة هذه العملية؛ سجلات الحماية التي تقرؤها ليست ملاحظات منفصلة لكل بوابة.",
              )}
            </p>
          </div>
          <div className="sync-filters">
            <label className="sync-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label={text(
                  "渠道 / 资源标识 / 模型",
                  "Channel / resource ID / model",
                  "القناة / معرف المورد / النموذج",
                )}
                placeholder={text(
                  "渠道 / 资源标识 / 模型",
                  "Channel / resource ID / model",
                  "القناة / معرف المورد / النموذج",
                )}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            <select
              aria-label={text("资源状态", "Resource status", "حالة المورد")}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">{text("全部", "All", "الكل")}</option>
              <option value="abnormal">
                {text("仅异常", "Abnormal only", "غير طبيعي فقط")}
              </option>
              {["hot", "cold", "degraded", "bad", "disabled"].map((value) => (
                <option key={value} value={value}>
                  {stateLabel(value)}
                </option>
              ))}
            </select>
          </div>
        </header>
        <div
          className="sync-resource-scroll"
          tabIndex={0}
          role="region"
          aria-label={text(
            "资源实例状态表格",
            "Resource instance status table",
            "جدول حالة مثيلات الموارد",
          )}
        >
          <table>
            <thead>
              <tr>
                {[
                  text("渠道名称", "Channel name", "اسم القناة"),
                  text("标准模型", "Standard model", "النموذج القياسي"),
                  text("档位 / 质量", "Tier / quality", "الفئة / الجودة"),
                  text("生命周期", "Lifecycle", "دورة الحياة"),
                  text("趋势", "Trend", "الاتجاه"),
                  text("路由评分", "Routing score", "تقييم التوجيه"),
                  text(
                    "近 5 分钟调用",
                    "Calls in last 5 min",
                    "طلبات آخر 5 دقائق",
                  ),
                  text("成功率", "Success rate", "معدل النجاح"),
                  text(
                    "网关本机状态",
                    "Local gateway state",
                    "حالة البوابة المحلية",
                  ),
                  text("操作", "Actions", "الإجراءات"),
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(current * 30, (current + 1) * 30).map((row) => (
                <tr key={row.id} data-sync-resource={row.id}>
                  <td>
                    <button
                      className="sync-resource-link"
                      title={row.id}
                      onClick={() => setSelected(row)}
                    >
                      <bdi>{row.channelName || row.channel || row.id}</bdi>
                    </button>
                  </td>
                  <td>
                    <bdi>{row.model}</bdi>
                    {row.source === "inventory" && (
                      <small>
                        {text(
                          "仅目录，未加载评分",
                          "Inventory only; no loaded score",
                          "الدليل فقط؛ لا تقييم محمل",
                        )}
                      </small>
                    )}
                  </td>
                  <td>
                    {row.tier === undefined ? (
                      "—"
                    ) : (
                      <bdi>
                        P{row.tier} · {row.quality}
                      </bdi>
                    )}
                  </td>
                  <td>
                    <span
                      className="sync-badge"
                      data-tone={
                        row.lifecycle === "hot"
                          ? "ok"
                          : row.lifecycle === "bad"
                            ? "bad"
                            : row.lifecycle === "warm" ||
                                row.lifecycle === "degraded"
                              ? "warn"
                              : "neutral"
                      }
                    >
                      {stateLabel(row.lifecycle)}
                    </span>
                  </td>
                  <td>
                    {row.trend === "degraded"
                      ? text("下降", "Falling", "هابط")
                      : stateLabel(row.trend)}
                  </td>
                  <td>{row.score ?? "—"}</td>
                  <td>
                    {resourceWindow
                      ? `${resourceWindow.complete ? "" : "≥"}${resourceWindow.rows.find((r) => r.resource_id === row.id)?.attempts ?? 0}`
                      : "—"}
                  </td>
                  <td>
                    {(() => {
                      const observed = resourceWindow?.rows.find(
                        (r) => r.resource_id === row.id,
                      );
                      return observed && observed.attempts > 0
                        ? `${((observed.success / observed.attempts) * 100).toFixed(2)}%${resourceWindow?.complete ? "" : " *"}`
                        : "—";
                    })()}
                  </td>
                  <td>
                    <span
                      className="sync-badge"
                      data-tone={
                        ["circuit", "recovering"].includes(row.local)
                          ? "bad"
                          : row.local === "downweight"
                            ? "warn"
                            : row.local === "normal"
                              ? "ok"
                              : "neutral"
                      }
                    >
                      {stateLabel(row.local)}
                    </span>
                  </td>
                  <td>{openResource(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <p className="sync-empty">
            {routing.error || inventory.error
              ? text(
                  "部分状态读取失败，请刷新重试。",
                  "Some observations failed to load. Refresh to retry.",
                  "تعذرت قراءة بعض الملاحظات. حدّث لإعادة المحاولة.",
                )
              : text(
                  "没有匹配的资源实例",
                  "No matching resource instances",
                  "لا توجد مثيلات موارد مطابقة",
                )}
          </p>
        )}
        {pages > 1 && (
          <footer className="sync-pagination">
            <span>
              {rows.length} {text("条", "entries", "عناصر")}
            </span>
            <Button
              variant="secondary"
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              {text("上一页", "Previous", "السابق")}
            </Button>
            <span>
              {current + 1} / {pages}
            </span>
            <Button
              variant="secondary"
              disabled={current + 1 >= pages}
              onClick={() => setPage(current + 1)}
            >
              {text("下一页", "Next", "التالي")}
            </Button>
          </footer>
        )}
      </section>
      <details className="sync-diagnostics">
        <summary>
          {text(
            "同步诊断与事件记录",
            "Synchronization diagnostics and events",
            "تشخيص المزامنة وسجل الأحداث",
          )}
        </summary>
        <div className="sync-records">
          <section className="sync-card">
            <h2>
              {text(
                "同步失败记录",
                "Sync failure records",
                "سجلات فشل المزامنة",
              )}
            </h2>
            <p className="sync-caption">
              {text(
                "最近一次加载/拒绝和事件投递错误，不代表完整历史。",
                "Latest load/rejection and delivery errors; not a complete history.",
                "آخر أخطاء التحميل والرفض والتسليم؛ ليست سجلاً كاملاً.",
              )}
            </p>
            <ul>
              {process?.last_error && (
                <li>
                  <small>{date(process.observed_at)}</small>
                  <p>{process.last_error}</p>
                </li>
              )}
              {process?.last_rejected_error && (
                <li>
                  <small>
                    {date(process.last_rejected_at)} ·{" "}
                    <bdi>{process.last_rejected_version}</bdi>
                  </small>
                  <p>{process.last_rejected_error}</p>
                </li>
              )}
              {failures.slice(0, 3).map((event) => (
                <li key={event.event_id}>
                  <small>{date(event.created_at)}</small>
                  <p>{event.last_error}</p>
                </li>
              ))}
            </ul>
            {!process?.last_error &&
              !process?.last_rejected_error &&
              !failures.length && (
                <p>
                  {status
                    ? text(
                        "当前返回范围内无失败记录。",
                        "No failures in the returned observations.",
                        "لا توجد إخفاقات في الملاحظات المستلمة.",
                      )
                    : "—"}
                </p>
              )}
          </section>
          <section className="sync-card">
            <h2>
              {text(
                "价格档位不一致",
                "Price tier mismatch",
                "عدم تطابق فئات الأسعار",
              )}
            </h2>
            <RoutingTierEvents />
          </section>
          <section className="sync-card">
            <h2>
              {text(
                "异常上报记录",
                "Reported anomalies",
                "الحالات غير الطبيعية المبلغ عنها",
              )}
            </h2>
            <p className="sync-caption">
              {text(
                "最近 100 条事件中的最新记录；投递回执不代表资源恢复。",
                "Latest entries among up to 100 events; delivery acknowledgment does not mean resource recovery.",
                "أحدث السجلات ضمن 100 حدث؛ إقرار التسليم لا يعني تعافي المورد.",
              )}
            </p>
            <ul>
              {(status?.events ?? []).slice(0, 3).map((event) => (
                <li key={event.event_id}>
                  <small>{date(event.created_at)}</small>
                  <p>
                    <bdi>{event.path}</bdi>
                  </p>
                  <span
                    className="sync-badge"
                    data-tone={event.delivered_at ? "ok" : "warn"}
                  >
                    {event.delivered_at
                      ? text("已收到回执", "Acknowledged", "تم الإقرار")
                      : text(
                          "待投递 / 待回执",
                          "Pending delivery / acknowledgment",
                          "بانتظار التسليم / الإقرار",
                        )}
                  </span>
                </li>
              ))}
            </ul>
            {!status?.events?.length && (
              <p>
                {status?.events === undefined
                  ? text(
                      "当前服务器未提供事件记录。",
                      "Event records are unavailable from this server.",
                      "سجلات الأحداث غير متاحة من هذا الخادم.",
                    )
                  : text(
                      "当前返回范围内无上报记录。",
                      "No reports in the returned observations.",
                      "لا توجد تقارير ضمن الملاحظات المستلمة.",
                    )}
              </p>
            )}
          </section>
        </div>
      </details>
      <Modal
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={text(
          "资源实例详情",
          "Resource instance details",
          "تفاصيل مثيل المورد",
        )}
        description={selected?.id ?? ""}
        className="sync-resource-dialog"
      >
        {selected && (
          <dl>
            {[
              [
                text("标准模型", "Standard model", "النموذج القياسي"),
                selected.model,
              ],
              [
                text("渠道名称", "Channel name", "اسم القناة"),
                selected.channelName || selected.channel || "—",
              ],
              [
                text("渠道标识", "Channel ID", "معرف القناة"),
                selected.channel || "—",
              ],
              [
                text("观测来源", "Observation source", "مصدر الملاحظة"),
                selected.source === "routing"
                  ? text(
                      "本进程已加载路由快照",
                      "This process's loaded routing snapshot",
                      "لقطة التوجيه المحملة لهذه العملية",
                    )
                  : text(
                      "独立资源目录",
                      "Separate resource inventory",
                      "دليل الموارد المستقل",
                    ),
              ],
              [
                text("路由评分", "Routing score", "تقييم التوجيه"),
                String(selected.score ?? "—"),
              ],
              [
                text(
                  "网关本机状态",
                  "Local gateway state",
                  "حالة البوابة المحلية",
                ),
                stateLabel(selected.local),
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
        )}
        <p>
          {text(
            "这是打开窗口时的只读观测；不会发起调用或修改路由。",
            "This is a read-only observation captured when opened; no request is sent or routing changed.",
            "هذه ملاحظة للقراءة فقط عند فتح النافذة؛ لا تُرسل طلبات ولا يتغير التوجيه.",
          )}
        </p>
      </Modal>
    </div>
  );
}
