import { AccountDetail } from "../../features/account-detail";
import { AccountDirectory } from "../../features/account-directory";
import { BusinessReport } from "../../features/business-report";
import { ManagementNavigation } from "../../components/management-navigation";
import { legacyAdminTab, type AdminTab } from "../../lib/admin-routes";
import { WorkspaceLayout } from "../../components/workspace-layout";
import {
  useMoneyAdjustment,
  type MoneyAdjustmentInput,
} from "../../lib/api/money-wallet";
import {
  readPendingMoneyAdjustment,
  savePendingMoneyAdjustment,
  nanoAdjustmentInput,
} from "../../lib/pending-money-adjustment";
import { decimalUsdToNano, quotaMoneyNano } from "../../lib/money";
import { useEffect, useState, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { RefreshCw, Plus } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/primitives";
import { ConfirmDialog, Modal } from "../../components/ui/overlay";
import { StandardModels } from "../../features/standard-models";
import { ServiceGroups } from "../../features/service-groups";
import { ResourceInventory } from "../../features/resource-inventory";
import { useSystemAccess, isAdmin, ROLE_ROOT } from "../../lib/system-access";
import { FinanceOverview } from "../../features/finance-overview";
import { ConfigurationSync } from "../../features/configuration-sync";
import { ServerTokenPricing } from "../../features/server-token-pricing";
import { ResourceRegions } from "../../features/resource-regions";
import { RegionProfileDashboard } from "../../features/region-profile-dashboard";
import { AuditLog } from "../../features/audit-log";
import { UpstreamUsageControl } from "../../features/upstream-usage-control";
import { ChannelProbeControls } from "../../features/channel-probe-controls";
import { ChannelStatusControl } from "../../features/channel-status-control";
import {
  useAdminUsers,
  useUpdateUser,
  useAdminMetrics,
  useAdminChannels,
  userIsActive,
  quotaToUsd,
  type AdminUser,
} from "../../lib/api/admin";
import { useDeleteChannel, type ChannelInput } from "../../lib/api/channel";
import { TaskPlugins } from "../../features/task-plugins";
import { RedemptionCodes } from "../../features/redemption-codes";
import { ApiError } from "../../lib/api/http";
import { useAdminIncidents, useCreateIncident } from "../../lib/api/incident";
import { IncidentList } from "../../features/incident-list";
import { IncidentManagement } from "../../features/incident-management";
import { LocalizedTextFields } from "../../components/localized-text-fields";
import type { LocalizedText } from "../../lib/localized-text";
import { NativeChannelEditor } from "../../features/native-channel-editor";
import {
  newChannelDraft as newChannelForm,
  savedChannelDraft as channelDraft,
} from "../../lib/channel-editor";

export default function AdminPortal({ routeTab }: { routeTab?: AdminTab }) {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { hash, search } = useLocation();
  const navigate = useNavigate();
  const channelsSection = useRef<HTMLElement>(null);
  const returnToChannels = useRef(false);
  const [detailReturnFocus, setDetailReturnFocus] = useState<string | null>(
    null,
  );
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
  const tab = routeTab ?? legacyAdminTab(search, hash);
  const channelWorkspace = tab === "channels" || tab === "publication";
  const extensionWorkspace = tab === "plugins" || tab === "redemption";
  const [modelCatalogVisited, setModelCatalogVisited] = useState(
    tab === "models",
  );
  useEffect(() => {
    if (tab === "models") setModelCatalogVisited(true);
  }, [tab]);
  // Backend API hooks.
  const directoryOwner =
    tab === "customers"
      ? (searchParams.get("user") ??
        String(
          (moneyActor && readPendingMoneyAdjustment(moneyActor)?.user_id) || "",
        ))
      : undefined;
  const usersQuery = useAdminUsers(tab === "customers", directoryOwner);
  const updateUserMut = useUpdateUser();
  const metricsQuery = useAdminMetrics(tab === "channels");
  const channelsQuery = useAdminChannels();
  const deleteChannelMut = useDeleteChannel();
  const incidentsQuery = useAdminIncidents(tab === "incidents");
  const createIncidentMut = useCreateIncident();

  // Channel create/edit modal state.
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<number | null>(null);
  const [channelActionError, setChannelActionError] = useState("");
  const [channelForm, setChannelForm] = useState<ChannelInput>(newChannelForm);
  useEffect(() => {
    if (
      tab !== "channels" ||
      !["ark", "new"].includes(searchParams.get("create_channel") ?? "") ||
      !isAdmin(authRole)
    )
      return;
    setEditingChannel(null);
    returnToChannels.current = true;
    setChannelActionError("");
    setChannelForm(
      newChannelForm(searchParams.get("create_channel") === "ark" ? 32 : 1),
    );
    setChannelModalOpen(true);
    // Consume the action so canceling or refreshing does not reopen the modal.
    const next = new URLSearchParams(searchParams);
    next.delete("create_channel");
    navigate({ search: `?${next}`, hash }, { replace: true });
  }, [tab, searchParams, navigate, hash, authRole]);
  useEffect(() => {
    const id = searchParams.get("edit_channel");
    if (
      tab !== "channels" ||
      !id ||
      !isAdmin(authRole) ||
      channelsQuery.isLoading
    )
      return;
    const channel =
      !channelsQuery.isError &&
      channelsQuery.data?.find(
        (row) => Number.isSafeInteger(row.id) && String(row.id) === id,
      );
    if (channel) {
      setEditingChannel(channel.id);
      setChannelForm(channelDraft(channel));
      setChannelActionError("");
      setChannelModalOpen(true);
      returnToChannels.current = true;
    } else
      setChannelActionError(
        text(
          "无法确认所选渠道，请刷新渠道列表后重试。",
          "The selected channel is unconfirmed. Refresh the channel list and retry.",
          "القناة المحددة غير مؤكدة. حدّث قائمة القنوات وأعد المحاولة.",
        ),
      );
    const next = new URLSearchParams(searchParams);
    next.delete("edit_channel");
    navigate({ search: `?${next}`, hash }, { replace: true });
  }, [
    tab,
    searchParams,
    navigate,
    hash,
    authRole,
    channelsQuery.data,
    channelsQuery.isLoading,
    channelsQuery.isError,
  ]);
  useEffect(() => {
    if (tab !== "channels" || hash !== "#channels" || channelModalOpen) return;
    const frame = requestAnimationFrame(() => {
      channelsSection.current?.scrollIntoView({ block: "start" });
      channelsSection.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, hash, channelModalOpen, channelsQuery.isLoading]);

  // Top-up modal state — targets a specific user.
  const [balanceReview, setBalanceReview] = useState<{
    actor: number;
    username: string;
    input: MoneyAdjustmentInput;
  } | null>(null);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [topUpTarget, setTopUpTarget] = useState<AdminUser | null>(null);
  const [detailUser, setDetailUser] = useState<AdminUser | null>(null);
  // Sync the account detail modal to the ?user= URL param so the detail view
  // is shareable and survives a refresh. Resolve the id against the loaded
  // users list; an invalid or missing id closes the modal.
  const users = usersQuery.isError ? undefined : usersQuery.data;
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
    next.delete("detail_tab");
    next.delete("activity_page");
    ["q", "from", "to", "status", "reference"].forEach((key) =>
      next.delete(`activity_${key}`),
    );
    setSearchParams(next, { replace: true });
  };
  const closeDetailUser = () => {
    setDetailReturnFocus(searchParams.get("user"));
    const next = new URLSearchParams(searchParams);
    next.delete("user");
    next.delete("detail_tab");
    next.delete("activity_page");
    ["q", "from", "to", "status", "reference"].forEach((key) =>
      next.delete(`activity_${key}`),
    );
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
    setTopUpAmount(nanoAdjustmentInput(pending.amount_nano).replace(/^-/, ""));
    const kind = pending.reason.split(": ", 1)[0];
    if (
      ["gift", "compensation", "offline_payment", "clawback"].includes(kind)
    ) {
      setTopUpType(kind as typeof topUpType);
      setTopUpReason(pending.reason.slice(kind.length + 2));
    } else setTopUpReason(pending.reason);
    setTopUpUncertain(true);
    setTopUpOpen(true);
  }, [isRoot, moneyActor, users]);

  // Incident modal state
  const [incidentOpen, setIncidentOpen] = useState(false);
  const [incTitle, setIncTitle] = useState("");
  const [incVendor, setIncVendor] = useState("");
  const [incSeverity, setIncSeverity] = useState("info");
  const [incContent, setIncContent] = useState("");
  const [incTitles, setIncTitles] = useState<LocalizedText>({});
  const [incDescriptions, setIncDescriptions] = useState<LocalizedText>({});

  const handleTopUpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!topUpTarget || !isRoot || moneyAdjustment.isPending) return;
    try {
      const magnitude = BigInt(decimalUsdToNano(topUpAmount));
      const amount = topUpType === "clawback" ? -magnitude : magnitude;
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
      if (topUpUncertain) executeBalanceAdjustment(input, moneyActor);
      else
        setBalanceReview({
          actor: moneyActor,
          username: topUpTarget.username,
          input,
        });
    } catch (error) {
      setTopUpNotice(error instanceof Error ? error.message : String(error));
    }
  };
  const executeBalanceAdjustment = (
    input: MoneyAdjustmentInput,
    actor: number,
  ) => {
    if (
      !isRoot ||
      actor !== moneyActor ||
      actor !== useSystemAccess.getState().session.accountId ||
      moneyAdjustment.isPending
    )
      return;
    savePendingMoneyAdjustment(moneyActor, input);
    moneyOperation.current = input;
    setTopUpNotice("");
    moneyAdjustment.mutate(input, {
      onSuccess: () => {
        if (useSystemAccess.getState().session.accountId !== moneyActor) return;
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
        if (useSystemAccess.getState().session.accountId !== moneyActor) return;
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
        setTopUpNotice(error instanceof Error ? error.message : String(error));
      },
    });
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
        titles: incTitles,
        descriptions: incDescriptions,
        component: incSeverity === "info" ? "" : incVendor,
        severity: incSeverity,
      },
      {
        onSuccess: () => {
          setIncidentOpen(false);
          setIncTitle("");
          setIncContent("");
          setIncTitles({});
          setIncDescriptions({});
        },
      },
    );
  };

  return (
    <WorkspaceLayout
      management
      title={
        tab === "analytics"
          ? text("运营概览", "Operations overview", "نظرة العمليات")
          : tab === "audit"
            ? t("adminAudit")
            : tab === "customers"
              ? text(
                  "账号管理与对账",
                  "Accounts and reconciliation",
                  "الحسابات والمطابقة",
                )
              : tab === "region"
                ? text("地区档案", "Region profile", "ملف المنطقة")
                : tab === "incidents"
                  ? text("事件公告", "Incident notices", "إشعارات الحوادث")
                  : tab === "finance"
                    ? text(
                        "账务对账",
                        "Financial reconciliation",
                        "المطابقة المالية",
                      )
                    : tab === "plugins"
                      ? text("任务插件", "Task plugins", "إضافات المهام")
                      : tab === "redemption"
                        ? text(
                            "兑换码管理",
                            "Redemption codes",
                            "أكواد الاسترداد",
                          )
                        : t("adminPortal")
      }
      navigation={<ManagementNavigation />}
    >
      <main
        className={`admin-content${channelWorkspace ? " xy-channel-main" : ""}${extensionWorkspace ? " extension-main" : ""}`}
        data-extension-page={extensionWorkspace || undefined}
        data-admin-tab={tab}
        data-incident-management={routeTab === "incidents" || undefined}
        data-region-profile={routeTab === "region" || undefined}
        data-audit-log={routeTab === "audit" || undefined}
        style={{
          maxWidth:
            channelWorkspace ||
            extensionWorkspace ||
            tab === "analytics" ||
            tab === "customers"
              ? undefined
              : routeTab === "incidents" ||
                  routeTab === "region" ||
                  routeTab === "audit"
                ? 1524
                : 1200,
          width: "100%",
          margin: "0 auto",
          padding:
            channelWorkspace || extensionWorkspace
              ? undefined
              : tab === "analytics" ||
                  tab === "customers" ||
                  routeTab === "incidents" ||
                  routeTab === "region" ||
                  routeTab === "audit"
                ? "32px 32px 80px"
                : "var(--space-6)",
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
          <>
            <div hidden={searchParams.has("user")}>
              <AccountDirectory
                enabled={!searchParams.has("user")}
                focusUser={detailReturnFocus}
                onFocusRestored={() => setDetailReturnFocus(null)}
                onOpen={openDetailUser}
                accountId={moneyActor}
                root={isRoot}
                onGrant={(user) => {
                  setTopUpTarget(user);
                  setTopUpAmount("");
                  setTopUpReason("");
                  setTopUpOpen(true);
                }}
              />
            </div>
            {searchParams.has("user") && (
              <AccountDetail
                key={detailUser?.id ?? "unavailable"}
                user={detailUser}
                loading={usersQuery.isPending}
                error={usersQuery.isError}
                root={isRoot}
                busy={
                  updateUserMut.isPending &&
                  updateUserMut.variables?.id === detailUser?.id
                }
                actionError={
                  updateUserMut.isError &&
                  updateUserMut.variables?.id === detailUser?.id
                }
                onRetry={() => void usersQuery.refetch()}
                onBack={closeDetailUser}
                onToggle={handleToggleStatus}
                onGrant={(user) => {
                  setTopUpTarget(user);
                  setTopUpAmount("");
                  setTopUpReason("");
                  setTopUpOpen(true);
                }}
              />
            )}
          </>
        )}

        {/* Load the real catalog on first visit and preserve its draft across tabs. */}
        <div hidden={tab !== "models"}>
          {modelCatalogVisited && <StandardModels role={authRole} />}
        </div>

        {/* Tab 3: Analytics */}
        {tab === "analytics" && (
          <div className="operations-page">
            <BusinessReport />
          </div>
        )}

        {/* Tab 4: Resources & Sync */}
        {tab === "pricing" && <ServerTokenPricing />}
        {tab === "region" && <RegionProfileDashboard />}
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

            {channelActionError && <p role="alert">{channelActionError}</p>}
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
                      {channelsQuery.isError || !channelsQuery.data
                        ? "—"
                        : channelsQuery.data.length}
                      )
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
                                setChannelForm(channelDraft(ch));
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
        {routeTab === "incidents" && (
          <IncidentManagement
            incidents={incidentsQuery.data}
            loading={incidentsQuery.isPending}
            error={incidentsQuery.isError}
            refreshing={incidentsQuery.isFetching}
            onRetry={() => void incidentsQuery.refetch()}
            onCreate={() => {
              createIncidentMut.reset();
              setIncidentOpen(true);
            }}
          />
        )}
        {tab === "incidents" && routeTab !== "incidents" && (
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

        {tab === "audit" && <AuditLog />}

        {tab === "finance" && <FinanceOverview />}

        {tab === "redemption" && <RedemptionCodes />}
      </main>

      {/* Manual Top-up Modal */}
      <Modal
        size="default"
        preventOutsideClose
        open={topUpOpen}
        onOpenChange={(open) => {
          if (!moneyAdjustment.isPending && !topUpUncertain) setTopUpOpen(open);
        }}
        title={text("调整余额", "Adjust balance", "تعديل الرصيد")}
        description={text(
          "确认后按金额增加或扣回余额，操作人、金额、类型与原因写入审计日志。",
          "Confirm the credit or clawback. The operator, amount, type and reason are audited.",
          "أكد الإضافة أو الاسترداد. يُسجل المشغّل والمبلغ والنوع والسبب لأغراض التدقيق.",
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
                  : text("预览调整", "Review adjustment", "مراجعة التعديل")}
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
              {text(
                "调整金额（美元，填正数）",
                "Amount in USD (positive)",
                "المبلغ بالدولار (موجب)",
              )}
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
                {text("扣回余额", "Claw back balance", "استرداد الرصيد")}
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

      <ConfirmDialog
        open={topUpOpen && balanceReview?.actor === moneyActor}
        onOpenChange={(open) => {
          if (!open) setBalanceReview(null);
        }}
        title={text(
          "确认余额调整",
          "Confirm balance adjustment",
          "تأكيد تعديل الرصيد",
        )}
        description={
          balanceReview
            ? `${balanceReview.username} · ${nanoAdjustmentInput(balanceReview.input.amount_nano)} USD · ${balanceReview.input.reason}`
            : ""
        }
        confirmLabel={text("确认入账", "Confirm adjustment", "تأكيد التعديل")}
        variant="primary"
        onConfirm={() => {
          if (balanceReview) {
            executeBalanceAdjustment(balanceReview.input, balanceReview.actor);
            setBalanceReview(null);
          }
        }}
      />

      {/* Incident Modal */}
      <Modal
        size="default"
        preventOutsideClose
        open={incidentOpen}
        onOpenChange={(open) => {
          if (!createIncidentMut.isPending) setIncidentOpen(open);
        }}
        title={text(
          "发布公告或故障",
          "Publish an announcement or incident",
          "نشر إعلان أو حادث",
        )}
        description={text(
          "普通公告用于上新与通知，不影响服务状态；实际故障请选择对应影响级别。",
          "Use informational announcements for releases and news. Select an impact level for actual service incidents.",
          "استخدم الإعلانات المعلوماتية للإصدارات والأخبار، وحدد مستوى التأثير لحوادث الخدمة الفعلية.",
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
            <label htmlFor="admin-incident-severity">
              {text("公告类型", "Publication type", "نوع النشر")}
            </label>
            <select
              id="admin-incident-severity"
              className="select-trigger"
              value={incSeverity}
              disabled={createIncidentMut.isPending}
              onChange={(event) => setIncSeverity(event.target.value)}
            >
              <option value="info">
                {text(
                  "普通公告（不影响服务）",
                  "Information (no service impact)",
                  "معلومات (دون تأثير على الخدمة)",
                )}
              </option>
              <option value="warning">
                {text("服务降级", "Service degradation", "تراجع الخدمة")}
              </option>
              <option value="critical">
                {text("严重故障", "Critical incident", "حادث حرج")}
              </option>
              <option value="maintenance">
                {text("维护", "Maintenance", "صيانة")}
              </option>
            </select>
          </div>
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
              disabled={createIncidentMut.isPending || incSeverity === "info"}
              value={incVendor}
              onChange={(e) => setIncVendor(e.target.value)}
              className="select-trigger"
              style={{ width: "100%" }}
            >
              <option value="">
                {text("未指定", "Unspecified", "غير محدد")}
              </option>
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
          <details>
            <summary>
              {text(
                "公开公告译文",
                "Public notice translations",
                "ترجمات الإشعار العام",
              )}
            </summary>
            <LocalizedTextFields
              label={text("公告标题", "Notice title", "عنوان الإشعار")}
              values={incTitles}
              maxLength={256}
              disabled={createIncidentMut.isPending}
              onChange={setIncTitles}
            />
            <LocalizedTextFields
              label={text("事件说明", "Notice description", "وصف الإشعار")}
              values={incDescriptions}
              maxLength={8192}
              multiline
              disabled={createIncidentMut.isPending}
              onChange={setIncDescriptions}
            />
          </details>
        </form>
      </Modal>

      {channelModalOpen && (
        <NativeChannelEditor
          initialValue={channelForm}
          channelId={editingChannel ?? undefined}
          channel={channelsQuery.data?.find(
            (channel) => channel.id === editingChannel,
          )}
          onClose={() => setChannelModalOpen(false)}
          onAfterClose={() => {
            if (returnToChannels.current) {
              returnToChannels.current = false;
              channelsSection.current?.focus({ preventScroll: true });
            }
          }}
        />
      )}

      {/* Account detail modal */}
    </WorkspaceLayout>
  );
}
