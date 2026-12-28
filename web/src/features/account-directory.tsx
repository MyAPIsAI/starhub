import { Drawer } from "../components/ui/overlay";
import { useConsoleTime as useConsoleClock } from "../components/console-time";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { MoreHorizontal, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { formatMoney, quotaMoneyNano } from "../lib/money";
import { useAdminDirectory, type AdminUser } from "../lib/api/admin";
import "./account-directory.css";
import "./system-alignment.css";
import { useSearchParams } from "react-router-dom";
import { FinanceReconciliation } from "./finance-reconciliation";

export function AccountDirectory({
  enabled,
  focusUser,
  onFocusRestored,
  onOpen,
  accountId,
  root,
  onGrant,
}: {
  enabled: boolean;
  focusUser: string | null;
  onFocusRestored: () => void;
  onOpen: (user: AdminUser) => void;
  accountId: number | null;
  root: boolean;
  onGrant?: (user: AdminUser) => void;
}) {
  const consoleClock = useConsoleClock();
  const [params, setParams] = useSearchParams();
  const reconciliation = params.get("panel") === "reconciliation";
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string, ko: string) =>
    i18n.language === "zh"
      ? zh
      : i18n.language === "ar"
        ? ar
        : i18n.language === "ko"
          ? ko
          : en;
  const [summary, setSummary] = useState<AdminUser | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const directory = useAdminDirectory(page, search, status, enabled);
  const loading = directory.isPending,
    error = directory.isError,
    fetching = directory.isFetching;
  const onRetry = () => void directory.refetch();
  const source = error || loading ? undefined : directory.data;
  const total = source?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));
  const currentPage = page;
  const rows = source?.items ?? [];
  useEffect(() => {
    if (!enabled || !source || !focusUser) return;
    const frame = requestAnimationFrame(() => {
      const row = /^[1-9]\d*$/.test(focusUser)
        ? document.querySelector<HTMLButtonElement>(
            `[data-account-open-user="${focusUser}"]`,
          )
        : null;
      (
        row ??
        document.querySelector<HTMLInputElement>(".accounts-search input")
      )?.focus();
      onFocusRestored();
    });
    return () => cancelAnimationFrame(frame);
  }, [enabled, source, focusUser, onFocusRestored]);
  useEffect(() => {
    if (source && page > totalPages) setPage(totalPages);
  }, [source, page, totalPages]);
  const date = (seconds: number | undefined) =>
    consoleClock
      .seconds(seconds, "minute")
      .replace(/ UTC(?:[+-]\d{2}:\d{2})?$/, "");
  const money = (value: string) =>
    formatMoney(value, "detail").replace(/(\.\d{2,}?)0+$/, "$1");
  const count = (value: string | number | undefined) => {
    if (typeof value === "string" && /^\d{1,64}$/.test(value))
      return BigInt(value).toLocaleString(i18n.language);
    return typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 0
      ? value.toLocaleString(i18n.language)
      : "—";
  };
  const levelUnavailable = text(
    "当前服务未提供账号等级",
    "Account levels are unavailable on this service",
    "مستويات الحساب غير متاحة في هذه الخدمة",
    "현재 서비스는 계정 등급을 제공하지 않습니다",
  );
  const roleLabel = (role: number) =>
    role === 100
      ? text("超级管理员", "Root", "المسؤول الرئيسي", "최고 관리자")
      : role === 10
        ? text("管理员", "Administrator", "المسؤول", "관리자")
        : role === 5
          ? text("财务", "Finance", "المالية", "재무")
          : text(
              "未知角色",
              "Unknown role",
              "دور غير معروف",
              "알 수 없는 역할",
            );
  const statusLabel = (value: number) =>
    value === 1
      ? text("正常", "Active", "نشط", "정상")
      : value === 2
        ? text("已停用", "Disabled", "معطل", "비활성")
        : text("未知", "Unknown", "غير معروف", "알 수 없음");
  const headings = [
    text("账号", "Account", "الحساب", "계정"),
    text("账号等级", "Account level", "مستوى الحساب", "계정 등급"),
    text(
      "余额 / 累计消费",
      "Balance / total spent",
      "الرصيد / الإنفاق",
      "잔액 / 누적 사용액",
    ),
    text(
      "请求 / 累计 token",
      "Requests / total tokens",
      "الطلبات / مجموع الرموز",
      "요청 / 누적 토큰",
    ),
    text(
      "启用 / 总密钥",
      "Enabled / total keys",
      "المفعلة / كل المفاتيح",
      "활성 / 전체 키",
    ),
    text(
      "最近活动 / 注册",
      "Last activity / registered",
      "آخر نشاط / التسجيل",
      "최근 활동 / 가입일",
    ),
    text("状态", "Status", "الحالة", "상태"),
    text("操作", "Actions", "الإجراءات", "작업"),
  ];
  return (
    <section
      className="account-directory system-aligned"
      data-system-page="accounts"
    >
      <header className="system-page-heading">
        <div className="accounts-title">
          <p className="accounts-eyebrow">
            <i aria-hidden="true" />
            {text(
              "系统管理",
              "System administration",
              "إدارة النظام",
              "시스템 관리",
            )}
          </p>
          <h1>
            {text(
              "账号管理与对账",
              "Accounts and reconciliation",
              "الحسابات والمطابقة",
              "계정 및 대사",
            )}
          </h1>
        </div>
        <div className="accounts-heading-actions">
          <div
            className="system-segments"
            aria-label={text(
              "账号视图",
              "Account view",
              "عرض الحساب",
              "계정 보기",
            )}
          >
            {[false, true].map((value) => (
              <button
                key={String(value)}
                aria-pressed={reconciliation === value}
                onClick={() =>
                  setParams((previous) => {
                    const next = new URLSearchParams(previous);
                    value
                      ? next.set("panel", "reconciliation")
                      : next.delete("panel");
                    return next;
                  })
                }
              >
                {value
                  ? text("账务对账", "Reconciliation", "المطابقة", "회계 대사")
                  : text("账号列表", "Accounts", "الحسابات", "계정 목록")}
              </button>
            ))}
          </div>
          <Button
            size="small"
            variant="secondary"
            disabled
            title={text(
              "当前服务未提供独立管理员入口",
              "Independent administrator access is unavailable on this service",
              "الوصول المستقل للمسؤول غير متاح في هذه الخدمة",
              "현재 서비스는 별도 관리자 진입점을 제공하지 않습니다",
            )}
          >
            {text(
              "独立管理员",
              "Independent admins",
              "إدارة مستقلة",
              "별도 관리자",
            )}
          </Button>
        </div>
      </header>
      {reconciliation ? (
        <FinanceReconciliation />
      ) : (
        <>
          <div className="system-table-card">
            <div className="accounts-filters">
              <label className="accounts-search">
                <Search size={15} aria-hidden="true" />
                <span className="sr-only">
                  {text(
                    "搜索账号",
                    "Search accounts",
                    "بحث الحسابات",
                    "계정 검색",
                  )}
                </span>
                <input
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder={text(
                    "搜索用户名、手机号尾号或账号编号",
                    "Search username, phone suffix or account ID",
                    "الاسم / آخر أرقام الهاتف / المعرف",
                    "사용자 이름 / 전화번호 끝자리 / ID",
                  )}
                />
              </label>
              <div className="accounts-filter-actions">
                <label title={levelUnavailable}>
                  <span className="sr-only">
                    {text(
                      "账号等级",
                      "Account level",
                      "مستوى الحساب",
                      "계정 등급",
                    )}
                  </span>
                  <select
                    disabled
                    value=""
                    aria-label={text(
                      "账号等级",
                      "Account level",
                      "مستوى الحساب",
                      "계정 등급",
                    )}
                  >
                    <option value="">
                      {text(
                        "全部等级",
                        "All levels",
                        "كل المستويات",
                        "모든 등급",
                      )}
                    </option>
                  </select>
                </label>
                <label>
                  <span className="sr-only">
                    {text(
                      "账号状态",
                      "Account status",
                      "حالة الحساب",
                      "계정 상태",
                    )}
                  </span>
                  <select
                    value={status}
                    onChange={(e) => {
                      setStatus(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">
                      {text(
                        "全部状态",
                        "All statuses",
                        "كل الحالات",
                        "모든 상태",
                      )}
                    </option>
                    <option value="1">{statusLabel(1)}</option>
                    <option value="2">{statusLabel(2)}</option>
                  </select>
                </label>
                <Button
                  size="small"
                  variant="secondary"
                  disabled={fetching}
                  onClick={onRetry}
                >
                  {text("刷新", "Refresh", "تحديث", "새로고침")}
                </Button>
              </div>
            </div>
            <div className="accounts-card">
              <div
                className="accounts-table-scroll"
                tabIndex={0}
                role="region"
                aria-label={text(
                  "账号列表",
                  "Account list",
                  "قائمة الحسابات",
                  "계정 목록",
                )}
              >
                <table>
                  <colgroup>
                    {[17, 10.5, 13, 13.5, 11, 16, 8, 11].map((width, index) => (
                      <col key={index} style={{ width: width + "%" }} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr>
                      {headings.map((h, i) => (
                        <th
                          key={h}
                          scope="col"
                          className={i === 7 ? "accounts-actions-heading" : ""}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((u) => {
                      const balance = quotaMoneyNano(u.quota_nano, u.quota);
                      return (
                        <tr
                          key={u.id}
                          data-account-id={u.id}
                          onClick={() => onOpen(u)}
                        >
                          <td>
                            <button
                              className="accounts-username"
                              data-account-open-user={u.id}
                              title={u.username}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpen(u);
                              }}
                            >
                              {u.username}
                            </button>
                            <small dir="ltr">
                              #{u.id}
                              {u.id === accountId
                                ? ` · ${text("当前账号", "Current", "الحالي", "현재 계정")}`
                                : ""}
                            </small>
                          </td>
                          <td className="accounts-level">
                            <span
                              className="accounts-level-badge"
                              title={levelUnavailable}
                            >
                              —
                            </span>
                            {u.role !== 1 && <small>{roleLabel(u.role)}</small>}
                          </td>
                          <td title={formatMoney(balance, "detail")}>
                            <bdi
                              className={
                                BigInt(balance) < 0n
                                  ? "accounts-negative"
                                  : undefined
                              }
                            >
                              {money(balance)}
                            </bdi>
                            <small
                              title={formatMoney(
                                quotaMoneyNano(u.used_quota_nano, u.used_quota),
                                "detail",
                              )}
                            >
                              <bdi>
                                {money(
                                  quotaMoneyNano(
                                    u.used_quota_nano,
                                    u.used_quota,
                                  ),
                                )}
                              </bdi>
                            </small>
                          </td>
                          <td className="accounts-usage">
                            <bdi title={count(u.directory?.request_count)}>
                              {count(u.directory?.request_count)}
                            </bdi>
                            <small>
                              <bdi title={count(u.directory?.total_tokens)}>
                                {count(u.directory?.total_tokens)}
                              </bdi>
                            </small>
                          </td>
                          <td className="accounts-keys">
                            <bdi>
                              {typeof u.directory?.enabled_key_count ===
                                "number" &&
                              u.directory.enabled_key_count >= 0 &&
                              u.directory.enabled_key_count <=
                                u.directory.key_count
                                ? count(u.directory.enabled_key_count)
                                : "—"}{" "}
                              / {count(u.directory?.key_count)}
                            </bdi>
                          </td>
                          <td>
                            <span
                              dir="ltr"
                              title={consoleClock.seconds(
                                u.directory?.last_call_at,
                                "minute",
                              )}
                            >
                              {date(u.directory?.last_call_at)}
                            </span>
                            <small
                              dir="ltr"
                              title={consoleClock.seconds(
                                u.created_at,
                                "minute",
                              )}
                            >
                              {date(u.created_at)}
                            </small>
                          </td>
                          <td>
                            <span
                              className="accounts-status"
                              data-status={u.status}
                            >
                              <i aria-hidden="true" />
                              {statusLabel(u.status)}
                            </span>
                          </td>
                          <td className="system-row-actions">
                            {root && onGrant && (
                              <Button
                                size="small"
                                variant="secondary"
                                title={text(
                                  "调整余额",
                                  "Adjust balance",
                                  "تعديل الرصيد",
                                  "잔액 조정",
                                )}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onGrant(u);
                                }}
                              >
                                {text(
                                  "调整余额",
                                  "Adjust balance",
                                  "تعديل الرصيد",
                                  "잔액 조정",
                                )}
                              </Button>
                            )}
                            <Button
                              size="icon"
                              variant="ghost"
                              className="accounts-more"
                              aria-label={text(
                                "详情与更多操作",
                                "Details and more actions",
                                "التفاصيل والمزيد",
                                "상세 및 추가 작업",
                              )}
                              title={text(
                                "详情与更多操作",
                                "Details and more actions",
                                "التفاصيل والمزيد",
                                "상세 및 추가 작업",
                              )}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSummary(u);
                              }}
                            >
                              <MoreHorizontal size={16} aria-hidden="true" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                    {(loading || error || !rows.length) && (
                      <tr>
                        <td colSpan={8} className="accounts-empty">
                          {loading ? (
                            <span role="status">
                              {text(
                                "加载中…",
                                "Loading…",
                                "جارٍ التحميل…",
                                "불러오는 중…",
                              )}
                            </span>
                          ) : error ? (
                            <div role="alert">
                              {text(
                                "加载失败",
                                "Failed to load",
                                "فشل التحميل",
                                "불러오기 실패",
                              )}
                              <Button
                                size="small"
                                disabled={fetching}
                                onClick={onRetry}
                              >
                                {text(
                                  "重试",
                                  "Retry",
                                  "إعادة المحاولة",
                                  "다시 시도",
                                )}
                              </Button>
                            </div>
                          ) : (
                            <>
                              <strong>
                                {text(
                                  "没有匹配的账号",
                                  "No matching accounts",
                                  "لا توجد حسابات مطابقة",
                                  "일치하는 계정이 없습니다",
                                )}
                              </strong>
                              {(query || status) && (
                                <Button
                                  size="small"
                                  onClick={() => {
                                    setQuery("");
                                    setStatus("");
                                    setPage(1);
                                  }}
                                >
                                  {text(
                                    "清除筛选",
                                    "Clear filters",
                                    "مسح المرشحات",
                                    "필터 지우기",
                                  )}
                                </Button>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {source && (
                <footer className="accounts-pagination">
                  <span>
                    {text(
                      `第 ${total ? (currentPage - 1) * 20 + 1 : 0}–${Math.min(currentPage * 20, total)} 条，共 ${total} 条`,
                      `${total ? (currentPage - 1) * 20 + 1 : 0}–${Math.min(currentPage * 20, total)} of ${total} accounts`,
                      `${total ? (currentPage - 1) * 20 + 1 : 0}–${Math.min(currentPage * 20, total)} من ${total} حسابات`,
                      `${total ? (currentPage - 1) * 20 + 1 : 0}–${Math.min(currentPage * 20, total)} / 전체 ${total}개`,
                    )}
                  </span>
                  <nav
                    aria-label={text(
                      "账号分页",
                      "Account pagination",
                      "صفحات الحسابات",
                      "계정 페이지",
                    )}
                  >
                    <Button
                      size="small"
                      disabled={currentPage <= 1}
                      onClick={() => setPage(currentPage - 1)}
                      aria-label={text(
                        "上一页",
                        "Previous page",
                        "الصفحة السابقة",
                        "이전 페이지",
                      )}
                    >
                      {text("上一页", "Previous", "السابق", "이전")}
                    </Button>
                    <Button
                      size="small"
                      disabled={currentPage >= totalPages}
                      onClick={() => setPage(currentPage + 1)}
                      aria-label={text(
                        "下一页",
                        "Next page",
                        "الصفحة التالية",
                        "다음 페이지",
                      )}
                    >
                      {text("下一页", "Next", "التالي", "다음")}
                    </Button>
                  </nav>
                </footer>
              )}
            </div>
          </div>
          <details className="system-more">
            <summary>
              {text(
                "账号统计说明",
                "Account statistics notes",
                "ملاحظات إحصاءات الحساب",
                "계정 통계 안내",
              )}
            </summary>{" "}
            <p className="accounts-notes">
              {text(
                "点击账号或更多操作查看详情。金额使用 USD，日期跟随展示时区；请求数、累计 token 和最近调用按保留的完成日志统计，token 为输入加输出。启用密钥仅指状态已启用，总数包含停用和过期密钥，不代表当前均可调用。旧服务缺少字段时显示 —。账号等级和独立管理员入口尚未提供，不以角色代替等级。",
                "Open an account or more actions for details. Amounts use USD and dates use the display timezone. Requests, input plus output tokens and last request use retained completion logs. Enabled keys count the enabled status; totals include disabled and expired keys, without promising current usability. Missing legacy fields stay —. Account levels and independent administrator access are unavailable; roles are separate from levels.",
                "افتح الحساب أو المزيد للتفاصيل. المبالغ بالدولار والتواريخ حسب منطقة العرض. الطلبات ومجموع رموز الإدخال والإخراج وآخر طلب حسب سجلات الاكتمال المحفوظة. المفعلة تعني حالة المفتاح وتشمل الأعداد الكلية المعطلة والمنتهية دون ضمان قابلية الاستخدام. البيانات المفقودة —. المستويات والإدارة المستقلة غير متاحة والأدوار منفصلة عن المستويات.",
                "계정 또는 추가 작업을 열어 상세 정보를 확인하세요. 금액은 USD, 날짜는 표시 시간대를 따릅니다. 요청 수와 입력 및 출력 토큰 합계, 최근 호출은 보존된 완료 로그 기준입니다. 활성 키는 상태 기준이며 전체 수에는 비활성 및 만료 키도 포함됩니다. 이전 서비스에 없는 값은 —로 표시합니다. 계정 등급과 별도 관리자 진입점은 제공되지 않으며 역할은 등급과 다릅니다.",
              )}
            </p>
          </details>
        </>
      )}
      <Drawer
        open={enabled && !!summary}
        onOpenChange={(open) => {
          if (!open) setSummary(null);
        }}
        title={text(
          "账号详情",
          "Account details",
          "تفاصيل الحساب",
          "계정 상세",
        )}
        description={summary ? `#${summary.id} · ${summary.username}` : ""}
        footer={
          summary && (
            <>
              {root && onGrant && (
                <Button
                  onClick={() => {
                    setSummary(null);
                    onGrant(summary);
                  }}
                >
                  {text(
                    "调整余额",
                    "Adjust balance",
                    "تعديل الرصيد",
                    "잔액 조정",
                  )}
                </Button>
              )}
              <Button
                variant="primary"
                onClick={() => {
                  setSummary(null);
                  onOpen(summary);
                }}
              >
                {text(
                  "完整账号记录",
                  "Full account record",
                  "سجل الحساب الكامل",
                  "전체 계정 기록",
                )}
              </Button>
            </>
          )
        }
      >
        {summary && (
          <div className="account-summary-sections">
            <section>
              <h3>
                {text("账号资料", "Account profile", "ملف الحساب", "계정 정보")}
              </h3>
              <dl className="account-summary-facts">
                {[
                  [
                    text(
                      "账号状态",
                      "Account status",
                      "حالة الحساب",
                      "계정 상태",
                    ),
                    statusLabel(summary.status),
                  ],
                  [
                    text("角色", "Role", "الدور", "역할"),
                    roleLabel(summary.role),
                  ],
                  [
                    text(
                      "注册时间",
                      "Registered",
                      "تاريخ التسجيل",
                      "가입 시간",
                    ),
                    date(summary.created_at),
                  ],
                  [
                    text("邮箱", "Email", "البريد الإلكتروني", "이메일"),
                    summary.email || "—",
                  ],
                  [
                    text("手机号", "Phone", "رقم الهاتف", "전화번호"),
                    summary.directory?.masked_phone || "—",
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
            </section>
            <dl className="account-summary-money">
              {[
                [
                  text("余额", "Balance", "الرصيد", "잔액"),
                  money(quotaMoneyNano(summary.quota_nano, summary.quota)),
                ],
                [
                  text(
                    "本月消费",
                    "Month spend",
                    "إنفاق الشهر",
                    "이번 달 사용액",
                  ),
                  summary.directory?.month_spend_nano
                    ? money(summary.directory.month_spend_nano)
                    : "—",
                ],
                [
                  text(
                    "累计消费",
                    "Total spend",
                    "الإنفاق الإجمالي",
                    "누적 사용액",
                  ),
                  money(
                    quotaMoneyNano(summary.used_quota_nano, summary.used_quota),
                  ),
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
            <section>
              <h3>{text("使用情况", "Usage", "الاستخدام", "사용량")}</h3>
              <dl className="account-summary-facts">
                {[
                  [
                    text("请求数", "Requests", "الطلبات", "요청 수"),
                    count(summary.directory?.request_count),
                  ],
                  [
                    text("总词元", "Total tokens", "إجمالي الرموز", "총 토큰"),
                    count(summary.directory?.total_tokens),
                  ],
                  [
                    text(
                      "启用状态密钥（含过期）",
                      "Enabled keys (including expired)",
                      "المفاتيح المفعلة (تشمل المنتهية)",
                      "활성 키 (만료 포함)",
                    ),
                    count(summary.directory?.enabled_key_count),
                  ],
                  [
                    text(
                      "密钥总数",
                      "Total keys",
                      "إجمالي المفاتيح",
                      "전체 키",
                    ),
                    count(summary.directory?.key_count),
                  ],
                  [
                    text("最近请求", "Last request", "آخر طلب", "최근 요청"),
                    date(summary.directory?.last_call_at),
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
            </section>
          </div>
        )}
      </Drawer>
    </section>
  );
}
