import { ConfirmDialog } from "../components/ui/overlay";
import "./system-alignment.css";
import { useConsoleTime } from "../components/console-time";
import { useNavigate } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Circle,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ArrowDownWideNarrow,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { TierBadge } from "../components/tier-badge";
import { formatMoney } from "../lib/money";
import { keyQuotaSummary } from "../lib/key-quota-summary";
import type { PreviewKey } from "../lib/product-preview";
import {
  allowsSmartModel,
  allowsSpecifiedModels,
} from "../lib/key-model-policy";
import { keyChoiceGroups, useTokenChoices } from "../lib/api/token-choices";
import { modelCatalog } from "../lib/platform-catalog";
import { useModelPricing } from "../lib/model-pricing";
import { usePreferences } from "../lib/preferences";
import { serviceGroupLabel } from "../lib/service-group-label";
import TokenQuotaDetails from "./token-quota-details";
import KeyRecentUsage from "./key-recent-usage";
import { ModelRowMenu } from "./model-row-menu";
import "./key-list.css";

type Text = (zh: string, en: string, ar: string) => string;
export type KeySecretAction = "view" | "copy";
type KeyAction = (key: PreviewKey) => void;
// Matches model.MaxTokensPerUser, which is enforced by the backend.
const MAX_KEYS_PER_ACCOUNT = 200;
const periodName = (period: PreviewKey["quotaPeriod"], text: Text) =>
  period === "daily"
    ? text("今日", "Today", "اليوم")
    : period === "monthly"
      ? text("本月", "This month", "هذا الشهر")
      : text("累计", "Lifetime", "تراكمي");
const money = (nano: string) =>
  formatMoney(
    nano,
    BigInt(nano) > 0n && BigInt(nano) < 100_000n ? "call" : "total",
  ).replace(/(\.\d{2}.*?)0+$/, "$1");

export function useKeyDisplayTime(expiries: Record<string, number>) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const nextExpiry = Math.min(
      ...Object.values(expiries).filter((value) => value > Date.now()),
    );
    const delay = Math.min(30_000, Math.max(1, nextExpiry - Date.now() + 1));
    const timer = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [now, expiries]);
  // Transactions can rerender between ticks; evaluate their new period at the
  // current instant rather than the last scheduled refresh.
  return Date.now();
}

function KeyStatus({
  item,
  exhausted,
  exceeded,
  nearLimit,
  now,
  text,
}: {
  item: PreviewKey;
  exhausted: boolean;
  exceeded: boolean;
  nearLimit: boolean;
  now: number;
  text: Text;
}) {
  const expired = Boolean(
    item.validUntil && Date.parse(item.validUntil) <= now,
  );
  const state = expired
    ? "expired"
    : !item.active
      ? "disabled"
      : exhausted
        ? "exhausted"
        : nearLimit
          ? "warning"
          : "enabled";
  return (
    <div className="key-list-status" data-key-action="status">
      <span className={`key-status-pill is-${state}`}>
        <Circle size={7} fill="currentColor" aria-hidden="true" />
        {expired
          ? text("已过期", "Expired", "منتهي الصلاحية")
          : !item.active
            ? text("已停用", "Disabled", "معطّل")
            : exhausted
              ? exceeded
                ? text(
                    "已超当前额度",
                    "Current limit exceeded",
                    "تجاوز الحد الحالي",
                  )
                : text("额度已用尽", "Limit reached", "استُنفد الحد")
              : nearLimit
                ? text("额度预警", "Near limit", "قرب بلوغ الحد")
                : text("启用中", "Enabled", "مفعّل")}
      </span>
    </div>
  );
}

function KeyActionsMenu({
  item,
  text,
  onDetails,
  onEdit,
  usable,
  onRegenerate,
  onDelete,
  onDebug,
}: {
  item: PreviewKey;
  text: Text;
  onDetails: KeyAction;
  onEdit: KeyAction;
  usable: boolean;
  onRegenerate: KeyAction;
  onDelete: KeyAction;
  onDebug: KeyAction;
}) {
  return (
    <div className="key-more">
      <ModelRowMenu
        model={item.name}
        triggerLabel={text(
          `${item.name} 的更多操作`,
          `More actions for ${item.name}`,
          `المزيد من إجراءات ${item.name}`,
        )}
        triggerClassName="key-more-trigger"
        triggerData={{ "data-key-more": true, "data-key-action": "more" }}
        menuClassName="key-more-menu"
        actions={[
          {
            label: text("详情", "Details", "التفاصيل"),
            data: { "data-key-action": "details" },
            run: () => onDetails(item),
          },
          {
            label: text("编辑", "Edit", "تعديل"),
            data: { "data-key-action": "edit" },
            run: () => onEdit(item),
          },
          {
            label: text("进入调试台", "Open playground", "فتح بيئة التجربة"),
            data: { "data-key-action": "debug" },
            disabled: !usable,
            run: () => onDebug(item),
          },
          {
            label: text("轮换密钥", "Rotate key", "تدوير المفتاح"),
            data: { "data-key-action": "regenerate" },
            danger: true,
            run: () => onRegenerate(item),
          },
          {
            label: text("删除", "Delete", "حذف"),
            data: { "data-key-action": "delete" },
            danger: true,
            run: () => onDelete(item),
          },
        ]}
      />
    </div>
  );
}

export default function KeyList({
  keys,
  revealedKeyIds,
  visibleKeyIds,
  now,
  onCreate,
  onRefresh,
  onDetails,
  onEdit,
  onToggle,
  onRegenerate,
  onDelete,
  onSecret,
  onHide,
}: {
  keys: PreviewKey[];
  revealedKeyIds: Record<string, number>;
  visibleKeyIds: Record<string, boolean>;
  now: number;
  onCreate: () => void;
  onRefresh: () => Promise<void>;
  onDetails: KeyAction;
  onEdit: KeyAction;
  onToggle: KeyAction;
  onRegenerate: KeyAction;
  onDelete: KeyAction;
  onSecret: (key: PreviewKey, intent: KeySecretAction) => void;
  onHide: (id: string) => void;
}) {
  const { i18n } = useTranslation();
  const text: Text = (zh, en, ar) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const navigate = useNavigate();
  const [toggleTarget, setToggleTarget] = useState<PreviewKey | null>(null);
  const clock = useConsoleTime();
  const language = usePreferences((state) => state.language);
  const pricing = useModelPricing((state) => state.config);
  const groupLabel = (id: string) => serviceGroupLabel(id, language, pricing);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("default");
  const [metric, setMetric] = useState<"requests" | "spend">("spend");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const refreshPending = useRef(false);
  const refresh = async () => {
    if (refreshPending.current) return;
    refreshPending.current = true;
    setRefreshing(true);
    setRefreshError("");
    try {
      await onRefresh();
    } catch {
      setRefreshError(
        text(
          "密钥刷新失败，请重试。",
          "Could not refresh keys. Try again.",
          "تعذر تحديث المفاتيح. حاول مجددًا.",
        ),
      );
    } finally {
      refreshPending.current = false;
      setRefreshing(false);
    }
  };
  const recentLabel =
    metric === "requests"
      ? text("近 7 天调用", "7-day requests", "طلبات 7 أيام")
      : text("近 7 天消费", "7-day spending", "إنفاق 7 أيام");
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const isExpired = (item: PreviewKey) =>
    Boolean(item.validUntil && Date.parse(item.validUntil) <= now);
  const visibleKeys = keys.filter((item) => {
    const active = item.active && !isExpired(item);
    return (
      (!group || item.tier === group) &&
      (status === "all" || active === (status === "active")) &&
      `${item.name} ${item.keyMasked.slice(-4)} ${item.id} ${item.tier} ${groupLabel(item.tier)}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  if (sort === "last-used")
    visibleKeys.sort(
      (a, b) =>
        (Date.parse(b.lastUsedAt ?? "") || 0) -
        (Date.parse(a.lastUsedAt ?? "") || 0),
    );
  const pageCount = Math.max(1, Math.ceil(visibleKeys.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageKeys = visibleKeys.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  useEffect(() => setPage(1), [query, group, status, sort]);
  useEffect(() => setPage(currentPage), [currentPage]);
  return (
    <section className="key-manager system-aligned" data-system-page="keys">
      <header className="key-manager-header">
        <div>
          <h1>{text("访问密钥", "API keys", "مفاتيح الوصول")}</h1>
          <p>
            {text(
              "创建密钥后，直接获取接入配置并进入调试台。按用途分别管理授权与消费额度。",
              "Create a key, get connection settings and open the playground. Manage access and spending limits by purpose.",
              "أنشئ مفتاحًا واحصل على إعدادات الاتصال وافتح بيئة التجربة. أدر الصلاحيات وحدود الإنفاق حسب الغرض.",
            )}
          </p>
        </div>
        <div className="key-header-actions">
          <Button
            size="icon"
            className="key-refresh"
            aria-label={text("刷新密钥", "Refresh keys", "تحديث المفاتيح")}
            title={text("刷新密钥", "Refresh keys", "تحديث المفاتيح")}
            disabled={refreshing}
            aria-busy={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw
              size={16}
              className={refreshing ? "spin" : undefined}
              aria-hidden="true"
            />
          </Button>
          <Button variant="primary" onClick={onCreate}>
            <Plus size={15} />
            {text("创建密钥", "Create key", "إنشاء مفتاح")}
          </Button>
        </div>
      </header>
      <div className="key-card-filters">
        <div className="key-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            className="input"
            aria-label={text("搜索密钥", "Search keys", "البحث في المفاتيح")}
            placeholder={text(
              "搜索名称或密钥末4位",
              "Search names or last 4 characters",
              "ابحث بالاسم أو آخر 4 أحرف",
            )}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="key-filter-selects">
          <select
            className="select-trigger key-group-filter"
            aria-label={text("密钥分组", "Key group", "مجموعة المفتاح")}
            value={group}
            onChange={(event) => setGroup(event.target.value)}
          >
            <option value="">
              {text("全部分组", "All groups", "جميع المجموعات")}
            </option>
            {[...new Set(keys.map((item) => item.tier))].map((id) => (
              <option key={id} value={id}>
                {groupLabel(id)}
              </option>
            ))}
          </select>
          <select
            className="select-trigger key-status-filter"
            aria-label={text("密钥状态", "Key status", "حالة المفتاح")}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="all">
              {text("全部状态", "All statuses", "جميع الحالات")}
            </option>
            <option value="active">{text("已启用", "Enabled", "مفعّل")}</option>
            <option value="inactive">
              {text("已停用或过期", "Disabled or expired", "معطل أو منتهي")}
            </option>
          </select>
        </div>
        <div className="key-toolbar-end">
          <div
            className="key-metric-toggle"
            role="group"
            aria-label={text("近 7 天用量", "7-day usage", "استخدام 7 أيام")}
          >
            <span>{text("近 7 天", "Last 7 days", "آخر 7 أيام")}</span>
            <div>
              <button
                type="button"
                aria-pressed={metric === "requests"}
                onClick={() => setMetric("requests")}
              >
                {text("调用次数", "Requests", "الطلبات")}
              </button>
              <button
                type="button"
                aria-pressed={metric === "spend"}
                onClick={() => setMetric("spend")}
              >
                {text("消费金额", "Spending", "الإنفاق")}
              </button>
            </div>
          </div>
          <details className="key-sort">
            <summary
              aria-label={text("密钥排序", "Sort keys", "ترتيب المفاتيح")}
              title={text("密钥排序", "Sort keys", "ترتيب المفاتيح")}
            >
              <ArrowDownWideNarrow size={15} />
            </summary>
            <select
              className="select-trigger"
              data-key-sort
              aria-label={text("密钥排序", "Sort keys", "ترتيب المفاتيح")}
              value={sort}
              onChange={(event) => setSort(event.target.value)}
            >
              <option value="default">
                {text("默认排序", "Default order", "الترتيب الافتراضي")}
              </option>
              <option value="last-used">
                {text(
                  "最近使用优先",
                  "Recently used first",
                  "الأحدث استخدامًا أولاً",
                )}
              </option>
            </select>
          </details>
          <span
            className="key-count"
            title={`${keys.length} / ${MAX_KEYS_PER_ACCOUNT}`}
          >
            <bdi dir="ltr">{visibleKeys.length}</bdi>{" "}
            {text("把密钥", "keys", "مفتاح")}
          </span>
        </div>
      </div>
      {refreshError && (
        <p role="alert" className="key-refresh-error">
          {refreshError}
        </p>
      )}
      {!keys.length ? (
        <div className="key-list-empty">
          <KeyRound size={28} />
          <h2>{text("还没有访问密钥", "No keys yet", "لا توجد مفاتيح بعد")}</h2>
          <p>
            {text(
              "创建一把密钥，再在客户端选择模型使用。",
              "Create a key, then select your model in your client.",
              "أنشئ مفتاحًا ثم اختر النموذج في تطبيقك.",
            )}
          </p>
          <Button onClick={onCreate}>
            {text("创建密钥", "Create key", "إنشاء مفتاح")}
          </Button>
        </div>
      ) : (
        <>
          <div
            className="key-table-frame"
            role="region"
            aria-label={text(
              "访问密钥列表",
              "API key list",
              "قائمة مفاتيح API",
            )}
            tabIndex={0}
          >
            <table
              className="key-list-table"
              aria-label={text(
                "访问密钥列表",
                "API key list",
                "قائمة مفاتيح الوصول",
              )}
            >
              <thead>
                <tr>
                  {[
                    text("名称与密钥", "Name and key", "الاسم والمفتاح"),
                    text("服务分组", "Service group", "مجموعة الخدمة"),
                    recentLabel,
                    text("用量 / 额度", "Usage / limit", "الاستخدام / الحد"),
                    text("最近使用", "Last used", "آخر استخدام"),
                    text("有效期", "Expires", "الصلاحية"),
                    text("状态", "Status", "الحالة"),
                    text("操作", "Actions", "الإجراءات"),
                  ].map((label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageKeys.map((item) => {
                  const quota = keyQuotaSummary(
                    item,
                    new Date(now).toISOString(),
                  );
                  const visible = Boolean(
                    visibleKeyIds[item.id] && revealedKeyIds[item.id] > now,
                  );
                  const usable = item.active && !isExpired(item);
                  return (
                    <tr
                      className={`key-list-row${usable ? "" : " is-inactive"}`}
                      data-key-id={item.id}
                      key={item.id}
                    >
                      <td className="key-list-name">
                        <button
                          type="button"
                          id={`key-name-${item.id}`}
                          className="key-name-button"
                          data-key-action="details"
                          onClick={() => onDetails(item)}
                        >
                          {item.name}
                        </button>

                        <div className="key-list-credential">
                          <code dir="ltr">
                            {visible ? item.keySecret : item.keyMasked}
                          </code>
                          <div className="key-secret-actions">
                            <button
                              type="button"
                              data-key-action="reveal"
                              aria-label={`${visible ? text("隐藏密钥", "Hide key", "إخفاء المفتاح") : text("查看完整密钥", "Reveal full key", "عرض المفتاح الكامل")} ${item.name}`}
                              title={
                                visible
                                  ? text(
                                      "隐藏密钥",
                                      "Hide key",
                                      "إخفاء المفتاح",
                                    )
                                  : text(
                                      "查看完整密钥",
                                      "Reveal full key",
                                      "عرض المفتاح الكامل",
                                    )
                              }
                              onClick={() =>
                                visible
                                  ? onHide(item.id)
                                  : onSecret(item, "view")
                              }
                            >
                              {visible ? (
                                <EyeOff size={13} />
                              ) : (
                                <Eye size={13} />
                              )}
                            </button>
                            <button
                              type="button"
                              data-key-action="copy"
                              aria-label={text(
                                `复制 ${item.name} 的密钥`,
                                `Copy key for ${item.name}`,
                                `نسخ مفتاح ${item.name}`,
                              )}
                              title={text(
                                "复制密钥",
                                "Copy key",
                                "نسخ المفتاح",
                              )}
                              onClick={() => onSecret(item, "copy")}
                            >
                              <Copy size={13} />
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className="key-list-group">
                        <span className="key-cell-label" aria-hidden="true">
                          {text("服务分组", "Service group", "مجموعة الخدمة")}
                        </span>
                        <span className="key-group-label">
                          {groupLabel(item.tier)}
                        </span>
                      </td>

                      <td className="key-list-recent">
                        <span className="key-cell-label" aria-hidden="true">
                          {recentLabel}
                        </span>
                        <KeyRecentUsage
                          id={item.id}
                          metric={metric}
                          text={text}
                          onDetails={() => onDetails(item)}
                        />
                      </td>

                      <td className="key-list-quota" data-key-action="quota">
                        <span className="key-cell-label" aria-hidden="true">
                          {text("额度占用", "Quota usage", "استخدام الحصة")}
                        </span>
                        <div className="key-quota-values" dir="ltr">
                          <strong
                            dir="ltr"
                            className={
                              quota.exhausted
                                ? "is-exhausted"
                                : quota.nearLimit
                                  ? "is-near"
                                  : undefined
                            }
                          >
                            {money(quota.usedNano)}
                          </strong>
                          <span>
                            {quota.limitNano === null ? (
                              text("不限额", "Unlimited", "بلا حد")
                            ) : (
                              <bdi dir="ltr">/ {money(quota.limitNano)}</bdi>
                            )}
                          </span>
                        </div>
                        {quota.percentage !== null && (
                          <div
                            className={`key-quota-track${quota.exhausted ? " is-exhausted" : quota.nearLimit ? " is-near" : ""}`}
                            role="progressbar"
                            aria-label={text(
                              `${item.name} 的消费额度使用率`,
                              `Spending limit used for ${item.name}`,
                              `استخدام حد الإنفاق لـ ${item.name}`,
                            )}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={quota.percentage}
                            aria-valuetext={`${quota.percentage}%`}
                          >
                            <span style={{ width: `${quota.percentage}%` }} />
                          </div>
                        )}

                        <span className="key-quota-period">
                          {periodName(quota.period, text)}
                        </span>
                      </td>
                      <td
                        className="key-list-last"
                        title={
                          item.lastUsedAt
                            ? clock.format(item.lastUsedAt)
                            : undefined
                        }
                      >
                        {item.lastUsedAt
                          ? clock.format(item.lastUsedAt, "date")
                          : "—"}
                      </td>
                      <td
                        className="key-list-expiry"
                        title={
                          item.validUntil
                            ? clock.format(item.validUntil)
                            : undefined
                        }
                      >
                        {item.validUntil
                          ? clock.format(item.validUntil, "date")
                          : text("永久有效", "No expiry", "دون انتهاء")}
                      </td>
                      <td className="key-list-state">
                        <button
                          type="button"
                          className="system-switch"
                          role="switch"
                          aria-checked={item.active}
                          aria-label={`${text("启停密钥", "Toggle key", "تفعيل المفتاح")} ${item.name}`}
                          onClick={() => setToggleTarget(item)}
                        >
                          <span />
                        </button>
                        {(!usable || quota.exhausted || quota.nearLimit) && (
                          <KeyStatus
                            item={item}
                            exhausted={quota.exhausted}
                            exceeded={quota.exceeded}
                            nearLimit={quota.nearLimit}
                            now={now}
                            text={text}
                          />
                        )}
                      </td>

                      <td className="key-list-menu">
                        <KeyActionsMenu
                          onDebug={() =>
                            navigate(
                              `/console/playground?key=${encodeURIComponent(item.id)}`,
                            )
                          }
                          item={item}
                          text={text}
                          onDetails={onDetails}
                          onEdit={onEdit}
                          usable={usable}
                          onRegenerate={onRegenerate}
                          onDelete={onDelete}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pageCount > 1 && (
            <nav
              className="key-table-pages"
              aria-label={text("密钥分页", "Key pages", "صفحات المفاتيح")}
            >
              <Button
                size="small"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
              >
                {text("上一页", "Previous", "السابق")}
              </Button>
              <span>
                <bdi dir="ltr">
                  {currentPage} / {pageCount}
                </bdi>
              </span>
              <Button
                size="small"
                disabled={currentPage === pageCount}
                onClick={() => setPage(currentPage + 1)}
              >
                {text("下一页", "Next", "التالي")}
              </Button>
            </nav>
          )}
        </>
      )}
      {keys.length > 0 && visibleKeys.length === 0 && (
        <div className="key-list-empty" role="status">
          <p>
            {text(
              "没有匹配的密钥。",
              "No matching keys.",
              "لا توجد مفاتيح مطابقة.",
            )}
          </p>
          <Button
            onClick={() => {
              setQuery("");
              setGroup("");
              setStatus("all");
            }}
          >
            {text("清除筛选", "Clear filters", "مسح المرشحات")}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={toggleTarget !== null}
        onOpenChange={(open) => {
          if (!open) setToggleTarget(null);
        }}
        title={text(
          "确认密钥状态变更",
          "Confirm key status change",
          "تأكيد تغيير حالة المفتاح",
        )}
        description={text(
          "停用后该密钥将无法发起新调用；已有账单和授权范围保留。",
          "Disabling prevents new calls; existing charges and model permissions are retained.",
          "يمنع التعطيل الطلبات الجديدة مع الاحتفاظ بالفواتير وصلاحيات النماذج.",
        )}
        confirmLabel={text("确认变更", "Confirm change", "تأكيد التغيير")}
        onConfirm={() => {
          const current = keys.find(
            (key) =>
              key.id === toggleTarget?.id &&
              key.managementRevision === toggleTarget?.managementRevision,
          );
          if (current) onToggle(current);
          setToggleTarget(null);
        }}
      />
      <p className="key-list-footnote">
        {text(
          "列表默认隐藏完整密钥，登录后可直接查看或复制；消费金额来自服务端结算。",
          "Keys are masked by default. View or copy a full key while signed in. Spending reflects server settlement.",
          "تُعرض المفاتيح مخفية افتراضيًا. يمكنك عرض المفتاح الكامل أو نسخه بعد تسجيل الدخول. يعكس الإنفاق التسوية على الخادم.",
        )}
      </p>
    </section>
  );
}

export function KeyDetails({
  item,
  now,
  onEdit,
}: {
  item: PreviewKey;
  now: number;
  onEdit: KeyAction;
}) {
  const clock = useConsoleTime();
  const { i18n } = useTranslation();
  const text: Text = (zh, en, ar) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const pricing = useModelPricing((state) => state.config);
  const quota = keyQuotaSummary(item, new Date(now).toISOString());
  const choices = useTokenChoices();
  const choicesKnown = choices.isSuccess && !choices.isError;
  const available = new Set(
    choicesKnown
      ? choices.data.choices
          .filter((choice) => keyChoiceGroups(item).includes(choice.group))
          .map((choice) => choice.model)
      : [],
  );
  const catalog = modelCatalog(pricing);
  const modelIds =
    item.modelAccess === "all"
      ? [...available]
      : (item.allowedModels ?? [item.model]);
  const date = (value?: string | null) =>
    value ? clock.format(value) : text("尚无记录", "Not recorded", "غير مسجّل");
  return (
    <div className="key-detail" data-key-detail={item.id}>
      <section>
        <h3>{text("基本信息", "Basic information", "المعلومات الأساسية")}</h3>
        <dl>
          <div>
            <dt>{text("密钥名称", "Key name", "اسم المفتاح")}</dt>
            <dd>{item.name}</dd>
          </div>
          <div>
            <dt>{text("密钥标识", "Key ID", "معرّف المفتاح")}</dt>
            <dd>
              <code dir="ltr">{item.id}</code>
            </dd>
          </div>
          <div>
            <dt>{text("服务分组", "Service group", "مجموعة الخدمة")}</dt>
            <dd>
              <TierBadge id={item.tier} />
            </dd>
          </div>
          <div>
            <dt>{text("状态", "Status", "الحالة")}</dt>
            <dd>
              <KeyStatus
                item={item}
                exhausted={quota.exhausted}
                exceeded={quota.exceeded}
                nearLimit={quota.nearLimit}
                now={now}
                text={text}
              />
            </dd>
          </div>
          <div>
            <dt>{text("最后使用", "Last used", "آخر استخدام")}</dt>
            <dd>{date(item.lastUsedAt)}</dd>
          </div>
          <div>
            <dt>{text("有效期", "Expires", "انتهاء الصلاحية")}</dt>
            <dd>
              {item.validUntil
                ? date(item.validUntil)
                : text("长期有效", "No expiry", "دون انتهاء")}
            </dd>
          </div>
        </dl>
        <p className="key-detail-hint">
          {text(
            `时区：${item.quotaTimezone ?? "UTC"}。`,
            `Timezone: ${item.quotaTimezone ?? "UTC"}.`,
            `المنطقة الزمنية: ${item.quotaTimezone ?? "UTC"}.`,
          )}
        </p>
      </section>
      <TokenQuotaDetails
        key={item.id}
        tokenID={Number(item.id)}
        locale={i18n.language}
        text={text}
      />
      <section>
        <h3>{text("模型授权", "Model access", "صلاحيات النماذج")}</h3>
        <dl>
          <div>
            <dt>{text("授权范围", "Access scope", "نطاق الصلاحيات")}</dt>
            <dd>
              {item.modelAccess === "all"
                ? text(
                    "分组全部模型",
                    "All group models",
                    "جميع نماذج المجموعة",
                  )
                : text(
                    "模型白名单",
                    "Model allowlist",
                    "قائمة النماذج المسموحة",
                  )}
            </dd>
          </div>
          <div>
            <dt>
              {text(
                "指定模型调用",
                "Direct model requests",
                "طلبات النماذج المباشرة",
              )}
            </dt>
            <dd>
              {allowsSpecifiedModels(item)
                ? text("允许", "Allowed", "مسموح")
                : text("不允许", "Not allowed", "غير مسموح")}
            </dd>
          </div>
          <div>
            <dt>{text("智能路由入口", "Smart routing", "التوجيه الذكي")}</dt>
            <dd>
              {allowsSmartModel(item)
                ? text(
                    "允许 · 受上述授权约束",
                    "Allowed · within this scope",
                    "مسموح ضمن هذا النطاق",
                  )
                : text("不允许", "Not allowed", "غير مسموح")}
            </dd>
          </div>
        </dl>
        {item.smartAccess === undefined && (
          <p className="key-detail-legacy">
            {text(
              "此密钥保留旧版授权，改版没有自动扩大模型或智能路由权限。",
              "Legacy access is preserved. Model and routing permissions were not automatically expanded.",
              "تُحفظ الصلاحيات القديمة دون توسيع تلقائي للنماذج أو التوجيه.",
            )}
          </p>
        )}
        <h4 className="key-detail-model-heading">
          {allowsSpecifiedModels(item)
            ? text("授权模型", "Authorized models", "النماذج المصرّح بها")
            : text("路由候选", "Routing candidates", "مرشحو التوجيه")}
        </h4>
        <ul className="key-detail-models">
          {modelIds.map((id) => (
            <li key={id}>
              <div>
                <strong>
                  {catalog.find((model) => model.id === id)?.name ?? id}
                </strong>
                <code dir="ltr">{id}</code>
              </div>
              {choicesKnown && (
                <small
                  data-model-availability={
                    available.has(id) ? "available" : "unavailable"
                  }
                >
                  {available.has(id)
                    ? text("路由已配置", "Route configured", "المسار مهيأ")
                    : text(
                        "当前分组不可用",
                        "Unavailable in group",
                        "غير متاح في المجموعة",
                      )}
                </small>
              )}
            </li>
          ))}
        </ul>
        {!choicesKnown && (
          <p role="status" className="key-detail-hint">
            {choices.isError
              ? text(
                  "模型可用性暂无法确认。",
                  "Model availability could not be confirmed.",
                  "تعذر تأكيد توفر النماذج.",
                )
              : text(
                  "正在读取模型可用性…",
                  "Loading model availability…",
                  "جارٍ تحميل توفر النماذج…",
                )}
          </p>
        )}
        {choicesKnown && !modelIds.length && (
          <p className="key-detail-hint">
            {text(
              "当前没有可用的授权模型。",
              "No authorized models are currently available.",
              "لا تتوفر نماذج مصرّح بها حاليًا.",
            )}
          </p>
        )}
      </section>
      <section>
        <h3>{text("来源地址限制", "IP restrictions", "قيود عناوين المصدر")}</h3>
        {item.ipWhitelist?.length ? (
          <ul className="key-detail-ip">
            {item.ipWhitelist.map((ip) => (
              <li key={ip}>
                <code dir="ltr">{ip}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="key-detail-hint">
            {text(
              "未设置地址限制。",
              "No IP restrictions set.",
              "لم تُحدّد قيود للعناوين.",
            )}
          </p>
        )}
      </section>
      <Button onClick={() => onEdit(item)}>
        {text("编辑密钥设置", "Edit key settings", "تعديل إعدادات المفتاح")}
      </Button>
    </div>
  );
}
