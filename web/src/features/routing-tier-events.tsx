import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../lib/api/http";
import { isAdmin, useSessionQueryIdentity } from "../lib/system-access";
import { useSettingsText } from "./settings-text";
type Comparison = {
  source?: "received_snapshot" | "publisher_event";
  event: {
    event_id: string;
    resource_id: string;
    snapshot_version: string;
    checksum: string;
    price_tier: number;
    observed_at: number;
  };
  previous_tier: number | null;
  loaded_tier: number | null;
  state: string;
};
export function readTierComparisons(v: unknown): Comparison[] {
  const data = v as {
    event_limit: number;
    retention_hours: number;
    rows: Comparison[];
  };
  const tier = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
  if (
    !data ||
    data.event_limit !== 200 ||
    data.retention_hours !== 24 ||
    !Array.isArray(data.rows) ||
    data.rows.some(
      (r) =>
        !r?.event ||
        typeof r.event.event_id !== "string" ||
        typeof r.event.resource_id !== "string" ||
        typeof r.event.snapshot_version !== "string" ||
        typeof r.event.checksum !== "string" ||
        !tier(r.event.price_tier) ||
        !tier(r.event.observed_at) ||
        (r.previous_tier !== null && !tier(r.previous_tier)) ||
        (r.loaded_tier !== null && !tier(r.loaded_tier)) ||
        !["not_loaded", "different_snapshot", "aligned", "mismatch"].includes(
          r.state,
        ),
    )
  )
    throw Error("Invalid tier comparisons");
  return data.rows;
}
export function RoutingTierEvents() {
  const identity = useSessionQueryIdentity(),
    { text } = useSettingsText();
  const query = useQuery({
    queryKey: ["routing-tier-events", identity],
    enabled: isAdmin(identity[3]),
    retry: false,
    refetchInterval: 5000,
    queryFn: async ({ signal }) =>
      readTierComparisons(
        await apiGet("/api/resource/routing-tier-events", signal),
      ),
  });
  return (
    <>
      <p className="sync-caption">
        {text(
          "自动记录已接收快照的档位，亦支持发布端独立事件；来源分别标明。对照本进程相同版本与校验和的加载值，最多读取近 24 小时 200 条。回执不等于全实例已加载，缺失与旧版本保持未确认。",
          "Tiers are captured automatically from received snapshots; independent publisher events are also supported and labeled separately. Compare against this process's matching version and checksum, among up to 200 observations from 24 hours. Receipt does not confirm fleet loading; absent or different-version evidence remains unconfirmed.",
          "تُسجل الفئات تلقائياً من اللقطات المستلمة، وتُميز أحداث الناشر المستقلة. المقارنة بلقطة العملية ذات الإصدار والمجموع نفسيهما، حتى 200 ملاحظة خلال 24 ساعة. الاستلام لا يؤكد تحميل جميع المثيلات.",
        )}
      </p>
      {query.isError ? (
        <p role="alert">
          {text(
            "档位证据未确认。",
            "Tier evidence unconfirmed.",
            "أدلة الفئات غير مؤكدة.",
          )}
        </p>
      ) : query.isPending ? (
        "—"
      ) : query.data?.length ? (
        <ul className="sync-tier-events" tabIndex={0}>
          {query.data.slice(0, 10).map((r) => (
            <li key={r.event.event_id}>
              <bdi>{r.event.resource_id}</bdi>
              <small>
                {r.source === "received_snapshot"
                  ? text("快照回执", "Snapshot receipt", "إيصال اللقطة")
                  : text("发布端事件", "Publisher event", "حدث الناشر")}
              </small>
              <br />
              {r.previous_tier === null ? "?" : `P${r.previous_tier}`} → P
              {r.event.price_tier} / {text("已加载", "Loaded", "محمل")}:{" "}
              {r.loaded_tier === null ? "—" : `P${r.loaded_tier}`}
              <br />
              <span
                className="sync-badge"
                data-tone={
                  r.state === "mismatch"
                    ? "bad"
                    : r.state === "aligned"
                      ? "ok"
                      : "neutral"
                }
              >
                {r.state}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {text(
            "尚无发布端档位事件，无法确认一致。",
            "No publisher tier events; alignment unconfirmed.",
            "لا توجد أحداث فئات؛ التطابق غير مؤكد.",
          )}
        </p>
      )}
    </>
  );
}
