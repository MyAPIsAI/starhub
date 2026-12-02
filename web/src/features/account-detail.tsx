import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, PlusCircle, Ban, RefreshCw } from "lucide-react";
import { Button } from "../components/ui/button";
import { FinanceRoleControl } from "./finance-role-control";
import type { AdminUser } from "../lib/api/admin";
import { apiGet, apiPut } from "../lib/api/http";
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
  const query = useQuery({
    queryKey: ["admin-account-activity", scope, user?.id, tab, page],
    enabled:
      !!user &&
      allowed &&
      scope[1] !== null &&
      (scope[3] === 10 || scope[3] === 100),
    retry: false,
    queryFn: async ({ signal }) =>
      readAccountActivity(
        await apiGet<AccountActivity>(
          `/api/user/${user!.id}/activity?tab=${tab}&page=${page}`,
          signal,
        ),
        user!.id,
        tab,
        page,
      ),
  });
  const activity = !user || !allowed || query.isError ? undefined : query.data;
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
    setParams(next, { replace: true });
    tokens.reset();
  };
  const date = (value?: number, full = false) =>
    Number.isSafeInteger(value) && value! > 0 && value! <= 253402300799
      ? new Date(value! * 1000)
          .toISOString()
          .slice(0, full ? 19 : 10)
          .replace("T", " ")
      : "—";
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
            "UTC",
            text("请求标识", "Request ID", "معرف الطلب", "요청 ID"),
            text("模型", "Model", "النموذج", "모델"),
            text("结果", "Outcome", "النتيجة", "결과"),
            "USD",
          ]
        : tab === "ledger"
          ? [
              "UTC",
              text(
                "序号 / 类型",
                "Sequence / type",
                "التسلسل / النوع",
                "순번 / 유형",
              ),
              text("余额变化", "Balance change", "تغير الرصيد", "잔액 변동"),
              text("消费变化", "Spent change", "تغير الإنفاق", "사용액 변동"),
              text(
                "变更后余额",
                "Balance after",
                "الرصيد اللاحق",
                "변경 후 잔액",
              ),
              text("原因", "Reason", "السبب", "사유"),
            ]
          : tab === "orders"
            ? [
                "UTC",
                text("订单号", "Order", "الطلب", "주문"),
                "USD",
                text("状态", "Status", "الحالة", "상태"),
                text("资金来源", "Funding source", "مصدر التمويل", "자금 출처"),
              ]
            : [
                text("设备", "Device", "الجهاز", "기기"),
                "IP",
                text(
                  "创建时间（UTC）",
                  "Created (UTC)",
                  "الإنشاء (UTC)",
                  "생성 (UTC)",
                ),
                text(
                  "最近活跃（UTC）",
                  "Last active (UTC)",
                  "آخر نشاط (UTC)",
                  "최근 활동 (UTC)",
                ),
                text(
                  "到期（UTC）",
                  "Expires (UTC)",
                  "الانتهاء (UTC)",
                  "만료 (UTC)",
                ),
              ];
  const cells = (row: AccountActivityItem) =>
    tab === "keys" ? (
      <>
        <td>{row.name || "—"}</td>
        <td className="accounts-id">#{row.id}</td>
        <td>
          <span className="detail-group">{row.group || "—"}</span>
        </td>
        <td dir="ltr" title={money(row.amount_nano, true)}>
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
        <td>{date(row.created_at, true)}</td>
        <td>{row.request_id || `#${row.id}`}</td>
        <td>{row.model || row.requested_model || "—"}</td>
        <td>
          {row.status === 1
            ? text("成功", "Success", "ناجح", "성공")
            : row.status === 2
              ? text("失败", "Failed", "فشل", "실패")
              : row.status === 3
                ? text("取消", "Cancelled", "ملغى", "취소")
                : "—"}
        </td>
        <td dir="ltr">{money(row.amount_nano, true)}</td>
      </>
    ) : tab === "ledger" ? (
      <>
        <td>{date(row.created_at, true)}</td>
        <td>
          #{row.sequence} · {row.type}
        </td>
        <td dir="ltr">{money(row.amount_nano, true)}</td>
        <td dir="ltr">{money(row.spent_nano, true)}</td>
        <td dir="ltr">{money(row.balance_nano, true)}</td>
        <td>{row.reason || "—"}</td>
      </>
    ) : tab === "orders" ? (
      <>
        <td>{date(row.created_at, true)}</td>
        <td>{row.order_number}</td>
        <td dir="ltr">{money(row.amount_nano, true)}</td>
        <td>{row.status}</td>
        <td>
          {row.funding_source === "simulation"
            ? text("模拟支付", "Simulated", "دفع تجريبي", "모의 결제")
            : text(
                "来源未核验",
                "Unverified source",
                "مصدر غير متحقق",
                "미확인 출처",
              )}
        </td>
      </>
    ) : (
      <>
        <td>
          {row.device || "—"}
          {row.is_current && ` · ${text("当前", "Current", "الحالية", "현재")}`}
        </td>
        <td dir="ltr">{row.ip || "—"}</td>
        <td>{date(row.created_at, true)}</td>
        <td>{date(row.last_active, true)}</td>
        <td>{date(row.expires_at, true)}</td>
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
                {date(user.created_at)} UTC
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
          <div className="accounts-card detail-activity">
            <div
              className="accounts-table-scroll"
              role="region"
              tabIndex={0}
              aria-label={tabName(tab)}
            >
              <table>
                <thead>
                  <tr>
                    {heads.map((head, i) => (
                      <th key={i} scope="col">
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
            {activity && (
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
          <p className="detail-footnote">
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
                      "仅展示当前实例保留的活跃会话；其他实例或已过期记录不在此列表。",
                      "Active sessions retained by this instance only; other instances and expired sessions are not listed.",
                      "الجلسات النشطة المحفوظة في هذا المثيل فقط.",
                      "현재 인스턴스에 보존된 활성 세션만 표시합니다.",
                    )
                  : text(
                      "按所选账号的保留记录展示，金额为 USD，时间为 UTC。",
                      "Retained records for this account; amounts in USD and times in UTC.",
                      "سجلات محفوظة للحساب؛ المبالغ بالدولار والوقت UTC.",
                      "선택한 계정의 보존된 기록이며 금액은 USD, 시간은 UTC입니다.",
                    )}
          </p>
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
              · {date(user.created_at, true)} UTC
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
