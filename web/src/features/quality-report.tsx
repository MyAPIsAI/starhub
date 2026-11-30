import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiGet } from "../lib/api/http";
import { useSessionQueryIdentity } from "../lib/system-access";
import { successPercent, type ServiceLevel } from "../lib/service-level";
import { Button } from "../components/ui/button";
import "./usage-report.css";

type Row = {
  group: string;
  model: string;
  requests: number;
  success: number;
  cancelled: number;
  retry_success: number;
  historical: number;
  rejected: number;
  duration_samples: number;
  duration_p95_ms: number | null;
  target: ServiceLevel | null;
  success_state: string;
  duration_state: string;
  buckets: { name: string; samples: number; p95_ms: number | null }[];
};
type Report = {
  from: number;
  until: number;
  minimum_samples: number;
  rows: Row[];
};

export function QualityReport() {
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const identity = useSessionQueryIdentity();
  const [from, setFrom] = useState(() =>
    new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10),
  );
  const [until, setUntil] = useState(() =>
    new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  );
  const start = Date.parse(from + "T00:00:00Z") / 1000,
    end = Date.parse(until + "T00:00:00Z") / 1000;
  const valid =
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    end > start &&
    end - start <= 31 * 86400;
  const query = useQuery({
    queryKey: ["quality-report", identity, start, end],
    enabled: identity[1] !== null && valid,
    retry: false,
    queryFn: ({ signal }) =>
      apiGet<Report>(
        `/api/user/quality-report?from=${start}&until=${end}`,
        signal,
      ),
  });
  const data = query.isError || !valid ? undefined : query.data;
  const state = (value: string) =>
    value === "pass"
      ? text("达到当前目标", "Meets current target", "يحقق الهدف الحالي")
      : value === "below"
        ? text("低于当前目标", "Below current target", "أقل من الهدف الحالي")
        : value === "insufficient"
          ? text("样本不足", "Insufficient samples", "عينات غير كافية")
          : text("目标未发布", "Target unpublished", "الهدف غير منشور");
  const unknown = text("未知", "Unknown", "غير معروف");
  return (
    <section className="usage-report quality-report">
      <h2>
        {text(
          "分组与实际模型质量",
          "Quality by group and actual model",
          "الجودة حسب المجموعة والنموذج الفعلي",
        )}
      </h2>
      <p>
        {text(
          "仅当前账号。UTC 完成时间，开始包含、结束不包含，最多 31 天 / 100000 条。成功率分母为有观测证据且实际尝试上游的请求，取消计入未成功；历史未知与未发送请求单列。",
          "Current account only. UTC completion time, start inclusive, end exclusive, up to 31 days / 100000 records. Success rate includes observed requests with upstream attempts; cancellations are unsuccessful. Unknown history and unsent requests are separate.",
          "للحساب الحالي فقط. وقت الاكتمال UTC؛ البداية مشمولة والنهاية غير مشمولة، حتى 31 يومًا / 100000 سجل. يشمل معدل النجاح الطلبات المرصودة ذات المحاولات الفعلية؛ الإلغاء غير ناجح. السجل المجهول والطلبات غير المرسلة منفصلان.",
        )}
      </p>
      <div className="usage-report-filters">
        <label>
          {text("开始日期（UTC）", "Start date (UTC)", "تاريخ البداية (UTC)")}
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          {text(
            "结束日期（不含，UTC）",
            "End date (exclusive, UTC)",
            "تاريخ النهاية (غير مشمول، UTC)",
          )}
          <input
            type="date"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
          />
        </label>
        <Button
          disabled={!valid || query.isFetching}
          onClick={() => void query.refetch()}
        >
          {text("刷新", "Refresh", "تحديث")}
        </Button>
      </div>
      {!valid && (
        <p role="alert">
          {text(
            "请选择不超过 31 天的有效窗口。",
            "Choose a valid window of at most 31 days.",
            "اختر نطاقًا صالحًا لا يتجاوز 31 يومًا.",
          )}
        </p>
      )}
      {query.isLoading && (
        <p role="status">{text("正在读取…", "Loading…", "جارٍ التحميل…")}</p>
      )}
      {query.isError && (
        <p role="alert">
          {text(
            "质量统计不可用，请重试或缩小日期范围。",
            "Quality statistics unavailable. Retry or narrow the date range.",
            "إحصاءات الجودة غير متاحة. أعد المحاولة أو ضيّق نطاق التاريخ.",
          )}
        </p>
      )}
      <p>
        {text(
          "首词 P95 仅使用成功流式请求的真实首内容时间，从请求进入开始计时；输入词元缺失单独归入未知。总耗时为成功请求已记录的响应耗时，与首词不同。目标按当前发布版本比较，至少 20 个有效样本；当前没有发布首词目标。",
          "First-content P95 uses successful streams with observed content timing, measured from request entry; missing input usage has its own bucket. Total response duration is a separate measure for successful requests. Comparison uses current published targets and at least 20 valid samples. No first-content target is currently published.",
          "يستخدم P95 لأول محتوى التدفقات الناجحة ذات التوقيت المرصود منذ دخول الطلب؛ الاستخدام المفقود له فئة مستقلة. مدة الاستجابة الكلية مقياس منفصل للطلبات الناجحة. المقارنة بالأهداف المنشورة الحالية وبحد أدنى 20 عينة. لا يوجد هدف منشور لأول محتوى.",
        )}
      </p>
      {data?.rows.map((row) => {
        const details = new URLSearchParams({
          from: String(data.from),
          until: String(data.until),
          actual_model: row.model,
          exact_group: row.group,
          scope: "mine",
          range: "all",
        });
        return (
          <details
            key={JSON.stringify([row.group, row.model])}
            className="quality-report-row"
          >
            <summary>
              {row.group || unknown} · {row.model || unknown} ·{" "}
              {row.requests
                ? `${((row.success / row.requests) * 100).toFixed(2)}%`
                : "—"}{" "}
              ({row.success}/{row.requests})
            </summary>
            <p>
              {text(
                "多次实际尝试后成功",
                "Successful after multiple attempts",
                "نجح بعد محاولات متعددة",
              )}
              : {row.retry_success} · {text("取消", "Cancelled", "ملغى")}:{" "}
              {row.cancelled} ·{" "}
              {text("历史未知", "Unknown history", "سجل غير معروف")}:{" "}
              {row.historical} · {text("未发送", "Unsent", "غير مرسل")}:{" "}
              {row.rejected}
            </p>
            <p>
              {text(
                "当前成功率目标",
                "Current success target",
                "هدف النجاح الحالي",
              )}
              :{" "}
              {row.target?.targets?.success_rate_ppm == null
                ? "—"
                : `${successPercent(row.target.targets.success_rate_ppm)}%`}{" "}
              · {state(row.success_state)} · v{row.target?.revision ?? "—"}
            </p>
            <p>
              {text(
                "总耗时 P95 / 目标 / 有效样本",
                "Response duration P95 / target / valid samples",
                "مدة الاستجابة P95 / الهدف / العينات الصالحة",
              )}
              : {row.duration_p95_ms ?? "—"} ms /{" "}
              {row.target?.targets?.p95_latency_ms ?? "—"} ms /{" "}
              {row.duration_samples} · {state(row.duration_state)}
            </p>
            <div
              className="usage-report-table"
              tabIndex={0}
              role="region"
              aria-label={text(
                "首词延迟分桶",
                "First-content buckets",
                "فئات أول محتوى",
              )}
            >
              <table>
                <thead>
                  <tr>
                    <th>{text("输入词元", "Input tokens", "رموز الإدخال")}</th>
                    <th>
                      {text("有效样本", "Valid samples", "العينات الصالحة")}
                    </th>
                    <th>
                      {text(
                        "首词 P95（毫秒）",
                        "First-content P95 (ms)",
                        "أول محتوى P95 (مللي ثانية)",
                      )}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {row.buckets.map((bucket) => (
                    <tr key={bucket.name}>
                      <td>
                        {bucket.name === "unknown" ? unknown : bucket.name}
                      </td>
                      <td>{bucket.samples}</td>
                      <td>{bucket.p95_ms ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button asChild>
              <Link to={`/console/usage/logs?${details}`}>
                {text(
                  "查看该组模型的全部匹配记录",
                  "View all matching group/model records",
                  "عرض كل السجلات المطابقة للمجموعة والنموذج",
                )}
              </Link>
            </Button>
          </details>
        );
      })}
      {data && !data.rows.length && (
        <p>
          {text(
            "该窗口没有请求记录。",
            "No requests in this window.",
            "لا توجد طلبات في هذا النطاق.",
          )}
        </p>
      )}
    </section>
  );
}
