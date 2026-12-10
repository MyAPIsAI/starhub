import { useConsoleTime as useConsoleClock } from "../components/console-time";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { formatMoney, quotaMoneyNano } from "../lib/money";
import { useAdminDirectory, type AdminUser } from "../lib/api/admin";
import "./account-directory.css";

export function AccountDirectory({
  enabled,
  focusUser,
  onFocusRestored,
  onOpen,
  accountId,
  root,
}: {
  enabled: boolean;
  focusUser: string | null;
  onFocusRestored: () => void;
  onOpen: (user: AdminUser) => void;
  accountId: number | null;
  root: boolean;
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
  const money = (value: string) => {
    const n = BigInt(value);
    return n !== 0n && (n < 0n ? -n : n) < 5000000n
      ? n < 0n
        ? "−<$0.01"
        : "<$0.01"
      : formatMoney(value);
  };
  const statusLabel = (value: number) =>
    value === 1
      ? text("正常", "Active", "نشط", "정상")
      : value === 2
        ? text("已停用", "Disabled", "معطل", "비활성")
        : text("未知", "Unknown", "غير معروف", "알 수 없음");
  const headings = [
    text("用户名", "Username", "اسم المستخدم", "사용자 이름"),
    text("用户标识", "User ID", "معرف المستخدم", "사용자 ID"),
    text("手机号", "Phone", "الهاتف", "휴대폰 번호"),
    text("邮箱", "Email", "البريد", "이메일"),
    text("余额", "Balance", "الرصيد", "잔액"),
    text("本月消耗", "Month to date", "استهلاك الشهر", "이번 달 사용액"),
    text("密钥数", "Keys", "المفاتيح", "키 수"),
    text("状态", "Status", "الحالة", "상태"),
    text("最近调用", "Last request", "آخر طلب", "최근 호출"),
    text("注册时间", "Registered", "التسجيل", "가입일"),
  ];
  return (
    <section className="account-directory">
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
          "平台账号目录 · 真实账号与保留的调用记录",
          "Platform directory · Registered accounts and retained requests",
          "دليل المنصة · الحسابات المسجلة والطلبات المحفوظة",
          "플랫폼 계정 목록 · 실제 계정 및 보존된 호출 기록",
        )}
      </p>
      <header className="accounts-heading">
        <h1>
          {text(
            "账号管理",
            "Account management",
            "إدارة الحسابات",
            "계정 관리",
          )}
        </h1>
        <p>
          {text(
            `共 ${source ? total : "—"} 个账号。可按用户名、手机号尾号、用户标识搜索。`,
            `${source ? total : "—"} accounts. Search by username, phone suffix or user ID.`,
            `${source ? total : "—"} حسابًا. ابحث بالاسم أو آخر أرقام الهاتف أو معرف المستخدم.`,
            `계정 ${source ? total : "—"}개. 사용자 이름, 전화번호 끝자리 또는 사용자 ID로 검색하세요.`,
          )}
        </p>
      </header>
      <div className="accounts-filters">
        <label className="accounts-search">
          <Search size={15} aria-hidden="true" />
          <span className="sr-only">
            {text("搜索账号", "Search accounts", "بحث الحسابات", "계정 검색")}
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
                const monthly = u.directory?.month_spend_nano;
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
                      {u.id === accountId && (
                        <span className="accounts-current">
                          {text("当前账号", "Current", "الحالي", "현재 계정")}
                        </span>
                      )}
                    </td>
                    <td className="accounts-id" dir="ltr">
                      #{u.id}
                    </td>
                    <td dir="ltr">{u.directory?.masked_phone || "—"}</td>
                    <td>{u.email || "—"}</td>
                    <td
                      className={`accounts-number ${BigInt(balance) < 0n ? "accounts-negative" : ""}`}
                      title={formatMoney(balance, "detail")}
                    >
                      <span dir="ltr">{money(balance)}</span>
                    </td>
                    <td
                      className="accounts-number"
                      title={
                        monthly === undefined
                          ? undefined
                          : formatMoney(monthly, "detail")
                      }
                    >
                      <span dir="ltr">
                        {monthly === undefined ? "—" : money(monthly)}
                      </span>
                    </td>
                    <td className="accounts-number">
                      {Number.isSafeInteger(u.directory?.key_count) &&
                      u.directory!.key_count >= 0
                        ? u.directory!.key_count.toLocaleString(i18n.language)
                        : "—"}
                    </td>
                    <td>
                      <span className="accounts-status" data-status={u.status}>
                        <i aria-hidden="true" />
                        {statusLabel(u.status)}
                      </span>
                    </td>
                    <td dir="ltr">{date(u.directory?.last_call_at)}</td>
                    <td dir="ltr">{date(u.created_at)}</td>
                  </tr>
                );
              })}
              {(loading || error || !rows.length) && (
                <tr>
                  <td colSpan={10} className="accounts-empty">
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
                          {text("重试", "Retry", "إعادة المحاولة", "다시 시도")}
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
      <p className="accounts-notes">
        {text(
          "点击账号查看详情及管理操作。金额以 USD 展示，本月消耗按 UTC，日期使用页面展示时区；密钥数包含当前保留的停用和过期密钥。最近调用仅按保留的完成记录统计，缺失数据保持 —。",
          "Open an account for details and management. Amounts use USD; month-to-date charges use UTC; dates use the display timezone. Key counts include retained disabled and expired keys. Last request uses retained completion records; unavailable data stays —.",
          "افتح الحساب للتفاصيل والإدارة. المبالغ بالدولار واستهلاك الشهر حسب UTC؛ التواريخ حسب المنطقة الزمنية للعرض. تشمل المفاتيح المحفوظة المعطلة والمنتهية. آخر طلب حسب سجلات الاكتمال المحفوظة؛ المفقود —.",
          "계정을 열어 상세 정보와 관리 기능을 확인하세요. 금액은 USD, 월 사용액은 UTC 기준이며 날짜는 표시 시간대를 따릅니다. 키 수에는 보존된 비활성 및 만료 키가 포함됩니다. 최근 호출은 보존된 완료 기록 기준이며 누락된 데이터는 —로 표시합니다.",
        )}
      </p>
    </section>
  );
}
