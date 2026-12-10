import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "../lib/api/http";
import { assertTokenSession } from "../lib/api/tokens";
import { ROLE_ROOT, useSessionQueryIdentity } from "../lib/system-access";
import { Button } from "../components/ui/button";
import { ConsoleTime } from "../components/console-time";
import { useSettingsText } from "./settings-text";
import "./quality-contracts.css";
type Contract = {
  id: number;
  group: string;
  version: number;
  owner_id: number;
  model: string;
  request_mode: string;
  effective_from: number;
  effective_until: number;
  success_rate_ppm: number | null;
  p95_latency_ms: number | null;
  minimum_samples: number;
  published_at: number;
};
type Observation = {
  contract: Contract;
  requests: number;
  success: number;
  rejected: number;
  historical: number;
  duration_samples: number;
  duration_p95_ms: number | null;
  success_state: string;
  duration_state: string;
};
const integer = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
export function readContracts(
  value: unknown,
  from: number,
  until: number,
): Observation[] {
  const v = value as {
    schema?: unknown;
    from?: unknown;
    until?: unknown;
    rows?: unknown;
  };
  if (
    !v ||
    v.schema !== "quality_contracts_v1" ||
    v.from !== from ||
    v.until !== until ||
    !Array.isArray(v.rows)
  )
    throw Error("Invalid contract report");
  const states = ["unconfigured", "insufficient", "pass", "below"];
  for (const row of v.rows) {
    const c = row?.contract;
    if (
      !c ||
      !integer(c.id) ||
      c.id < 1 ||
      !integer(c.version) ||
      c.version < 1 ||
      typeof c.group !== "string" ||
      !c.group ||
      !integer(c.owner_id) ||
      typeof c.model !== "string" ||
      !["", "stream", "nonstream"].includes(c.request_mode) ||
      ![
        c.effective_from,
        c.effective_until,
        c.published_at,
        c.minimum_samples,
      ].every(integer) ||
      c.effective_until <= c.effective_from ||
      c.minimum_samples < 1 ||
      ![
        row.requests,
        row.success,
        row.rejected,
        row.historical,
        row.duration_samples,
      ].every(integer) ||
      row.success > row.requests ||
      row.duration_samples > row.success ||
      !states.includes(row.success_state) ||
      !states.includes(row.duration_state) ||
      (c.success_rate_ppm !== null &&
        (!integer(c.success_rate_ppm) || c.success_rate_ppm > 1000000)) ||
      (c.p95_latency_ms !== null &&
        (!integer(c.p95_latency_ms) || c.p95_latency_ms < 1)) ||
      (row.duration_p95_ms !== null &&
        (!integer(row.duration_p95_ms) || row.duration_p95_ms < 1))
    )
      throw Error("Invalid contract row");
  }
  return v.rows as Observation[];
}
export function QualityContracts() {
  const identity = useSessionQueryIdentity();
  return <ContractView key={JSON.stringify(identity)} />;
}
function ContractView() {
  const { text } = useSettingsText(),
    identity = useSessionQueryIdentity(),
    client = useQueryClient();
  const [month, setMonth] = useState(() =>
      new Date().toISOString().slice(0, 7),
    ),
    [group, setGroup] = useState(""),
    [owner, setOwner] = useState("0"),
    [model, setModel] = useState(""),
    [mode, setMode] = useState(""),
    [start, setStart] = useState(""),
    [end, setEnd] = useState(""),
    [success, setSuccess] = useState(""),
    [latency, setLatency] = useState(""),
    [minimum, setMinimum] = useState("20"),
    [confirm, setConfirm] = useState(false),
    [draftRevision, setDraftRevision] = useState<number | null>(null);
  const from = Date.parse(`${month}-01T00:00:00Z`) / 1000,
    until = (() => {
      const d = new Date(from * 1000);
      d.setUTCMonth(d.getUTCMonth() + 1);
      return d.getTime() / 1000;
    })();
  const query = useQuery({
    queryKey: ["quality-contracts", identity, from, until],
    enabled: identity[1] !== null && Number.isFinite(from),
    retry: false,
    queryFn: async ({ signal }) =>
      readContracts(
        await apiGet(
          `/api/user/quality-contracts?from=${from}&until=${until}`,
          signal,
        ),
        from,
        until,
      ),
  });
  const heads = useQuery({
    queryKey: ["quality-contract-heads", identity],
    enabled: identity[3] === ROLE_ROOT,
    retry: false,
    queryFn: async ({ signal }) => {
      const value = await apiGet<unknown>("/api/quality-contracts", signal);
      if (
        !Array.isArray(value) ||
        value.some((h) => typeof h?.group !== "string" || !integer(h?.revision))
      )
        throw Error("Invalid contract revisions");
      return value as { group: string; revision: number }[];
    },
  });
  const revision = heads.data?.find((h) => h.group === group)?.revision ?? 0;
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      assertTokenSession(identity);
      return apiPost("/api/quality-contracts", {
        group,
        owner_id: Number(owner),
        model,
        request_mode: mode,
        effective_from: Date.parse(start + "Z") / 1000,
        effective_until: Date.parse(end + "Z") / 1000,
        success_rate_ppm: success === "" ? null : Number(success),
        p95_latency_ms: latency === "" ? null : Number(latency),
        minimum_samples: Number(minimum),
        expected_revision: draftRevision ?? revision,
      });
    },
    onSuccess: () => {
      setConfirm(false);
      setStart("");
      setEnd("");
      setDraftRevision(null);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["quality-contracts"] });
      void client.invalidateQueries({ queryKey: ["quality-contract-heads"] });
      void client.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
  const label = (s: string) =>
    s === "pass"
      ? text("达标", "Pass", "ناجح")
      : s === "below"
        ? text("未达标", "Below target", "أقل من الهدف")
        : s === "insufficient"
          ? text("样本不足", "Insufficient samples", "عينات غير كافية")
          : text("未配置", "Unconfigured", "غير مهيأ");
  const fields = [
    {
      key: "group",
      name: text("分组标识", "Group ID", "معرف المجموعة"),
      value: group,
      set: setGroup,
      type: "text",
    },
    {
      key: "owner",
      name: text(
        "账号 ID（0 为全部）",
        "Account ID (0 for all)",
        "معرف الحساب (0 للكل)",
      ),
      value: owner,
      set: setOwner,
      type: "number",
      min: 0,
    },
    {
      key: "model",
      name: text(
        "模型（留空为全部）",
        "Model (blank for all)",
        "النموذج (فارغ للكل)",
      ),
      value: model,
      set: setModel,
      type: "text",
    },
    {
      key: "start",
      name: text(
        "生效起点（UTC）",
        "Effective start (UTC)",
        "بداية السريان (UTC)",
      ),
      value: start,
      set: setStart,
      type: "datetime-local",
    },
    {
      key: "end",
      name: text(
        "生效终点（UTC）",
        "Effective end (UTC)",
        "نهاية السريان (UTC)",
      ),
      value: end,
      set: setEnd,
      type: "datetime-local",
    },
    {
      key: "success",
      name: text(
        "成功率目标（百万分比）",
        "Success target (PPM)",
        "هدف النجاح (PPM)",
      ),
      value: success,
      set: setSuccess,
      type: "number",
      min: 0,
      max: 1000000,
    },
    {
      key: "latency",
      name: text(
        "成功耗时 P95 上限（毫秒）",
        "Successful-duration P95 cap (ms)",
        "حد P95 للمدة",
      ),
      value: latency,
      set: setLatency,
      type: "number",
      min: 1,
      max: 86400000,
    },
    {
      key: "minimum",
      name: text("最小样本数", "Minimum samples", "الحد الأدنى للعينات"),
      value: minimum,
      set: setMinimum,
      type: "number",
      min: 1,
      max: 100000,
    },
  ];
  return (
    <section className="quality-contracts">
      <div className="quality-contract-heading">
        <div>
          <h2>
            {text(
              "正式质量合同与核算",
              "Quality contracts and accounting",
              "عقود الجودة والحساب",
            )}
          </h2>
          <p>
            {text(
              "按记录时间与 UTC 半开区间核算；只计已观测且尝试上游的请求，成功率包含失败和取消，耗时仅计有测量的成功请求。合同发布后不可改写，当前目标元数据不追溯变成合同。",
              "Accounting uses recorded request time and half-open UTC intervals. Observed upstream requests include failures and cancellations; duration uses measured successes. Published versions are immutable; current target metadata does not create historical contracts.",
              "الحساب حسب وقت التسجيل وفترات UTC. تشمل الطلبات المرصودة الفشل والإلغاء، والمدة للنجاح المقاس. الإصدارات ثابتة ولا تنشئ الأهداف الحالية عقوداً تاريخية.",
            )}
          </p>
        </div>
        <label className="quality-contract-month">
          {text(
            "核算月份（UTC）",
            "Accounting month (UTC)",
            "شهر الحساب (UTC)",
          )}
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </label>
      </div>
      {query.isError ? (
        <p role="alert">
          {text(
            "合同报告未确认。",
            "Contract report unconfirmed.",
            "تقرير العقد غير مؤكد.",
          )}{" "}
          <Button onClick={() => void query.refetch()}>
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </p>
      ) : query.isPending ? (
        <p role="status">{text("读取中…", "Loading…", "جارٍ التحميل…")}</p>
      ) : query.data?.length === 0 ? (
        <p>
          {text(
            "此范围没有已发布合同。",
            "No published contracts in this window.",
            "لا توجد عقود منشورة في هذه الفترة.",
          )}
        </p>
      ) : (
        <div className="quality-contract-scroll" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {[
                  text("范围 / 版本", "Scope / version", "النطاق / الإصدار"),
                  text(
                    "生效区间（UTC）",
                    "Effective interval (UTC)",
                    "فترة السريان",
                  ),
                  text(
                    "目标 / 最小样本",
                    "Targets / minimum samples",
                    "الأهداف / العينات",
                  ),
                  text(
                    "实际 / 判定",
                    "Observed / assessment",
                    "المرصود / التقييم",
                  ),
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {query.data?.map((r) => (
                <tr key={r.contract.id}>
                  <td>
                    {r.contract.group} · v{r.contract.version}
                    <br />
                    {r.contract.owner_id ||
                      text("全部账号", "All accounts", "كل الحسابات")}{" "}
                    / {r.contract.model || "*"} /{" "}
                    {r.contract.request_mode || "*"}
                  </td>
                  <td>
                    <ConsoleTime seconds={r.contract.effective_from} />
                    <br />
                    <ConsoleTime seconds={r.contract.effective_until} />
                  </td>
                  <td>
                    {r.contract.success_rate_ppm === null
                      ? "—"
                      : `${r.contract.success_rate_ppm / 10000}%`}{" "}
                    / {r.contract.p95_latency_ms ?? "—"} ms
                    <br />
                    {r.contract.minimum_samples}
                  </td>
                  <td>
                    {r.success}/{r.requests} · {r.duration_p95_ms ?? "—"} ms
                    <br />
                    {label(r.success_state)} / {label(r.duration_state)}
                    <br />
                    {text(
                      "排除准入拒绝 / 无历史证据",
                      "Excluded rejections / historical unknowns",
                      "الرفض المستبعد / تاريخ مجهول",
                    )}
                    : {r.rejected} / {r.historical}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {identity[3] === ROLE_ROOT && (
        <details>
          <summary>
            {text(
              "发布新的不可变合同版本",
              "Publish an immutable contract version",
              "نشر إصدار عقد ثابت",
            )}
          </summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                confirm &&
                heads.isSuccess &&
                !heads.isFetching &&
                !mutation.isPending
              )
                mutation.mutate();
            }}
          >
            {fields.map((f) => (
              <label key={f.key}>
                {f.name}
                <input
                  required={!["model", "success", "latency"].includes(f.key)}
                  type={f.type}
                  min={f.min}
                  max={f.max}
                  value={f.value}
                  onChange={(e) => {
                    f.set(e.target.value);
                    if (f.key === "group") setDraftRevision(null);
                    else if (draftRevision === null) setDraftRevision(revision);
                    setConfirm(false);
                  }}
                />
              </label>
            ))}
            <label>
              {text("请求模式", "Request mode", "وضع الطلب")}
              <select
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value);
                  if (draftRevision === null) setDraftRevision(revision);
                  setConfirm(false);
                }}
              >
                <option value="">*</option>
                <option value="stream">stream</option>
                <option value="nonstream">nonstream</option>
              </select>
            </label>
            <label className="quality-contract-confirm">
              <input
                type="checkbox"
                checked={confirm}
                onChange={(e) => {
                  if (draftRevision === null) setDraftRevision(revision);
                  setConfirm(e.target.checked);
                }}
              />
              {text(
                "确认范围、目标与 UTC 时间；发布不可撤销，重叠范围会拒绝。",
                "Confirm scope, targets and UTC times. Publication is immutable; overlapping scopes are rejected.",
                "تأكيد النطاق والأهداف والأوقات. النشر ثابت وتُرفض النطاقات المتداخلة.",
              )}
            </label>
            <Button
              type="submit"
              disabled={
                !confirm ||
                !heads.isSuccess ||
                heads.isFetching ||
                mutation.isPending ||
                (success === "" && latency === "")
              }
            >
              {text("发布版本", "Publish version", "نشر الإصدار")}
            </Button>
            {(mutation.isError || heads.isError) && (
              <p role="alert">
                {text(
                  "发布未成功，草稿已保留。版本冲突需重新读取后复核。",
                  "Publication failed; draft retained. Reload revisions and review conflicts.",
                  "فشل النشر؛ حُفظت المسودة. راجع التعارض.",
                )}{" "}
                <Button
                  type="button"
                  onClick={() => {
                    void heads.refetch().then(() => {
                      setDraftRevision(null);
                      setConfirm(false);
                    });
                  }}
                >
                  {text(
                    "重新读取版本",
                    "Reload revisions",
                    "إعادة تحميل الإصدارات",
                  )}
                </Button>
              </p>
            )}
            {mutation.isSuccess && (
              <p role="status">
                {text(
                  "合同版本已发布。",
                  "Contract version published.",
                  "نُشر إصدار العقد.",
                )}
              </p>
            )}
          </form>
        </details>
      )}
    </section>
  );
}
