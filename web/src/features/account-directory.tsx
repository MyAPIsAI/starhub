import { useConsoleTime as useConsoleClock } from "../components/console-time";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { formatMoney, quotaMoneyNano } from "../lib/money";
import { useAdminDirectory, type AdminUser } from "../lib/api/admin";
import "./account-directory.css";
import "./system-alignment.css";
import { useSearchParams } from "react-router-dom";
import { FinanceReconciliation } from "./finance-reconciliation";
import { formatConsoleMoney } from "../lib/money";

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
    consoleClock.seconds(seconds, "date");
  const statusLabel = (value: number) =>
    value === 1
      ? text("正常", "Active", "نشط", "정상")
      : value === 2
        ? text("已停用", "Disabled", "معطل", "비활성")
        : text("未知", "Unknown", "غير معروف", "알 수 없음");
  const headings = [
    text("账号", "Account", "الحساب", "계정"),
    text("角色", "Role", "الدور", "역할"),
    text(
      "余额 / 累计消费",
      "Balance / total spent",
      "الرصيد / الإنفاق",
      "잔액 / 누적 사용액",
    ),
    text("密钥数", "Keys", "المفاتيح", "키 수"),
    text(
      "最近调用 / 注册",
      "Last request / registered",
      "آخر طلب / التسجيل",
      "최근 호출 / 가입일",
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
        <h1>
          {text(
            "账号管理与对账",
            "Accounts and reconciliation",
            "الحسابات والمطابقة",
            "계정 및 대사",
          )}
        </h1>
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
      </header>
      {reconciliation ? (
        <FinanceReconciliation />
      ) : (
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
                  "用户名 / 手机号尾号 / 用户标识",
                  "Username / phone suffix / user ID",
                  "الاسم / آخر أرقام الهاتف / المعرف",
                  "사용자 이름 / 전화번호 끝자리 / ID",
                )}
              />
            </label>
            <label>
              <span className="sr-only">
                {text("账号状态", "Account status", "حالة الحساب", "계정 상태")}
              </span>
              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">
                  {text("全部状态", "All statuses", "كل الحالات", "모든 상태")}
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
                <thead>
                  <tr>
                    {headings.map((h, i) => (
                      <th
                        key={h}
                        scope="col"
                        className={i >= 4 && i <= 6 ? "accounts-number" : ""}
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
                      <tr key={u.id} onClick={() => onOpen(u)}>
                        <td>
                          <button
                            className="accounts-username"
                            data-account-open-user={u.id}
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
                        <td>
                          {u.role === 100
                            ? text(
                                "超级管理员",
                                "Root",
                                "المسؤول الرئيسي",
                                "최고 관리자",
                              )
                            : u.role === 10
                              ? text(
                                  "管理员",
                                  "Administrator",
                                  "المسؤول",
                                  "관리자",
                                )
                              : u.role === 5
                                ? text("财务", "Finance", "المالية", "재무")
                                : text("用户", "User", "مستخدم", "사용자")}
                        </td>
                        <td title={formatMoney(balance, "detail")}>
                          <bdi
                            className={
                              BigInt(balance) < 0n
                                ? "accounts-negative"
                                : undefined
                            }
                          >
                            {formatConsoleMoney(balance)}
                          </bdi>
                          <small
                            title={formatMoney(
                              quotaMoneyNano(u.used_quota_nano, u.used_quota),
                              "detail",
                            )}
                          >
                            <bdi>
                              {formatConsoleMoney(
                                quotaMoneyNano(u.used_quota_nano, u.used_quota),
                              )}
                            </bdi>
                          </small>
                        </td>
                        <td>{u.directory?.key_count ?? "—"}</td>
                        <td>
                          <span dir="ltr">
                            {date(u.directory?.last_call_at)}
                          </span>
                          <small dir="ltr">{date(u.created_at)}</small>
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
                            size="small"
                            variant="secondary"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpen(u);
                            }}
                          >
                            {text("详情", "Details", "التفاصيل", "상세")}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {(loading || error || !rows.length) && (
                    <tr>
                      <td colSpan={7} className="accounts-empty">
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
                <span dir="ltr">
                  {total
                    ? `${(currentPage - 1) * 20 + 1}–${Math.min(currentPage * 20, total)}`
                    : "0"}{" "}
                  / {total}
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
                    size="icon"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                    aria-label={text(
                      "上一页",
                      "Previous page",
                      "الصفحة السابقة",
                      "이전 페이지",
                    )}
                  >
                    <ChevronLeft size={15} />
                  </Button>
                  <span dir="ltr">
                    {currentPage} / {totalPages}
                  </span>
                  <Button
                    size="icon"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage(currentPage + 1)}
                    aria-label={text(
                      "下一页",
                      "Next page",
                      "الصفحة التالية",
                      "다음 페이지",
                    )}
                  >
                    <ChevronRight size={15} />
                  </Button>
                </nav>
              </footer>
            )}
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
                "点击账号查看详情及管理操作。金额以 USD 展示，本月消耗按 UTC，日期使用页面展示时区；密钥数包含当前保留的停用和过期密钥。最近调用仅按保留的完成记录统计，缺失数据保持 —。",
                "Open an account for details and management. Amounts use USD; month-to-date charges use UTC; dates use the display timezone. Key counts include retained disabled and expired keys. Last request uses retained completion records; unavailable data stays —.",
                "افتح الحساب للتفاصيل والإدارة. المبالغ بالدولار واستهلاك الشهر حسب UTC؛ التواريخ حسب المنطقة الزمنية للعرض. تشمل المفاتيح المحفوظة المعطلة والمنتهية. آخر طلب حسب سجلات الاكتمال المحفوظة؛ المفقود —.",
                "계정을 열어 상세 정보와 관리 기능을 확인하세요. 금액은 USD, 월 사용액은 UTC 기준이며 날짜는 표시 시간대를 따릅니다. 키 수에는 보존된 비활성 및 만료 키가 포함됩니다. 최근 호출은 보존된 완료 기록 기준이며 누락된 데이터는 —로 표시합니다.",
              )}
            </p>
          </details>
        </div>
      )}
    </section>
  );
}
