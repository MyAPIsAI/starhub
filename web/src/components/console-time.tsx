import { useMemo } from "react";
import { usePreferences } from "../lib/preferences";
import {
  formatConsoleInstant,
  instantDate,
  unixSecondsDate,
  type Instant,
} from "../lib/console-time";

export function useConsoleTime() {
  const zone = usePreferences((state) => state.displayTimeZone);
  const language = usePreferences((state) => state.language);
  return useMemo(
    () => ({
      zone,
      format: (
        value: Instant,
        precision: "second" | "minute" | "date" = "second",
      ) => formatConsoleInstant(value, language, zone, precision),
      seconds: (
        value: number | null | undefined,
        precision: "second" | "minute" | "date" = "second",
      ) =>
        formatConsoleInstant(unixSecondsDate(value), language, zone, precision),
    }),
    [zone, language],
  );
}

type Props = (
  | { value: Instant; seconds?: never }
  | { seconds: number | null | undefined; value?: never }
) & {
  precision?: "second" | "minute" | "date";
  className?: string;
};

export function ConsoleTime(props: Props) {
  const time = useConsoleTime();
  const date =
    "seconds" in props
      ? unixSecondsDate(props.seconds)
      : instantDate(props.value);
  if (!date) return <>—</>;
  return (
    <time
      dir="ltr"
      className={props.className}
      dateTime={date.toISOString()}
      data-display-timezone={time.zone}
      title={`${time.zone} · ${date.toISOString()}`}
    >
      {time.format(date, props.precision)}
    </time>
  );
}

export function ConsoleTimeZone() {
  const zone = usePreferences((state) => state.displayTimeZone);
  const resolved = usePreferences((state) => state.timeZoneResolved);
  const fallback = usePreferences((state) => state.timeZoneFallback);
  const language = usePreferences((state) => state.language);
  const text =
    language === "zh"
      ? "展示时区"
      : language === "ar"
        ? "منطقة العرض"
        : language === "ko"
          ? "표시 시간대"
          : "Display timezone";
  const status = !resolved
    ? language === "zh"
      ? "区域时区加载中"
      : language === "ar"
        ? "جار تحميل منطقة النشر"
        : language === "ko"
          ? "지역 시간대 로드 중"
          : "Loading region timezone"
    : fallback
      ? language === "zh"
        ? "区域时区不可用，使用 UTC"
        : language === "ar"
          ? "منطقة النشر غير متاحة؛ يُستخدم UTC"
          : language === "ko"
            ? "지역 시간대를 사용할 수 없어 UTC 사용"
            : "Region timezone unavailable; using UTC"
      : "";
  return (
    <span data-console-timezone={zone}>
      {text}：<bdi dir="ltr">{zone}</bdi>
      {status && <> · {status}</>}
    </span>
  );
}
