import { Modal } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowUpRight,
  Boxes,
  BookOpen,
  CalendarDays,
  Check,
  Copy,
  KeyRound,
  Plus,
  Server,
  ShieldCheck,
  Target,
  Terminal,
  Wallet,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { usePreferences } from "../lib/preferences";
import {
  sessionUsername,
  useSessionQueryIdentity,
  useSystemAccess,
} from "../lib/system-access";
import { apiGet } from "../lib/api/http";
import { useLogs, resolveVendor } from "../lib/api/usage";
import { VendorMark } from "../components/vendor-mark";
import { OverviewRecentCalls } from "./overview-recent-calls";
import { formatMoney, formatConsoleMoney } from "../lib/money";
import { keyQuotaSummary } from "../lib/key-quota-summary";
import type { PreviewKey } from "../lib/product-preview";
import {
  overviewQualitySummary,
  overviewTotals,
  overviewWindow,
  overviewLocalClock,
  overviewKeyTrend,
  readOverviewKeyReport,
  readOverviewQuality,
  readOverviewReport,
  type OverviewQuality,
  type OverviewReport,
} from "../lib/console-overview";
import { copyText } from "./code-example";
import "./console-overview.css";

export default function ConsoleOverview({
  keys,
  keysLoading,
  keysError,
  balance,
  balanceKnown,
  onCreate,
  onRecharge,
}: {
  keys: PreviewKey[];
  keysLoading: boolean;
  keysError: Error | null;
  balance: string;
  balanceKnown: boolean;
  onCreate: () => void;
  onRecharge: () => void;
}) {
  const language = usePreferences((state) => state.language);
  const zone = usePreferences((state) => state.displayTimeZone);
  const text = (zh: string, en: string, ar: string, ko = en) =>
    language === "zh"
      ? zh
      : language === "ar"
        ? ar
        : language === "ko"
          ? ko
          : en;
  const session = useSystemAccess((state) => state.session);
  const identity = useSessionQueryIdentity();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const [days, setDays] = useState(7);
  const [metric, setMetric] = useState<"cost" | "requests">("cost");
  const period = overviewWindow(now);
  const usage = useQuery({
    queryKey: ["overview-usage", identity, period.from, period.until],
    enabled: identity[1] !== null,
    retry: false,
    queryFn: async ({ signal }) =>
      readOverviewReport(
        await apiGet<OverviewReport>(
          `/api/user/usage-report?from=${period.from}&until=${period.until}&dimension=day`,
          signal,
        ),
        period.from,
        period.until,
      ),
  });
  const useQuality = (count: number) => {
    const from = period.today - (count - 1) * 86400;
    return useQuery({
      queryKey: ["overview-quality", identity, from, period.until],
      enabled: identity[1] !== null,
      retry: false,
      queryFn: async ({ signal }) =>
        readOverviewQuality(
          await apiGet<OverviewQuality>(
            `/api/user/quality-report?from=${from}&until=${period.until}`,
            signal,
          ),
          from,
          period.until,
        ),
    });
  };
  const qualityWeek = useQuality(7);
  const qualityMonth = useQuality(30);
  const modelFrom = period.today - (days - 1) * 86400;
  const modelCosts = useQuery({
    queryKey: ["overview-model-cost", identity, modelFrom, period.until],
    enabled: identity[1] !== null,
    retry: false,
    queryFn: async ({ signal }) =>
      readOverviewReport(
        await apiGet<OverviewReport>(
          `/api/user/usage-report?from=${modelFrom}&until=${period.until}&dimension=model`,
          signal,
        ),
        modelFrom,
        period.until,
        "model",
      ),
  });
  const keyUsage = useQuery({
    queryKey: ["overview-key-trend", identity, modelFrom, period.until],
    enabled: identity[1] !== null,
    retry: false,
    queryFn: async ({ signal }) =>
      readOverviewKeyReport(
        await apiGet<OverviewReport>(
          `/api/user/usage-report?from=${modelFrom}&until=${period.until}&dimension=day_token`,
          signal,
        ),
        modelFrom,
        period.until,
      ),
  });
  const keyTrend =
    keyUsage.data && !keyUsage.isError
      ? overviewKeyTrend(keyUsage.data, metric)
      : null;
  const seriesColors = [
    "#4c54d9",
    "#f0608c",
    "#16aa87",
    "#e9a01c",
    "#286edc",
    "#8791a3",
  ];
  const keyLabel = (id: string) =>
    id === "other" || id === "0"
      ? text("其他密钥", "Other keys", "مفاتيح أخرى", "기타 키")
      : (keys.find((key) => key.id === id)?.name ??
        text(`密钥 #${id}`, `Key #${id}`, `المفتاح #${id}`, `키 #${id}`));
  const models =
    modelCosts.data && !modelCosts.isError
      ? [...modelCosts.data.rows].sort((a, b) =>
          BigInt(a.amount_nano) > BigInt(b.amount_nano)
            ? -1
            : BigInt(a.amount_nano) < BigInt(b.amount_nano)
              ? 1
              : a.value.localeCompare(b.value),
        )
      : [];
  const modelTotal = models.reduce(
    (sum, row) => sum + BigInt(row.amount_nano),
    0n,
  );
  const logs = useLogs(1, 7, "mine");
  const totals =
    usage.data && !usage.isError
      ? overviewTotals(usage.data.rows, now, days)
      : null;
  const week =
    qualityWeek.data && !qualityWeek.isError
      ? overviewQualitySummary(qualityWeek.data.rows)
      : null;
  const month =
    qualityMonth.data && !qualityMonth.isError
      ? overviewQualitySummary(qualityMonth.data.rows)
      : null;
  const { date, hour } = overviewLocalClock(now, zone);
  const greeting =
    hour < 6
      ? text("夜深了", "Good night", "مساء الخير", "늦은 밤입니다")
      : hour < 12
        ? text("早上好", "Good morning", "صباح الخير", "좋은 아침입니다")
        : hour < 18
          ? text("下午好", "Good afternoon", "طاب نهارك", "좋은 오후입니다")
          : text("晚上好", "Good evening", "مساء الخير", "좋은 저녁입니다");
  const username = sessionUsername(session);
  const endpoint = `${globalThis.location.origin}/v1`;
  const [quick, setQuick] = useState(false);
  const sample = `curl "${endpoint}/models" -H "Authorization: Bearer $VEYRA_API_KEY"`;
  const [copied, setCopied] = useState(false);
  const expired = (key: PreviewKey) =>
    Boolean(key.validUntil && Date.parse(key.validUntil) <= now);
  const availableKeyCount = keys.filter(
    (key) =>
      key.active &&
      !expired(key) &&
      !keyQuotaSummary(key, new Date(now).toISOString()).exhausted,
  ).length;
  const attention = keys.filter(
    (key) =>
      expired(key) ||
      (key.active &&
        (keyQuotaSummary(key, new Date(now).toISOString()).nearLimit ||
          keyQuotaSummary(key, new Date(now).toISOString()).exhausted)),
  );
  const unavailable = text(
    "读取失败",
    "Unavailable",
    "غير متاح",
    "불러오기 실패",
  );
  const loading = text("加载中…", "Loading…", "جارٍ التحميل…", "불러오는 중…");
  const noSamples = text(
    "暂无有效样本",
    "No eligible samples",
    "لا توجد عينات مؤهلة",
    "유효한 표본 없음",
  );
  const value = (known: ReactNode, pending: boolean) =>
    pending ? loading : (known ?? "—");
  const previousWeek = totals ? BigInt(totals.previousWeekNano) : 0n;
  const miniTrend =
    usage.data && !usage.isError
      ? Array.from({ length: 7 }, (_, index) => {
          const day = new Date((period.today - (6 - index) * 86400) * 1000)
            .toISOString()
            .slice(0, 10);
          const row = usage.data.rows.find((item) => item.value === day);
          return {
            cost: row ? Number(BigInt(row.amount_nano)) / 1e9 : 0,
            requests: row?.requests ?? 0,
          };
        })
      : undefined;
  const runway =
    balanceKnown && previousWeek > 0n
      ? ((BigInt(balance) * 7n) / previousWeek).toString()
      : null;

  return (
    <div
      className="console-overview xy-overview"
      data-testid="console-overview"
    >
      <div className="overview-heading">
        <div>
          <div className="overview-eyebrow">
            <i />
            {text(
              "工作台概览",
              "Workspace overview",
              "نظرة عامة على مساحة العمل",
              "워크스페이스 개요",
            )}
          </div>
          <h1>
            {greeting}
            {username ? text("，", ", ", "، ", ", ") + username : ""}
          </h1>
          <p>
            <CalendarDays size={14} />
            {date} ·{" "}
            {text(
              "统计时区 UTC",
              "Reporting timezone UTC",
              "المنطقة الزمنية للإحصاء UTC",
              "통계 시간대 UTC",
            )}
          </p>
        </div>
        <div className="overview-actions">
          <Link className="xy-secondary" to="/console/playground">
            <Terminal size={16} />
            {text("调试台", "Playground", "ساحة التجربة", "플레이그라운드")}
          </Link>
          <button className="xy-primary" onClick={onCreate}>
            <Plus size={16} />
            {text("创建密钥", "Create key", "إنشاء مفتاح", "키 만들기")}
          </button>
        </div>
      </div>
      <div className="overview-connection">
        <span>
          <Terminal size={16} />
          {text("你的应用", "Your app", "تطبيقك", "내 앱")}
        </span>
        <i />
        <span>
          <Server size={16} />
          {text(
            "MyAPIs 网关",
            "MyAPIs gateway",
            "بوابة MyAPIs",
            "MyAPIs 통합 게이트웨이",
          )}
        </span>
        <i />
        <span>
          <Boxes size={16} />
          {text(
            "模型提供商",
            "Multiple models",
            "خدمات نماذج متعددة",
            "멀티 모델 서비스",
          )}
        </span>
        <div className="overview-endpoint">
          <code dir="ltr" title={endpoint}>
            {endpoint}
          </code>
          <button
            className="overview-icon-button"
            aria-label={text(
              "复制基础地址",
              "Copy base URL",
              "نسخ العنوان الأساسي",
              "기본 주소 복사",
            )}
            onClick={async () =>
              setCopied(
                await copyText(
                  endpoint,
                  text(
                    "基础地址已复制",
                    "Base URL copied",
                    "تم نسخ العنوان",
                    "기본 주소 복사됨",
                  ),
                  text("复制失败", "Copy failed", "فشل النسخ", "복사 실패"),
                ),
              )
            }
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
          <button
            className="overview-icon-button"
            onClick={() => setQuick(true)}
          >
            {text("快速接入", "Quickstart", "البدء السريع", "빠른 시작")}
            <ArrowUpRight size={14} />
          </button>
          <Modal
            open={quick}
            onOpenChange={setQuick}
            title={text("快速接入", "Quickstart", "البدء السريع", "빠른 시작")}
            description={text(
              "在终端中设置环境变量 VEYRA_API_KEY，再查询可用模型。",
              "Set VEYRA_API_KEY in your shell, then list available models.",
              "اضبط VEYRA_API_KEY ثم اعرض النماذج المتاحة.",
              "환경 변수 VEYRA_API_KEY를 설정하고 모델을 조회하세요.",
            )}
            footer={
              <>
                <Button asChild>
                  <Link to="/docs">
                    {text("开发文档", "Documentation", "الوثائق", "개발 문서")}
                  </Link>
                </Button>
                <Button variant="primary" asChild>
                  <Link to="/console/connect">
                    {text(
                      "完整接入配置",
                      "Full setup",
                      "الإعداد الكامل",
                      "전체 설정",
                    )}
                  </Link>
                </Button>
              </>
            }
          >
            {[endpoint, sample].map((value, i) => (
              <div className="quick-snippet" key={i}>
                <strong>
                  {i
                    ? "cURL"
                    : text(
                        "基础地址",
                        "Base URL",
                        "العنوان الأساسي",
                        "기본 주소",
                      )}
                </strong>
                <Button
                  size="small"
                  onClick={() =>
                    void copyText(
                      value,
                      text("已复制", "Copied", "تم النسخ", "복사됨"),
                      text("复制失败", "Copy failed", "فشل النسخ", "복사 실패"),
                    )
                  }
                >
                  <Copy size={14} />
                  {text("复制", "Copy", "نسخ", "복사")}
                </Button>
                <code dir="ltr">{value}</code>
              </div>
            ))}
          </Modal>
        </div>
      </div>
      <div className="console-overview-metrics">
        <section className="overview-wallet" data-overview-metric="balance">
          <div className="overview-wallet-label">
            {text(
              "可用余额",
              "Available balance",
              "الرصيد المتاح",
              "사용 가능 잔액",
            )}
            <span>
              {!balanceKnown
                ? text("待确认", "Unconfirmed", "غير مؤكد", "미확인")
                : BigInt(balance) <= 0n
                  ? text("已用尽", "Depleted", "مستنفد", "소진됨")
                  : BigInt(balance) < 5000000000n
                    ? text("余额较低", "Low balance", "رصيد منخفض", "잔액 부족")
                    : text("正常", "Normal", "طبيعي", "정상")}
            </span>
          </div>
          <strong
            title={balanceKnown ? formatMoney(balance, "detail") : undefined}
          >
            {balanceKnown ? formatConsoleMoney(balance) : "—"}
          </strong>
          <p>
            {!totals || !balanceKnown
              ? text(
                  "数据确认后估算可用天数",
                  "Runway requires confirmed usage and balance",
                  "يتطلب التقدير بيانات مؤكدة",
                  "사용량과 잔액 확인 후 이용 가능 기간 추정",
                )
              : runway !== null
                ? text(
                    `按此前 7 个完整自然日日均消耗计，约可用 ${runway} 天`,
                    `About ${runway} days at the prior 7 complete days' average`,
                    `يكفي لحوالي ${runway} يومًا بمتوسط الأيام السبعة السابقة`,
                    `지난 7일의 일평균 사용량 기준 약 ${runway}일 사용 가능`,
                  )
                : text(
                    "此前 7 个完整自然日没有消耗，暂不估算可用天数",
                    "No spend in the prior 7 complete days; no runway estimate",
                    "لا إنفاق خلال الأيام السبعة السابقة؛ لا تقدير للمدة",
                    "이전 7일간 사용 금액이 없어 기간을 추정하지 않습니다",
                  )}
          </p>
          <div>
            <button onClick={onRecharge}>
              <Wallet size={16} />
              {text("充值", "Top up", "شحن", "충전")}
            </button>
            <Link to="/console/billing">
              <Activity size={16} />
              {text("流水", "Ledger", "السجل المالي", "거래 내역")}
            </Link>
          </div>
        </section>
        <MetricCard
          spark={miniTrend?.map((row) => row.cost)}
          name="month"
          icon={<Activity size={17} />}
          label={text(
            "本月消耗",
            "Month to date spend",
            "إنفاق الشهر",
            "이번 달 사용 금액",
          )}
          value={value(
            totals ? formatConsoleMoney(totals.monthNano) : null,
            usage.isPending,
          )}
          note={text(
            "自然月累计",
            "Calendar month total",
            "مجموع الشهر التقويمي",
            "해당 월 누적",
          )}
        />
        <MetricCard
          spark={miniTrend?.map((row) => row.requests)}
          name="today"
          icon={<Boxes size={17} />}
          label={text("今日调用", "Calls today", "مكالمات اليوم", "오늘 호출")}
          value={value(totals?.todayCalls.toLocaleString(), usage.isPending)}
          note={
            <>
              {text("费用", "Cost", "التكلفة", "비용")}{" "}
              {totals ? formatMoney(totals.todayNano, "total") : "—"}
            </>
          }
        />
        <MetricCard
          progress={week?.rate}
          name="success"
          icon={<Target size={17} />}
          label={text(
            "近 7 天最终成功率",
            "7-day final success rate",
            "نسبة النجاح النهائية خلال 7 أيام",
            "최근 7일 최종 성공률",
          )}
          value={value(
            week
              ? week.rate === null
                ? noSamples
                : `${week.rate.toFixed(2)}%`
              : null,
            qualityWeek.isPending,
          )}
          empty={week?.rate === null}
          note={
            <Link to="/console/quality">
              {qualityWeek.isError
                ? unavailable
                : text(
                    "查看有效质量样本 →",
                    "View eligible quality samples →",
                    "عرض عينات الجودة المؤهلة ←",
                    "유효한 품질 표본 보기 →",
                  )}
            </Link>
          }
        />
      </div>
      {!keysLoading &&
        !keysError &&
        !keys.length &&
        balanceKnown &&
        BigInt(balance) === 0n && (
          <div className="overview-onboarding">
            {text(
              "创建密钥并补充余额，开始第一次模型调用。",
              "Create a key and add funds for your first model request.",
              "أنشئ مفتاحًا وأضف رصيدًا لطلبك الأول.",
              "키를 만들고 잔액을 충전하여 첫 모델 호출을 시작하세요.",
            )}
            <button onClick={onCreate}>
              {text("创建密钥", "Create key", "إنشاء مفتاح", "키 만들기")}
            </button>
          </div>
        )}
      <div className="overview-dashboard-grid">
        <section className="overview-card overview-trend">
          <div className="overview-card-heading">
            <div>
              <h2>
                {metric === "cost"
                  ? text(
                      "消耗趋势",
                      "Spend trend",
                      "اتجاه الإنفاق",
                      "사용 금액 추이",
                    )
                  : text(
                      "调用趋势",
                      "Call trend",
                      "اتجاه المكالمات",
                      "호출 추이",
                    )}
              </h2>
              <p>
                {text(
                  `近 ${days} 天`,
                  `Last ${days} days`,
                  `آخر ${days} يومًا`,
                  `최근 ${days}일`,
                )}{" "}
                {totals
                  ? metric === "cost"
                    ? formatMoney(totals.chartNano, "total")
                    : totals.chartCalls.toLocaleString()
                  : "—"}{" "}
                ·{" "}
                {text(
                  "按密钥统计 · UTC",
                  "By key · UTC",
                  "حسب المفتاح · UTC",
                  "키별 통계 · UTC",
                )}
              </p>
            </div>
            <div className="overview-chart-actions">
              <div
                className="overview-segments"
                role="group"
                aria-label={text(
                  "统计周期",
                  "Time period",
                  "الفترة الزمنية",
                  "통계 기간",
                )}
              >
                {[7, 30].map((day) => (
                  <button
                    key={day}
                    aria-pressed={days === day}
                    onClick={() => setDays(day)}
                  >
                    {text(
                      `${day} 天`,
                      `${day} days`,
                      `${day} يومًا`,
                      `${day}일`,
                    )}
                  </button>
                ))}
              </div>
              <div
                className="overview-segments"
                role="group"
                aria-label={text("统计指标", "Metric", "المؤشر", "통계 지표")}
              >
                {(["cost", "requests"] as const).map((item) => (
                  <button
                    key={item}
                    aria-pressed={metric === item}
                    onClick={() => setMetric(item)}
                  >
                    {item === "cost"
                      ? text("费用", "Cost", "التكلفة", "비용")
                      : text("调用", "Calls", "المكالمات", "호출")}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="overview-chart-legend">
            {keyTrend?.series.map((id, index) => (
              <span key={id}>
                <i style={{ background: seriesColors[index] }} />
                {keyLabel(id)}
              </span>
            ))}
          </div>
          <div className="overview-chart" dir="ltr">
            {keyTrend ? (
              <>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={keyTrend.points}
                    margin={{ top: 16, right: 8, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid
                      vertical={false}
                      stroke="var(--border-strong)"
                      strokeDasharray="2 4"
                    />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(date: string) =>
                        date.slice(5).replace("-", "/")
                      }
                      axisLine={false}
                      tickLine={false}
                      fontSize={11}
                      minTickGap={24}
                      tick={{ fill: "var(--muted)" }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      fontSize={11}
                      width={52}
                      allowDecimals={metric === "cost"}
                      tick={{ fill: "var(--muted)" }}
                      tickFormatter={(value: number) =>
                        metric === "cost"
                          ? `$${value.toFixed(2)}`
                          : value.toLocaleString()
                      }
                    />
                    <Tooltip
                      contentStyle={{
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: 10,
                        color: "var(--text)",
                      }}
                      formatter={(_value: number, name: string, item) => {
                        const index = Number(name.replace("series", ""));
                        const exact = String(item.payload["exact" + index]);
                        return [
                          metric === "cost"
                            ? formatMoney(exact, "detail")
                            : exact,
                          keyLabel(keyTrend.series[index]),
                        ];
                      }}
                    />
                    {keyTrend.series.map((id, index) => (
                      <Bar
                        key={id}
                        dataKey={"series" + index}
                        stackId="keys"
                        fill={seriesColors[index]}
                        maxBarSize={36}
                        isAnimationActive={false}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
                {totals && !totals.chartCalls && (
                  <span className="overview-chart-empty">
                    {text(
                      "所选范围内暂无数据",
                      "No data in this period",
                      "لا توجد بيانات في هذه الفترة",
                      "선택한 기간에 데이터가 없습니다",
                    )}
                  </span>
                )}
              </>
            ) : (
              <div
                className="overview-empty"
                role={keyUsage.isError ? "alert" : "status"}
              >
                {keyUsage.isError ? unavailable : loading}
                {keyUsage.isError && (
                  <button
                    onClick={() =>
                      void Promise.all([keyUsage.refetch(), usage.refetch()])
                    }
                  >
                    {text("重试", "Retry", "إعادة المحاولة", "재시도")}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
        <aside className="overview-side">
          <section className="overview-card overview-attention">
            <div className="overview-card-heading">
              <div>
                <h2>
                  {text(
                    "需要关注",
                    "Needs attention",
                    "يحتاج إلى متابعة",
                    "주의 필요",
                  )}
                </h2>
                <p>
                  {text(
                    "额度 ≥ 90%、已用尽或已过期的密钥",
                    "Keys above 90% quota, exhausted or expired",
                    "مفاتيح تجاوزت 90% أو نفدت أو انتهت",
                    "할당량 90% 이상, 소진 또는 만료된 키",
                  )}
                </p>
              </div>
              <span className="overview-count">
                {keysError || keysLoading ? "—" : attention.length}
              </span>
            </div>
            <div className="overview-attention-items">
              {keysError || keysLoading ? (
                <p className="overview-empty">
                  {keysError ? unavailable : loading}
                </p>
              ) : !attention.length ? (
                <p className="overview-empty">
                  <ShieldCheck size={24} />
                  {text(
                    "所有密钥状态正常",
                    "All keys are healthy",
                    "كل المفاتيح سليمة",
                    "모든 키가 정상입니다",
                  )}
                </p>
              ) : (
                attention.map((key) => {
                  const quota = keyQuotaSummary(
                    key,
                    new Date(now).toISOString(),
                  );
                  return (
                    <Link key={key.id} to="/console/keys">
                      <div>
                        <KeyRound size={14} />
                        <strong>{key.name}</strong>
                        <span>
                          {expired(key)
                            ? text("已过期", "Expired", "منتهي", "만료됨")
                            : quota.exhausted
                              ? text("已用尽", "Exhausted", "مستنفد", "소진됨")
                              : `${Math.round(quota.percentage ?? 0)}%`}
                        </span>
                      </div>
                      {quota.limitNano !== null && (
                        <>
                          <progress
                            aria-label={key.name}
                            max={100}
                            value={quota.percentage ?? 0}
                          />
                          <small>
                            {formatMoney(quota.usedNano)} /{" "}
                            {formatMoney(quota.limitNano)}
                          </small>
                        </>
                      )}
                    </Link>
                  );
                })
              )}
            </div>
          </section>
          <section className="overview-card overview-quality">
            <div className="overview-card-heading">
              <h2>
                <ShieldCheck size={17} />
                {text(
                  "服务质量",
                  "Service quality",
                  "جودة الخدمة",
                  "서비스 품질",
                )}
              </h2>
              <Link to="/console/quality">
                {text("查看 →", "View →", "عرض ←", "보기 →")}
              </Link>
            </div>
            <strong>
              {qualityMonth.isPending
                ? loading
                : qualityMonth.isError
                  ? "—"
                  : month?.units
                    ? `${month.passed} / ${month.units}`
                    : text(
                        "暂无可判定单元",
                        "No assessable units",
                        "لا توجد وحدات قابلة للتقييم",
                        "평가 가능한 단위 없음",
                      )}
            </strong>
            <p>
              {text(
                "单元达标 · 近 30 天",
                "Units meeting target · last 30 days",
                "وحدات تحقق الهدف · آخر 30 يومًا",
                "목표 충족 단위 · 최근 30일",
              )}
            </p>
            {qualityMonth.isError && (
              <button onClick={() => void qualityMonth.refetch()}>
                {text(
                  "重新读取质量",
                  "Retry quality",
                  "إعادة تحميل الجودة",
                  "품질 다시 불러오기",
                )}
              </button>
            )}
          </section>
        </aside>
        <section className="overview-card overview-recent">
          <div className="overview-card-heading">
            <h2>
              {text(
                "最近调用",
                "Recent calls",
                "المكالمات الأخيرة",
                "최근 호출",
              )}
            </h2>
            <Link to="/console/usage/logs">
              {text(
                "全部明细 →",
                "All call details →",
                "كل التفاصيل ←",
                "전체 내역 →",
              )}
            </Link>
          </div>
          <div
            className="overview-table-scroll"
            tabIndex={0}
            role="region"
            aria-label={text(
              "最近调用表格",
              "Recent calls table",
              "جدول المكالمات الأخيرة",
              "최근 호출 표",
            )}
          >
            <OverviewRecentCalls
              rows={logs.isError ? [] : (logs.data?.items ?? [])}
              text={text}
            />
          </div>
          {(logs.isPending || logs.isError || !logs.data?.items.length) && (
            <p className="overview-empty">
              {logs.isPending
                ? loading
                : logs.isError
                  ? unavailable
                  : text(
                      "暂无调用记录",
                      "No calls yet",
                      "لا توجد مكالمات بعد",
                      "호출 내역 없음",
                    )}
            </p>
          )}
        </section>
        <section className="overview-card overview-model-cost">
          <div className="overview-card-heading">
            <div>
              <h2>
                {text(
                  "模型费用分布",
                  "Costs by model",
                  "التكاليف حسب النموذج",
                  "모델별 비용",
                )}
              </h2>
              <p>
                {text(
                  `近 ${days} 天 · 按实际模型统计`,
                  `Last ${days} days · Actual model`,
                  `آخر ${days} يومًا · النموذج الفعلي`,
                  `최근 ${days}일 · 실제 모델 기준`,
                )}
              </p>
            </div>
          </div>
          {modelCosts.isPending || modelCosts.isError || !models.length ? (
            <p className="overview-empty">
              {modelCosts.isPending
                ? loading
                : modelCosts.isError
                  ? unavailable
                  : text(
                      "暂无数据",
                      "No data",
                      "لا توجد بيانات",
                      "데이터 없음",
                    )}
            </p>
          ) : (
            models.slice(0, 6).map((row) => (
              <div className="overview-model-cost-row" key={row.value}>
                <div>
                  <span className="overview-model-cost-name">
                    <VendorMark vendor={resolveVendor(row.value)} />
                    {row.value ||
                      text(
                        "未知模型",
                        "Unknown model",
                        "نموذج غير معروف",
                        "알 수 없는 모델",
                      )}
                  </span>
                  <strong>{formatMoney(row.amount_nano, "total")}</strong>
                </div>
                <progress
                  aria-label={
                    row.value ||
                    text(
                      "未知模型",
                      "Unknown model",
                      "نموذج غير معروف",
                      "알 수 없는 모델",
                    )
                  }
                  max={100}
                  value={
                    modelTotal > 0n
                      ? Number(
                          (BigInt(row.amount_nano) * 10000n) / modelTotal,
                        ) / 100
                      : 0
                  }
                />
              </div>
            ))
          )}
        </section>
        <div className="overview-shortcut-grid">
          <Link
            className="overview-shortcut-card overview-card"
            to="/console/keys"
          >
            <span className="overview-shortcut-icon">
              <KeyRound size={17} />
            </span>
            <span>
              <strong>
                {text(
                  "可用密钥",
                  "Available keys",
                  "المفاتيح المتاحة",
                  "사용 가능한 키",
                )}
              </strong>
              <small>
                {keysError
                  ? unavailable
                  : keysLoading
                    ? loading
                    : text(
                        `${availableKeyCount} / ${keys.length} 把可用`,
                        `${availableKeyCount} / ${keys.length} available`,
                        `${availableKeyCount} / ${keys.length} متاحة`,
                        `${availableKeyCount} / ${keys.length}개 사용 가능`,
                      )}
              </small>
            </span>
            <ArrowUpRight size={15} className="directional" />
          </Link>
          <Link
            className="overview-shortcut-card overview-card"
            to="/console/usage"
          >
            <span className="overview-shortcut-icon">
              <Activity size={17} />
            </span>
            <span>
              <strong>
                {text(
                  "用量报表",
                  "Usage report",
                  "تقرير الاستخدام",
                  "사용량 보고서",
                )}
              </strong>
              <small>
                {text(
                  "按密钥、模型、分组分析",
                  "Analyze by key, model and group",
                  "تحليل حسب المفتاح والنموذج والمجموعة",
                  "키, 모델, 그룹별 분석",
                )}
              </small>
            </span>
            <ArrowUpRight size={15} className="directional" />
          </Link>
          <Link className="overview-shortcut-card overview-card" to="/docs">
            <span className="overview-shortcut-icon">
              <BookOpen size={17} />
            </span>
            <span>
              <strong>
                {text(
                  "开发文档",
                  "Developer docs",
                  "وثائق المطور",
                  "개발자 문서",
                )}
              </strong>
              <small>
                {text(
                  "协议接入与编程工具配置",
                  "Protocols and tool configuration",
                  "البروتوكولات وإعداد أدوات البرمجة",
                  "프로토콜 연결 및 개발 도구 설정",
                )}
              </small>
            </span>
            <ArrowUpRight size={15} className="directional" />
          </Link>
          <button
            className="overview-shortcut-card overview-card overview-shortcut-copy"
            onClick={async () =>
              setCopied(
                await copyText(
                  endpoint,
                  text(
                    "基础地址已复制",
                    "Base URL copied",
                    "تم نسخ العنوان",
                    "기본 주소 복사됨",
                  ),
                  text("复制失败", "Copy failed", "فشل النسخ", "복사 실패"),
                ),
              )
            }
          >
            <span className="overview-shortcut-icon">
              <Boxes size={17} />
            </span>
            <span>
              <strong>
                {text(
                  "Base URL（基础地址）",
                  "Base URL",
                  "العنوان الأساسي",
                  "기본 주소",
                )}
              </strong>
              <code dir="ltr" title={endpoint}>
                {endpoint}
              </code>
            </span>
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
}

function MetricCard({
  name,
  icon,
  label,
  value,
  note,
  empty,
  spark,
  progress,
}: {
  name: string;
  icon: ReactNode;
  label: string;
  value: ReactNode;
  note: ReactNode;
  empty?: boolean;
  spark?: number[];
  progress?: number | null;
}) {
  const max = spark ? Math.max(...spark, 0) : 0;
  const points = spark
    ?.map(
      (value, index) =>
        `${(index * 100) / Math.max(spark.length - 1, 1)},${max > 0 ? 30 - (value / max) * 27 : 30}`,
    )
    .join(" ");
  return (
    <section
      className={`overview-metric overview-card is-${name}`}
      data-overview-metric={name}
    >
      <div className="overview-metric-label">
        <span>{icon}</span>
        {label}
      </div>
      <strong className={empty ? "overview-metric-empty" : undefined}>
        {value}
      </strong>
      <p>{note}</p>
      {name !== "success" && (
        <svg
          className="overview-mini-trend"
          viewBox="0 0 100 32"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {points && (
            <>
              <polygon
                points={`0,32 ${points} 100,32`}
                fill="currentColor"
                opacity=".09"
              />
              <polyline
                points={points}
                fill="none"
                stroke="currentColor"
                strokeWidth=".65"
              />
            </>
          )}
        </svg>
      )}
      {name === "success" && progress !== undefined && progress !== null && (
        <meter
          className="overview-success-meter"
          min={0}
          max={100}
          value={progress}
          aria-label={label}
        >
          {progress}%
        </meter>
      )}
    </section>
  );
}
