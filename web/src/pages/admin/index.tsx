import {
  useMoneyAdjustment,
  type MoneyAdjustmentInput,
} from "../../lib/api/money-wallet";
import {
  readPendingMoneyAdjustment,
  savePendingMoneyAdjustment,
  nanoAdjustmentInput,
} from "../../lib/pending-money-adjustment";
import { decimalUsdToNano, quotaMoneyNano, formatMoney } from "../../lib/money";
import { useEffect, useState, useRef } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Users,
  Cpu,
  BarChart3,
  RefreshCw,
  Radio,
  History,
  Plus,
  CircleDollarSign,
  Copy,
} from "lucide-react";
import {
  ProductBrand,
  Preferences,
  PreviewNote,
} from "../../components/product-shell";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/primitives";
import { Modal } from "../../components/ui/overlay";
import { StandardModels } from "../../features/standard-models";
import { ChannelGroupPicker } from "../../features/channel-group-picker";
import { ServiceGroups } from "../../features/service-groups";
import { ResourceInventory } from "../../features/resource-inventory";
import {
  useSystemAccess,
  isAdmin,
  canReadFinance,
  ROLE_ROOT,
  ROLE_FINANCE,
} from "../../lib/system-access";
import { FinanceOverview } from "../../features/finance-overview";
import { ConfigurationSync } from "../../features/configuration-sync";
import { ServerTokenPricing } from "../../features/server-token-pricing";
import { ResourceRegions } from "../../features/resource-regions";
import { ChannelRoutingNotice } from "../../features/channel-routing-notice";
import { ChannelModelDiscovery } from "../../features/channel-model-discovery";
import { UpstreamUsageControl } from "../../features/upstream-usage-control";
import { ChannelProbeControls } from "../../features/channel-probe-controls";
import { ChannelStatusControl } from "../../features/channel-status-control";
import { FinanceRoleControl } from "../../features/finance-role-control";
import {
  useAdminUsers,
  useUpdateUser,
  useAdminAudit,
  useAdminMetrics,
  useAdminChannels,
  userIsActive,
  userStatusText,
  quotaToUsd,
  type AdminUser,
} from "../../lib/api/admin";
import {
  useCreateChannel,
  useUpdateChannel,
  useDeleteChannel,
  type ChannelInput,
} from "../../lib/api/channel";
import {
  useRedemptions,
  useCreateRedemption,
  useDeleteRedemption,
  type Redemption,
} from "../../lib/api/redemption";
import { TaskPlugins } from "../../features/task-plugins";
import { TaskPluginChannel } from "../../features/task-plugin-channel";
import {
  useTaskPlugins,
  TASK_PLUGIN_CHANNEL_TYPE,
} from "../../lib/api/task-plugin";
import { ApiError } from "../../lib/api/http";
import { copyText } from "../../features/code-example";
import { useAdminIncidents, useCreateIncident } from "../../lib/api/incident";
import { IncidentList } from "../../features/incident-list";
import { channelTypeOptions, channelTypeOption } from "../../lib/channel-types";

const newChannelForm = (type = 1): ChannelInput => ({
  name: "",
  key: "",
  models: "",
  group: "default",
  base_url: "",
  key_mode: "",
  type,
  status: 1,
  priority: 0,
  weight: 1,
});

export default function AdminPortal() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const channelsSection = useRef<HTMLElement>(null);
  const returnToChannels = useRef(false);
  const lang = i18n.language.startsWith("zh")
    ? "zh"
    : i18n.language.startsWith("ar")
      ? "ar"
      : "en";
  const text = (zh: string, en: string, ar: string) =>
    lang === "zh" ? zh : lang === "ar" ? ar : en;

  const authRole = useSystemAccess((s) => s.role);
  const isRoot = authRole === ROLE_ROOT;
  const moneyAdjustment = useMoneyAdjustment();
  const moneyActor = useSystemAccess((s) => s.session.accountId);
  const moneyOperation = useRef<MoneyAdjustmentInput | null>(null);
  const restoredMoneyActor = useRef<number | null>(null);
  const validTabs = [
    "customers",
    "models",
    "analytics",
    "pricing",
    "channels",
    "configuration",
    "groups",
    "publication",
    "incidents",
    "audit",
    "redemption",
    "finance",
    "plugins",
  ] as const;
  type AdminTab = (typeof validTabs)[number];
  const resolveTab = (value: string | null): AdminTab =>
    value === "resources"
      ? hash === "#channels" || searchParams.has("create_channel")
        ? "channels"
        : hash === "#regions"
          ? "configuration"
          : "pricing"
      : validTabs.includes(value as AdminTab)
        ? (value as AdminTab)
        : "customers";
  const [tab, setTab] = useState<AdminTab>(() => {
    const urlTab = searchParams.get("tab");
    return resolveTab(urlTab);
  });
  const [modelCatalogVisited, setModelCatalogVisited] = useState(
    tab === "models",
  );
  useEffect(() => {
    if (tab === "models") setModelCatalogVisited(true);
  }, [tab]);
  // Sync tab changes to the URL so admin sections are shareable and refresh-safe.
  useEffect(() => {
    const urlTab = searchParams.get("tab");
    const current = tab === "customers" ? null : tab;
    if (urlTab === current) return;
    const next = new URLSearchParams(searchParams);
    if (tab === "customers") next.delete("tab");
    else next.set("tab", tab);
    setSearchParams(next, { replace: true });
  }, [tab]);
  // React to browser back/forward navigation.
  useEffect(() => {
    const urlTab = searchParams.get("tab");
    const target = resolveTab(urlTab);
    if (target !== tab) setTab(target);
  }, [searchParams]);

  // Backend API hooks.
  const usersQuery = useAdminUsers();
  const updateUserMut = useUpdateUser();
  const auditQuery = useAdminAudit(1, 20);
  const metricsQuery = useAdminMetrics();
  const channelsQuery = useAdminChannels();
  const pluginsQuery = useTaskPlugins();
  const createChannelMut = useCreateChannel();
  const updateChannelMut = useUpdateChannel();
  const deleteChannelMut = useDeleteChannel();
  const redemptionsQuery = useRedemptions();
  const createRedemptionMut = useCreateRedemption();
  const deleteRedemptionMut = useDeleteRedemption();
  const incidentsQuery = useAdminIncidents(tab === "incidents");
  const createIncidentMut = useCreateIncident();

  // Channel create/edit modal state.
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [pluginBusy, setPluginBusy] = useState(false);
  const [editingChannel, setEditingChannel] = useState<number | null>(null);
  const [channelForm, setChannelForm] = useState<ChannelInput>(newChannelForm);
  useEffect(() => {
    if (
      tab !== "channels" ||
      searchParams.get("create_channel") !== "ark" ||
      !isAdmin(authRole)
    )
      return;
    setEditingChannel(null);
    returnToChannels.current = true;
    setChannelForm(newChannelForm(32));
    setChannelModalOpen(true);
    // Consume the action so canceling or refreshing does not reopen the modal.
    const next = new URLSearchParams(searchParams);
    next.delete("create_channel");
    navigate({ search: `?${next}`, hash }, { replace: true });
  }, [tab, searchParams, navigate, hash, authRole]);
  useEffect(() => {
    if (tab !== "channels" || hash !== "#channels" || channelModalOpen) return;
    const frame = requestAnimationFrame(() => {
      channelsSection.current?.scrollIntoView({ block: "start" });
      channelsSection.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, hash, channelModalOpen, channelsQuery.isLoading]);

  const pluginUnavailable =
    channelForm.type === TASK_PLUGIN_CHANNEL_TYPE &&
    (channelForm.status ?? 1) === 1 &&
    !pluginsQuery.data?.some(
      (plugin) => plugin.id === channelForm.task_plugin_id && plugin.enabled,
    );

  // Redemption create modal state.
  const [redeemModalOpen, setRedeemModalOpen] = useState(false);
  const [redeemQuota, setRedeemQuota] = useState("10");
  const [redeemCount, setRedeemCount] = useState("1");
  const [redeemNotice, setRedeemNotice] = useState("");

  // Top-up modal state — targets a specific user.
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [topUpTarget, setTopUpTarget] = useState<AdminUser | null>(null);
  const [detailUser, setDetailUser] = useState<AdminUser | null>(null);
  // Sync the account detail modal to the ?user= URL param so the detail view
  // is shareable and survives a refresh. Resolve the id against the loaded
  // users list; an invalid or missing id closes the modal.
  const users = usersQuery.data;
  useEffect(() => {
    const userId = searchParams.get("user");
    if (!userId) {
      setDetailUser(null);
      return;
    }
    const match = users?.find((u) => String(u.id) === userId);
    setDetailUser(match ?? null);
  }, [searchParams, users]);
  const openDetailUser = (u: AdminUser) => {
    const next = new URLSearchParams(searchParams);
    next.set("user", String(u.id));
    setSearchParams(next, { replace: true });
  };
  const closeDetailUser = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("user");
    setSearchParams(next, { replace: true });
  };
  const [topUpAmount, setTopUpAmount] = useState("1200");
  const [topUpType, setTopUpType] = useState<
    "gift" | "compensation" | "offline_payment" | "clawback"
  >("offline_payment");
  const [topUpReason, setTopUpReason] = useState(
    "Account payment reference #XY-2026-108",
  );
  const [topUpNotice, setTopUpNotice] = useState("");
  const [topUpUncertain, setTopUpUncertain] = useState(false);
  useEffect(() => {
    if (
      !isRoot ||
      !moneyActor ||
      !users ||
      restoredMoneyActor.current === moneyActor
    )
      return;
    restoredMoneyActor.current = moneyActor;
    moneyOperation.current = null;
    setTopUpUncertain(false);
    setTopUpOpen(false);
    const pending = readPendingMoneyAdjustment(moneyActor);
    if (!pending) return;
    const target = users.find((user) => user.id === pending.user_id);
    if (!target) return;
    moneyOperation.current = pending;
    setTopUpTarget(target);
    setTopUpAmount(nanoAdjustmentInput(pending.amount_nano));
    const kind = pending.reason.split(": ", 1)[0];
    if (["gift", "compensation", "offline_payment", "clawback"].includes(kind)) {
      setTopUpType(kind as typeof topUpType);
      setTopUpReason(pending.reason.slice(kind.length + 2));
    } else setTopUpReason(pending.reason);
    setTopUpUncertain(true);
    setTopUpOpen(true);
  }, [isRoot, moneyActor, users]);

  // Incident modal state
  const [incidentOpen, setIncidentOpen] = useState(false);
  const [incTitle, setIncTitle] = useState("");
  const [incVendor, setIncVendor] = useState("OpenAI");
  const [incContent, setIncContent] = useState("");

  const handleTopUpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!topUpTarget || !isRoot || moneyAdjustment.isPending) return;
    try {
      const amount = BigInt(decimalUsdToNano(topUpAmount));
      if (
        !topUpUncertain &&
        (amount === 0n ||
          (topUpType === "clawback" ? amount >= 0n : amount <= 0n))
      )
        throw Error(
          text(
            "请检查金额及调整类型。",
            "Check the amount and adjustment type.",
            "تحقق من المبلغ ونوع التعديل.",
          ),
        );
      const expected = quotaMoneyNano(
        topUpTarget.quota_nano,
        topUpTarget.quota,
      );
      const reason = `${topUpType}: ${topUpReason.trim()}`;
      if (!topUpReason.trim())
        throw Error(
          text(
            "请填写调整原因。",
            "Enter a reason for the adjustment.",
            "أدخل سبب التعديل.",
          ),
        );
      const input =
        topUpUncertain && moneyOperation.current
          ? moneyOperation.current
          : {
              user_id: topUpTarget.id,
              amount_nano: amount.toString(),
              expected_available_nano: expected,
              reason,
              operation_id: crypto.randomUUID(),
            };
      if (!moneyActor) return;
      savePendingMoneyAdjustment(moneyActor, input);
      moneyOperation.current = input;
      setTopUpNotice("");
      moneyAdjustment.mutate(input, {
        onSuccess: () => {
          if (useSystemAccess.getState().session.accountId !== moneyActor)
            return;
          savePendingMoneyAdjustment(moneyActor, null);
          moneyOperation.current = null;
          setTopUpUncertain(false);
          setTopUpNotice(
            text(
              "余额调整已入账。",
              "Balance adjustment recorded.",
              "تم تسجيل تعديل الرصيد.",
            ),
          );
          setTopUpOpen(false);
        },
        onError: (error) => {
          if (useSystemAccess.getState().session.accountId !== moneyActor)
            return;
          const rejected =
            error instanceof ApiError &&
            error.status >= 400 &&
            error.status < 500 &&
            error.status !== 408;
          setTopUpUncertain(!rejected);
          if (rejected) {
            savePendingMoneyAdjustment(moneyActor, null);
            moneyOperation.current = null;
            void usersQuery.refetch().then((result) => {
              const target = result.data?.find(
                (user) => user.id === input.user_id,
              );
              if (target) setTopUpTarget(target);
            });
          }
          setTopUpNotice(
            error instanceof Error ? error.message : String(error),
          );
        },
      });
    } catch (error) {
      setTopUpNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleToggleStatus = (user: AdminUser) => {
    const nextStatus = userIsActive(user.status) ? 2 : 1;
    updateUserMut.mutate({ id: user.id, status: nextStatus });
  };

  const handlePublishIncidentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !incTitle.trim() ||
      !incContent.trim() ||
      createIncidentMut.isPending ||
      !isAdmin(authRole)
    )
      return;
    createIncidentMut.mutate(
      {
        title: incTitle.trim(),
        description: incContent.trim(),
        component: incVendor,
      },
      {
        onSuccess: () => {
          setIncidentOpen(false);
          setIncTitle("");
          setIncContent("");
        },
      },
    );
  };

  return (
    <div
      className="brand-home public-refined admin-refined"
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        background: "var(--neutral-2)",
      }}
    >
      <PreviewNote />

      {/* Admin Darker Professional Header */}
      <header
        className="admin-header"
        style={{
          background: "var(--surface)",
          color: "var(--text)",
          padding: "var(--space-3) var(--space-6)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-4)",
          }}
        >
          <ProductBrand />
          <span
            style={{
              fontSize: "var(--text-xs)",
              background: "var(--brand)",
              color: "#fff",
              padding: "2px 8px",
              borderRadius: "var(--radius-sm)",
              fontWeight: 600,
            }}
          >
            {t("adminPortal")}
          </span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-4)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-2)",
              fontSize: "var(--text-xs)",
            }}
          >
            <span>{isRoot ? "Root" : "Admin"}</span>
          </div>

          <Preferences />

          <Button
            asChild
            size="small"
            variant="secondary"
            style={{ height: 28, fontSize: 13 }}
          >
            <Link to="/console">{t("pConsole")}</Link>
          </Button>
        </div>
      </header>

      {/* Admin Navigation Tabs */}
      <div
        className="admin-tabbar"
        style={{
          background: "var(--surface)",
          borderBottom: "1px solid var(--border)",
          padding: "0 var(--space-6)",
        }}
      >
        <div
          style={{
            display: "flex",
            gap: "var(--space-4)",
            maxWidth: 1200,
            margin: "0 auto",
            overflowX: "auto",
          }}
        >
          {[
            { id: "customers", label: t("adminCustomers"), Icon: Users },
            {
              id: "models",
              label: text("标准模型", "Model metadata", "بيانات النماذج"),
              Icon: Cpu,
            },
            {
              id: "finance",
              label: text("财务", "Finance", "المالية"),
              Icon: CircleDollarSign,
            },
            { id: "analytics", label: t("adminAnalytics"), Icon: BarChart3 },
            {
              id: "pricing",
              label: text("模型定价", "Model pricing", "تسعير النماذج"),
              Icon: CircleDollarSign,
            },
            {
              id: "channels",
              label: text("渠道管理", "Channels", "القنوات"),
              Icon: Radio,
            },
            {
              id: "groups",
              label: text("服务分组", "Service groups", "مجموعات الخدمة"),
              Icon: Users,
            },
            {
              id: "publication",
              label: text("资源发布", "Resource publication", "نشر الموارد"),
              Icon: RefreshCw,
            },
            {
              id: "configuration",
              label: text("配置同步", "Configuration sync", "مزامنة الإعدادات"),
              Icon: RefreshCw,
            },
            {
              id: "plugins",
              label: text("视频插件", "Video plugins", "إضافات الفيديو"),
              Icon: Cpu,
            },
            { id: "incidents", label: t("adminIncidents"), Icon: Radio },
            { id: "audit", label: t("adminAudit"), Icon: History },
            {
              id: "redemption",
              label: text("兑换码", "Redemption", "استرداد"),
              Icon: CircleDollarSign,
            },
          ]
            .filter(({ id }) => id !== "finance" || canReadFinance(authRole))
            .map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  onClick={() => setTab(id as any)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "12px 4px",
                    background: "transparent",
                    border: "none",
                    borderBottom: active
                      ? "2px solid var(--brand)"
                      : "2px solid transparent",
                    color: active ? "var(--brand)" : "var(--secondary)",
                    fontWeight: active ? 600 : 500,
                    fontSize: "var(--text-sm)",
                    cursor: "pointer",
                  }}
                >
                  <Icon size={15} />
                  <span>{label}</span>
                </button>
              );
            })}
        </div>
      </div>

      <main
        className="admin-content"
        style={{
          maxWidth: 1200,
          width: "100%",
          margin: "0 auto",
          padding: "var(--space-6)",
          flex: 1,
        }}
      >
        {topUpNotice && !topUpOpen && (
          <div
            style={{
              padding: "var(--space-3) var(--space-4)",
              background: "var(--warning-soft)",
              border: "1px solid var(--warning)",
              borderRadius: "var(--radius-md)",
              color: "var(--warning)",
              fontSize: "var(--text-sm)",
              marginBottom: "var(--space-6)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>{topUpNotice}</span>
            <button
              onClick={() => setTopUpNotice("")}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: "inherit",
                fontWeight: "bold",
              }}
            >
              ×
            </button>
          </div>
        )}

        {tab === "plugins" && <TaskPlugins />}
        {/* Tab 1: Customers */}
        {tab === "customers" && (
          <div>
            <div
              className="admin-section-heading"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "var(--space-6)",
              }}
            >
              <div>
                <h1
                  style={{
                    fontSize: "var(--text-xl)",
                    fontWeight: "var(--weight-bold)",
                    margin: 0,
                  }}
                >
                  {t("adminCustomers")}
                </h1>
                <p
                  style={{
                    color: "var(--muted)",
                    fontSize: "var(--text-sm)",
                    margin: "4px 0 0 0",
                  }}
                >
                  {text(
                    "管理账号、额度、并发限制与手动加款。",
                    "Manage accounts, quotas, concurrency, and manual top-ups.",
                    "إدارة الحسابات والحصص والتزامن والشحن اليدوي.",
                  )}
                </p>
              </div>

              {isRoot && (
                <Button
                  variant="primary"
                  onClick={() => {
                    const first = usersQuery.data?.[0];
                    if (first) {
                      setTopUpTarget(first);
                      setTopUpAmount("");
                      setTopUpReason("");
                      setTopUpOpen(true);
                    }
                  }}
                >
                  <Plus size={15} style={{ marginInlineEnd: 4 }} />
                  {t("manualTopUp")}
                </Button>
              )}
            </div>

            {/* Backend user list table */}
            <section
              style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-lg)",
                overflowX: "auto",
              }}
            >
              <div
                style={{
                  padding: "var(--space-4)",
                  borderBottom: "1px solid var(--border)",
                  background: "var(--subtle)",
                }}
              >
                <h3
                  style={{
                    margin: 0,
                    fontSize: "var(--text-base)",
                    fontWeight: 600,
                  }}
                >
                  {text("用户列表", "User list", "قائمة المستخدمين")} (
                  {usersQuery.data?.length ?? 0})
                </h3>
              </div>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "var(--text-sm)",
                }}
              >
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid var(--border)",
                      background: "var(--subtle)",
                    }}
                  >
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("用户名", "Username", "اسم المستخدم")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("邮箱", "Email", "البريد")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {t("status")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("余额", "Balance", "الرصيد")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("已用", "Used", "المستخدم")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("分组", "Group", "المجموعة")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "end" }}>
                      {text("操作", "Actions", "الإجراءات")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {usersQuery.isLoading && (
                    <tr>
                      <td
                        colSpan={7}
                        style={{
                          padding: "24px",
                          textAlign: "center",
                          color: "var(--muted)",
                        }}
                      >
                        {text("加载中…", "Loading…", "جارٍ التحميل…")}
                      </td>
                    </tr>
                  )}
                  {usersQuery.isError && (
                    <tr>
                      <td
                        colSpan={7}
                        style={{
                          padding: "24px",
                          textAlign: "center",
                          color: "var(--danger)",
                        }}
                      >
                        {text("加载失败", "Failed to load", "فشل التحميل")}
                      </td>
                    </tr>
                  )}
                  {usersQuery.data?.map((u) => (
                    <tr
                      key={u.id}
                      style={{ borderBottom: "1px solid var(--border)" }}
                    >
                      <td
                        style={{
                          padding: "10px 14px",
                          fontWeight: 500,
                        }}
                      >
                        {u.username}
                      </td>
                      <td
                        style={{
                          padding: "10px 14px",
                          fontSize: "var(--text-xs)",
                          color: "var(--muted)",
                        }}
                      >
                        {u.email || "—"}
                      </td>
                      <td style={{ padding: "10px 14px" }}>
                        <span
                          style={{
                            fontSize: 13,
                            padding: "2px 8px",
                            borderRadius: 4,
                            fontWeight: 600,
                            background: userIsActive(u.status)
                              ? "var(--success-soft)"
                              : "var(--danger-soft)",
                            color: userIsActive(u.status)
                              ? "var(--success)"
                              : "var(--danger)",
                          }}
                        >
                          {userStatusText(u.status)}
                        </span>
                      </td>
                      <td
                        className="mono"
                        style={{
                          padding: "10px 14px",
                          fontWeight: 600,
                          color: "var(--brand)",
                        }}
                      >
                        ${quotaToUsd(u.quota, u.quota_nano)}
                      </td>
                      <td
                        className="mono"
                        style={{
                          padding: "10px 14px",
                          fontSize: "var(--text-xs)",
                          color: "var(--muted)",
                        }}
                      >
                        ${quotaToUsd(u.used_quota, u.used_quota_nano)}
                      </td>
                      <td style={{ padding: "10px 14px" }}>
                        <span
                          style={{
                            fontSize: 13,
                            padding: "2px 6px",
                            background: "var(--subtle)",
                            borderRadius: 3,
                          }}
                        >
                          {u.group || "default"}
                        </span>
                      </td>
                      <td style={{ padding: "10px 14px", textAlign: "end" }}>
                        <div
                          style={{
                            display: "flex",
                            gap: 4,
                            justifyContent: "flex-end",
                          }}
                        >
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={!isRoot || moneyAdjustment.isPending}
                            data-admin-money-user={u.id}
                            onClick={() => {
                              setTopUpTarget(u);
                              setTopUpAmount("");
                              setTopUpReason("");
                              setTopUpOpen(true);
                            }}
                          >
                            <Plus size={12} style={{ marginInlineEnd: 2 }} />
                            {text("加款", "Top-up", "شحن")}
                          </Button>
                          <Button
                            size="small"
                            variant={
                              userIsActive(u.status) ? "danger" : "primary"
                            }
                            onClick={() => handleToggleStatus(u)}
                            disabled={
                              updateUserMut.isPending &&
                              updateUserMut.variables?.id === u.id
                            }
                          >
                            {userIsActive(u.status)
                              ? t("disableAccount")
                              : t("enableAccount")}
                          </Button>
                          <Button
                            size="small"
                            variant="secondary"
                            onClick={() => {
                              openDetailUser(u);
                            }}
                          >
                            {text("详情", "Details", "التفاصيل")}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        )}

        {/* Load the real catalog on first visit and preserve its draft across tabs. */}
        <div hidden={tab !== "models"}>
          {modelCatalogVisited && <StandardModels role={authRole} />}
        </div>

        {/* Tab 3: Analytics */}
        {tab === "analytics" && (
          <div>
            <h1
              style={{
                fontSize: "var(--text-xl)",
                fontWeight: "var(--weight-bold)",
                marginBottom: "var(--space-4)",
              }}
            >
              {t("adminAnalytics")}
            </h1>
            <p
              style={{ color: "var(--muted)", marginBottom: "var(--space-4)" }}
            >
              {text(
                "总请求数与成功率按所有用户保留的调用记录累计统计，包含失败和取消的调用。",
                "Total requests and success rate cover all retained call records across all users, including failed and cancelled calls.",
                "يشمل إجمالي الطلبات ومعدل النجاح جميع سجلات الاستدعاء المحفوظة لكل المستخدمين، بما فيها الاستدعاءات الفاشلة والملغاة.",
              )}
            </p>
            {metricsQuery.isError && (
              <div role="alert" style={{ marginBottom: "var(--space-4)" }}>
                {text(
                  "请求统计加载失败，请重试。",
                  "Request statistics could not be loaded. Please retry.",
                  "تعذر تحميل إحصاءات الطلبات. يرجى إعادة المحاولة.",
                )}
                <Button
                  size="small"
                  variant="secondary"
                  disabled={metricsQuery.isFetching}
                  onClick={() => void metricsQuery.refetch()}
                >
                  {text("重试", "Retry", "إعادة المحاولة")}
                </Button>
              </div>
            )}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: "var(--space-4)",
                marginBottom: "var(--space-6)",
              }}
            >
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-lg)",
                  padding: "var(--space-4)",
                }}
              >
                <div
                  style={{
                    fontSize: "var(--text-xs)",
                    color: "var(--muted)",
                    marginBottom: 4,
                  }}
                >
                  {text("总请求数", "Total requests", "إجمالي الطلبات")}
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: "var(--text-2xl)",
                    fontWeight: "var(--weight-bold)",
                    color: "var(--brand)",
                  }}
                >
                  {metricsQuery.isPending
                    ? text("加载中…", "Loading…", "جارٍ التحميل…")
                    : metricsQuery.isError
                      ? "—"
                      : (metricsQuery.data?.usage?.total_requests?.toLocaleString() ??
                        "—")}
                </div>
              </div>
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-lg)",
                  padding: "var(--space-4)",
                }}
              >
                <div
                  style={{
                    fontSize: "var(--text-xs)",
                    color: "var(--muted)",
                    marginBottom: 4,
                  }}
                >
                  {text("活跃用户", "Active users", "المستخدمون النشطون")}
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: "var(--text-2xl)",
                    fontWeight: "var(--weight-bold)",
                  }}
                >
                  {(
                    usersQuery.data?.filter((u) => userIsActive(u.status))
                      .length ?? 0
                  ).toLocaleString()}
                </div>
              </div>
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-lg)",
                  padding: "var(--space-4)",
                }}
              >
                <div
                  style={{
                    fontSize: "var(--text-xs)",
                    color: "var(--muted)",
                    marginBottom: 4,
                  }}
                >
                  {text("渠道数", "Channels", "القنوات")}
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: "var(--text-2xl)",
                    fontWeight: "var(--weight-bold)",
                  }}
                >
                  {channelsQuery.data?.length ?? 0}
                </div>
              </div>
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-lg)",
                  padding: "var(--space-4)",
                }}
              >
                <div
                  style={{
                    fontSize: "var(--text-xs)",
                    color: "var(--muted)",
                    marginBottom: 4,
                  }}
                >
                  {text(
                    "请求成功率",
                    "Request success rate",
                    "معدل نجاح الطلبات",
                  )}
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: "var(--text-2xl)",
                    fontWeight: "var(--weight-bold)",
                    color: "var(--success)",
                  }}
                >
                  {(() => {
                    if (metricsQuery.isPending)
                      return text("加载中…", "Loading…", "جارٍ التحميل…");
                    if (metricsQuery.isError) return "—";
                    const total = metricsQuery.data?.usage?.total_requests ?? 0;
                    const success =
                      metricsQuery.data?.usage?.success_count ?? 0;
                    return total > 0
                      ? ((success / total) * 100).toFixed(2) + "%"
                      : "—";
                  })()}
                </div>
              </div>
            </div>

            {/* Request breakdown by class */}
            {metricsQuery.data &&
              (metricsQuery.data.requests?.length ?? 0) > 0 && (
                <section
                  style={{
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius-lg)",
                    overflowX: "auto",
                  }}
                >
                  <div
                    style={{
                      padding: "var(--space-4)",
                      borderBottom: "1px solid var(--border)",
                      background: "var(--subtle)",
                    }}
                  >
                    <h3
                      style={{
                        margin: 0,
                        fontSize: "var(--text-base)",
                        fontWeight: 600,
                      }}
                    >
                      {text(
                        "请求分类统计（当前实例启动以来）",
                        "Request breakdown (since this instance started)",
                        "تصنيف الطلبات (منذ بدء تشغيل هذا المثيل)",
                      )}
                    </h3>
                  </div>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: "var(--text-sm)",
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          borderBottom: "1px solid var(--border)",
                          background: "var(--subtle)",
                        }}
                      >
                        <th
                          style={{ padding: "10px 14px", textAlign: "start" }}
                        >
                          {text("分类", "Class", "الفئة")}
                        </th>
                        <th
                          style={{ padding: "10px 14px", textAlign: "start" }}
                        >
                          {text("次数", "Count", "العدد")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {(metricsQuery.data.requests ?? []).map((r) => (
                        <tr
                          key={r.class}
                          style={{ borderBottom: "1px solid var(--border)" }}
                        >
                          <td
                            style={{
                              padding: "10px 14px",
                              fontWeight: 500,
                            }}
                          >
                            {r.class}
                          </td>
                          <td className="mono" style={{ padding: "10px 14px" }}>
                            {r.count.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
          </div>
        )}

        {/* Tab 4: Resources & Sync */}
        {tab === "pricing" && <ServerTokenPricing />}
        {tab === "configuration" && (
          <div className="catalog-management">
            <ConfigurationSync />
            <ResourceRegions />
          </div>
        )}
        {tab === "groups" && <ServiceGroups role={authRole} />}
        {tab === "publication" && <ResourceInventory />}
        {tab === "channels" && (
          <div>
            <div
              className="admin-section-heading"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "var(--space-6)",
              }}
            >
              <div>
                <h1
                  style={{
                    fontSize: "var(--text-xl)",
                    fontWeight: "var(--weight-bold)",
                    margin: 0,
                  }}
                >
                  {text("渠道管理", "Channels", "القنوات")}
                </h1>
                <p
                  style={{
                    color: "var(--muted)",
                    fontSize: "var(--text-sm)",
                    margin: "4px 0 0 0",
                  }}
                >
                  {text(
                    "维护上游连接、模型、分组与协议测试。",
                    "Manage upstream connections, models, groups and protocol tests.",
                    "إدارة اتصالات المنبع والنماذج والمجموعات واختبارات البروتوكول.",
                  )}
                </p>
              </div>
            </div>

            {/* Channel list from backend */}
            <section
              id="channels"
              ref={channelsSection}
              tabIndex={-1}
              aria-label={text("渠道列表", "Channels", "القنوات")}
              style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-lg)",
                overflowX: "auto",
                marginBottom: "var(--space-6)",
              }}
            >
              <div
                style={{
                  padding: "var(--space-4)",
                  borderBottom: "1px solid var(--border)",
                  background: "var(--subtle)",
                }}
              >
                <h3
                  style={{
                    margin: 0,
                    fontSize: "var(--text-base)",
                    fontWeight: 600,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span>
                      {text("渠道列表", "Channels", "القنوات")} (
                      {channelsQuery.data?.length ?? 0})
                    </span>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <Button
                        size="small"
                        disabled={channelsQuery.isFetching}
                        onClick={() => void channelsQuery.refetch()}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        {text("刷新渠道", "Refresh channels", "تحديث القنوات")}
                      </Button>
                      <Button
                        size="small"
                        variant="primary"
                        onClick={() => {
                          setEditingChannel(null);
                          setChannelForm(newChannelForm());
                          setChannelModalOpen(true);
                        }}
                      >
                        <Plus size={14} style={{ marginInlineEnd: 4 }} />
                        {text("新建渠道", "New channel", "قناة جديدة")}
                      </Button>
                    </div>
                  </div>
                </h3>
              </div>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "var(--text-sm)",
                }}
              >
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid var(--border)",
                      background: "var(--subtle)",
                    }}
                  >
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("名称", "Name", "الاسم")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("模型", "Models", "النماذج")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {t("status")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("成功率", "Success rate", "معدل النجاح")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text(
                        "平均 TTFT (ms)",
                        "Avg TTFT (ms)",
                        "متوسط TTFT (ملث)",
                      )}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("测试", "Test", "اختبار")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "end" }}>
                      {text("管理", "Manage", "إدارة")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {channelsQuery.isLoading && (
                    <tr>
                      <td
                        colSpan={7}
                        style={{
                          padding: "24px",
                          textAlign: "center",
                          color: "var(--muted)",
                        }}
                      >
                        {text("加载中…", "Loading…", "جارٍ التحميل…")}
                      </td>
                    </tr>
                  )}
                  {channelsQuery.data?.map((ch) => {
                    const stat = metricsQuery.data?.channel_stats?.find(
                      (s) => s.channel_id === ch.id,
                    );
                    return (
                      <tr
                        key={ch.id}
                        style={{ borderBottom: "1px solid var(--border)" }}
                      >
                        <td
                          style={{
                            padding: "10px 14px",
                            fontWeight: 500,
                          }}
                        >
                          {ch.name}
                        </td>
                        <td
                          style={{
                            padding: "10px 14px",
                            fontSize: "var(--text-xs)",
                            color: "var(--muted)",
                            maxWidth: 200,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {ch.models}
                        </td>
                        <td style={{ padding: "10px 14px" }}>
                          <ChannelStatusControl channel={ch} />
                        </td>
                        <td className="mono" style={{ padding: "10px 14px" }}>
                          {stat
                            ? (stat.success_rate * 100).toFixed(1) + "%"
                            : "—"}
                        </td>
                        <td className="mono" style={{ padding: "10px 14px" }}>
                          {stat ? stat.avg_ttft_ms.toFixed(0) : "—"}
                        </td>
                        <td
                          style={{ padding: "10px 14px", textAlign: "start" }}
                        >
                          <ChannelProbeControls channel={ch} />
                        </td>
                        <td style={{ padding: "10px 14px", textAlign: "end" }}>
                          <div
                            style={{
                              display: "flex",
                              gap: 4,
                              justifyContent: "flex-end",
                            }}
                          >
                            <UpstreamUsageControl
                              channel={ch}
                              version={channelsQuery.dataUpdatedAt}
                            />
                            <Button
                              size="small"
                              variant="secondary"
                              onClick={() => {
                                setEditingChannel(ch.id);
                                setChannelForm({
                                  name: ch.name,
                                  key: "",
                                  models: ch.models,
                                  model_capabilities:
                                    ch.model_capabilities ?? {},
                                  group: ch.group || "default",
                                  base_url: ch.base_url,
                                  key_mode: ch.key_mode,
                                  type: ch.type,
                                  task_plugin_id: ch.task_plugin_id ?? 0,
                                  status: ch.status,
                                  priority: ch.priority,
                                  weight: ch.weight,
                                });
                                setChannelModalOpen(true);
                              }}
                            >
                              {text("编辑", "Edit", "تعديل")}
                            </Button>
                            <Button
                              size="small"
                              variant="danger"
                              disabled={
                                deleteChannelMut.isPending &&
                                deleteChannelMut.variables === ch.id
                              }
                              onClick={() => {
                                if (
                                  !confirm(
                                    text(
                                      "确认删除此渠道？",
                                      "Delete this channel?",
                                      "حذف هذه القناة؟",
                                    ),
                                  )
                                )
                                  return;
                                deleteChannelMut.mutate(ch.id);
                              }}
                            >
                              {text("删除", "Delete", "حذف")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          </div>
        )}

        {/* Tab 5: Incidents */}
        {tab === "incidents" && (
          <div>
            <div
              className="admin-section-heading"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "var(--space-6)",
              }}
            >
              <div>
                <h1
                  style={{
                    fontSize: "var(--text-xl)",
                    fontWeight: "var(--weight-bold)",
                    margin: 0,
                  }}
                >
                  {t("adminIncidents")}
                </h1>
                <p
                  style={{
                    color: "var(--muted)",
                    fontSize: "var(--text-sm)",
                    margin: "4px 0 0 0",
                  }}
                >
                  {text(
                    "管理展示在公开服务状态页的事件公告。",
                    "Manage incident notices on the public status page.",
                    "إدارة إشعارات الحوادث في صفحة الحالة العامة.",
                  )}
                </p>
              </div>

              {isAdmin(authRole) && (
                <Button
                  variant="primary"
                  onClick={() => {
                    createIncidentMut.reset();
                    setIncidentOpen(true);
                  }}
                >
                  <Plus size={15} style={{ marginInlineEnd: 4 }} />
                  {t("publishIncident")}
                </Button>
              )}
            </div>

            <IncidentList
              incidents={incidentsQuery.data}
              loading={incidentsQuery.isPending}
              error={incidentsQuery.isError}
              refreshing={incidentsQuery.isFetching}
              onRetry={() => void incidentsQuery.refetch()}
            />
          </div>
        )}

        {/* Tab 6: Audit Logs */}
        {tab === "audit" && (
          <div>
            <h1
              style={{
                fontSize: "var(--text-xl)",
                fontWeight: "var(--weight-bold)",
                marginBottom: "var(--space-4)",
              }}
            >
              {t("adminAudit")}
            </h1>
            <div
              style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-lg)",
                overflowX: "auto",
              }}
            >
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "var(--text-sm)",
                }}
              >
                <thead>
                  <tr
                    style={{
                      background: "var(--subtle)",
                      borderBottom: "1px solid var(--border)",
                    }}
                  >
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("时间", "Time", "الوقت")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("用户", "User", "المستخدم")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("方法", "Method", "الأسلوب")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("路径", "Path", "المسار")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("状态码", "Status", "الحالة")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("IP", "IP", "IP")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {auditQuery.isLoading && (
                    <tr>
                      <td
                        colSpan={6}
                        style={{
                          padding: "24px",
                          textAlign: "center",
                          color: "var(--muted)",
                        }}
                      >
                        {text("加载中…", "Loading…", "جارٍ التحميل…")}
                      </td>
                    </tr>
                  )}
                  {auditQuery.data?.items.map((log) => (
                    <tr
                      key={log.id}
                      style={{ borderBottom: "1px solid var(--border)" }}
                    >
                      <td
                        className="mono"
                        style={{ padding: "10px 14px", fontSize: 13 }}
                      >
                        {new Date(log.created_at * 1000).toLocaleString()}
                      </td>
                      <td style={{ padding: "10px 14px", fontWeight: 500 }}>
                        {log.username || `#${log.user_id}`}
                      </td>
                      <td
                        style={{
                          padding: "10px 14px",
                          fontSize: 13,
                        }}
                      >
                        {log.method}
                      </td>
                      <td
                        className="mono"
                        style={{
                          padding: "10px 14px",
                          fontSize: 13,
                          color: "var(--secondary)",
                        }}
                      >
                        {log.path}
                      </td>
                      <td style={{ padding: "10px 14px" }}>
                        <span
                          style={{
                            fontSize: 13,
                            padding: "2px 8px",
                            borderRadius: 4,
                            fontWeight: 600,
                            background:
                              log.status >= 200 && log.status < 300
                                ? "var(--success-soft)"
                                : "var(--danger-soft)",
                            color:
                              log.status >= 200 && log.status < 300
                                ? "var(--success)"
                                : "var(--danger)",
                          }}
                        >
                          {log.status || "—"}
                        </span>
                      </td>
                      <td
                        className="mono"
                        style={{
                          padding: "10px 14px",
                          fontSize: 13,
                          color: "var(--muted)",
                        }}
                      >
                        {log.ip || "—"}
                      </td>
                    </tr>
                  ))}
                  {auditQuery.data && auditQuery.data.items.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        style={{
                          padding: "24px",
                          textAlign: "center",
                          color: "var(--muted)",
                        }}
                      >
                        {text("暂无记录", "No records", "لا سجلات")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {auditQuery.data && auditQuery.data.total > 20 && (
              <p
                style={{
                  textAlign: "center",
                  color: "var(--muted)",
                  fontSize: "var(--text-xs)",
                  marginTop: "var(--space-3)",
                }}
              >
                {text(
                  `显示前 20 条（共 ${auditQuery.data.total} 条）`,
                  `Showing 20 of ${auditQuery.data.total}`,
                  `عرض 20 من ${auditQuery.data.total}`,
                )}
              </p>
            )}
          </div>
        )}

        {tab === "finance" && <FinanceOverview />}

        {/* Tab: Redemption codes */}
        {tab === "redemption" && (
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "var(--space-6)",
              }}
            >
              <div>
                <h1
                  style={{
                    fontSize: "var(--text-xl)",
                    fontWeight: "var(--weight-bold)",
                    margin: 0,
                  }}
                >
                  {text("兑换码管理", "Redemption codes", "أكواد الاسترداد")}
                </h1>
                <p
                  style={{
                    color: "var(--muted)",
                    fontSize: "var(--text-sm)",
                    margin: "4px 0 0 0",
                  }}
                >
                  {text(
                    "创建、查看和删除预付费兑换码。",
                    "Create, view and delete prepaid redemption codes.",
                    "إنشاء وعرض وحذف أكواد الاسترداد المدفوعة مسبقاً.",
                  )}
                </p>
              </div>
              <Button
                variant="primary"
                onClick={() => {
                  setRedeemQuota("10");
                  setRedeemCount("1");
                  setRedeemNotice("");
                  setRedeemModalOpen(true);
                }}
              >
                <Plus size={15} style={{ marginInlineEnd: 4 }} />
                {text("创建兑换码", "Create codes", "إنشاء أكواد")}
              </Button>
            </div>
            {redeemNotice && (
              <div
                style={{
                  padding: "var(--space-3) var(--space-4)",
                  background: "var(--success-soft)",
                  color: "var(--success)",
                  borderRadius: "var(--radius-md)",
                  marginBottom: "var(--space-4)",
                  fontSize: "var(--text-sm)",
                }}
              >
                {redeemNotice}
              </div>
            )}
            <section
              style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-lg)",
                overflowX: "auto",
              }}
            >
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "var(--text-sm)",
                }}
              >
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid var(--border)",
                      background: "var(--subtle)",
                    }}
                  >
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("码", "Code", "الرمز")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("面值", "Value", "القيمة")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {t("status")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("使用人", "Used by", "استُخدم من")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "start" }}>
                      {text("创建时间", "Created", "أُنشئ")}
                    </th>
                    <th style={{ padding: "10px 14px", textAlign: "end" }}>
                      {text("操作", "Actions", "الإجراءات")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {redemptionsQuery.isLoading && (
                    <tr>
                      <td
                        colSpan={6}
                        style={{
                          padding: 24,
                          textAlign: "center",
                          color: "var(--muted)",
                        }}
                      >
                        {text("加载中…", "Loading…", "جارٍ التحميل…")}
                      </td>
                    </tr>
                  )}
                  {redemptionsQuery.data?.map((rd: Redemption) => (
                    <tr
                      key={rd.id}
                      style={{ borderBottom: "1px solid var(--border)" }}
                    >
                      <td
                        className="mono"
                        style={{ padding: "10px 14px", fontWeight: 600 }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <span dir="ltr">{rd.code}</span>
                          <Button
                            size="small"
                            variant="ghost"
                            style={{ flexShrink: 0 }}
                            aria-label={text(
                              `复制兑换码 ${rd.code}`,
                              `Copy redemption code ${rd.code}`,
                              `نسخ رمز الاسترداد ${rd.code}`,
                            )}
                            onClick={() =>
                              void copyText(
                                rd.code,
                                t("copied"),
                                t("copyFailed"),
                              )
                            }
                          >
                            <Copy size={14} aria-hidden="true" />
                            {text("复制", "Copy", "نسخ")}
                          </Button>
                        </div>
                      </td>
                      <td
                        className="mono"
                        style={{ padding: "10px 14px", color: "var(--brand)" }}
                      >
                        {formatMoney(
                          quotaMoneyNano(rd.quota_nano, rd.quota),
                          "detail",
                        )}
                      </td>
                      <td style={{ padding: "10px 14px" }}>
                        <span
                          style={{
                            fontSize: 13,
                            padding: "2px 8px",
                            borderRadius: 4,
                            fontWeight: 600,
                            background:
                              rd.status === 1
                                ? "var(--success-soft)"
                                : "var(--subtle)",
                            color:
                              rd.status === 1
                                ? "var(--success)"
                                : "var(--muted)",
                          }}
                        >
                          {rd.status === 1
                            ? text("未使用", "Unused", "غير مستخدم")
                            : text("已使用", "Used", "مستخدم")}
                        </span>
                      </td>
                      <td
                        className="mono"
                        style={{
                          padding: "10px 14px",
                          fontSize: 13,
                          color: "var(--muted)",
                        }}
                      >
                        {rd.used_by ? `#${rd.used_by}` : "—"}
                      </td>
                      <td
                        className="mono"
                        style={{
                          padding: "10px 14px",
                          fontSize: 13,
                          color: "var(--muted)",
                        }}
                      >
                        {new Date(rd.created_at * 1000).toLocaleString()}
                      </td>
                      <td style={{ padding: "10px 14px", textAlign: "end" }}>
                        {rd.status === 1 && (
                          <Button
                            size="small"
                            variant="danger"
                            disabled={
                              deleteRedemptionMut.isPending &&
                              deleteRedemptionMut.variables === rd.id
                            }
                            onClick={() => {
                              if (
                                !confirm(
                                  text(
                                    "确认删除此兑换码？",
                                    "Delete this code?",
                                    "حذف هذا الرمز؟",
                                  ),
                                )
                              )
                                return;
                              deleteRedemptionMut.mutate(rd.id);
                            }}
                          >
                            {text("删除", "Delete", "حذف")}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {redemptionsQuery.data &&
                    redemptionsQuery.data.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          style={{
                            padding: 24,
                            textAlign: "center",
                            color: "var(--muted)",
                          }}
                        >
                          {text("暂无兑换码", "No codes", "لا أكواد")}
                        </td>
                      </tr>
                    )}
                </tbody>
              </table>
            </section>
          </div>
        )}
      </main>

      {/* Manual Top-up Modal */}
      <Modal
        size="default"
        preventOutsideClose
        open={topUpOpen}
        onOpenChange={(open) => {
          if (!moneyAdjustment.isPending && !topUpUncertain) setTopUpOpen(open);
        }}
        title={t("manualTopUp")}
        description={text(
          "加款提交即入账，操作人、金额、类型与原因全部写入审计日志。",
          "The credit is applied immediately; operator, amount, type and reason are written to the audit log.",
          "يُحتسب الرصيد فور الإرسال، ويُسجَّل المشغّل والمبلغ والنوع والسبب في سجل التدقيق.",
        )}
        footer={
          <>
            <Button
              disabled={moneyAdjustment.isPending || topUpUncertain}
              onClick={() => setTopUpOpen(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="admin-top-up-form"
              disabled={!isRoot || moneyAdjustment.isPending}
            >
              {moneyAdjustment.isPending
                ? t("loading")
                : topUpUncertain
                  ? text(
                      "重试原操作",
                      "Retry original operation",
                      "إعادة العملية الأصلية",
                    )
                  : text("提交充值", "Submit top-up", "إرسال الشحن")}
            </Button>
          </>
        }
      >
        <form
          id="admin-top-up-form"
          onSubmit={handleTopUpSubmit}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          {topUpNotice && <p role="alert">{topUpNotice}</p>}
          {topUpUncertain && (
            <p role="status">
              {text(
                "上次结果尚未确认。请重试原操作，金额和目标已锁定，刷新后仍可恢复。",
                "The previous result is unconfirmed. Retry the original operation; its amount and recipient are locked and survive refresh.",
                "لم تتأكد النتيجة السابقة. أعد العملية الأصلية؛ المبلغ والمستفيد ثابتان ويستعادان بعد التحديث.",
              )}
            </p>
          )}
          {topUpTarget && (
            <div
              style={{
                padding: "var(--space-3) var(--space-4)",
                background: "var(--subtle)",
                borderRadius: "var(--radius-md)",
                fontSize: "var(--text-sm)",
              }}
            >
              <strong>{topUpTarget.username}</strong>
              <span
                style={{
                  marginInlineStart: 8,
                  color: "var(--muted)",
                  fontSize: "var(--text-xs)",
                }}
              >
                {text("当前余额", "Current balance", "الرصيد الحالي")}: $
                {quotaToUsd(topUpTarget.quota, topUpTarget.quota_nano)}
              </span>
            </div>
          )}
          <div>
            <label
              htmlFor="admin-top-up-amount"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {t("topUpAmount")}
            </label>
            <Input
              id="admin-top-up-amount"
              disabled={moneyAdjustment.isPending || topUpUncertain}
              type="text"
              inputMode="decimal"
              value={topUpAmount}
              onChange={(e) => setTopUpAmount(e.target.value)}
              placeholder={text(
                "例如 500 或 2500",
                "e.g. 500 or 2500",
                "مثل 500 أو 2500",
              )}
              required
            />
          </div>

          <div>
            <label
              htmlFor="admin-top-up-type"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text("交易类型", "Transaction type", "نوع المعاملة")}
            </label>
            <select
              id="admin-top-up-type"
              disabled={moneyAdjustment.isPending || topUpUncertain}
              value={topUpType}
              onChange={(e) => setTopUpType(e.target.value as any)}
              className="select-trigger"
              style={{ width: "100%" }}
            >
              <option value="offline_payment">
                {text(
                  "线下银行付款 / 转账",
                  "Offline bank payment / wire transfer",
                  "دفع مصرفي دون اتصال / تحويل",
                )}
              </option>
              <option value="gift">
                {text(
                  "活动奖励 / 赠送额度",
                  "Incentive / free credit",
                  "مكافأة / رصيد مجاني",
                )}
              </option>
              <option value="compensation">
                {text(
                  "服务异常补偿",
                  "Service incident compensation",
                  "تعويض حادث الخدمة",
                )}
              </option>
              <option value="clawback">
                {text(
                  "拒付追回（负数）",
                  "Chargeback clawback (negative)",
                  "استرداد رد المبلغ (سالب)",
                )}
              </option>
            </select>
          </div>

          <div>
            <label
              htmlFor="admin-top-up-reason"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {t("topUpReason")}
            </label>
            <Input
              id="admin-top-up-reason"
              disabled={moneyAdjustment.isPending || topUpUncertain}
              type="text"
              value={topUpReason}
              onChange={(e) => setTopUpReason(e.target.value)}
              placeholder={text(
                "填写具体原因及合同或凭证编号",
                "Detailed justification and contract or reference number",
                "سبب مفصل ورقم العقد أو المرجع",
              )}
              required
            />
          </div>
        </form>
      </Modal>

      {/* Incident Modal */}
      <Modal
        size="default"
        preventOutsideClose
        open={incidentOpen}
        onOpenChange={(open) => {
          if (!createIncidentMut.isPending) setIncidentOpen(open);
        }}
        title={t("publishIncident")}
        description={text(
          "向公开服务状态页发布服务异常公告。",
          "Publish service incident notices to the status page.",
          "انشر إشعارات حوادث الخدمة في صفحة الحالة.",
        )}
        footer={
          <>
            <Button
              disabled={createIncidentMut.isPending}
              onClick={() => setIncidentOpen(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="admin-incident-form"
              loading={createIncidentMut.isPending}
            >
              {text(
                "发布事件公告",
                "Publish incident announcement",
                "نشر إشعار الحادث",
              )}
            </Button>
          </>
        }
      >
        <form
          id="admin-incident-form"
          onSubmit={handlePublishIncidentSubmit}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          {createIncidentMut.isError && (
            <p role="alert" style={{ color: "var(--danger)" }}>
              {text(
                "公告发布失败，请核对后重试。",
                "Publishing failed. Check your notice and retry.",
                "تعذر نشر الإشعار. راجع البيانات وأعد المحاولة.",
              )}
            </p>
          )}
          <div>
            <label
              htmlFor="admin-incident-title"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text("公告标题", "Notice title", "عنوان الإشعار")}
            </label>
            <Input
              id="admin-incident-title"
              disabled={createIncidentMut.isPending}
              type="text"
              value={incTitle}
              onChange={(e) => setIncTitle(e.target.value)}
              placeholder={text(
                "例如：部分模型响应延迟增加",
                "e.g. Increased response latency for some models",
                "مثل: زيادة زمن استجابة بعض النماذج",
              )}
              required
            />
          </div>

          <div>
            <label
              htmlFor="admin-incident-vendor"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text("受影响供应商", "Impacted vendor", "المزوّد المتأثر")}
            </label>
            <select
              id="admin-incident-vendor"
              disabled={createIncidentMut.isPending}
              value={incVendor}
              onChange={(e) => setIncVendor(e.target.value)}
              className="select-trigger"
              style={{ width: "100%" }}
            >
              <option value="OpenAI">OpenAI</option>
              <option value="Anthropic">Anthropic</option>
              <option value="Google">Google</option>
              <option value="DeepSeek">DeepSeek</option>
              <option value="Qwen">Qwen</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="admin-incident-content"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text(
                "事件说明与处理建议",
                "Description & workaround",
                "الوصف والحل البديل",
              )}
            </label>
            <textarea
              id="admin-incident-content"
              disabled={createIncidentMut.isPending}
              value={incContent}
              onChange={(e) => setIncContent(e.target.value)}
              placeholder={text(
                "说明影响范围、当前状态与处理建议",
                "Describe the impact, current status, and workaround",
                "صف التأثير والحالة الحالية والحل البديل",
              )}
              className="input"
              rows={4}
              required
            />
          </div>
        </form>
      </Modal>

      {/* Channel create/edit modal */}
      <Modal
        size="default"
        preventOutsideClose
        open={channelModalOpen}
        onOpenChange={setChannelModalOpen}
        onAfterClose={() => {
          if (returnToChannels.current) {
            returnToChannels.current = false;
            channelsSection.current?.focus({ preventScroll: true });
          }
        }}
        title={
          editingChannel
            ? text("编辑渠道", "Edit channel", "تعديل القناة")
            : text("新建渠道", "New channel", "قناة جديدة")
        }
        description={text(
          "配置渠道名称、密钥、模型和分组。",
          "Configure channel name, key, models and group.",
          "تكوين اسم القناة والمفتاح والنماذج والمجموعة.",
        )}
        footer={
          <>
            <Button onClick={() => setChannelModalOpen(false)}>
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="admin-channel-form"
              disabled={
                createChannelMut.isPending ||
                updateChannelMut.isPending ||
                pluginBusy ||
                pluginUnavailable
              }
            >
              {editingChannel
                ? text("保存", "Save", "حفظ")
                : text("创建", "Create", "إنشاء")}
            </Button>
          </>
        }
      >
        <form
          id="admin-channel-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (pluginBusy || pluginUnavailable) return;
            if (editingChannel) {
              updateChannelMut.mutate(
                { ...channelForm, id: editingChannel },
                { onSuccess: () => setChannelModalOpen(false) },
              );
            } else {
              createChannelMut.mutate(channelForm, {
                onSuccess: () => setChannelModalOpen(false),
              });
            }
          }}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          <ChannelRoutingNotice
            onOpenBindings={() => setChannelModalOpen(false)}
          />
          <div className="task-plugin-channel-field">
            <label htmlFor="ch-type">
              {text("渠道类型", "Channel type", "نوع القناة")}
            </label>
            <select
              id="ch-type"
              value={channelForm.type ?? 1}
              onChange={(e) =>
                setChannelForm((f) => ({
                  ...f,
                  type: Number(e.target.value),
                  task_plugin_id: 0,
                  model_capabilities: {},
                }))
              }
            >
              {channelTypeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {text(...option.label)}
                </option>
              ))}
            </select>
            {channelTypeOption(channelForm.type ?? 1)?.chatOnly && (
              <p className="channel-model-hint">
                {text(
                  "当前接入对话接口，请使用对应供应商的密钥和模型 ID。",
                  "Chat API supported. Use this provider’s API key and model IDs.",
                  "واجهة المحادثة مدعومة. استخدم مفتاح هذا المزوّد ومعرّفات نماذجه.",
                )}
              </p>
            )}
          </div>
          {channelForm.type === TASK_PLUGIN_CHANNEL_TYPE && (
            <TaskPluginChannel
              onBusyChange={setPluginBusy}
              value={channelForm.task_plugin_id ?? 0}
              onChange={(id) =>
                setChannelForm((form) => ({ ...form, task_plugin_id: id }))
              }
              disabled={
                createChannelMut.isPending || updateChannelMut.isPending
              }
            />
          )}

          <div>
            <label
              htmlFor="ch-name"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text("名称", "Name", "الاسم")}
            </label>
            <Input
              id="ch-name"
              value={channelForm.name}
              onChange={(e) =>
                setChannelForm((f) => ({ ...f, name: e.target.value }))
              }
              required
            />
          </div>
          <div>
            <label
              htmlFor="ch-key"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text("密钥", "API Key", "المفتاح")}
            </label>
            <Input
              id="ch-key"
              type="password"
              autoComplete="new-password"
              value={channelForm.key}
              onChange={(e) =>
                setChannelForm((f) => ({ ...f, key: e.target.value }))
              }
              placeholder={
                editingChannel
                  ? text(
                      "留空则不修改",
                      "Leave empty to keep",
                      "اترك فارغًا للإبقاء",
                    )
                  : ""
              }
              required={!editingChannel}
            />
          </div>
          <ChannelModelDiscovery
            savedKeyStatuses={
              channelsQuery.data?.find((ch) => ch.id === editingChannel)
                ?.multi_key_status ?? []
            }
            connection={{
              channel_id: editingChannel ?? undefined,
              task_plugin_id: channelForm.task_plugin_id,
              type: channelForm.type ?? 1,
              base_url: channelForm.base_url ?? "",
              key: channelForm.key || undefined,
            }}
            plugin={pluginsQuery.data?.find(
              (plugin) => plugin.id === channelForm.task_plugin_id,
            )}
            models={channelForm.models}
            capabilities={channelForm.model_capabilities}
            onChange={(models, capabilities) =>
              setChannelForm((form) => ({
                ...form,
                models,
                model_capabilities: Object.fromEntries(
                  Object.entries(
                    capabilities ?? form.model_capabilities ?? {},
                  ).filter(([id]) =>
                    models
                      .split(",")
                      .map((value) => value.trim())
                      .includes(id),
                  ),
                ),
              }))
            }
            disabled={createChannelMut.isPending || updateChannelMut.isPending}
          />
          <div>
            <ChannelGroupPicker
              value={channelForm.group ?? "default"}
              onChange={(group) => setChannelForm((f) => ({ ...f, group }))}
            />
          </div>
          <div>
            <label
              htmlFor="ch-base-url"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text(
                "Base URL（可选）",
                "Base URL (optional)",
                "عنوان أساسي (اختياري)",
              )}
            </label>
            <Input
              id="ch-base-url"
              value={channelForm.base_url}
              onChange={(e) =>
                setChannelForm((f) => ({
                  ...f,
                  base_url: e.target.value,
                  model_capabilities: {},
                }))
              }
              placeholder={
                channelTypeOption(channelForm.type ?? 1)?.defaultBaseURL ??
                "https://api.openai.com"
              }
            />
            {channelTypeOption(channelForm.type ?? 1)?.defaultBaseURL && (
              <p className="channel-model-hint">
                {text(
                  "留空使用上方默认地址；也可填写自定义上游根地址或该供应商的 API 前缀。",
                  "Leave empty to use the default above, or enter a custom upstream root or this provider’s API prefix.",
                  "اتركه فارغًا لاستخدام العنوان الافتراضي أعلاه، أو أدخل جذر مزوّد مخصص أو بادئة واجهته.",
                )}
              </p>
            )}
          </div>
        </form>
      </Modal>

      {/* Redemption create modal */}
      <Modal
        size="default"
        preventOutsideClose
        open={redeemModalOpen}
        onOpenChange={setRedeemModalOpen}
        title={text(
          "创建兑换码",
          "Create redemption codes",
          "إنشاء أكواد استرداد",
        )}
        description={text(
          "指定面值和数量，系统将生成随机兑换码。",
          "Specify value and count; the system will generate random codes.",
          "حدد القيمة والعدد؛ سيقوم النظام بإنشاء أكواد عشوائية.",
        )}
        footer={
          <>
            <Button onClick={() => setRedeemModalOpen(false)}>
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="admin-redeem-form"
              disabled={createRedemptionMut.isPending}
            >
              {text("创建", "Create", "إنشاء")}
            </Button>
          </>
        }
      >
        <form
          id="admin-redeem-form"
          onSubmit={(e) => {
            e.preventDefault();
            let nano: string;
            try {
              nano = decimalUsdToNano(redeemQuota);
              if (BigInt(nano) <= 0n) return;
            } catch {
              return;
            }
            const count = parseInt(redeemCount) || 1;
            createRedemptionMut.mutate(
              { quota_nano: nano, count },
              {
                onSuccess: (result) => {
                  setRedeemNotice(
                    text(
                      `已创建 ${result.count} 个兑换码：${result.codes.join(", ")}`,
                      `Created ${result.count} code(s): ${result.codes.join(", ")}`,
                      `تم إنشاء ${result.count} رمز: ${result.codes.join(", ")}`,
                    ),
                  );
                  setRedeemModalOpen(false);
                },
                onError: (err) => {
                  setRedeemNotice(
                    err instanceof ApiError
                      ? err.message
                      : text("创建失败", "Failed", "فشل"),
                  );
                },
              },
            );
          }}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          <div>
            <label
              htmlFor="redeem-quota"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text("面值 (USD)", "Value (USD)", "القيمة (دولار)")}
            </label>
            <Input
              id="redeem-quota"
              type="number"
              value={redeemQuota}
              onChange={(e) => setRedeemQuota(e.target.value)}
              placeholder="10"
              required
            />
          </div>
          <div>
            <label
              htmlFor="redeem-count"
              style={{
                display: "block",
                fontSize: "var(--text-xs)",
                fontWeight: 600,
                marginBottom: 4,
              }}
            >
              {text("数量", "Count", "العدد")}
            </label>
            <Input
              id="redeem-count"
              type="number"
              value={redeemCount}
              onChange={(e) => setRedeemCount(e.target.value)}
              placeholder="1"
              min="1"
              max="100"
              required
            />
          </div>
        </form>
      </Modal>

      {/* Account detail modal */}
      <Modal
        size="default"
        open={!!detailUser}
        onOpenChange={(open) => {
          if (!open) closeDetailUser();
        }}
        title={text("账户详情", "Account details", "تفاصيل الحساب")}
        description={detailUser ? detailUser.username : ""}
        footer={
          <>
            {isRoot && (
              <>
                <Button
                  onClick={() => {
                    if (detailUser) {
                      setTopUpTarget(detailUser);
                      setTopUpAmount("");
                      setTopUpReason("");
                      setTopUpOpen(true);
                      closeDetailUser();
                    }
                  }}
                >
                  {t("manualTopUp")}
                </Button>
                <Button
                  variant={
                    detailUser && userIsActive(detailUser.status)
                      ? "danger"
                      : "primary"
                  }
                  onClick={() => {
                    if (detailUser) {
                      handleToggleStatus(detailUser);
                      closeDetailUser();
                    }
                  }}
                >
                  {detailUser && userIsActive(detailUser.status)
                    ? t("disableAccount")
                    : t("enableAccount")}
                </Button>
              </>
            )}
            <Button variant="secondary" onClick={closeDetailUser}>
              {text("关闭", "Close", "إغلاق")}
            </Button>
          </>
        }
      >
        {detailUser && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <FinanceRoleControl
              user={detailUser}
              onUpdated={(role) =>
                setDetailUser((current) =>
                  current ? { ...current, role } : current,
                )
              }
            />
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "var(--space-3)",
              }}
            >
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("用户名", "Username", "اسم المستخدم")}
                </small>
                <div style={{ fontWeight: 600 }}>{detailUser.username}</div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("邮箱", "Email", "البريد")}
                </small>
                <div>{detailUser.email || "—"}</div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("角色", "Role", "الدور")}
                </small>
                <div>
                  <span
                    style={{
                      fontSize: 13,
                      padding: "2px 8px",
                      borderRadius: 4,
                      fontWeight: 600,
                      background: "var(--subtle)",
                    }}
                  >
                    {detailUser.role >= 100
                      ? "Root"
                      : detailUser.role >= 10
                        ? "Admin"
                        : detailUser.role === ROLE_FINANCE
                          ? text(
                              "财务（只读）",
                              "Finance (read-only)",
                              "المالية (للقراءة فقط)",
                            )
                          : "User"}
                  </span>
                </div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>{t("status")}</small>
                <div>
                  <span
                    style={{
                      fontSize: 13,
                      padding: "2px 8px",
                      borderRadius: 4,
                      fontWeight: 600,
                      background: userIsActive(detailUser.status)
                        ? "var(--success-soft)"
                        : "var(--danger-soft)",
                      color: userIsActive(detailUser.status)
                        ? "var(--success)"
                        : "var(--danger)",
                    }}
                  >
                    {userStatusText(detailUser.status)}
                  </span>
                </div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("余额", "Balance", "الرصيد")}
                </small>
                <div
                  className="mono"
                  style={{ fontWeight: 600, color: "var(--brand)" }}
                >
                  ${quotaToUsd(detailUser.quota, detailUser.quota_nano)}
                </div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("已用", "Used", "المستخدم")}
                </small>
                <div className="mono" style={{ color: "var(--muted)" }}>
                  $
                  {quotaToUsd(
                    detailUser.used_quota,
                    detailUser.used_quota_nano,
                  )}
                </div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("分组", "Group", "المجموعة")}
                </small>
                <div>{detailUser.group || "default"}</div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("邀请码", "Affiliate code", "رمز الإحالة")}
                </small>
                <div className="mono">{detailUser.aff_code || "—"}</div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("邀请人", "Inviter", "الداعي")}
                </small>
                <div>
                  {detailUser.inviter_id ? `#${detailUser.inviter_id}` : "—"}
                </div>
              </div>
              <div>
                <small style={{ color: "var(--muted)" }}>
                  {text("注册时间", "Registered", "مسجل")}
                </small>
                <div className="mono" style={{ fontSize: "var(--text-xs)" }}>
                  {new Date(detailUser.created_at * 1000).toLocaleString()}
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
