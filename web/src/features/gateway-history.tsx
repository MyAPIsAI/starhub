import { ConsoleTime as ConsoleTimestamp } from "../components/console-time";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { useSettingsText } from "./settings-text";
import { Button } from "../components/ui/button";

type Entry = {
  id?: number;
  version?: number;
  created_at: number;
  actor_id: number;
  key?: string;
  old_value?: string;
  new_value?: string;
};
const endpoints = {
  limits: "gateway",
  traffic: "channel-traffic",
  protection: "upstream",
} as const;

export function GatewayHistory() {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const [params, setParams] = useSearchParams();
  const value = params.get("history") ?? "limits";
  const category = Object.hasOwn(endpoints, value)
    ? (value as keyof typeof endpoints)
    : "limits";
  const query = useQuery({
    queryKey: ["gateway-classified-history", ...identity, category],
    queryFn: async ({ signal }) => {
      const data = await apiGet<{ history: Entry[] }>(
        `/api/option/${endpoints[category]}`,
        signal,
      );
      if (!Array.isArray(data?.history))
        throw new Error("Invalid configuration history");
      return data.history;
    },
    retry: false,
    staleTime: 0,
  });
  return (
    <section className="gateway-panel">
      <h2>
        {text("配置变更记录", "Configuration history", "سجل تغييرات الإعدادات")}
      </h2>
      <p className="gateway-description">
        {text(
          "按类别展示接口保留的最近记录，并非完整审计。时间使用控制台统一展示时区。",
          "Recent retained records by category, not a complete audit. Times use the console display timezone.",
          "السجلات الحديثة المحفوظة حسب الفئة وليست تدقيقًا كاملاً. الأوقات حسب منطقة العرض.",
        )}
      </p>
      <label>
        {text("配置类别", "Category", "الفئة")}{" "}
        <select
          value={category}
          onChange={(e) => {
            const next = new URLSearchParams(params);
            next.set("history", e.target.value);
            setParams(next);
          }}
        >
          <option value="limits">
            {text("请求限流", "Request limits", "حدود الطلبات")}
          </option>
          <option value="traffic">
            {text("渠道流量", "Channel traffic", "حركة القنوات")}
          </option>
          <option value="protection">
            {text("上游保护", "Upstream protection", "حماية المنبع")}
          </option>
        </select>
      </label>
      <Button onClick={() => void query.refetch()} loading={query.isFetching}>
        {text("刷新", "Refresh", "تحديث")}
      </Button>
      {query.isPending && (
        <p role="status">{text("加载中…", "Loading…", "جارٍ التحميل…")}</p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "记录读取失败，请重试。",
            "Could not load history. Retry.",
            "تعذر تحميل السجل. أعد المحاولة.",
          )}
        </p>
      )}
      {!query.isError &&
        query.data &&
        (query.data.length ? (
          <div className="gateway-history" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {[
                    text("时间", "Time", "الوقت"),
                    text("操作人", "Actor", "المنفذ"),
                    text("变更", "Change", "التغيير"),
                  ].map((label) => (
                    <th key={label}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {query.data.map((entry, index) => (
                  <tr key={entry.id ?? entry.version ?? index}>
                    <td>
                      <ConsoleTimestamp value={entry.created_at * 1000} />
                    </td>
                    <td>{entry.actor_id}</td>
                    <td>
                      {entry.key && <strong>{entry.key}</strong>}
                      {entry.version !== undefined && (
                        <span>v{entry.version}</span>
                      )}
                      {entry.old_value !== undefined && (
                        <pre>{entry.old_value}</pre>
                      )}
                      {entry.new_value !== undefined && (
                        <pre>{entry.new_value}</pre>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>
            {text(
              "暂无此类变更记录。",
              "No changes in this category.",
              "لا توجد تغييرات في هذه الفئة.",
            )}
          </p>
        ))}
    </section>
  );
}
