import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { RefreshCw, CircleCheck, CircleAlert, FileCheck2 } from "lucide-react";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import { apiGet } from "../lib/api/http";
import { useAdminUsers } from "../lib/api/admin";
import {
  useSessionQueryIdentity,
  canReadFinance,
  isAdmin,
} from "../lib/system-access";
import { formatFinanceAmount } from "../lib/finance-format";
import { formatMoney } from "../lib/money";
import {
  financeWindow,
  readFinanceHistoryReport,
  dayReconciliation,
  savedReconciliationState,
  type FinanceDay,
  type ReconciliationState,
} from "../lib/finance-reconciliation";
import "./finance-reconciliation.css";

export function FinanceReconciliation() {
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string, ko: string) =>
    i18n.language === "zh"
      ? zh
      : i18n.language === "ar"
        ? ar
        : i18n.language === "ko"
          ? ko
          : en;
  const identity = useSessionQueryIdentity();
  const usersQuery = useAdminUsers();
  const [params, setParams] = useSearchParams();
  const ownerText = params.get("account") ?? String(identity[1] ?? "");
  const owner =
    /^[1-9]\d*$/.test(ownerText) && Number.isSafeInteger(Number(ownerText))
      ? Number(ownerText)
      : 0;
  const today = new Date().toISOString().slice(0, 10);
  const end = params.get("date") ?? today;
  const window = financeWindow(end);
  const [selected, setSelected] = useState<FinanceDay | null>(null);
  const allowed = identity[1] !== null && canReadFinance(identity[3]);
  const query = useQuery({
    queryKey: [
      "finance-reconciliation",
      identity,
      owner,
      window?.from,
      window?.until,
    ],
    enabled: allowed && !!owner && !!window,
    retry: false,
    queryFn: async ({ signal }) =>
      readFinanceHistoryReport(
        await apiGet(
          `/api/finance/history?${new URLSearchParams({ user_id: String(owner), from: String(window!.from), until: String(window!.until) })}`,
          signal,
        ),
        owner,
        window!.from,
        window!.until,
      ),
  });
  const data =
    query.isError || !allowed || !owner || !window ? undefined : query.data;
  const users =
    !usersQuery.isError && Array.isArray(usersQuery.data)
      ? usersQuery.data.filter(
          (u) =>
            Number.isSafeInteger(u.id) &&
            u.id > 0 &&
            typeof u.username === "string",
        )
      : [];
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(globalThis.window.location.search);
    next.set(key, value);
    setParams(next, { replace: true });
    setSelected(null);
  };
  const name =
    users.find((u) => u.id === owner)?.username || `#${ownerText || "—"}`;
  const rows = data
    ? [...data.days]
        .reverse()
        .map((day) => ({ day, ...dayReconciliation(data, day) }))
    : [];
  const last = rows[0];
  const pending = rows.filter((row) => row.state !== "matched").length;
  const differences = rows.filter((row) => row.state === "difference").length;
  const stamp = (n: number) =>
    new Date(n * 1000).toISOString().slice(0, 19).replace("T", " ");
  const stateName = (state: ReconciliationState) =>
    ({
      matched: text("已保存一致", "Saved match", "تطابق محفوظ", "저장된 일치"),
      difference: text("存在差异", "Difference", "اختلاف", "차이 있음"),
      incomplete: text(
        "证据不完整",
        "Incomplete evidence",
        "أدلة غير مكتملة",
        "증거 불완전",
      ),
      unknown: text("待核验", "Unverified", "غير متحقق", "검증 대기"),
    })[state];
  const money = (value?: string) =>
    value === undefined ? "—" : formatFinanceAmount(value);
  const exact = (value?: string) =>
    value === undefined ? "—" : formatMoney(value, "detail");
  const selectedDay =
    selected && data?.days.find((day) => day.date === selected.date);
  const selectedResult =
    selectedDay && data ? dayReconciliation(data, selectedDay) : undefined;
  const selectedRecords =
    selectedDay && data
      ? data.reconciliations.filter(
          (row) =>
            row.business_start <
              Date.parse(`${selectedDay.date}T00:00:00Z`) / 1000 + 86400 &&
            row.business_end >
              Date.parse(`${selectedDay.date}T00:00:00Z`) / 1000,
        )
      : [];
  const readError = text(
    "无法读取核对记录，请确认账号及权限后重试。",
    "Reconciliation records unavailable. Verify the account and access, then retry.",
    "تعذر قراءة سجلات المطابقة. تحقق من الحساب والصلاحيات وحاول مجددًا.",
    "대사 기록을 불러올 수 없습니다. 계정과 권한을 확인하고 다시 시도하세요.",
  );
  if (!allowed) return null;
  return (
    <section className="finance-reconciliation" id="finance-history">
      <div className="reconciliation-context">
        <span>
          {text(
            "经营 · 账务对账",
            "Business · Reconciliation",
            "الأعمال · المطابقة",
            "운영 · 대사",
          )}
        </span>
        <span>
          {identity[3] === 100
            ? text(
                "超级管理员",
                "Root administrator",
                "المسؤول الرئيسي",
                "최고 관리자",
              )
            : identity[3] === 10
              ? text("管理员", "Administrator", "المسؤول", "관리자")
              : text(
                  "财务（只读）",
                  "Finance (read-only)",
                  "المالية للقراءة فقط",
                  "재무 (읽기 전용)",
                )}
        </span>
      </div>
      <p className="reconciliation-scope">
        {text(
          "平台财务 · 真实账本与已保存核对记录",
          "Platform finance · Recorded journal and reconciliation",
          "مالية المنصة · الدفتر والمطابقة المحفوظان",
          "플랫폼 재무 · 실제 원장과 저장된 대사",
        )}
      </p>
      <header className="reconciliation-heading">
        <div>
          <h1>
            {text(
              "账务对账",
              "Financial reconciliation",
              "المطابقة المالية",
              "재무 대사",
            )}
          </h1>
          <p>
            {text(
              "按 UTC 自然日展示所选账号，覆盖结束日期及此前 13 天。",
              "Selected account by UTC calendar day, covering the end date and the preceding 13 days.",
              "الحساب المختار حسب أيام UTC، ليوم النهاية والأيام الـ13 السابقة.",
              "선택한 계정을 UTC 날짜로 표시하며 종료일과 이전 13일을 포함합니다.",
            )}
          </p>
        </div>
        <Button
          variant="secondary"
          size="small"
          disabled={!owner || !window || query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={14} />
          {text(
            "刷新核对记录",
            "Refresh records",
            "تحديث السجلات",
            "대사 기록 새로고침",
          )}
        </Button>
      </header>
      <div className="reconciliation-filters">
        <label>
          {text(
            "对账账号",
            "Reconciliation account",
            "حساب المطابقة",
            "대사 계정",
          )}
          {isAdmin(identity[3]) && !usersQuery.isError ? (
            <select
              value={ownerText}
              onChange={(e) => set("account", e.target.value)}
            >
              {!users.some((u) => u.id === owner) && (
                <option value={ownerText}>{name}</option>
              )}
              {users.map((u) => (
                <option value={u.id} key={u.id}>
                  {u.username} · #{u.id}
                </option>
              ))}
            </select>
          ) : (
            <input
              inputMode="numeric"
              value={ownerText}
              onChange={(e) => set("account", e.target.value)}
            />
          )}
        </label>
        <label>
          {text("结束日期", "End date", "تاريخ النهاية", "종료 날짜")}
          <input
            type="date"
            value={end}
            max={today}
            min="1970-01-14"
            onChange={(e) => set("date", e.target.value)}
          />
        </label>
        <p>
          {text(
            "读取不会重新计算或修改账本；模拟订单不作为 API 资金。",
            "Reading does not recalculate or modify the journal. Simulated orders are separate from API funds.",
            "القراءة لا تعيد الحساب أو تعدل الدفتر. الطلبات التجريبية منفصلة عن أموال الواجهة.",
            "조회는 원장을 재계산하거나 수정하지 않습니다. 모의 주문은 API 자금과 분리됩니다.",
          )}
        </p>
      </div>
      {(!owner || !window) && (
        <p className="reconciliation-error" role="alert">
          {text(
            "请选择有效账号和不晚于今天的日期。",
            "Choose a valid account and a date no later than today.",
            "اختر حسابًا صالحًا وتاريخًا لا يتجاوز اليوم.",
            "유효한 계정과 오늘 이전 날짜를 선택하세요.",
          )}
        </p>
      )}
      {query.isPending && owner > 0 && window && (
        <p role="status">
          {text(
            "正在读取核对记录…",
            "Loading reconciliation…",
            "جارٍ تحميل المطابقة…",
            "대사 기록을 불러오는 중…",
          )}
        </p>
      )}
      {query.isError && (
        <p className="reconciliation-error" role="alert">
          {readError}
        </p>
      )}
      {data && (
        <>
          <div className="reconciliation-cards">
            <article>
              <h2>
                {text(
                  "结束日期的核对结果",
                  "End-date reconciliation",
                  "مطابقة يوم النهاية",
                  "종료일 대사 결과",
                )}
              </h2>
              <strong className="reconciliation-result" data-state={last.state}>
                {last.state === "matched" ? (
                  <CircleCheck size={19} />
                ) : (
                  <CircleAlert size={19} />
                )}{" "}
                {stateName(last.state)}
              </strong>
              <p>
                <bdi dir="ltr">{end}</bdi> ·{" "}
                {text("最近读取", "Read", "آخر قراءة", "최근 조회")}{" "}
                <bdi dir="ltr">{stamp(data.read_at)} UTC</bdi>
              </p>
            </article>
            <article>
              <h2>
                {text(
                  "所选 14 天待核验",
                  "Unverified days in the 14-day window",
                  "أيام غير متحققة خلال 14 يومًا",
                  "선택한 14일 중 검증 대기",
                )}
              </h2>
              <strong className="reconciliation-count">
                {pending}
                <span>{text("天", "days", "أيام", "일")}</span>
              </strong>
              <p>
                {text(
                  `${differences} 天存在差异，${pending - differences} 天缺少完整核对证据。`,
                  `${differences} days with differences; ${pending - differences} without complete evidence.`,
                  `${differences} أيام بها اختلافات؛ ${pending - differences} بلا أدلة كاملة.`,
                  `${differences}일에 차이가 있으며 ${pending - differences}일은 완전한 증거가 없습니다.`,
                )}
              </p>
            </article>
            <article>
              <h2>
                {text(
                  "核对口径",
                  "Reconciliation basis",
                  "أساس المطابقة",
                  "대사 기준",
                )}
                <FileCheck2 size={15} />
              </h2>
              <p>
                {text(
                  "以整数纳美元比较。余额按 UTC 入账截止；调用与资金按已保存的原始业务日核对。同名日期时区不同时不混合，无记录不视为一致。",
                  "Integer nano-USD. Balances use UTC posting cutoffs; requests and funding retain saved business calendars. Different calendars are not combined; missing records are unverified.",
                  "المقارنة بأعداد نانو دولار صحيحة. الأرصدة بحد القيد UTC والطلبات والتمويل بتقويم العمل المحفوظ. لا تخلط التقاويم ولا يعد الغياب تطابقًا.",
                  "정수 나노 달러로 비교합니다. 잔액은 UTC 기록 마감, 호출과 자금은 저장된 영업일 기준입니다. 다른 달력은 합치지 않으며 기록 누락은 일치가 아닙니다.",
                )}
              </p>
            </article>
          </div>
          {(!data.ledger_available ||
            !data.current_ledger_verified ||
            !data.chronology_verified) && (
            <p role="alert" className="reconciliation-error">
              {text(
                "账本缺失或校验未通过，当前展示不能视为已核验余额。",
                "Journal unavailable or verification failed. Displayed balances are not verified.",
                "الدفتر مفقود أو فشل التحقق. الأرصدة المعروضة غير موثقة.",
                "원장이 없거나 검증에 실패했습니다. 표시된 잔액은 검증된 잔액이 아닙니다.",
              )}
            </p>
          )}
          <div className="reconciliation-table-card">
            <div
              className="reconciliation-scroll"
              role="region"
              tabIndex={0}
              aria-label={text(
                "逐日对账记录",
                "Daily reconciliation records",
                "سجلات المطابقة اليومية",
                "일별 대사 기록",
              )}
            >
              <table>
                <thead>
                  <tr>
                    {[
                      text(
                        "自然日（UTC）",
                        "Calendar day (UTC)",
                        "اليوم (UTC)",
                        "날짜 (UTC)",
                      ),
                      text(
                        "期末可用余额",
                        "Closing available",
                        "الرصيد المتاح الختامي",
                        "기말 가용 잔액",
                      ),
                      text(
                        "账本消费汇总",
                        "Journal consumption",
                        "استهلاك الدفتر",
                        "원장 사용액 합계",
                      ),
                      text(
                        "调用费用合计",
                        "Request charges",
                        "رسوم الطلبات",
                        "호출 비용 합계",
                      ),
                      text(
                        "资金入账",
                        "Funding credits",
                        "قيود التمويل الدائنة",
                        "자금 입금",
                      ),
                      text(
                        "资金凭证差额",
                        "Funding difference",
                        "فرق التمويل",
                        "자금 증빙 차이",
                      ),
                      text(
                        "账本条目",
                        "Journal entries",
                        "قيود الدفتر",
                        "원장 항목",
                      ),
                      text("结果", "Result", "النتيجة", "결과"),
                    ].map((head, i) => (
                      <th
                        key={head}
                        scope="col"
                        className={
                          i > 0 && i < 6
                            ? "reconciliation-number"
                            : i === 7
                              ? "reconciliation-end"
                              : undefined
                        }
                      >
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ day, state, record }) => {
                    const supported = record && record.accounting_version >= 3;
                    return (
                      <tr key={day.date} data-state={state}>
                        <td dir="ltr">
                          {day.date}
                          {day.date === today && (
                            <span className="reconciliation-today">
                              {text("今天", "Today", "اليوم", "오늘")}
                            </span>
                          )}
                        </td>
                        {[
                          day.closing?.available_nano,
                          supported ? record.ledger_spent_nano : undefined,
                          supported ? record.log_quota_nano_sum : undefined,
                          supported ? record.funding_credits_nano : undefined,
                          supported
                            ? record.funding_difference_nano
                            : undefined,
                        ].map((value, i) => (
                          <td
                            key={i}
                            className="reconciliation-number"
                            dir="ltr"
                            title={exact(value)}
                          >
                            {money(value)}
                          </td>
                        ))}
                        <td>{day.entries}</td>
                        <td className="reconciliation-end">
                          <button
                            className="reconciliation-row-result"
                            data-state={state}
                            onClick={() => setSelected(day)}
                          >
                            {stateName(state)} ·{" "}
                            {text("详情", "Details", "التفاصيل", "상세")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <p className="reconciliation-footnote">
            {text(
              "核对金额仅取与该 UTC 日起止完全一致的已保存业务日修订；其他时区记录可在详情查看。刷新只更新读取结果，不触发重算。",
              "Reconciled amounts require saved business boundaries matching the UTC day exactly. Other calendars remain in details. Refresh reads records without recalculating.",
              "تتطلب مبالغ المطابقة حدود عمل محفوظة تطابق يوم UTC تمامًا. التقاويم الأخرى في التفاصيل. التحديث يقرأ دون إعادة حساب.",
              "대사 금액은 UTC 날짜 경계와 정확히 일치하는 저장된 영업일 수정본만 사용합니다. 다른 시간대는 상세에서 확인합니다. 새로고침은 재계산하지 않습니다.",
            )}
          </p>
        </>
      )}
      <Modal
        open={!!selectedDay}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={text(
          "对账详情",
          "Reconciliation details",
          "تفاصيل المطابقة",
          "대사 상세",
        )}
        description={`${selectedDay?.date || ""} UTC · ${name}`}
        size="wide"
      >
        {selectedDay && data && (
          <>
            <p
              className="reconciliation-result"
              data-state={selectedResult?.state}
            >
              {stateName(selectedResult!.state)}
            </p>
            <dl className="reconciliation-detail-fields">
              {[
                [
                  text(
                    "期初可用余额",
                    "Opening available",
                    "الرصيد المتاح الافتتاحي",
                    "기초 가용 잔액",
                  ),
                  exact(selectedDay.opening?.available_nano),
                ],
                [
                  text(
                    "期末可用 / 预留 / 累计消费",
                    "Closing available / held / lifetime spent",
                    "الختامي المتاح / المحجوز / الإنفاق التراكمي",
                    "기말 가용 / 예약 / 누적 사용액",
                  ),
                  `${exact(selectedDay.closing?.available_nano)} / ${exact(selectedDay.closing?.reserved_nano)} / ${exact(selectedDay.closing?.spent_nano)}`,
                ],
                [
                  text(
                    "可用 / 预留 / 消费变动",
                    "Available / held / spent changes",
                    "تغير المتاح / المحجوز / الإنفاق",
                    "가용 / 예약 / 사용액 변동",
                  ),
                  `${exact(selectedDay.available_change_nano)} / ${exact(selectedDay.reserved_change_nano)} / ${exact(selectedDay.spent_change_nano)}`,
                ],
                [
                  text(
                    "入账截止 / 当前账本序号",
                    "Posting cutoff / current journal sequence",
                    "حد القيد / التسلسل الحالي",
                    "기록 마감 / 현재 원장 순번",
                  ),
                  `${stamp(selectedDay.cutoff)} UTC / ${data.current_sequence}`,
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd dir="auto">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="reconciliation-footnote">
              {text(
                "以下为与此 UTC 日相交的原始业务日记录。保存时一致不代表迟到结算后仍一致；预留与释放不等同消费或退款。",
                "Original business records intersecting this UTC day. A saved match does not certify later settlements; holds and releases are not charges or refunds.",
                "سجلات العمل الأصلية المتداخلة مع يوم UTC. التطابق المحفوظ لا يضمن التسويات اللاحقة؛ الحجز والتحرير ليسا رسومًا أو استردادًا.",
                "이 UTC 날짜와 겹치는 원래 영업일 기록입니다. 저장된 일치는 지연 정산 이후의 일치를 보장하지 않으며 예약 및 해제는 과금이나 환불이 아닙니다.",
              )}
            </p>
            {!selectedRecords.length && (
              <p>
                {text(
                  "尚无已保存核对记录。",
                  "No saved reconciliation records.",
                  "لا توجد سجلات مطابقة محفوظة.",
                  "저장된 대사 기록이 없습니다.",
                )}
              </p>
            )}
            {selectedRecords.map((record, i) => (
              <details
                className="reconciliation-saved-record"
                key={`${record.report_key}-${record.revision}-${i}`}
              >
                <summary>
                  {record.date} · {record.business_timezone || "—"} · v
                  {record.revision} ·{" "}
                  {stateName(savedReconciliationState(record))}
                </summary>
                <p dir="ltr">
                  {stamp(record.business_start)} → {stamp(record.business_end)}{" "}
                  UTC
                </p>
                <p>
                  {text(
                    "核算序号 / 消费差额 / 资金差额",
                    "Journal sequence / usage difference / funding difference",
                    "تسلسل الدفتر / فرق الاستخدام / فرق التمويل",
                    "대사 순번 / 사용액 차이 / 자금 차이",
                  )}
                  : {record.money_sequence} /{" "}
                  {record.accounting_version >= 3
                    ? exact(record.difference_nano)
                    : "—"}{" "}
                  /{" "}
                  {record.accounting_version >= 3
                    ? exact(record.funding_difference_nano)
                    : "—"}
                </p>
              </details>
            ))}
            {isAdmin(identity[3]) && (
              <Button asChild>
                <Link
                  to={`/console/system/accounts?user=${owner}&detail_tab=ledger`}
                >
                  {text(
                    "查看账户资金明细",
                    "View account journal",
                    "عرض دفتر الحساب",
                    "계정 원장 보기",
                  )}
                </Link>
              </Button>
            )}
          </>
        )}
      </Modal>
    </section>
  );
}
