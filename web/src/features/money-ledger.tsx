import { useEffect, useState } from "react";
import { useSystemAccess } from "../lib/system-access";
import { useMoneyLedger, useMoneyLedgerExport } from "../lib/api/money-wallet";
import { formatMoney } from "../lib/money";
import { Button } from "../components/ui/button";
import "../components/money-ledger.css";
import { Link, useSearchParams } from "react-router-dom";
import { callReference } from "../lib/call-reference";
import { ChevronLeft, ChevronRight } from "lucide-react";

type Text = (zh: string, en: string, ar: string) => string;
export default function MoneyLedger({
  text,
  compact = false,
}: {
  text: Text;
  compact?: boolean;
}) {
  const [params] = useSearchParams();
  const rawLog = Number(params.get("log"));
  const logID = Number.isSafeInteger(rawLog) && rawLog > 0 ? rawLog : undefined;
  const owner = params.has("owner") ? Number(params.get("owner")) : undefined;
  const account = useSystemAccess((s) => s.session.accountId);
  const foreign = owner !== undefined && owner !== account;
  const [page, setPage] = useState(1),
    query = useMoneyLedger(page, logID, owner),
    exportLedger = useMoneyLedgerExport();
  useEffect(() => {
    setPage(1);
  }, [owner, logID]);
  const data = query.error ? undefined : query.data;
  const rangeStart = data?.items.length
    ? (data.page - 1) * data.page_size + 1
    : 0;
  const rangeEnd = data?.items.length
    ? (data.page - 1) * data.page_size + data.items.length
    : 0;
  const labels: Record<string, string> = {
    opening: text("期初余额", "Opening balance", "الرصيد الافتتاحي"),
    reservation: text("调用预扣", "Request reservation", "حجز الطلب"),
    release: text("预扣退回", "Reservation released", "تحرير الحجز"),
    consumption: text("调用结算", "Usage settlement", "تسوية الاستخدام"),
    admin_credit: text("后台入账", "Administrator credit", "إضافة المسؤول"),
    admin_debit: text("后台扣减", "Administrator debit", "خصم المسؤول"),
    redemption: text("兑换码入账", "Redemption credit", "رصيد الاسترداد"),
    affiliate_rebate: text("返佣入账", "Referral credit", "رصيد الإحالة"),
    legacy_adjustment: text("余额调整", "Balance adjustment", "تعديل الرصيد"),
  };
  return (
    <section
      className={`money-ledger${compact ? " is-compact" : ""}`}
      aria-labelledby="money-ledger-title"
      data-money-ledger
    >
      <header>
        <div>
          <h2 id="money-ledger-title">
            {text("API 余额账本", "API balance ledger", "دفتر رصيد الواجهة")}
          </h2>
          <p>
            {text(
              "可用余额、预扣占用与已结算消费分别记录，金额精确到纳美元。",
              "Available funds, pending reservations and settled spending are recorded separately, to nine decimal places.",
              "تُسجّل الأموال المتاحة والحجوزات المعلقة والإنفاق المسوّى بشكل منفصل بدقة تسع منازل عشرية.",
            )}
          </p>
        </div>
        <div className="money-ledger-actions">
          <Button
            size="small"
            disabled={exportLedger.isPending || foreign}
            title={
              foreign
                ? text(
                    "仅支持导出当前登录账号",
                    "Export supports the signed-in account only",
                    "التصدير متاح للحساب الحالي فقط",
                  )
                : undefined
            }
            onClick={() => exportLedger.mutate()}
          >
            {text(
              "导出近 31 天账本",
              "Export last 31 days",
              "تصدير آخر 31 يومًا",
            )}
          </Button>
          <Button
            size="small"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {text("刷新账本", "Refresh ledger", "تحديث الدفتر")}
          </Button>
        </div>
      </header>
      {owner !== undefined && (
        <p>
          {text("账本所属账号", "Ledger owner", "مالك الدفتر")}: #{owner}
        </p>
      )}
      {logID && (
        <p>
          {text("调用编号", "Call ID", "معرّف الاستدعاء")}：
          {callReference(logID)} ·{" "}
          <Link
            to={
              owner !== undefined
                ? `/console/billing?owner=${owner}`
                : "/console/billing"
            }
          >
            {text("查看全部流水", "View all entries", "عرض كل القيود")}
          </Link>
        </p>
      )}
      {exportLedger.isError && (
        <p role="alert">
          {text(
            "导出未确认，请重试。",
            "Export was not confirmed. Retry.",
            "لم يتم تأكيد التصدير. أعد المحاولة.",
          )}
        </p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "账本暂不可用，请刷新重试。",
            "The ledger is unavailable. Refresh to retry.",
            "الدفتر غير متاح. حدّث لإعادة المحاولة.",
          )}
        </p>
      )}
      {!data && !query.isError && (
        <p aria-live="polite">{text("加载中…", "Loading…", "جارٍ التحميل…")}</p>
      )}
      {compact && data && (
        <div
          className="money-ledger-table"
          tabIndex={0}
          role="region"
          aria-label={text("账本流水", "Ledger entries", "قيود الدفتر")}
        >
          <table>
            <thead>
              <tr>
                {[
                  text("说明", "Description", "الوصف"),
                  text("时间（UTC）", "Time (UTC)", "الوقت (UTC)"),
                  text("可用变动", "Available change", "تغير المتاح"),
                  text("可用余额", "Available balance", "الرصيد المتاح"),
                  text("记账依据", "Posting details", "تفاصيل القيد"),
                ].map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id} data-money-entry={row.sequence}>
                  <td>
                    <strong>{labels[row.type] ?? row.type}</strong>
                    {row.log_id && (
                      <Link
                        to={`${foreign ? "/console/requests?" : "/console/usage/logs?scope=mine&"}range=all&query=${callReference(row.log_id)}&trace=${callReference(row.log_id)}`}
                      >
                        {callReference(row.log_id)}
                      </Link>
                    )}
                  </td>
                  <td>
                    <time
                      dir="ltr"
                      dateTime={new Date(row.created_at * 1000).toISOString()}
                    >
                      {new Date(row.created_at * 1000)
                        .toISOString()
                        .replace("T", " ")
                        .replace(".000Z", "")}
                    </time>
                  </td>
                  <td>
                    <bdi dir="ltr">
                      {formatMoney(row.available_delta_nano, "detail")}
                    </bdi>
                  </td>
                  <td>
                    <bdi dir="ltr">
                      {formatMoney(row.available_after_nano, "detail")}
                    </bdi>
                  </td>
                  <td>
                    <details>
                      <summary>
                        {text("查看详情", "Details", "التفاصيل")}
                      </summary>
                      <p>{row.reason}</p>
                      <dl>
                        {[
                          [
                            text(
                              "账本流水号",
                              "Ledger entry ID",
                              "معرّف قيد الدفتر",
                            ),
                            row.operation_id,
                          ],
                          [
                            text(
                              "预扣变动",
                              "Reservation change",
                              "تغير الحجز",
                            ),
                            formatMoney(row.reserved_delta_nano, "detail"),
                          ],
                          [
                            text(
                              "结算消费",
                              "Settled spending",
                              "الإنفاق المسوّى",
                            ),
                            formatMoney(row.spent_delta_nano, "detail"),
                          ],
                          [
                            text(
                              "预扣余额",
                              "Reserved balance",
                              "الرصيد المحجوز",
                            ),
                            formatMoney(row.reserved_after_nano, "detail"),
                          ],
                          [
                            text("资金来源", "Funding source", "مصدر التمويل"),
                            row.funding_source,
                          ],
                          ...(row.reservation_id
                            ? [
                                [
                                  text(
                                    "预扣编号",
                                    "Reservation ID",
                                    "معرّف الحجز",
                                  ),
                                  row.reservation_id,
                                ],
                              ]
                            : []),
                        ].map(([label, value]) => (
                          <div key={label}>
                            <dt>{label}</dt>
                            <dd>
                              <bdi>{value}</bdi>
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.items.length && (
            <div className="bc-empty">
              {text("还没有流水", "No ledger entries yet", "لا توجد قيود بعد")}
            </div>
          )}
        </div>
      )}
      {!compact &&
        data?.items.map((row) => (
          <article key={row.id} data-money-entry={row.sequence}>
            <div className="money-entry-heading">
              <strong>{labels[row.type] ?? row.type}</strong>
              {row.log_id && (
                <Link
                  to={`/console/requests?range=all&query=${callReference(row.log_id)}&trace=${callReference(row.log_id)}`}
                >
                  {text("调用编号", "Call ID", "معرّف الاستدعاء")}：
                  {callReference(row.log_id)}
                </Link>
              )}
              <time
                dir="ltr"
                dateTime={new Date(row.created_at * 1000).toISOString()}
              >
                {new Date(row.created_at * 1000)
                  .toISOString()
                  .replace("T", " ")
                  .replace(".000Z", " UTC")}
              </time>
            </div>
            <dl>
              {[
                [
                  text("可用变动", "Available change", "تغير المتاح"),
                  row.available_delta_nano,
                ],
                [
                  text("预扣变动", "Reservation change", "تغير الحجز"),
                  row.reserved_delta_nano,
                ],
                [
                  text("结算消费", "Settled spending", "الإنفاق المسوّى"),
                  row.spent_delta_nano,
                ],
                [
                  text("可用余额", "Available balance", "الرصيد المتاح"),
                  row.available_after_nano,
                ],
                [
                  text("预扣余额", "Reserved balance", "الرصيد المحجوز"),
                  row.reserved_after_nano,
                ],
              ].map(([label, amount]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <bdi dir="ltr">{formatMoney(amount, "detail")}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
            <details>
              <summary>
                {text("记账依据", "Posting details", "تفاصيل القيد")}
              </summary>
              <p>{row.reason}</p>
              <dl>
                <div>
                  <dt>
                    {text("账本流水号", "Ledger entry ID", "معرّف قيد الدفتر")}
                  </dt>
                  <dd>
                    <bdi>{row.operation_id}</bdi>
                  </dd>
                </div>
                {row.log_id && (
                  <div>
                    <dt>{text("调用编号", "Call ID", "معرّف الاستدعاء")}</dt>
                    <dd>{callReference(row.log_id)}</dd>
                  </div>
                )}
                {row.reservation_id && (
                  <div>
                    <dt>{text("预扣编号", "Reservation ID", "معرّف الحجز")}</dt>
                    <dd>
                      <bdi>{row.reservation_id}</bdi>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>{text("资金来源", "Funding source", "مصدر التمويل")}</dt>
                  <dd>{row.funding_source}</dd>
                </div>
              </dl>
            </details>
          </article>
        ))}
      {data && (
        <footer className={compact ? "money-ledger-pagination" : undefined}>
          {compact && (
            <span className="money-ledger-range">
              {text("第 ", "", "")}
              <bdi dir="ltr">
                {rangeStart}–{rangeEnd}
              </bdi>
              {text(" 条，共 ", " of ", " من ")}
              <bdi>{data.total}</bdi>
              {text(" 条", "", "")}
            </span>
          )}
          <Button
            size={compact ? "icon" : "small"}
            variant={compact ? "ghost" : undefined}
            aria-label={
              compact
                ? text("上一页", "Previous page", "الصفحة السابقة")
                : undefined
            }
            disabled={page === 1 || query.isFetching}
            onClick={() => setPage((p) => p - 1)}
          >
            {compact ? (
              <ChevronLeft size={16} aria-hidden="true" />
            ) : (
              text("上一页", "Previous", "السابق")
            )}
          </Button>
          <span dir="ltr">
            {page} / {Math.max(1, Math.ceil(data.total / data.page_size))}
          </span>
          <Button
            size={compact ? "icon" : "small"}
            variant={compact ? "ghost" : undefined}
            aria-label={
              compact
                ? text("下一页", "Next page", "الصفحة التالية")
                : undefined
            }
            disabled={page * data.page_size >= data.total || query.isFetching}
            onClick={() => setPage((p) => p + 1)}
          >
            {compact ? (
              <ChevronRight size={16} aria-hidden="true" />
            ) : (
              text("下一页", "Next", "التالي")
            )}
          </Button>
        </footer>
      )}
    </section>
  );
}
