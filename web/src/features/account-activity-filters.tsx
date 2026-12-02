import { Link, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { Button } from "../components/ui/button";
import type { AccountActivityTab } from "../lib/account-activity";

export const activityFilterKeys = [
  "q",
  "from",
  "to",
  "status",
  "reference",
] as const;
export type ActivityText = (
  zh: string,
  en: string,
  ar: string,
  ko: string,
) => string;

export function validActivityDates(from: string, to: string) {
  const valid = (value: string) =>
    !value ||
    (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
      value >= "1970-01-01" &&
      Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
  return valid(from) && valid(to) && (!from || !to || from <= to);
}

export function AccountActivityFilters({
  tab,
  userID,
  text,
}: {
  tab: AccountActivityTab;
  userID: number;
  text: ActivityText;
}) {
  const [params, setParams] = useSearchParams();
  if (tab === "keys" || tab === "sessions") return null;
  const value = (key: string) => params.get(`activity_${key}`) || "";
  const set = (key: string, value: string) => {
    // Consecutive edits must merge with the committed URL before React renders.
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(`activity_${key}`, value);
    else next.delete(`activity_${key}`);
    next.delete("activity_page");
    setParams(next, { replace: true });
  };
  const active = activityFilterKeys.some((key) => value(key));
  const from = value("from"),
    to = value("to");
  const finance = new URLSearchParams({ account: String(userID) });
  if (to && validActivityDates("", to)) finance.set("date", to);
  return (
    <div
      className={`detail-filters ${tab === "logs" ? "detail-filters-logs" : "detail-filters-money"}`}
    >
      {tab === "logs" && (
        <label className="detail-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label={text(
              "搜索调用",
              "Search requests",
              "البحث عن طلب",
              "호출 검색",
            )}
            placeholder={text(
              "追踪标识 / 密钥名称 / 模型 / 错误码",
              "Trace ID / key name / model / error code",
              "معرف التتبع / اسم المفتاح / النموذج / رمز الخطأ",
              "추적 ID / 키 이름 / 모델 / 오류 코드",
            )}
            maxLength={256}
            value={value("q")}
            onChange={(e) => set("q", e.target.value)}
          />
        </label>
      )}
      <div className="detail-filter-fields">
        <label>
          {text("开始日期", "Start date", "تاريخ البداية", "시작 날짜")}
          <input
            type="date"
            aria-label={text(
              "开始日期",
              "Start date",
              "تاريخ البداية",
              "시작 날짜",
            )}
            min="1970-01-01"
            max={to || "9999-12-31"}
            value={from}
            onChange={(e) => set("from", e.target.value)}
          />
        </label>
        <label>
          {text("结束日期", "End date", "تاريخ النهاية", "종료 날짜")}
          <input
            type="date"
            aria-label={text(
              "结束日期",
              "End date",
              "تاريخ النهاية",
              "종료 날짜",
            )}
            min={from || "1970-01-01"}
            max="9999-12-31"
            value={to}
            onChange={(e) => set("to", e.target.value)}
          />
        </label>
        {tab === "logs" ? (
          <label>
            {text("调用状态", "Request status", "حالة الطلب", "호출 상태")}
            <select
              value={value("status")}
              onChange={(e) => set("status", e.target.value)}
            >
              <option value="">
                {text("全部状态", "All statuses", "جميع الحالات", "모든 상태")}
              </option>
              <option value="1">
                {text("成功", "Success", "ناجح", "성공")}
              </option>
              <option value="2">{text("失败", "Failed", "فشل", "실패")}</option>
              <option value="3">
                {text(
                  "取消 / 中断",
                  "Cancelled / interrupted",
                  "ملغى / متقطع",
                  "취소 / 중단",
                )}
              </option>
            </select>
          </label>
        ) : (
          <>
            <label>
              {tab === "orders"
                ? text("订单号", "Order number", "رقم الطلب", "주문 번호")
                : text("操作标识", "Operation ID", "معرف العملية", "작업 ID")}
              <input
                type="search"
                maxLength={192}
                value={value("reference")}
                placeholder={
                  tab === "orders"
                    ? text(
                        "筛选关联订单",
                        "Filter orders",
                        "تصفية الطلبات",
                        "주문 필터",
                      )
                    : text(
                        "筛选账本操作号",
                        "Filter journal operations",
                        "تصفية عمليات الدفتر",
                        "원장 작업 필터",
                      )
                }
                onChange={(e) => set("reference", e.target.value)}
              />
            </label>
            <Link
              className="button button-secondary detail-reconciliation"
              to={`/console/system/finance?${finance}#finance-history`}
            >
              {text(
                "查看此账号对账",
                "Account reconciliation",
                "مطابقة الحساب",
                "계정 대사 보기",
              )}
            </Link>
          </>
        )}
        {active && (
          <Button
            variant="ghost"
            size="small"
            onClick={() => {
              const next = new URLSearchParams(params);
              activityFilterKeys.forEach((key) =>
                next.delete(`activity_${key}`),
              );
              next.delete("activity_page");
              setParams(next, { replace: true });
            }}
          >
            {text("清空筛选", "Clear filters", "مسح المرشحات", "필터 초기화")}
          </Button>
        )}
      </div>
      {!validActivityDates(from, to) ? (
        <p role="alert">
          {text(
            "请输入有效日期，开始日期不能晚于结束日期。",
            "Enter valid dates; the start must not follow the end.",
            "أدخل تاريخين صالحين؛ لا تتجاوز البداية النهاية.",
            "유효한 날짜를 입력하고 시작 날짜가 종료 날짜보다 늦지 않도록 하세요.",
          )}
        </p>
      ) : (
        tab === "logs" && (
          <p>
            {text(
              "日期按 UTC 筛选，包含结束日期全天。",
              "Dates use UTC and include the entire end date.",
              "التواريخ بتوقيت UTC وتشمل يوم النهاية كاملاً.",
              "UTC 기준이며 종료 날짜 전체를 포함합니다.",
            )}
          </p>
        )
      )}
    </div>
  );
}
