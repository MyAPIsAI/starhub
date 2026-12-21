import {
  explicitRequestBounds,
  requestTimeBounds,
  type RequestTimeRange,
  type RequestHistoryStatus,
} from "./request-history";
export function requestLogQuery(
  params: URLSearchParams,
  timeZone: string,
  pageSize = 20,
  now = Date.now(),
) {
  const rawPage = Number(params.get("page"));
  const page =
    Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1_000_000_000
      ? rawPage
      : 1;
  const rawRange = params.get("range") as RequestTimeRange;
  const range = (["today", "7d", "30d", "custom", "all"] as string[]).includes(
    rawRange,
  )
    ? rawRange
    : "7d";
  const rawStatus = params.get("status") as RequestHistoryStatus;
  const status = (
    ["all", "success", "failed", "cancelled"] as string[]
  ).includes(rawStatus)
    ? rawStatus
    : "all";
  const bounds =
    explicitRequestBounds(params) ??
    requestTimeBounds(
      { range, start: params.get("start") || "", end: params.get("end") || "" },
      now,
      timeZone,
    );
  const search = new URLSearchParams({
    p: String(page),
    page_size: String(pageSize),
    status,
  });
  for (const key of ["actual_model", "exact_group"])
    if (params.has(key)) search.set(key, params.get(key)!);
  for (const key of [
    "model",
    "token_id",
    "group",
    "vendor",
    "call_type",
    "request_mode",
    "scope",
    "admission",
    "http_status",
    "failure_stage",
  ])
    if (params.get(key)) search.set(key, params.get(key)!);
  if (Number.isFinite(bounds.from))
    search.set("from", String(Math.floor(bounds.from / 1000)));
  if (Number.isFinite(bounds.until))
    search.set("until", String(Math.floor(bounds.until / 1000)));
  if (params.get("query")?.trim())
    search.set("query", params.get("query")!.trim());
  return { page, range, status, bounds, search };
}
