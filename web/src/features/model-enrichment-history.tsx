import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { useSettingsText } from "./settings-text";
import { Button } from "../components/ui/button";

type Entry = {
  id: number;
  model: string;
  event: string;
  before: string;
  after: string;
  conflicts: string;
  created_at: number;
};
function readEntries(value: unknown): Entry[] {
  if (
    !Array.isArray(value) ||
    value.length > 20 ||
    value.some(
      (row) =>
        !row ||
        !Number.isSafeInteger(row.id) ||
        row.id < 1 ||
        !Number.isSafeInteger(row.created_at) ||
        row.created_at < 0 ||
        !["model", "event", "before", "after", "conflicts"].every(
          (key) => typeof row[key] === "string",
        ),
    )
  )
    throw Error("Invalid model history");
  return value as Entry[];
}
function pretty(raw: string) {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return "—";
  }
}
function readArray(raw?: string): Record<string, unknown>[] {
  try {
    const data = JSON.parse(raw || "[]");
    return Array.isArray(data)
      ? data.filter((row) => row && typeof row === "object")
      : [];
  } catch {
    return [];
  }
}

export function ModelEnrichmentHistory({
  model,
  generation,
  conflicts,
  identitySources,
}: {
  model: string;
  generation?: string;
  conflicts?: string;
  identitySources?: string;
}) {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const [open, setOpen] = useState(false);
  const [before, setBefore] = useState(0);
  const history = useQuery({
    queryKey: ["model-enrichment-history", identity, model, generation, before],
    enabled: open,
    retry: false,
    queryFn: async ({ signal }) =>
      readEntries(
        await apiGet<unknown>(
          `/api/plaza/meta/enrichment/history?model=${encodeURIComponent(model)}${before ? `&before=${before}` : ""}`,
          signal,
        ),
      ),
  });
  const differences = readArray(conflicts);
  const sources = readArray(identitySources);
  const rows = history.isError ? [] : (history.data ?? []);
  const event = (value: string) =>
    ({
      source: text("来源更新", "Source update", "تحديث المصدر"),
      manual: text("人工维护", "Manual edit", "تعديل يدوي"),
      configuration: text(
        "绑定或锁定变更",
        "Binding or lock change",
        "تغيير الربط أو القفل",
      ),
      attempt: text("补全尝试", "Enrichment attempt", "محاولة الاستكمال"),
    })[value] ?? text("资料记录", "Metadata record", "سجل البيانات");
  return (
    <div className="sm-enrichment-history">
      {!!sources.length && (
        <details>
          <summary>
            {text(
              "最后确认的身份依据",
              "Last confirmed identity evidence",
              "آخر أدلة هوية مؤكدة",
            )}
          </summary>
          {sources.map((row, i) => (
            <p key={i}>
              <bdi>
                {String(row.provider ?? "")} / {String(row.region ?? "")} ·{" "}
                {String(row.upstream_model ?? "")} · {String(row.version ?? "")}
              </bdi>{" "}
              ·{" "}
              {row.method === "administrator_binding" ? (
                text(
                  "管理员确认",
                  "Administrator confirmed",
                  "تم تأكيد المسؤول",
                )
              ) : (
                <>
                  {text("渠道", "Channel", "القناة")}{" "}
                  <bdi>{String(row.channel_id ?? "—")}</bdi>
                  {row.resource_id ? (
                    <>
                      {" "}
                      · {text("资源", "Resource", "المورد")}{" "}
                      <bdi>{String(row.resource_id)}</bdi>
                    </>
                  ) : null}
                </>
              )}
            </p>
          ))}
        </details>
      )}
      {!!differences.length && (
        <details>
          <summary>
            {text(
              "人工值与官方候选值的差异",
              "Manual values and official candidates",
              "الفروق بين القيم اليدوية والرسمية المقترحة",
            )}
          </summary>
          {differences.map((row, i) => (
            <p key={i}>
              <bdi>{String(row.field ?? "")}</bdi>:{" "}
              {text(
                "保留当前值",
                "Retained current value",
                "القيمة الحالية المحفوظة",
              )}{" "}
              <bdi>{JSON.stringify(row.current)}</bdi> ·{" "}
              {text(
                "官方候选值",
                "Official candidate",
                "القيمة الرسمية المقترحة",
              )}{" "}
              <bdi>{JSON.stringify(row.candidate)}</bdi>
            </p>
          ))}
        </details>
      )}
      <details
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          {text(
            "来源与变更历史",
            "Source and change history",
            "سجل المصادر والتغييرات",
          )}
        </summary>
        {open && history.isPending && (
          <p role="status">
            {text("正在读取历史…", "Loading history…", "جارٍ تحميل السجل…")}
          </p>
        )}
        {history.isError && (
          <p role="alert">
            {text(
              "历史读取失败，请重试。",
              "Could not load history. Retry.",
              "تعذر تحميل السجل؛ أعد المحاولة.",
            )}{" "}
            <Button onClick={() => void history.refetch()}>
              {text("重试", "Retry", "إعادة المحاولة")}
            </Button>
          </p>
        )}
        {history.isSuccess && !rows.length && (
          <p>
            {text("暂无历史记录。", "No history records.", "لا توجد سجلات.")}
          </p>
        )}
        {rows.map((row) => (
          <details key={row.id}>
            <summary>
              {event(row.event)} ·{" "}
              <bdi>
                {new Date(row.created_at * 1000)
                  .toISOString()
                  .replace("T", " ")
                  .slice(0, 19)}{" "}
                UTC
              </bdi>
            </summary>
            <p>{text("变更前资料", "Previous data", "البيانات السابقة")}</p>
            <pre dir="ltr">{pretty(row.before)}</pre>
            <p>{text("变更后资料", "Updated data", "البيانات المحدثة")}</p>
            <pre dir="ltr">{pretty(row.after)}</pre>
            {row.conflicts &&
              row.conflicts !== "null" &&
              row.conflicts !== "[]" && (
                <pre dir="ltr">{pretty(row.conflicts)}</pre>
              )}
          </details>
        ))}
        {before > 0 && (
          <Button onClick={() => setBefore(0)}>
            {text("返回最新记录", "Latest records", "أحدث السجلات")}
          </Button>
        )}
        {rows.length === 20 && (
          <Button onClick={() => setBefore(rows[rows.length - 1].id)}>
            {text("更早记录", "Older records", "سجلات أقدم")}
          </Button>
        )}
      </details>
    </div>
  );
}
