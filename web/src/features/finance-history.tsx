import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { formatMoney } from "../lib/money";
import { Button } from "../components/ui/button";
import { ConsoleTime } from "../components/console-time";
import "./usage-report.css";

type Balance = {
  sequence: number;
  available_nano: string;
  reserved_nano: string;
  spent_nano: string;
};
type Entry = {
  sequence: number;
  created_at: number;
  type: string;
  available_delta_nano: string;
  reserved_delta_nano: string;
  spent_delta_nano: string;
  log_id?: number;
  business_date?: string;
  business_timezone?: string;
};
type Day = {
  date: string;
  cutoff: number;
  opening: Balance | null;
  closing: Balance | null;
  available_change_nano: string;
  reserved_change_nano: string;
  spent_change_nano: string;
  entries: number;
};
type Reconciliation = {
  report_key: string;
  date: string;
  business_timezone: string;
  business_start: number;
  business_end: number;
  revision: number;
  money_sequence: number;
  state: string;
  accounting_version: number;
  log_quota_nano_sum: string;
  ledger_spent_nano: string;
  difference_nano: string;
  funding_difference_nano: string;
  unverifiable_logs: number;
  unverifiable_funding: number;
  ledger_verified: boolean;
};
type Report = {
  user_id: number;
  from: number;
  until: number;
  read_at: number;
  ledger_available: boolean;
  current_ledger_verified: boolean;
  chronology_verified: boolean;
  current_sequence: number;
  days: Day[];
  entries: Entry[];
  entries_total: number;
  entries_truncated: boolean;
  reconciliations: Reconciliation[];
};

export function FinanceHistory() {
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const identity = useSessionQueryIdentity();
  const owner = identity[1];
  const [params] = useSearchParams();
  const target = params.get("account");
  const initialUser =
    target && /^[1-9]\d*$/.test(target) && Number.isSafeInteger(Number(target))
      ? target
      : String(owner ?? "");
  const [user, setUser] = useState(initialUser);
  useEffect(() => setUser(initialUser), [initialUser]);
  const selectedDate = params.get("date") || "";
  const dateEnd = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)
    ? Date.parse(`${selectedDate}T00:00:00Z`)
    : NaN;
  const validDateEnd =
    Number.isFinite(dateEnd) &&
    dateEnd >= 0 &&
    dateEnd < Date.now() &&
    new Date(dateEnd).toISOString().slice(0, 10) === selectedDate;
  const [from, setFrom] = useState(() =>
    validDateEnd
      ? selectedDate
      : new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10),
  );
  const [until, setUntil] = useState(() =>
    new Date((validDateEnd ? dateEnd : Date.now()) + 86400000)
      .toISOString()
      .slice(0, 10),
  );
  const start = Date.parse(from + "T00:00:00Z") / 1000,
    end = Date.parse(until + "T00:00:00Z") / 1000;
  const valid =
    /^[1-9]\d*$/.test(user) &&
    Number.isSafeInteger(Number(user)) &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    end > start &&
    end - start <= 31 * 86400 &&
    end <= (Math.floor(Date.now() / 86400000) + 1) * 86400;
  const search = new URLSearchParams({
    user_id: user,
    from: String(start),
    until: String(end),
  });
  const query = useQuery({
    queryKey: ["finance-history", identity, search.toString()],
    enabled: owner !== null && valid,
    retry: false,
    queryFn: ({ signal }) =>
      apiGet<Report>(`/api/finance/history?${search}`, signal),
  });
  const data = query.isError || !valid ? undefined : query.data;
  const money = (value?: string) =>
    value == null ? "—" : formatMoney(value, "detail");
  const stamp = (value: number) => new Date(value * 1000).toISOString();
  const state = (value: string) =>
    value === "matched"
      ? text("已匹配", "Matched", "متطابق")
      : value === "difference"
        ? text("存在差异", "Difference", "اختلاف")
        : value === "incomplete"
          ? text("证据不完整", "Incomplete evidence", "أدلة غير مكتملة")
          : text("未知", "Unknown", "غير معروف");
  return (
    <section
      className="usage-report finance-history"
      id="finance-history-archive"
    >
      <h2>
        {text(
          "逐日余额与对账",
          "Daily balances and reconciliation",
          "الأرصدة اليومية والمطابقة",
        )}
      </h2>
      <p>
        {text(
          "只读纳美元账本。余额按 UTC 入账时间截取，开始包含、结束不包含；当天仅到读取时刻。业务日对账按原始准入时区独立展示，迟到结算可能产生新修订。模拟订单和旧钱包不作为此账本资金，预留与释放也不等同消费或退款。",
          "Read-only nano-USD journal. Balances use UTC posting time, start inclusive and end exclusive; today ends at the read time. Business-day reconciliation retains admission-time calendars and may receive revisions after late settlement. Simulated orders and legacy wallets are separate; holds and releases are not charges or refunds.",
          "دفتر نانو دولار للقراءة فقط. الأرصدة حسب وقت القيد UTC؛ البداية مشمولة والنهاية غير مشمولة واليوم حتى وقت القراءة. تحتفظ المطابقة بتقويم قبول الطلب وقد تتغير مراجعتها بعد تسوية متأخرة. الطلبات المحاكاة والمحافظ القديمة منفصلة؛ الحجز والتحرير ليسا رسومًا أو استردادًا.",
        )}
      </p>
      <div className="usage-report-filters">
        <label>
          {text("账号标识", "Account ID", "معرّف الحساب")}
          <input
            inputMode="numeric"
            value={user}
            onChange={(e) => setUser(e.target.value)}
          />
        </label>
        <label>
          {text("开始日期（UTC）", "Start date (UTC)", "تاريخ البداية (UTC)")}
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          {text(
            "结束日期（不含，UTC）",
            "End date (exclusive, UTC)",
            "تاريخ النهاية (غير مشمول، UTC)",
          )}
          <input
            type="date"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
          />
        </label>
        <Button
          disabled={!valid || query.isFetching}
          onClick={() => void query.refetch()}
        >
          {text("刷新", "Refresh", "تحديث")}
        </Button>
      </div>
      {!valid && (
        <p role="alert">
          {text(
            "请选择有效账号及不超过 31 天的范围，不可预测未来余额。",
            "Choose a valid account and range up to 31 days. Future balances cannot be projected.",
            "اختر حسابًا ونطاقًا صالحين حتى 31 يومًا. لا يمكن توقع الأرصدة المستقبلية.",
          )}
        </p>
      )}
      {query.isLoading && (
        <p role="status">{text("正在读取…", "Loading…", "جارٍ التحميل…")}</p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "历史读取失败，请核对账号或缩小日期范围。",
            "History unavailable. Verify the account or narrow the range.",
            "السجل غير متاح. تحقق من الحساب أو ضيّق النطاق.",
          )}
        </p>
      )}
      {data && (
        <>
          <p>
            {text(
              "读取时刻 / 当前账本序号",
              "Read time / current journal sequence",
              "وقت القراءة / تسلسل الدفتر الحالي",
            )}
            : <ConsoleTime seconds={data.read_at} /> / {data.current_sequence}
          </p>
          {(!data.ledger_available ||
            !data.current_ledger_verified ||
            !data.chronology_verified) && (
            <p role="alert">
              {text(
                "账本尚未建立或校验未通过；历史缺失保持未知，展示记录不可视为已核验余额。",
                "Journal missing or verification failed. Missing history stays unknown; displayed records are not verified balances.",
                "الدفتر مفقود أو فشل التحقق. يظل السجل المفقود مجهولًا ولا تُعد السجلات المعروضة أرصدة موثقة.",
              )}
            </p>
          )}
          {data.current_ledger_verified && data.chronology_verified && (
            <p>
              {text(
                "当前账本及钱包投影校验通过；历史余额仅表示对应入账截止，不证明该业务日已最终结清。",
                "Current journal and wallet projections verified. Historical balances represent posting cutoffs, not final business-day settlement.",
                "تم التحقق من الدفتر وإسقاطات المحفظة الحالية. الأرصدة التاريخية تمثل حد القيد ولا تثبت إقفال يوم العمل نهائيًا.",
              )}
            </p>
          )}
          <div
            className="usage-report-table"
            tabIndex={0}
            role="region"
            aria-label={text("逐日余额", "Daily balances", "الأرصدة اليومية")}
          >
            <table>
              <thead>
                <tr>
                  {[
                    text(
                      "日期 / 截止 UTC",
                      "Date / cutoff UTC",
                      "التاريخ / الحد UTC",
                    ),
                    text(
                      "期初可用",
                      "Opening available",
                      "الرصيد المتاح الافتتاحي",
                    ),
                    text(
                      "期末可用 / 预留 / 累计消费",
                      "Closing available / held / lifetime spent",
                      "الختامي المتاح / المحجوز / المصروف التراكمي",
                    ),
                    text(
                      "可用 / 预留 / 消费变动",
                      "Available / held / spent changes",
                      "تغير المتاح / المحجوز / المصروف",
                    ),
                    text("账本条目", "Journal entries", "قيود الدفتر"),
                  ].map((label) => (
                    <th key={label}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.days.map((day) => (
                  <tr key={day.date}>
                    <td>
                      {day.date}
                      <br />
                      {stamp(day.cutoff)}
                    </td>
                    <td>{money(day.opening?.available_nano)}</td>
                    <td>
                      {money(day.closing?.available_nano)} /{" "}
                      {money(day.closing?.reserved_nano)} /{" "}
                      {money(day.closing?.spent_nano)}
                    </td>
                    <td>
                      {data.ledger_available
                        ? `${money(day.available_change_nano)} / ${money(day.reserved_change_nano)} / ${money(day.spent_change_nano)}`
                        : "—"}
                    </td>
                    <td>{day.entries}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>
            {text(
              "已保存的业务日对账修订",
              "Saved business-day reconciliation revisions",
              "مراجعات المطابقة المحفوظة",
            )}
          </h3>
          <p>
            {text(
              "显示与所选 UTC 窗口相交的原始业务日；无记录不代表已匹配，读取不会触发重算。差额与核算序号属于所示修订。",
              "Shows original business days overlapping the UTC window. Missing records do not mean matched; reading never runs reconciliation. Differences and journal sequence belong to the displayed revision.",
              "يعرض أيام العمل الأصلية المتداخلة مع نطاق UTC. غياب السجلات لا يعني التطابق والقراءة لا تعيد المطابقة. الفروق والتسلسل تخص المراجعة المعروضة.",
            )}
          </p>
          {!data.reconciliations.length && (
            <p>
              {text(
                "该窗口尚无已保存的对账记录。",
                "No saved reconciliation records for this window.",
                "لا توجد سجلات مطابقة محفوظة لهذا النطاق.",
              )}
            </p>
          )}
          {data.reconciliations.map((row) => (
            <details className="quality-report-row" key={row.report_key}>
              <summary>
                {row.date} · {row.business_timezone || "—"} ·{" "}
                {state(
                  row.accounting_version >= 3 && row.ledger_verified
                    ? row.state
                    : "unknown",
                )}{" "}
                · v{row.revision}
              </summary>
              <p>
                UTC {stamp(row.business_start)} → {stamp(row.business_end)}
              </p>
              <p>
                {text(
                  "核算账本序号",
                  "Journal sequence at reconciliation",
                  "تسلسل الدفتر عند المطابقة",
                )}
                : {row.money_sequence}
              </p>
              <p>
                {text(
                  "调用扣费 / 对应账本消费 / 差额",
                  "Request charges / journal consumption / difference",
                  "رسوم الطلبات / استهلاك الدفتر / الفرق",
                )}
                :{" "}
                {money(
                  row.accounting_version >= 3
                    ? row.log_quota_nano_sum
                    : undefined,
                )}{" "}
                /{" "}
                {money(
                  row.accounting_version >= 3
                    ? row.ledger_spent_nano
                    : undefined,
                )}{" "}
                /{" "}
                {money(
                  row.accounting_version >= 3 ? row.difference_nano : undefined,
                )}
              </p>
              <p>
                {text(
                  "资金凭证差额 / 未核实调用 / 未核实资金",
                  "Funding difference / unverified requests / unverified funding",
                  "فرق التمويل / طلبات غير موثقة / تمويل غير موثق",
                )}
                :{" "}
                {money(
                  row.accounting_version >= 3
                    ? row.funding_difference_nano
                    : undefined,
                )}{" "}
                / {row.unverifiable_logs} / {row.unverifiable_funding}
              </p>
            </details>
          ))}
          <details className="quality-report-row">
            <summary>
              {text(
                "窗口内账本明细",
                "Journal entries in this window",
                "قيود الدفتر في النطاق",
              )}{" "}
              ({data.entries_total})
            </summary>
            {data.entries_truncated && (
              <p>
                {text(
                  "页面展示前 1000 条；导出含全部匹配条目，上限 100000 条。",
                  "The page shows the first 1000 entries; export includes all matches, up to 100000.",
                  "تعرض الصفحة أول 1000 قيد؛ يشمل التصدير كل النتائج حتى 100000.",
                )}
              </p>
            )}
            <Button asChild>
              <a href={`/api/finance/history?${search}&format=csv`} download>
                {text(
                  "导出相同筛选账本",
                  "Export matching journal entries",
                  "تصدير القيود المطابقة",
                )}
              </a>
            </Button>
            <div
              className="usage-report-table"
              tabIndex={0}
              role="region"
              aria-label={text("账本明细", "Journal details", "تفاصيل الدفتر")}
            >
              <table>
                <thead>
                  <tr>
                    {[
                      text(
                        "序号 / 入账时间",
                        "Sequence / posted at",
                        "التسلسل / وقت القيد",
                      ),
                      text("类型", "Type", "النوع"),
                      text(
                        "可用 / 预留 / 消费变动",
                        "Available / held / spent changes",
                        "تغير المتاح / المحجوز / المصروف",
                      ),
                      text(
                        "关联调用 / 业务日",
                        "Request log / business day",
                        "سجل الطلب / يوم العمل",
                      ),
                    ].map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((row) => (
                    <tr key={row.sequence}>
                      <td>
                        {row.sequence} /{" "}
                        <ConsoleTime seconds={row.created_at} />
                      </td>
                      <td>{row.type}</td>
                      <td>
                        {money(row.available_delta_nano)} /{" "}
                        {money(row.reserved_delta_nano)} /{" "}
                        {money(row.spent_delta_nano)}
                      </td>
                      <td>
                        {row.log_id || "—"} / {row.business_date || "—"}{" "}
                        {row.business_timezone || ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
