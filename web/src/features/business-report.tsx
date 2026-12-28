import { VendorMark } from "../components/vendor-mark";
import { resolveVendor } from "../lib/api/usage";
import { BusinessThroughput } from "./business-throughput";
import { systemItems, navigationText } from "../lib/workspace-navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiGet } from "../lib/api/http";
import { isAdmin, useSessionQueryIdentity } from "../lib/system-access";
import { formatMoney, formatConsoleMoney } from "../lib/money";
import {
  businessBreakdown,
  businessShare,
  businessTimeline,
  readBusinessReport,
  type BusinessAmount,
  type BusinessReportData,
} from "../lib/business-report";
import { validUsageWindow } from "../lib/usage-report";
import { Button } from "../components/ui/button";
import "./business-report.css";

const colors = [
  "#5149e8",
  "#17aa7f",
  "#ef6c35",
  "#e9a000",
  "#4686d9",
  "#718096",
];
const date = (time: number) => new Date(time).toISOString().slice(0, 10);
function windowFor(days: number) {
  const today = Math.floor(Date.now() / 86400000) * 86400000;
  return {
    from: date(today - (days - 1) * 86400000),
    until: date(today + 86400000),
  };
}

export function BusinessReport() {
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
  const [range, setRange] = useState(() => windowFor(7));
  const [preset, setPreset] = useState(7);
  const start = Date.parse(range.from + "T00:00:00Z") / 1000;
  const end = Date.parse(range.until + "T00:00:00Z") / 1000;
  const valid = validUsageWindow(start, end);
  const query = useQuery({
    queryKey: ["business-report", identity, start, end],
    enabled: identity[1] !== null && isAdmin(identity[3]) && valid,
    retry: false,
    refetchInterval: 300000,
    queryFn: async ({ signal }) =>
      readBusinessReport(
        await apiGet<BusinessReportData>(
          `/api/business-report?from=${start}&until=${end}`,
          signal,
        ),
        start,
        end,
      ),
  });
  const data = query.isError || !valid ? undefined : query.data;
  const timeline = data ? businessTimeline(data) : null;
  const reportedDays = new Set(data?.usage.trend.map((row) => row.day));
  const chartPoints = timeline?.points.filter((point) =>
    reportedDays.has(point.day),
  );
  const groupColors = new Map<string | undefined, string>();
  const usedColors = new Set<string>();
  const colorKey = (row: { value: string; other?: number }) =>
    row.other ? undefined : row.value;
  for (const row of timeline?.series ?? []) {
    const color =
      !row.other && row.value === "max"
        ? colors[1]
        : !row.other &&
            ["default", "standard", "pro", "标准分组"].includes(row.value)
          ? colors[0]
          : undefined;
    if (color && !usedColors.has(color)) {
      groupColors.set(colorKey(row), color);
      usedColors.add(color);
    }
  }
  for (const row of [...(timeline?.series ?? [])].sort((a, b) =>
    a.value.localeCompare(b.value),
  )) {
    if (!groupColors.has(colorKey(row))) {
      const color =
        colors.find((candidate) => !usedColors.has(candidate)) ?? colors[0];
      groupColors.set(colorKey(row), color);
      usedColors.add(color);
    }
  }
  const chartSeries =
    timeline?.series
      .map((row, index) => ({
        ...row,
        index,
        color: groupColors.get(colorKey(row)) ?? colors[0],
      }))
      .sort((a, b) => colors.indexOf(a.color) - colors.indexOf(b.color)) ?? [];
  const pending = query.isPending && valid;
  const unavailable = pending
    ? text("加载中…", "Loading…", "جارٍ التحميل…", "불러오는 중…")
    : "—";
  const number = (v: number | undefined) =>
    v === undefined ? unavailable : v.toLocaleString(i18n.language);
  const money = (v: string) => formatConsoleMoney(v);
  const unknown = text("未知", "Unknown", "غير معروف", "알 수 없음");
  const other = (n: number) =>
    text(`其他 ${n} 项`, `${n} others`, `${n} أخرى`, `기타 ${n}개`);
  const name = (value: string, dimension?: string) => {
    if (!value) return unknown;
    const labels: Record<string, string> =
      dimension === "call_types"
        ? {
            chat: text("对话", "Chat", "محادثة", "텍스트 대화"),
            embedding: text("向量", "Embedding", "تضمين", "임베딩"),
            image: text("图片", "Image", "صورة", "이미지"),
            audio: text("音频", "Audio", "صوت", "오디오"),
            video: text("视频", "Video", "فيديو", "비디오"),
          }
        : {};
    return Object.prototype.hasOwnProperty.call(labels, value)
      ? labels[value]
      : value;
  };
  const empty = data
    ? text(
        "所选范围内没有实际扣费",
        "No collected charges in this window",
        "لا توجد رسوم محصلة في هذه الفترة",
        "이 기간에 청구된 요금이 없습니다",
      )
    : unavailable;
  const breakdown = (
    key: "groups" | "vendors" | "call_types",
    title: string,
  ) => {
    const rows = businessBreakdown(data?.usage[key] ?? []);
    return (
      <article
        className="operations-card operations-breakdown"
        data-breakdown={key}
      >
        <header className="operations-card-heading">
          <h2>{title}</h2>
          {key === "groups" && (
            <Link to="/console/system/groups">
              {text(
                "管理分组",
                "Manage groups",
                "إدارة المجموعات",
                "그룹 관리",
              )}
            </Link>
          )}
        </header>
        {rows.length ? (
          <ul>
            {rows.map((row, index) => (
              <li key={index}>
                <div className="operations-breakdown-line">
                  <span dir="auto">
                    {row.other ? other(row.other) : name(row.value, key)}
                  </span>
                  <div className="operations-amount">
                    <strong
                      dir="ltr"
                      title={formatMoney(row.amount_nano, "detail")}
                    >
                      {money(row.amount_nano)}
                    </strong>
                    <small dir="ltr">
                      {businessShare(
                        row.amount_nano,
                        data!.collected_nano,
                      ).toFixed(1)}
                      %
                    </small>
                  </div>
                </div>
                <span className="operations-bar" aria-hidden="true">
                  <i
                    style={{
                      width: `${businessShare(row.amount_nano, data!.collected_nano)}%`,
                      background:
                        key === "groups"
                          ? groupColors.get(colorKey(row))
                          : colors[index % colors.length],
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="operations-empty">{empty}</p>
        )}
      </article>
    );
  };
  const ranking = (title: string, rows: BusinessAmount[], accounts = false) => (
    <article
      className="operations-card operations-ranking"
      data-ranking={accounts ? "accounts" : "models"}
    >
      <header className="operations-card-heading">
        <h2>
          {title}
          {text(
            accounts ? "（前 20）" : "（前 10）",
            accounts ? " (top 20)" : " (top 10)",
            accounts ? " (أفضل 20)" : " (أفضل 10)",
            accounts ? " (상위 20)" : " (상위 10)",
          )}
        </h2>
      </header>
      {rows.length ? (
        <ol>
          {rows.map((row, i) => {
            const account = accounts
              ? data?.rankings.find(
                  (item) => String(item.user_id) === row.value,
                )
              : undefined;
            const share = businessShare(row.amount_nano, data!.collected_nano);
            return (
              <li key={row.value}>
                <span className="operations-rank-number">{i + 1}</span>
                <div className="operations-rank-body">
                  <div className="operations-rank-line">
                    <div className="operations-rank-identity">
                      {accounts ? (
                        <div className="operations-account-label">
                          <Link
                            to={`/console/system/accounts?user=${row.value}`}
                            dir="auto"
                          >
                            {name(account?.username ?? "")}
                          </Link>
                          <small dir="ltr" title={row.value}>
                            #{row.value}
                          </small>
                        </div>
                      ) : (
                        <>
                          <VendorMark vendor={resolveVendor(row.value)} />
                          <span dir="auto">{name(row.value)}</span>
                        </>
                      )}
                    </div>
                    <div className="operations-amount">
                      <strong
                        dir="ltr"
                        title={formatMoney(row.amount_nano, "detail")}
                      >
                        {money(row.amount_nano)}
                      </strong>
                      <small dir="ltr">{share.toFixed(1)}%</small>
                    </div>
                  </div>
                  <span className="operations-bar" aria-hidden="true">
                    <i style={{ width: share + "%" }} />
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="operations-empty">{empty}</p>
      )}
    </article>
  );
  const cards = [
    {
      key: "recharge",
      label: text("充值金额", "Top-up amount", "مبلغ الشحن", "충전 금액"),
      value:
        data?.recharge_nano !== undefined
          ? money(data.recharge_nano)
          : unavailable,
      note:
        data?.recharge_nano !== undefined
          ? `${formatMoney(data.recharge_nano, "detail")} · ${text(
              "按 UTC 入账时间统计兑换码和管理员加款，不含模拟支付、期初余额及赠送。",
              "Posted redemption and administrator credits by UTC posting time; excludes simulated payments, opening balances and gifts.",
              "أرصدة الاسترداد وإضافات المسؤول حسب وقت القيد UTC؛ دون الدفع التجريبي والأرصدة الافتتاحية والهدايا.",
              "UTC 입금 시간 기준 코드 교환 및 관리자 충전액이며 모의 결제, 기초 잔액 및 증정액은 제외합니다.",
            )}`
          : undefined,
    },
    {
      key: "spend",
      label: text(
        "消耗金额",
        "Collected charges",
        "الرسوم المحصلة",
        "사용 금액",
      ),
      value: data ? money(data.collected_nano) : unavailable,
      note: data ? formatMoney(data.collected_nano, "detail") : undefined,
    },
    {
      key: "requests",
      label: text("调用次数", "Requests", "الطلبات", "호출 수"),
      value: number(data?.usage.requests),
    },
    {
      key: "success",
      label: text(
        "客户最终成功率",
        "Final success rate",
        "معدل النجاح النهائي",
        "최종 성공률",
      ),
      value: data
        ? data.usage.requests
          ? `${((data.usage.success / data.usage.requests) * 100).toFixed(2)}%`
          : "—"
        : unavailable,
    },
    {
      key: "active",
      label: text(
        "活跃账号",
        "Active accounts",
        "الحسابات النشطة",
        "활성 계정",
      ),
      value: number(data?.active_accounts),
    },
    {
      key: "new",
      label: text(
        "新注册账号",
        "New accounts",
        "الحسابات الجديدة",
        "신규 계정",
      ),
      value: number(data?.new_accounts),
    },
    {
      key: "paying",
      label: text(
        "付费账号",
        "Paying accounts",
        "الحسابات الدافعة",
        "결제 계정",
      ),
      value: data?.verified_payments_available
        ? number(data.verified_paying_accounts ?? undefined)
        : unavailable,
      note: text(
        "仅统计已核实的真实支付账号；未接入或不可用时显示未知。",
        "Verified real-payment accounts only; unavailable data remains unknown.",
        "الحسابات ذات المدفوعات الحقيقية المؤكدة فقط؛ تظل البيانات غير المتاحة مجهولة.",
        "검증된 실제 결제 계정만 집계하며 사용할 수 없는 데이터는 알 수 없음으로 표시합니다.",
      ),
    },
  ];
  return (
    <section className="operations-dashboard">
      <header className="operations-heading">
        <div>
          <h1>
            {text(
              "运营概览",
              "Operations overview",
              "نظرة العمليات",
              "운영 개요",
            )}
          </h1>
        </div>
        <div className="operations-tools">
          <div
            className="operations-period"
            role="group"
            aria-label={text(
              "统计周期",
              "Reporting period",
              "فترة التقرير",
              "통계 기간",
            )}
          >
            {[1, 7, 30].map((days) => (
              <button
                key={days}
                aria-pressed={preset === days}
                onClick={() => {
                  setPreset(days);
                  setRange(windowFor(days));
                }}
              >
                {days === 1
                  ? text("今日", "Today", "اليوم", "오늘")
                  : `${days}D`}
              </button>
            ))}
          </div>
          <Button
            variant="ghost"
            size="small"
            disabled={!valid || query.isFetching}
            onClick={() => void query.refetch()}
            aria-label={text(
              "刷新经营统计",
              "Refresh analytics",
              "تحديث الإحصاءات",
              "운영 통계 새로고침",
            )}
          >
            <span>{text("刷新", "Refresh", "تحديث", "새로고침")}</span>
          </Button>
        </div>
      </header>
      <BusinessThroughput from={start} until={end} />
      {!valid && (
        <p role="alert">
          {text(
            "请选择不超过 31 天的有效日期范围。",
            "Choose a valid range of at most 31 days.",
            "اختر نطاقًا صالحًا لا يتجاوز 31 يومًا.",
            "31일 이내의 유효한 기간을 선택하세요.",
          )}
        </p>
      )}
      {query.isError && (
        <div role="alert" className="operations-error">
          {text(
            "经营统计加载失败，请刷新重试。",
            "Analytics unavailable. Refresh to retry.",
            "تعذر تحميل الإحصاءات. أعد التحديث للمحاولة.",
            "통계를 불러올 수 없습니다. 새로고침해 주세요.",
          )}
        </div>
      )}
      <div className="operations-kpis">
        {cards.map((card) => (
          <article
            className="operations-card"
            key={card.key}
            data-kpi={card.key}
          >
            <h2>{card.label}</h2>
            <strong dir="ltr" title={card.note}>
              {card.value}
            </strong>
          </article>
        ))}
      </div>
      <section
        className="operations-card operations-outcomes"
        aria-labelledby="operations-outcome-title"
      >
        <h2 id="operations-outcome-title">
          {text(
            "终态统计口径",
            "Request outcome definitions",
            "تعريف نتائج الطلبات",
            "요청 결과 기준",
          )}
        </h2>
        <dl>
          {[
            [
              text(
                "独立执行终态",
                "Execution outcome",
                "نتيجة التنفيذ",
                "실행 결과",
              ),
              unavailable,
            ],
            [
              text(
                "记录成功 / 请求数",
                "Recorded successes / requests",
                "النجاحات المسجلة / الطلبات",
                "기록된 성공 / 요청",
              ),
              data
                ? `${number(data.usage.success)} / ${number(data.usage.requests)}`
                : unavailable,
            ],
            [
              text(
                "独立交付终态",
                "Delivery outcome",
                "نتيجة التسليم",
                "전달 결과",
              ),
              unavailable,
            ],
            [
              text(
                "独立结算终态",
                "Settlement outcome",
                "نتيجة التسوية",
                "정산 결과",
              ),
              unavailable,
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
        <p>
          {text(
            "成功数来自当前筛选范围的请求日志。执行、交付和结算需要各自的终态记录。",
            "Success counts use request logs within the selected range. Execution, delivery and settlement require separate terminal records.",
            "يستخدم عدد النجاحات سجلات الطلبات في الفترة المحددة. يتطلب التنفيذ والتسليم والتسوية سجلات نهائية منفصلة.",
            "성공 수는 선택한 기간의 요청 로그를 사용합니다. 실행, 전달 및 정산에는 별도의 종료 기록이 필요합니다.",
          )}
        </p>
      </section>
      <article
        className="operations-card operations-trend"
        data-empty={Boolean(data && !data.usage.groups.length)}
      >
        <header className="operations-trend-heading">
          <h2>
            {text(
              "消耗趋势",
              "Consumption trend",
              "اتجاه الاستهلاك",
              "사용 추이",
            )}
          </h2>
          <p className="sr-only">
            {text(
              "按服务分组堆叠 · USD",
              "Stacked by service group · USD",
              "حسب مجموعة الخدمة · USD",
              "서비스 그룹별 누적 · USD",
            )}
          </p>
          <div className="operations-legend">
            {chartSeries.map((row, i) => (
              <span key={i}>
                <i style={{ background: row.color }} />
                {row.other ? other(row.other) : name(row.value)}
              </span>
            ))}
          </div>
        </header>
        <div className="operations-chart" dir="ltr">
          {timeline && BigInt(data!.collected_nano) > 0n ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartPoints}
                margin={{ top: 10, right: 8, left: 6, bottom: 0 }}
              >
                <CartesianGrid
                  vertical={false}
                  stroke="var(--border)"
                  strokeDasharray="2 3"
                />
                <XAxis
                  dataKey="day"
                  tickFormatter={(v) => v.slice(5)}
                  tickLine={false}
                  axisLine={{ stroke: "var(--border)" }}
                  tick={{ fill: "var(--muted)", fontSize: 11 }}
                  minTickGap={20}
                />
                <YAxis
                  width={52}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "var(--muted)", fontSize: 11 }}
                  tickFormatter={(v) =>
                    new Intl.NumberFormat("en", {
                      style: "currency",
                      currency: "USD",
                      notation: "compact",
                      maximumSignificantDigits: 2,
                    }).format(v)
                  }
                />
                <Tooltip
                  content={({ active, payload, label }) =>
                    active && payload?.length ? (
                      <div className="operations-tooltip">
                        <strong>{label} UTC</strong>
                        {chartSeries.map((s, i) => (
                          <p key={i}>
                            {s.other ? other(s.other) : name(s.value)}:{" "}
                            <b>
                              {formatMoney(
                                payload[0].payload.exact[s.index],
                                "detail",
                              )}
                            </b>
                          </p>
                        ))}
                      </div>
                    ) : null
                  }
                />
                {chartSeries.map((series) => (
                  <Bar
                    key={series.index}
                    dataKey={`series${series.index}`}
                    stackId="charges"
                    fill={series.color}
                    radius={[2, 2, 0, 0]}
                    maxBarSize={36}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="operations-empty">{empty}</div>
          )}
        </div>
        {timeline && (
          <details className="operations-chart-data">
            <summary>
              {text(
                "统计口径与精确数据",
                "Scope and exact data",
                "النطاق والبيانات الدقيقة",
                "통계 기준 및 정확한 데이터",
              )}
            </summary>
            <div className="operations-report-notes">
              <p>
                {text(
                  "统计日期按 UTC；图表仅展示接口有记录的日期，完整日历数据见下表。金额保留原始精度。",
                  "Reporting dates use UTC. The chart shows recorded dates; the complete calendar is below. Amounts retain their original precision.",
                  "تواريخ التقرير بتوقيت UTC. يعرض الرسم التواريخ المسجلة والجدول التقويم الكامل مع الدقة الأصلية للمبالغ.",
                  "통계 날짜는 UTC이며 차트는 기록된 날짜를, 표는 전체 일정을 표시합니다. 금액의 원래 정밀도를 유지합니다.",
                )}
              </p>
              <p>
                {text(
                  "充值账号",
                  "Top-up accounts",
                  "حسابات الشحن",
                  "충전 계정",
                )}
                : {number(data?.recharging_accounts)} ·{" "}
                {text(
                  "按兑换码和管理员加款实际入账去重，不含模拟支付；与已核实付费账号分开统计。",
                  "Distinct posted redemption and administrator credits, excluding simulated payments; separate from verified paying accounts.",
                  "حسابات أرصدة الاسترداد وإضافات المسؤول المقيدة دون الدفع التجريبي؛ منفصلة عن الدفعات المؤكدة.",
                  "코드 교환 및 관리자 실제 충전 계정 수이며 모의 결제와 검증된 결제 계정 집계를 구분합니다.",
                )}
              </p>
            </div>
            <div
              className="operations-data-scroll"
              tabIndex={0}
              role="region"
              aria-label={text(
                "消耗趋势精确数据",
                "Exact trend data",
                "بيانات الاتجاه الدقيقة",
                "정확한 추이 데이터",
              )}
            >
              <table>
                <thead>
                  <tr>
                    <th>UTC</th>
                    {chartSeries.map((s, i) => (
                      <th key={i}>
                        {s.other ? other(s.other) : name(s.value)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {timeline.points.map((p) => (
                    <tr key={p.day}>
                      <th>{p.day}</th>
                      {chartSeries.map((series) => (
                        <td key={series.index}>
                          {formatMoney(p.exact[series.index], "detail")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </article>
      <div className="operations-breakdowns">
        {breakdown(
          "groups",
          text(
            "按服务分组",
            "By service group",
            "حسب مجموعة الخدمة",
            "서비스 그룹별",
          ),
        )}
        {breakdown(
          "vendors",
          text("按厂商", "By vendor", "حسب المورد", "공급업체별"),
        )}
        {breakdown(
          "call_types",
          text("按调用类型", "By call type", "حسب نوع الطلب", "호출 유형별"),
        )}
      </div>
      <div className="operations-rankings">
        {ranking(
          text(
            "消耗排名 · 账号",
            "Consumption ranking · Accounts",
            "ترتيب الاستهلاك · الحسابات",
            "사용 순위 · 계정",
          ),
          businessBreakdown(
            data?.rankings.map((r) => ({
              value: String(r.user_id),
              amount_nano: r.amount_nano,
            })) ?? [],
            20,
          ).filter((row) => !row.other),
          true,
        )}
        {ranking(
          text(
            "消耗排名 · 模型",
            "Consumption ranking · Models",
            "ترتيب الاستهلاك · النماذج",
            "사용 순위 · 모델",
          ),
          businessBreakdown(
            data?.usage.models.filter((row) => BigInt(row.amount_nano) > 0n) ??
              [],
            10,
          ).filter((row) => !row.other),
        )}
      </div>
      <nav
        className="operations-quick-links"
        aria-label={text(
          "管理快捷入口",
          "Administration shortcuts",
          "اختصارات الإدارة",
          "관리 바로가기",
        )}
      >
        {["requests", "channels", "models", "groups", "accounts"]
          .flatMap((id) => systemItems.filter((item) => item.id === id))
          .map((item) => (
            <Link key={item.id} to={item.to}>
              {navigationText(
                item.label,
                i18n.language as "zh" | "en" | "ar" | "ko",
              )}
            </Link>
          ))}
      </nav>
    </section>
  );
}
