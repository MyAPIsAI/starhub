import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { usePreferences } from "../lib/preferences";
import { navigationText } from "../lib/workspace-navigation";
import { useConsoleTime } from "../components/console-time";

export function BusinessThroughput({
  from,
  until,
}: {
  from: number;
  until: number;
}) {
  const identity = useSessionQueryIdentity();
  const time = useConsoleTime();
  const language = usePreferences((s) => s.language);
  const text = (zh: string, en: string, ar: string, ko: string) =>
    navigationText([zh, en, ar, ko], language);
  const query = useQuery({
    queryKey: ["business-throughput", identity, from, until],
    enabled: identity[1] !== null && [10, 100].includes(identity[3]),
    refetchInterval: 10_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await apiGet<{
        realtime_rpm: number;
        realtime_tpm: number;
        peak_rpm: number;
        peak_tpm: number;
        peak_rpm_at: number | null;
        peak_tpm_at: number | null;
        window_seconds: number;
      }>(`/api/business-throughput?from=${from}&until=${until}`, signal);
      if (
        !result ||
        result.window_seconds !== 60 ||
        ![
          result.realtime_rpm,
          result.realtime_tpm,
          result.peak_rpm,
          result.peak_tpm,
        ].every((value) => Number.isSafeInteger(value) && value >= 0)
      )
        throw Error("Invalid throughput data");
      return result;
    },
  });
  const data = query.isError ? undefined : query.data;
  const unknown = query.isPending
    ? text("加载中…", "Loading…", "جارٍ التحميل…", "불러오는 중…")
    : "—";
  return (
    <div className="operations-throughput" data-throughput>
      {(["rpm", "tpm"] as const).map((metric) => (
        <section className="operations-card" key={metric}>
          <header>
            <h2>
              {metric === "rpm"
                ? text(
                    "实时 RPM（每分钟请求数）",
                    "Realtime RPM",
                    "طلبات في الدقيقة",
                    "실시간 RPM",
                  )
                : text(
                    "实时 TPM（每分钟词元数）",
                    "Realtime TPM",
                    "رموز في الدقيقة",
                    "실시간 TPM",
                  )}
            </h2>
            <span>
              {text(
                "完成日志 · 近 1 分钟",
                "Completed · last minute",
                "مكتملة · آخر دقيقة",
                "완료 · 최근 1분",
              )}
            </span>
          </header>
          <p className="operations-throughput-value">
            <strong>
              {data
                ? data[`realtime_${metric}`].toLocaleString(language)
                : unknown}
            </strong>{" "}
            <span>
              {metric === "rpm"
                ? text("/ 分钟", "/ min", "/ دقيقة", "/ 분")
                : text(
                    "词元 / 分钟",
                    "tokens / min",
                    "رمز / دقيقة",
                    "토큰 / 분",
                  )}
            </span>
          </p>
          <p>
            {text("时段峰值", "Period peak", "ذروة الفترة", "기간 최대")}:{" "}
            <bdi
              dir="ltr"
              title={
                data
                  ? data[`peak_${metric}`].toLocaleString(language)
                  : undefined
              }
            >
              {data
                ? new Intl.NumberFormat(language, {
                    notation: "compact",
                    maximumFractionDigits: 1,
                  }).format(data[`peak_${metric}`])
                : "—"}
            </bdi>{" "}
            {metric === "rpm"
              ? text("/ 分钟", "/ min", "/ دقيقة", "/ 분")
              : text(
                  "词元 / 分钟",
                  "tokens / min",
                  "رمز / دقيقة",
                  "토큰 / 분",
                )}{" "}
            {data?.[`peak_${metric}_at`] ? (
              <time
                dir="ltr"
                title={time.seconds(data[`peak_${metric}_at`], "minute")}
                dateTime={new Date(
                  data[`peak_${metric}_at`]! * 1000,
                ).toISOString()}
              >
                {new Intl.DateTimeFormat(language, {
                  timeZone: time.zone,
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                  hourCycle: "h23",
                }).format(data[`peak_${metric}_at`]! * 1000)}
              </time>
            ) : (
              ""
            )}
          </p>
          {query.isError && (
            <button
              type="button"
              className="operations-throughput-retry"
              onClick={() => void query.refetch()}
            >
              {text(
                "读取失败，重试",
                "Unavailable. Retry",
                "تعذر التحميل؛ أعد المحاولة",
                "불러오기 실패 · 재시도",
              )}
            </button>
          )}
        </section>
      ))}
    </div>
  );
}
