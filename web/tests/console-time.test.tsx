import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ConsoleTime, ConsoleTimeZone } from "../src/components/console-time";
import {
  addCalendarDays,
  calendarDate,
  calendarDayStart,
  calendarRange,
  formatConsoleInstant,
  instantDate,
  unixSecondsDate,
  zonedISOString,
} from "../src/lib/console-time";
import { usePreferences } from "../src/lib/preferences";
import type { PublicRegionPolicy } from "../src/lib/locale-policy";
import {
  explicitRequestBounds,
  filterRequestHistory,
  requestDisplayTimeZone,
  requestTimeBounds,
} from "../src/lib/request-history";
import { filterLedger, serializeLedgerCsv } from "../src/lib/billing-export";
import type { LedgerEntry, PreviewRequest } from "../src/lib/product-preview";

// Server rendering uses Zustand's initial snapshot; provide the selected fixture state.
vi.mock("../src/lib/preferences", async (original) => {
  const module = await original<typeof import("../src/lib/preferences")>();
  return {
    ...module,
    usePreferences: Object.assign(
      (
        select: (
          state: ReturnType<typeof module.usePreferences.getState>,
        ) => unknown,
      ) => select(module.usePreferences.getState()),
      module.usePreferences,
    ),
  };
});

const initial = usePreferences.getState();
afterEach(() => usePreferences.setState(initial));
const policy = (timezone: string): PublicRegionPolicy => ({
  id: "test",
  revision: 1,
  timezone,
  default_language: "en",
  supported_languages: ["en", "zh", "ar", "ko"],
  country_code: "AE",
  legal_version: "test",
  registration_enabled: false,
  phone_login_enabled: false,
  feature_flags: {},
});

describe("console display timezone", () => {
  it("keeps one region timezone across rows, nested components and language changes", () => {
    usePreferences.getState().applyRegionPolicy(policy("Asia/Dubai"));
    usePreferences.getState().setLanguage("en");
    const instant = "2026-12-10T07:47:45Z";
    const wire = renderToStaticMarkup(
      <>
        <ConsoleTime value={instant} />
        <ConsoleTime seconds={Date.parse(instant) / 1000} />
      </>,
    );
    expect(wire.match(/11:47:45 UTC\+04:00/g)).toHaveLength(2);
    expect(wire.match(/data-display-timezone="Asia\/Dubai"/g)).toHaveLength(2);
    expect(wire.match(/dateTime="2026-12-10T07:47:45.000Z"/gi)).toHaveLength(2);
    usePreferences.getState().applyAccountLanguage("zh");
    expect(usePreferences.getState().displayTimeZone).toBe("Asia/Dubai");
    expect(formatConsoleInstant(instant, "zh", "Asia/Dubai")).toContain(
      "11:47:45 UTC+04:00",
    );
    expect(formatConsoleInstant(instant, "ar", "Asia/Dubai")).not.toMatch(
      /[\u061c\u200e\u200f]/,
    );
  });

  it("shows an explicit loading or UTC fallback rather than the host timezone", () => {
    usePreferences.setState({
      displayTimeZone: "UTC",
      timeZoneResolved: false,
      timeZoneFallback: true,
      language: "en",
    });
    usePreferences.getState().applyAccountLanguage("en");
    expect(renderToStaticMarkup(<ConsoleTimeZone />)).toContain(
      "Loading region timezone",
    );
    usePreferences.getState().applyRegionPolicy(policy("not-a-timezone"));
    expect(usePreferences.getState().displayTimeZone).toBe("UTC");
    expect(renderToStaticMarkup(<ConsoleTimeZone />)).toContain("using UTC");
    usePreferences.getState().applyRegionPolicy(policy("Asia/Shanghai"));
    usePreferences.getState().markTimeZoneUnavailable();
    expect(usePreferences.getState().displayTimeZone).toBe("Asia/Shanghai");
  });

  it("does not let a report URL change the displayed timezone or its exact interval", () => {
    const params = new URLSearchParams("from=1796855400&until=1796859000");
    for (const zone of ["UTC", "Asia/Dubai", "Asia/Shanghai"]) {
      expect(requestDisplayTimeZone(params, zone)).toBe(zone);
      expect(requestDisplayTimeZone(new URLSearchParams(), zone)).toBe(zone);
      expect(explicitRequestBounds(params)).toEqual({
        from: 1796855400000,
        until: 1796859000000,
      });
    }
  });

  it("distinguishes seconds from milliseconds and refuses ambiguous local timestamps", () => {
    expect(unixSecondsDate(1796888865)?.toISOString()).toBe(
      new Date(1796888865 * 1000).toISOString(),
    );
    for (const value of [
      "2026-12-10",
      "2026-12-10T12:00:00",
      "2026-02-30T00:00:00Z",
      "invalid",
      null,
      NaN,
    ])
      expect(instantDate(value)).toBeNull();
    expect(unixSecondsDate(0)).toBeNull();
    expect(renderToStaticMarkup(<ConsoleTime seconds={0} />)).toBe("—");
    expect(formatConsoleInstant("invalid", "en", "UTC")).toBe("—");
  });
});

describe("calendar query boundaries", () => {
  it.each([
    ["2026-03-08", "2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z", 23],
    ["2026-11-01", "2026-11-01T04:00:00Z", "2026-11-02T05:00:00Z", 25],
  ])("uses the complete local day on %s", (day, from, until, hours) => {
    const range = calendarRange(String(day), String(day), "America/New_York")!;
    expect(range).toEqual({
      from: Date.parse(String(from)),
      until: Date.parse(String(until)),
    });
    expect(range.until - range.from).toBe(Number(hours) * 3600_000);
    const rows = [range.from - 1, range.from, range.until - 1, range.until].map(
      (stamp) =>
        ({
          time: new Date(stamp).toISOString(),
          trace_id: String(stamp),
          model: "test",
          status: "success",
        }) as PreviewRequest,
    );
    expect(
      filterRequestHistory(
        rows,
        {
          range: "custom",
          start: String(day),
          end: String(day),
          query: "",
          status: "all",
        },
        Date.now(),
        "America/New_York",
      ).rows.map((row) => row.trace_id),
    ).toEqual([String(range.until - 1), String(range.from)]);
  });

  it("handles a missing local midnight and rejects a skipped local date", () => {
    expect(calendarDayStart("2018-11-04", "America/Sao_Paulo")).toBe(
      Date.parse("2018-11-04T03:00:00Z"),
    );
    expect(calendarDayStart("2011-12-30", "Pacific/Apia")).toBeNull();
    expect(calendarDayStart("2026-02-30", "UTC")).toBeNull();
    expect(calendarRange("2026-12-11", "2026-12-10", "UTC")).toBeNull();
  });

  it("uses region calendar dates for today and inclusive custom end dates", () => {
    const now = Date.parse("2026-12-10T21:30:00Z");
    expect(calendarDate(now, "Asia/Dubai")).toBe("2026-12-11");
    expect(calendarDate(now, "UTC")).toBe("2026-12-10");
    expect(
      requestTimeBounds(
        { range: "today", start: "", end: "" },
        now,
        "Asia/Dubai",
      ),
    ).toEqual({
      from: Date.parse("2026-12-10T20:00:00Z"),
      until: Date.parse("2026-12-11T20:00:00Z"),
    });
    expect(addCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});

it("exports the same selected ledger records with the declared timezone and unchanged amounts", () => {
  const rows = [
    "2026-12-09T15:59:59Z",
    "2026-12-09T16:00:00Z",
    "2026-12-10T15:59:59Z",
    "2026-12-10T16:00:00Z",
  ].map(
    (time, index) =>
      ({
        id: String(index),
        time,
        type: "adjustment",
        amount_nano: "123456789",
        balance_after_nano: "123456789",
        description: "test",
      }) as LedgerEntry,
  );
  const selected = filterLedger(rows, {
    from: "2026-12-10",
    to: "2026-12-10",
    timeZone: "Asia/Shanghai",
  });
  expect(selected.map((row) => row.id)).toEqual(["2", "1"]);
  const csv = serializeLedgerCsv(selected, "en", "Asia/Shanghai");
  expect(csv).toContain("Time (Asia/Shanghai)");
  expect(csv).toContain("2026-12-10T00:00:00.000+08:00");
  expect(csv).toContain('"123456789"');
  expect(zonedISOString("2026-03-08T07:00:00Z", "America/New_York")).toBe(
    "2026-03-08T03:00:00.000-04:00",
  );
});
