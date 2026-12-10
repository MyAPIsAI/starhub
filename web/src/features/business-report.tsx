import { ConsoleTime } from "../components/console-time";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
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
import { formatMoney } from "../lib/money";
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
  "#ef6c35",
  "#17aa7f",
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
  const pending = query.isPending && valid;
  const unavailable = pending
    ? text("加载中…", "Loading…", "جارٍ التحميل…", "불러오는 중…")
    : "—";
  const number = (v: number | undefined) =>
    v === undefined ? unavailable : v.toLocaleString(i18n.language);
  const money = (v: string) =>
    BigInt(v) > 0n && BigInt(v) < 5000000n ? "<$0.01" : formatMoney(v);
  const unknown = text("未知", "Unknown", "غير معروف", "알 수 없음");
  const other = (n: number) =>
    text(`其他 ${n} 项`, `${n} others`, `${n} أخرى`, `기타 ${n}개`);
  const name = (value: string, dimension?: string) => {
    if (!value) return unknown;
    const labels: Record<string, string> =
      dimension === "call_types"
        ? {
            chat: text("文本对话", "Chat", "محادثة", "텍스트 대화"),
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
    const max = rows.reduce(
      (v, r) => (BigInt(r.amount_nano) > v ? BigInt(r.amount_nano) : v),
      0n,
    );
    return (
      <article
        className="operations-card operations-breakdown"
        data-breakdown={key}
      >
        <h2>{title}</h2>
        {rows.length ? (
          <ul>
            {rows.map((row, index) => (
              <li key={index}>
                <div>
                  <span dir="auto">
                    {row.other ? other(row.other) : name(row.value, key)}
                  </span>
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
                <span className="operations-bar" aria-hidden="true">
                  <i
                    style={{ width: `${businessShare(row.amount_nano, max)}%` }}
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
    <article className="operations-card operations-ranking">
      <h2>{title}</h2>
      <p>
        {accounts
          ? text("前 20", "Top 20", "أفضل 20", "상위 20개")
          : text("前 10", "Top 10", "أفضل 10", "상위 10개")}
      </p>
      {rows.length ? (
        <ol>
          {rows.map((row, i) => (
            <li key={row.value}>
              <span>{i + 1}</span>
              {accounts ? (
                <Link to={`/console/system/accounts?user=${row.value}`}>
                  {name(data!.rankings[i].username)} (#{row.value})
                </Link>
              ) : (
                <span dir="auto">{name(row.value)}</span>
              )}
              <strong dir="ltr" title={formatMoney(row.amount_nano, "detail")}>
                {money(row.amount_nano)}
              </strong>
            </li>
          ))}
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
      label: text("充值账号", "Top-up accounts", "حسابات الشحن", "충전 계정"),
      value: number(data?.recharging_accounts),
      note: text(
        "所选周期内通过兑换码或管理员加款实际入账的去重账号数。",
        "Distinct accounts with posted redemption or administrator credits in the selected window.",
        "عدد الحسابات الفريدة ذات أرصدة الاسترداد أو إضافات المسؤول المقيدة خلال الفترة المحددة.",
        "선택한 기간에 코드 교환 또는 관리자 충전으로 입금된 중복 제외 계정 수입니다.",
      ),
    },
  ];
  return (
    <section className="operations-dashboard">
      <div className="operations-context">
        <span>
          {text(
            "经营 · 平台统计",
            "Business · Platform analytics",
            "الأعمال · إحصاءات المنصة",
            "운영 · 플랫폼 통계",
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
            : text("管理员", "Administrator", "المسؤول", "관리자")}
        </span>
      </div>
      <p className="operations-scope">
        {text(
          "全平台经营概览 · 按 UTC 完成时间统计",
          "Platform overview · UTC completion time",
          "نظرة عامة للمنصة · حسب وقت الاكتمال UTC",
          "전체 플랫폼 개요 · UTC 완료 시간 기준",
        )}
      </p>
      <header className="operations-heading">
        <div>
          <h1>
            {text("运营看板", "Analytics", "لوحة العمليات", "운영 대시보드")}
          </h1>
          <p>
            {text(
              "所有账号的实际调用与扣费概览。",
              "Recorded requests and collected charges across all accounts.",
              "الطلبات المسجلة والرسوم المحصلة لجميع الحسابات.",
              "모든 계정의 실제 호출 및 청구 개요입니다.",
            )}
          </p>
        </div>
        <div className="operations-tools">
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
            <RefreshCw size={14} />
            <span>
              {text(
                "每 5 分钟更新",
                "Updates every 5 min",
                "تحديث كل 5 دقائق",
                "5분마다 업데이트",
              )}
              {query.dataUpdatedAt > 0 && (
                <>
                  {" "}
                  ·{" "}
                  <ConsoleTime value={query.dataUpdatedAt} precision="minute" />
                </>
              )}
            </span>
          </Button>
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
                  ? text("今天", "Today", "اليوم", "오늘")
                  : text(
                      `近 ${days} 天`,
                      `${days} days`,
                      `${days} أيام`,
                      `최근 ${days}일`,
                    )}
              </button>
            ))}
          </div>
        </div>
      </header>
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
            <strong className="mono" dir="ltr" title={card.note}>
              {card.value}
            </strong>
          </article>
        ))}
      </div>
      <article className="operations-card operations-trend">
        <h2>
          {text(
            "消耗趋势",
            "Consumption trend",
            "اتجاه الاستهلاك",
            "사용 추이",
          )}
        </h2>
        <p>
          {text(
            "按服务分组堆叠 · USD",
            "Stacked by service group · USD",
            "حسب مجموعة الخدمة · USD",
            "서비스 그룹별 누적 · USD",
          )}
        </p>
        <div className="operations-legend">
          {timeline?.series.map((row, i) => (
            <span key={i}>
              <i style={{ background: colors[i] }} />
              {row.other ? other(row.other) : name(row.value)}
            </span>
          ))}
        </div>
        <div className="operations-chart" dir="ltr">
          {timeline && BigInt(data!.collected_nano) > 0n ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={timeline.points}
                margin={{ top: 10, right: 8, left: 6, bottom: 0 }}
              >
                <CartesianGrid
                  vertical={false}
                  stroke="var(--border)"
                  strokeDasharray="2 3"
                />
                <XAxis
                  dataKey="day"
                  tickFormatter={(v) => v.slice(5).replace("-", "/")}
                  tickLine={false}
                  axisLine={{ stroke: "var(--border)" }}
                  tick={{ fill: "var(--muted)", fontSize: 11 }}
                  minTickGap={20}
                />
                <YAxis
                  width={70}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "var(--muted)", fontSize: 11 }}
                  tickFormatter={(v) =>
                    new Intl.NumberFormat("en", {
                      style: "currency",
                      currency: "USD",
                      notation: "compact",
                      maximumFractionDigits: 2,
                    }).format(v)
                  }
                />
                <Tooltip
                  content={({ active, payload, label }) =>
                    active && payload?.length ? (
                      <div className="operations-tooltip">
                        <strong>{label} UTC</strong>
                        {timeline.series.map((s, i) => (
                          <p key={i}>
                            {s.other ? other(s.other) : name(s.value)}:{" "}
                            <b>
                              {formatMoney(
                                payload[0].payload.exact[i],
                                "detail",
                              )}
                            </b>
                          </p>
                        ))}
                      </div>
                    ) : null
                  }
                />
                {timeline.series.map((_, i) => (
                  <Bar
                    key={i}
                    dataKey={`series${i}`}
                    stackId="charges"
                    fill={colors[i]}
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
                "查看图表精确数据",
                "View exact chart data",
                "عرض بيانات الرسم الدقيقة",
                "정확한 차트 데이터 보기",
              )}
            </summary>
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
                    {timeline.series.map((s, i) => (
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
                      {p.exact.map((v, i) => (
                        <td key={i}>{formatMoney(v, "detail")}</td>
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
          data?.rankings.map((r) => ({
            value: String(r.user_id),
            amount_nano: r.amount_nano,
          })) ?? [],
          true,
        )}
        {ranking(
          text(
            "消耗排名 · 模型",
            "Consumption ranking · Models",
            "ترتيب الاستهلاك · النماذج",
            "사용 순위 · 모델",
          ),
          data?.usage.models
            .filter((row) => BigInt(row.amount_nano) > 0n)
            .slice(0, 10) ?? [],
        )}
      </div>
    </section>
  );
}
