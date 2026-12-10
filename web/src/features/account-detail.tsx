import { useConsoleTime as useConsoleClock } from "../components/console-time";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, PlusCircle, Ban, RefreshCw, LogOut } from "lucide-react";
import { Modal } from "../components/ui/overlay";
import {
  AccountActivityFilters,
  activityFilterKeys,
  validActivityDates,
} from "./account-activity-filters";
import { Button } from "../components/ui/button";
import { VendorMark } from "../components/vendor-mark";
import { resolveVendor } from "../lib/api/usage";
import { FinanceRoleControl } from "./finance-role-control";
import type { AdminUser } from "../lib/api/admin";
import { apiGet, apiPut, apiPost } from "../lib/api/http";
import { formatMoney, quotaMoneyNano } from "../lib/money";
import {
  useSessionQueryIdentity,
  useSystemAccess,
  sessionQueryIdentity,
} from "../lib/system-access";
import {
  accountActivityTabs,
  readAccountActivity,
  type AccountActivity,
  type AccountActivityTab,
  type AccountActivityItem,
} from "../lib/account-activity";
import "./account-detail.css";

export function AccountDetail({
  user,
  loading,
  error,
  root,
  busy,
  actionError,
  onRetry,
  onBack,
  onGrant,
  onToggle,
}: {
  user: AdminUser | null;
  loading: boolean;
  error: boolean;
  root: boolean;
  busy: boolean;
  actionError: boolean;
  onRetry: () => void;
  onBack: () => void;
  onGrant: (user: AdminUser) => void;
  onToggle: (user: AdminUser) => void;
}) {
  const consoleClock = useConsoleClock();
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string, ko: string) =>
    i18n.language === "zh"
      ? zh
      : i18n.language === "ar"
        ? ar
        : i18n.language === "ko"
          ? ko
          : en;
  const scope = useSessionQueryIdentity();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const candidate = params.get("detail_tab") as AccountActivityTab;
  const tab = accountActivityTabs.includes(candidate) ? candidate : "keys";
  const n = Number(params.get("activity_page") || 1);
  const page = Number.isSafeInteger(n) && n >= 1 && n <= 1000000 ? n : 1;
  const allowed = root || (tab !== "ledger" && tab !== "sessions");
  const [selectedLog, setSelectedLog] = useState<AccountActivityItem | null>(
    null,
  );
  const [selectedSession, setSelectedSession] =
    useState<AccountActivityItem | null>(null);
  const [selectedEntry, setSelectedEntry] =
    useState<AccountActivityItem | null>(null);
  const filters = new URLSearchParams();
  if (tab !== "keys" && tab !== "sessions")
    activityFilterKeys.forEach((key) => {
      const value = params.get(`activity_${key}`);
      if (value) filters.set(key, value);
    });
  const validFilters =
    validActivityDates(filters.get("from") || "", filters.get("to") || "") &&
    (!filters.has("status") || /^[123]$/.test(filters.get("status")!));
  const filterKey = filters.toString();
  const query = useQuery({
    queryKey: ["admin-account-activity", scope, user?.id, tab, page, filterKey],
    enabled:
      !!user &&
      allowed &&
      validFilters &&
      scope[1] !== null &&
      (scope[3] === 10 || scope[3] === 100),
    retry: false,
    queryFn: async ({ signal }) =>
      readAccountActivity(
        await apiGet<AccountActivity>(
          `/api/user/${user!.id}/activity?tab=${tab}&page=${page}&${filterKey}`,
          signal,
        ),
        user!.id,
        tab,
        page,
      ),
  });
  const activity =
    !user || !allowed || !validFilters || query.isError
      ? undefined
      : query.data;
  const sessions = useMutation({
    mutationFn: async (row: AccountActivityItem) => {
      if (
        !root ||
        !user ||
        row.user_id !== user.id ||
        !/^[a-f0-9]{64}$/.test(row.session_id || "") ||
        JSON.stringify(sessionQueryIdentity(useSystemAccess.getState())) !==
          JSON.stringify(scope)
      )
        throw Error("Account identity changed");
      await apiPost(
        `/api/user/${user.id}/sessions/${row.session_id}/terminate`,
        {},
      );
    },
    onSuccess: () => {
      setSelectedSession(null);
      void client.invalidateQueries({ queryKey: ["admin-account-activity"] });
    },
  });
  const tokens = useMutation({
    mutationFn: async (row: AccountActivityItem) => {
      if (
        !user ||
        row.user_id !== user.id ||
        JSON.stringify(sessionQueryIdentity(useSystemAccess.getState())) !==
          JSON.stringify(scope)
      )
        throw Error("Account identity changed");
      await apiPut("/api/token", {
        id: row.id,
        status: row.status === 1 ? 2 : 1,
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin-account-activity"] });
    },
  });
  const change = (nextTab: AccountActivityTab, nextPage = 1) => {
    const next = new URLSearchParams(params);
    next.set("detail_tab", nextTab);
    next.delete("activity_page");
    if (nextPage > 1) next.set("activity_page", String(nextPage));
    if (nextTab !== tab)
      activityFilterKeys.forEach((key) => next.delete(`activity_${key}`));
    setParams(next, { replace: true });
    tokens.reset();
    sessions.reset();
    setSelectedLog(null);
    setSelectedEntry(null);
    setSelectedSession(null);
  };
  const date = (value?: number, full = false) =>
    consoleClock.seconds(value, full ? "second" : "date");
  const money = (value?: string, exact = false) => {
    if (value === undefined) return "—";
    const n = BigInt(value);
    if (!exact && n !== 0n && (n < 0n ? -n : n) < 5000000n)
      return n < 0n ? "−<$0.01" : "<$0.01";
    return formatMoney(value, exact ? "detail" : "balance");
  };
  const state = (status: number | string | undefined, expired?: number) =>
    typeof status === "string"
      ? status
      : expired && expired > 0 && expired <= Date.now() / 1000
        ? text("已过期", "Expired", "منتهي", "만료됨")
        : status === 1
          ? text("正常", "Active", "نشط", "정상")
          : status === 2
            ? text("已停用", "Disabled", "معطل", "비활성")
            : text("未知", "Unknown", "غير معروف", "알 수 없음");
  const badge = (status: number | string | undefined, expired?: number) => (
    <span
      className="accounts-status"
      data-status={
        expired && expired > 0 && expired <= Date.now() / 1000
          ? "expired"
          : status
      }
    >
      <i aria-hidden="true" />
      {state(status, expired)}
    </span>
  );
  const tabName = (value: AccountActivityTab) =>
    ({
      keys: text("访问密钥", "API keys", "مفاتيح الوصول", "API 키"),
      logs: text("调用明细", "Requests", "الطلبات", "호출 내역"),
      ledger: text("账本流水", "Ledger", "دفتر الحسابات", "원장"),
      orders: text("支付订单", "Payment orders", "طلبات الدفع", "결제 주문"),
      sessions: text("登录会话", "Sessions", "جلسات الدخول", "로그인 세션"),
    })[value];
  const heads =
    tab === "keys"
      ? [
          text("名称", "Name", "الاسم", "이름"),
          text("密钥标识", "Key ID", "معرف المفتاح", "키 ID"),
          text("分组", "Group", "المجموعة", "그룹"),
          text(
            "累计用量",
            "Lifetime charges",
            "الرسوم التراكمية",
            "누적 사용액",
          ),
          text("状态", "Status", "الحالة", "상태"),
          text("操作", "Actions", "الإجراءات", "작업"),
        ]
      : tab === "logs"
        ? [
            text("时间", "Time", "الوقت", "시간"),
            text("追踪标识", "Trace ID", "معرف التتبع", "추적 ID"),
            text("密钥", "Key", "المفتاح", "키"),
            text("模型", "Model", "النموذج", "모델"),
            text("状态", "Status", "الحالة", "상태"),
            text("费用", "Charge", "الرسوم", "비용"),
            text("操作", "Actions", "الإجراءات", "작업"),
          ]
        : tab === "ledger"
          ? [
              text("时间", "Time", "الوقت", "시간"),
              text("类型", "Type", "النوع", "유형"),
              text("说明", "Description", "الوصف", "설명"),
              text("金额", "Amount", "المبلغ", "금액"),
              text("余额", "Balance", "الرصيد", "잔액"),
            ]
          : tab === "orders"
            ? [
                text("订单号", "Order", "الطلب", "주문"),
                text("时间", "Time", "الوقت", "시간"),
                text("金额", "Amount", "المبلغ", "금액"),
                text("状态", "Status", "الحالة", "상태"),
              ]
            : [
                text("设备", "Device", "الجهاز", "기기"),
                "IP",
                text("位置", "Location", "الموقع", "위치"),
                text("最近活跃", "Last active ", "آخر نشاط ", "최근 활동 "),
                text("操作", "Actions", "الإجراءات", "작업"),
              ];
  const outcome = (row: AccountActivityItem) =>
    row.status === 1 ? (
      <span className="accounts-status" data-status="1">
        {text("成功", "Success", "ناجح", "성공")}
      </span>
    ) : row.status === 2 && row.error_code ? (
      <code className="detail-error-code">{row.error_code}</code>
    ) : (
      <span className="accounts-status" data-status={row.status}>
        {row.status === 2
          ? text("失败", "Failed", "فشل", "실패")
          : row.status === 3
            ? text(
                "取消 / 中断",
                "Cancelled / interrupted",
                "ملغى / متقطع",
                "취소 / 중단",
              )
            : "—"}
      </span>
    );
  const entryType = (kind?: string) =>
    ({
      opening: text("期初", "Opening", "افتتاحي", "기초"),
      reservation: text("预留", "Reserve", "حجز", "예약"),
      release: text("释放", "Release", "تحرير", "해제"),
      consumption: text("扣费", "Charge", "رسوم", "과금"),
      grant: text("加款", "Grant", "إضافة", "충전"),
      clawback: text("扣回", "Clawback", "استرجاع", "회수"),
      adjustment: text("调整", "Adjustment", "تعديل", "조정"),
    })[kind || ""] ||
    kind ||
    "—";
  const orderState = (status?: number | string) =>
    ({
      pending: text("待支付", "Pending", "قيد الدفع", "결제 대기"),
      paid: text("已支付", "Paid", "مدفوع", "결제 완료"),
      processing: text(
        "支付处理中",
        "Processing",
        "قيد المعالجة",
        "결제 처리 중",
      ),
      expired: text("已过期", "Expired", "منتهي", "만료됨"),
      failed: text("支付失败", "Failed", "فشل الدفع", "결제 실패"),
      cancelled: text("已取消", "Cancelled", "ملغى", "취소됨"),
    })[String(status)] ||
    status ||
    "—";
  const cells = (row: AccountActivityItem) =>
    tab === "keys" ? (
      <>
        <td>{row.name || "—"}</td>
        <td className="accounts-id">#{row.id}</td>
        <td>
          <span className="detail-group" data-group={row.group?.toLowerCase()}>
            {row.group || "—"}
          </span>
        </td>
        <td
          className="detail-amount"
          dir="ltr"
          title={money(row.amount_nano, true)}
        >
          {formatMoney(row.amount_nano!, "total")}
        </td>
        <td>{badge(row.status, row.expired_time)}</td>
        <td>
          <Button
            variant={row.status === 1 ? "ghost" : "secondary"}
            size="small"
            disabled={tokens.isPending}
            onClick={() => tokens.mutate(row)}
            data-account-key={row.id}
          >
            {row.status === 1
              ? text("停用", "Disable", "تعطيل", "비활성화")
              : text("启用", "Enable", "تفعيل", "활성화")}
          </Button>
        </td>
      </>
    ) : tab === "logs" ? (
      <>
        <td
          className="detail-date"
          dir="ltr"
          title={`${date(row.created_at, true)}`}
        >
          {date(row.created_at, true)}
        </td>
        <td>
          <button className="detail-trace" onClick={() => setSelectedLog(row)}>
            {row.request_id || `#${row.id}`}
          </button>
        </td>
        <td>{row.token_name || "—"}</td>
        <td>
          <span className="detail-model">
            <VendorMark
              vendor={resolveVendor(row.model || row.requested_model || "")}
            />
            {row.model || row.requested_model || "—"}
          </span>
        </td>
        <td>{outcome(row)}</td>
        <td
          className="detail-amount"
          dir="ltr"
          title={money(row.amount_nano, true)}
        >
          {formatMoney(row.amount_nano!, "call")}
        </td>
        <td>
          <Button
            size="small"
            variant="ghost"
            onClick={() => setSelectedLog(row)}
          >
            {text("查看详情", "View details", "عرض التفاصيل", "상세 보기")}
          </Button>
        </td>
      </>
    ) : tab === "ledger" ? (
      <>
        <td
          className="detail-date"
          dir="ltr"
          title={`${date(row.created_at, true)}`}
        >
          {date(row.created_at, true)}
        </td>
        <td>
          <button
            className="accounts-status detail-entry-button"
            title={`#${row.sequence} · ${row.type}`}
            onClick={() => setSelectedEntry(row)}
          >
            {entryType(row.type)}
          </button>
        </td>
        <td
          className="detail-description"
          title={row.operation_id || `#${row.sequence}`}
        >
          {row.reason || "—"}
        </td>
        <td
          className="detail-amount"
          dir="ltr"
          title={`${money(row.amount_nano, true)} · ${text("消费变化", "Spent change", "تغير الإنفاق", "사용액 변동")}: ${money(row.spent_nano, true)}`}
        >
          {BigInt(row.amount_nano!) !== 0n &&
          (BigInt(row.amount_nano!) < 0n
            ? -BigInt(row.amount_nano!)
            : BigInt(row.amount_nano!)) < 50000n
            ? money(row.amount_nano, true)
            : formatMoney(row.amount_nano!, "total")}
        </td>
        <td
          className="detail-amount"
          dir="ltr"
          title={money(row.balance_nano, true)}
        >
          {formatMoney(row.balance_nano!, "total")}
        </td>
      </>
    ) : tab === "orders" ? (
      <>
        <td className="accounts-id">{row.order_number}</td>
        <td
          className="detail-date"
          dir="ltr"
          title={`${date(row.created_at, true)}`}
        >
          {date(row.created_at, true)}
        </td>
        <td
          className="detail-amount"
          dir="ltr"
          title={money(row.amount_nano, true)}
        >
          {money(row.amount_nano)}
        </td>
        <td>
          <span className="accounts-status">{orderState(row.status)}</span>
          <small className="detail-funding">
            {row.funding_source === "simulation"
              ? text("模拟支付", "Simulated", "دفع تجريبي", "모의 결제")
              : text(
                  "来源未核验",
                  "Unverified source",
                  "مصدر غير متحقق",
                  "미확인 출처",
                )}
          </small>
        </td>
      </>
    ) : (
      <>
        <td
          title={`${text("创建 / 到期", "Created / expires ", "الإنشاء / الانتهاء ", "생성 / 만료 ")}: ${date(row.created_at, true)} / ${date(row.expires_at, true)}`}
        >
          {row.device || "—"}
          {row.is_current && ` · ${text("当前", "Current", "الحالية", "현재")}`}
        </td>
        <td dir="ltr">{row.ip || "—"}</td>
        <td className="detail-date">—</td>
        <td className="detail-date" dir="ltr">
          {date(row.last_active, true)}
        </td>
        <td>
          <Button
            size="small"
            variant="ghost"
            disabled={sessions.isPending || !row.session_id}
            onClick={() => {
              sessions.reset();
              setSelectedSession(row);
            }}
            data-account-session={row.session_id}
          >
            <LogOut size={13} />
            {text("强制下线", "Sign out", "إنهاء الجلسة", "강제 로그아웃")}
          </Button>
        </td>
      </>
    );
  return (
    <section className="account-detail account-directory">
      <div className="accounts-context">
        <span>
          {text(
            "经营 · 账号管理",
            "Business · Accounts",
            "الأعمال · الحسابات",
            "운영 · 계정 관리",
          )}
        </span>
        <span>
          {root
            ? text(
                "超级管理员",
                "Root administrator",
                "المسؤول الرئيسي",
                "최고 관리자",
              )
            : text("管理员", "Administrator", "المسؤول", "관리자")}
        </span>
      </div>
      <p className="accounts-scope">
        {text(
          "平台账号详情 · 真实数据",
          "Platform account · Recorded data",
          "حساب المنصة · بيانات مسجلة",
          "플랫폼 계정 · 실제 데이터",
        )}
      </p>
      <Button
        variant="ghost"
        size="small"
        className="account-detail-back"
        onClick={onBack}
      >
        <ArrowLeft size={15} />
        {text(
          "账号管理",
          "Back to accounts",
          "العودة للحسابات",
          "계정 목록으로",
        )}
      </Button>
      {!user ? (
        <div className="detail-unavailable" role={loading ? "status" : "alert"}>
          {loading
            ? text("加载中…", "Loading…", "جارٍ التحميل…", "불러오는 중…")
            : error
              ? text(
                  "账户详情加载失败。",
                  "Account details unavailable.",
                  "تعذر تحميل تفاصيل الحساب.",
                  "계정 정보를 불러올 수 없습니다.",
                )
              : text(
                  "账号不存在或已无法读取。",
                  "Account not found or unavailable.",
                  "الحساب غير موجود أو غير متاح.",
                  "계정이 없거나 사용할 수 없습니다.",
                )}
          {error && (
            <Button onClick={onRetry}>
              {text("重试", "Retry", "إعادة المحاولة", "다시 시도")}
            </Button>
          )}
        </div>
      ) : (
        <>
          <header className="account-detail-heading">
            <div>
              <div>
                <h1>{user.username}</h1>
                {badge(user.status)}
              </div>
              <p>
                <span dir="ltr">#{user.id}</span> ·{" "}
                {text("注册于", "Registered", "مسجل في", "가입일")}{" "}
                {date(user.created_at)}
              </p>
            </div>
            <div className="detail-actions">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => onToggle(user)}
              >
                <Ban size={15} />
                {user.status === 1
                  ? text(
                      "禁用账号",
                      "Freeze Account",
                      "تعطيل الحساب",
                      "계정 비활성화",
                    )
                  : text(
                      "启用账号",
                      "Unfreeze Account",
                      "تفعيل الحساب",
                      "계정 활성화",
                    )}
              </Button>
              {root && (
                <Button
                  variant="primary"
                  data-admin-money-user={user.id}
                  onClick={() => onGrant(user)}
                >
                  <PlusCircle size={15} />
                  {text(
                    "手动加款 / 扣回",
                    "Adjust balance",
                    "تعديل الرصيد",
                    "잔액 조정",
                  )}
                </Button>
              )}
            </div>
          </header>
          {actionError && (
            <p role="alert">
              {text(
                "账号操作失败，请确认当前权限后重试。",
                "Account update failed. Check your permissions and retry.",
                "فشل تحديث الحساب. تحقق من الصلاحيات وحاول مجددًا.",
                "계정 변경에 실패했습니다. 권한을 확인하고 다시 시도하세요.",
              )}
            </p>
          )}
          <div className="account-detail-summary">
            <article className="detail-card">
              <h2>
                {text(
                  "基本信息",
                  "Basic information",
                  "معلومات أساسية",
                  "기본 정보",
                )}
              </h2>
              <dl>
                {[
                  [
                    text("手机号", "Phone", "الهاتف", "휴대폰 번호"),
                    user.directory?.masked_phone || "—",
                  ],
                  [
                    text("邮箱", "Email", "البريد", "이메일"),
                    user.email || "—",
                  ],
                  [
                    text("余额", "Balance", "الرصيد", "잔액"),
                    money(quotaMoneyNano(user.quota_nano, user.quota)),
                  ],
                  [
                    text(
                      "本月消耗",
                      "Month to date",
                      "استهلاك الشهر",
                      "이번 달 사용액",
                    ),
                    money(user.directory?.month_spend_nano),
                  ],
                  [
                    text("密钥数", "Keys", "المفاتيح", "키 수"),
                    user.directory?.key_count ?? "—",
                  ],
                  [
                    text("最近调用", "Last request", "آخر طلب", "최근 호출"),
                    date(user.directory?.last_call_at, true),
                  ],
                ].map(([label, value], i) => (
                  <div key={i}>
                    <dt>{label}</dt>
                    <dd
                      dir={i === 1 ? "auto" : "ltr"}
                      title={
                        i === 2
                          ? money(
                              quotaMoneyNano(user.quota_nano, user.quota),
                              true,
                            )
                          : i === 3
                            ? money(user.directory?.month_spend_nano, true)
                            : undefined
                      }
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </article>
            <article className="detail-card detail-concurrency">
              <h2>
                {text(
                  "并发上限",
                  "Concurrency limit",
                  "حد التزامن",
                  "동시 요청 한도",
                )}
              </h2>
              <p>
                {text(
                  "平台统一的每账号上限",
                  "Platform-wide per-account limit",
                  "الحد الموحد لكل حساب",
                  "플랫폼 공통 계정별 한도",
                )}
              </p>
              <strong>
                {activity
                  ? activity.concurrency_limit ||
                    text("不限", "Unlimited", "غير محدود", "무제한")
                  : "—"}
              </strong>
              <p>
                {text(
                  "当前为统一配置，单账号设置暂不可用。",
                  "Configured centrally; per-account editing is unavailable.",
                  "إعداد موحد؛ التعديل المنفرد غير متاح.",
                  "공통 설정으로 개별 계정에서 변경할 수 없습니다.",
                )}
              </p>
            </article>
          </div>
          <div className="detail-tabs-bar">
            <nav
              className="account-detail-tabs"
              aria-label={text(
                "账户详情分区",
                "Account detail sections",
                "أقسام الحساب",
                "계정 상세 섹션",
              )}
            >
              {accountActivityTabs
                .filter(
                  (value) =>
                    root || (value !== "ledger" && value !== "sessions"),
                )
                .map((value) => (
                  <button
                    key={value}
                    aria-current={tab === value ? "page" : undefined}
                    onClick={() => change(value)}
                  >
                    {tabName(value)}
                    {value === "keys" &&
                      user.directory?.key_count !== undefined && (
                        <span>{user.directory.key_count}</span>
                      )}
                  </button>
                ))}
            </nav>
            <div className="detail-activity-tools">
              <Button
                variant="ghost"
                size="small"
                disabled={!allowed || query.isFetching}
                onClick={() => void query.refetch()}
                aria-label={text(
                  "刷新账户记录",
                  "Refresh account activity",
                  "تحديث سجلات الحساب",
                  "계정 기록 새로고침",
                )}
              >
                <RefreshCw size={14} />
              </Button>
            </div>
          </div>
          {tokens.isError && (
            <p role="alert">
              {text(
                "密钥状态更新失败，请重试。",
                "Key status update failed. Retry.",
                "فشل تحديث حالة المفتاح.",
                "키 상태 변경에 실패했습니다.",
              )}
            </p>
          )}
          {allowed && (
            <AccountActivityFilters tab={tab} userID={user.id} text={text} />
          )}
          <div
            className="accounts-card detail-activity"
            data-activity-tab={tab}
          >
            <div
              className="accounts-table-scroll"
              role="region"
              tabIndex={0}
              aria-label={tabName(tab)}
            >
              <table>
                <thead>
                  <tr
                    className={
                      tab === "sessions" ? "detail-sessions-head" : undefined
                    }
                  >
                    {heads.map((head, i) => (
                      <th
                        key={i}
                        scope="col"
                        className={
                          (tab === "keys" && i === 3) ||
                          (tab === "logs" && i === 5) ||
                          (tab === "ledger" && i >= 3) ||
                          (tab === "orders" && i === 2)
                            ? "detail-amount"
                            : undefined
                        }
                      >
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {activity?.items.map((row, i) => (
                    <tr key={row.id ?? i}>{cells(row)}</tr>
                  ))}
                  {!activity?.items.length && (
                    <tr>
                      <td colSpan={heads.length} className="accounts-empty">
                        {!allowed ? (
                          <span role="alert">
                            {text(
                              "该分区仅限超级管理员。",
                              "This section requires root access.",
                              "يتطلب هذا القسم صلاحية المسؤول الرئيسي.",
                              "이 섹션에는 최고 관리자 권한이 필요합니다.",
                            )}
                          </span>
                        ) : !validFilters ? (
                          text(
                            "请修正筛选条件。",
                            "Correct the filters to load records.",
                            "صحح المرشحات لتحميل السجلات.",
                            "필터 조건을 수정하세요.",
                          )
                        ) : query.isError ? (
                          <div role="alert">
                            {text(
                              "记录加载失败。",
                              "Activity unavailable.",
                              "تعذر تحميل السجلات.",
                              "기록을 불러올 수 없습니다.",
                            )}
                            <Button
                              size="small"
                              onClick={() => void query.refetch()}
                            >
                              {text(
                                "重试",
                                "Retry",
                                "إعادة المحاولة",
                                "다시 시도",
                              )}
                            </Button>
                          </div>
                        ) : query.isPending ? (
                          <span role="status">
                            {text(
                              "加载中…",
                              "Loading…",
                              "جارٍ التحميل…",
                              "불러오는 중…",
                            )}
                          </span>
                        ) : (
                          text(
                            "没有该账号的保留记录。",
                            "No retained records for this account.",
                            "لا توجد سجلات محفوظة لهذا الحساب.",
                            "이 계정에 보존된 기록이 없습니다.",
                          )
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {tab === "keys" && (
              <p className="detail-key-note">
                {text(
                  "后台仅展示密钥标识，不展示或复制密钥秘密。",
                  "Only key identifiers are shown; credentials cannot be viewed or copied here.",
                  "تظهر معرفات المفاتيح فقط دون الأسرار.",
                  "키 ID만 표시하며 자격 증명은 조회하거나 복사할 수 없습니다.",
                )}
              </p>
            )}
            {activity && (activity.total > 20 || page > 1) && (
              <footer className="accounts-pagination">
                <span dir="ltr">
                  {activity.items.length ? (page - 1) * 20 + 1 : 0}–
                  {activity.items.length
                    ? Math.min(page * 20, activity.total)
                    : 0}{" "}
                  / {activity.total}
                </span>
                <div>
                  <Button
                    size="small"
                    disabled={page <= 1}
                    onClick={() => change(tab, page - 1)}
                  >
                    {text("上一页", "Previous", "السابق", "이전")}
                  </Button>
                  <Button
                    size="small"
                    disabled={page * 20 >= activity.total}
                    onClick={() => change(tab, page + 1)}
                  >
                    {text("下一页", "Next", "التالي", "다음")}
                  </Button>
                </div>
              </footer>
            )}
          </div>
          <p className="detail-footnote" hidden={tab === "keys"}>
            {tab === "keys"
              ? text(
                  "后台仅展示密钥标识，不展示或复制密钥秘密。",
                  "Only key identifiers are shown; credentials cannot be viewed or copied here.",
                  "تظهر معرفات المفاتيح فقط دون الأسرار.",
                  "키 ID만 표시하며 자격 증명은 조회하거나 복사할 수 없습니다.",
                )
              : tab === "orders"
                ? text(
                    "支付订单含模拟或来源未核验记录，不代表真实收款。",
                    "Orders include simulated or unverified payments and do not certify real revenue.",
                    "تشمل الطلبات مدفوعات تجريبية أو غير متحققة ولا تثبت إيرادًا حقيقيًا.",
                    "주문에는 모의 또는 미확인 결제가 포함되며 실제 수입을 증명하지 않습니다.",
                  )
                : tab === "sessions"
                  ? text(
                      "仅展示当前实例的活跃会话；未采集位置显示为 —，其他实例或已过期会话不在此列表。",
                      "Active sessions on this instance only. Location is not collected; other instances and expired sessions are not listed.",
                      "الجلسات النشطة في هذا المثيل فقط. لا تجمع بيانات الموقع ولا تعرض جلسات المثيلات الأخرى أو المنتهية.",
                      "현재 인스턴스의 활성 세션만 표시합니다. 위치는 수집하지 않으며 다른 인스턴스와 만료된 세션은 표시하지 않습니다.",
                    )
                  : tab === "ledger"
                    ? text(
                        "按 UTC 入账时间筛选，包含结束日期全天。金额为 USD 可用余额变化，预留与释放不等同消费或退款；悬停可查看精确金额和消费变化。",
                        "Inclusive UTC posting dates. Amounts are changes to available USD; holds and releases are not charges or refunds. Hover for exact amounts and spent changes.",
                        "تواريخ القيد UTC مشمولة. المبالغ تغير الرصيد المتاح بالدولار؛ الحجز والتحرير ليسا رسومًا أو استردادًا. مرر المؤشر للقيم الدقيقة.",
                        "UTC 기록 날짜로 종료일 전체를 포함합니다. 금액은 USD 가용 잔액 변동이며 예약 및 해제는 과금이나 환불이 아닙니다. 정확한 금액과 사용액 변동은 마우스를 올려 확인하세요.",
                      )
                    : text(
                        "按所选账号的保留记录展示，金额为 USD，时间使用页面展示时区。",
                        "Retained records for this account; amounts in USD and timestamps use the display timezone.",
                        "سجلات محفوظة للحساب؛ المبالغ بالدولار والأوقات حسب المنطقة الزمنية للعرض.",
                        "선택한 계정의 보존된 기록이며 금액은 USD, 시간은 표시 시간대를 따릅니다.",
                      )}
          </p>
          <Modal
            open={
              !!selectedEntry &&
              selectedEntry.user_id === user.id &&
              tab === "ledger" &&
              root
            }
            onOpenChange={(open) => {
              if (!open) setSelectedEntry(null);
            }}
            title={text(
              "账本条目详情",
              "Journal entry details",
              "تفاصيل قيد الدفتر",
              "원장 항목 상세",
            )}
            description={text(
              "USD 可用余额与消费的精确变化；预留和释放不代表消费或退款。",
              "Exact USD available-balance and spent changes; holds and releases are not charges or refunds.",
              "تغيرات الرصيد المتاح والإنفاق الدقيقة بالدولار؛ الحجز والتحرير ليسا رسومًا أو استردادًا.",
              "USD 가용 잔액과 사용액의 정확한 변동입니다. 예약 및 해제는 과금이나 환불이 아닙니다.",
            )}
          >
            {selectedEntry && (
              <dl className="detail-request-metadata">
                {[
                  [
                    text("序号", "Sequence", "التسلسل", "순번"),
                    selectedEntry.sequence,
                  ],
                  [
                    text("操作标识", "Operation ID", "معرف العملية", "작업 ID"),
                    selectedEntry.operation_id || "—",
                  ],
                  [
                    text("类型", "Type", "النوع", "유형"),
                    entryType(selectedEntry.type),
                  ],
                  [
                    text("说明", "Description", "الوصف", "설명"),
                    selectedEntry.reason || "—",
                  ],
                  [
                    text(
                      "余额变化",
                      "Balance change",
                      "تغير الرصيد",
                      "잔액 변동",
                    ),
                    money(selectedEntry.amount_nano, true),
                  ],
                  [
                    text(
                      "消费变化",
                      "Spent change",
                      "تغير الإنفاق",
                      "사용액 변동",
                    ),
                    money(selectedEntry.spent_nano, true),
                  ],
                  [
                    text(
                      "变更后余额",
                      "Balance after",
                      "الرصيد اللاحق",
                      "변경 후 잔액",
                    ),
                    money(selectedEntry.balance_nano, true),
                  ],
                  [
                    text("时间", "Time", "الوقت", "시간"),
                    date(selectedEntry.created_at, true),
                  ],
                ].map(([label, value], i) => (
                  <div key={i}>
                    <dt>{label}</dt>
                    <dd dir="auto">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Modal>
          <Modal
            open={
              !!selectedLog && selectedLog.user_id === user.id && tab === "logs"
            }
            onOpenChange={(open) => {
              if (!open) setSelectedLog(null);
            }}
            title={text(
              "调用详情",
              "Request details",
              "تفاصيل الطلب",
              "호출 상세",
            )}
            description={text(
              "仅展示本次调用元数据；金额为 USD，时间使用页面展示时区。",
              "Request metadata only; amounts in USD and timestamps use the display timezone.",
              "بيانات الطلب الوصفية فقط؛ المبالغ بالدولار والأوقات حسب المنطقة الزمنية للعرض.",
              "호출 메타데이터만 표시하며 금액은 USD, 시간은 표시 시간대를 따릅니다.",
            )}
          >
            {selectedLog && (
              <dl className="detail-request-metadata">
                {[
                  [
                    text("追踪标识", "Trace ID", "معرف التتبع", "추적 ID"),
                    selectedLog.request_id || `#${selectedLog.id}`,
                  ],
                  [
                    text("密钥", "Key", "المفتاح", "키"),
                    selectedLog.token_name || "—",
                  ],
                  [
                    text(
                      "请求 / 实际模型",
                      "Requested / actual model",
                      "النموذج المطلوب / الفعلي",
                      "요청 / 실제 모델",
                    ),
                    `${selectedLog.requested_model || "—"} / ${selectedLog.model || "—"}`,
                  ],
                  [
                    text("状态", "Status", "الحالة", "상태"),
                    outcome(selectedLog),
                  ],
                  [
                    text("费用", "Charge", "الرسوم", "비용"),
                    money(selectedLog.amount_nano, true),
                  ],
                  [
                    text(
                      "输入 / 输出词元",
                      "Input / output tokens",
                      "رموز الإدخال / الإخراج",
                      "입력 / 출력 토큰",
                    ),
                    `${selectedLog.prompt_tokens ?? "—"} / ${selectedLog.completion_tokens ?? "—"}`,
                  ],
                  [
                    text(
                      "耗时（毫秒）",
                      "Duration (ms)",
                      "المدة (مللي ثانية)",
                      "소요 시간 (ms)",
                    ),
                    selectedLog.duration_ms && selectedLog.duration_ms > 0
                      ? selectedLog.duration_ms
                      : "—",
                  ],
                  [
                    text(
                      "分组 / 协议",
                      "Group / protocol",
                      "المجموعة / البروتوكول",
                      "그룹 / 프로토콜",
                    ),
                    `${selectedLog.request_group || "—"} / ${selectedLog.protocol || "—"}`,
                  ],
                  ["HTTP", selectedLog.http_status || "—"],
                  [
                    text("时间", "Time", "الوقت", "시간"),
                    date(selectedLog.created_at, true),
                  ],
                ].map(([label, value], i) => (
                  <div key={i}>
                    <dt>{label}</dt>
                    <dd dir="auto">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Modal>
          <Modal
            open={
              !!selectedSession &&
              selectedSession.user_id === user.id &&
              tab === "sessions" &&
              root
            }
            onOpenChange={(open) => {
              if (!open && !sessions.isPending) setSelectedSession(null);
            }}
            title={text(
              "强制下线此会话？",
              "Sign out this session?",
              "إنهاء هذه الجلسة؟",
              "이 세션을 강제 로그아웃할까요?",
            )}
            description={text(
              "确认后撤销当前实例上的此登录会话，其他会话不受影响。撤销当前会话会退出登录。",
              "Revokes this sign-in on the current instance. Revoking your current session signs you out.",
              "يلغي جلسة الدخول هذه في المثيل الحالي. إنهاء جلستك الحالية يسجل خروجك.",
              "현재 인스턴스의 선택한 세션을 해제합니다. 현재 세션을 해제하면 로그아웃됩니다.",
            )}
            footer={
              <>
                <Button
                  variant="secondary"
                  disabled={sessions.isPending}
                  onClick={() => setSelectedSession(null)}
                >
                  {text("取消", "Cancel", "إلغاء", "취소")}
                </Button>
                <Button
                  variant="danger"
                  disabled={sessions.isPending || !selectedSession}
                  onClick={() =>
                    selectedSession && sessions.mutate(selectedSession)
                  }
                >
                  {text(
                    "确认下线",
                    "Confirm sign out",
                    "تأكيد الإنهاء",
                    "로그아웃 확인",
                  )}
                </Button>
              </>
            }
          >
            <p>
              {user.username} · {selectedSession?.device || "—"} ·{" "}
              {selectedSession?.ip || "—"}
            </p>
            {sessions.isError && (
              <p role="alert">
                {text(
                  "下线失败，会话可能已失效。请刷新后重试。",
                  "Sign out failed; the session may have expired. Refresh and retry.",
                  "تعذر إنهاء الجلسة؛ ربما انتهت. حدث وحاول مجددًا.",
                  "로그아웃에 실패했습니다. 세션이 만료되었을 수 있습니다. 새로고침 후 다시 시도하세요.",
                )}
              </p>
            )}
          </Modal>
          <details className="detail-more">
            <summary>
              {text(
                "更多账号信息与权限",
                "More account information and access",
                "مزيد من معلومات وصلاحيات الحساب",
                "추가 계정 정보 및 권한",
              )}
            </summary>
            <p>
              {text("角色", "Role", "الدور", "역할")}:{" "}
              {user.role === 100
                ? text("超级管理员", "Root", "المسؤول الرئيسي", "최고 관리자")
                : user.role === 10
                  ? text("管理员", "Administrator", "المسؤول", "관리자")
                  : user.role === 5
                    ? text(
                        "财务（只读）",
                        "Finance (read-only)",
                        "المالية للقراءة فقط",
                        "재무 (읽기 전용)",
                      )
                    : user.role === 1
                      ? text("用户", "User", "مستخدم", "사용자")
                      : `#${user.role}`}{" "}
              · {date(user.created_at, true)}
            </p>
            <p>
              {text("分组", "Group", "المجموعة", "그룹")}: {user.group || "—"} ·{" "}
              {text(
                "累计消费",
                "Lifetime charges",
                "الرسوم التراكمية",
                "누적 사용액",
              )}
              :{" "}
              {money(
                quotaMoneyNano(user.used_quota_nano, user.used_quota),
                true,
              )}
            </p>
            <p>
              {text(
                "邀请码 / 邀请人",
                "Affiliate code / inviter",
                "رمز الإحالة / الداعي",
                "추천 코드 / 추천인",
              )}
              : {user.aff_code || "—"} /{" "}
              {user.inviter_id ? `#${user.inviter_id}` : "—"}
            </p>
            <FinanceRoleControl
              user={user}
              onUpdated={() =>
                void client.invalidateQueries({ queryKey: ["admin-users"] })
              }
            />
          </details>
        </>
      )}
    </section>
  );
}
