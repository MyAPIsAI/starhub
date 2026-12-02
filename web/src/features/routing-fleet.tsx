import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "../lib/api/http";
import { assertTokenSession } from "../lib/api/tokens";
import {
  ROLE_ROOT,
  isAdmin,
  useSessionQueryIdentity,
} from "../lib/system-access";
import { Button } from "../components/ui/button";
import { useSettingsText } from "./settings-text";
type Policy = {
  revision: number;
  expected: string[];
  heartbeat_seconds: number;
  load_lag_seconds: number;
};
type Fleet = {
  policy: Policy;
  complete: boolean;
  members: {
    instance_id: string;
    state: string;
    load_lag_seconds: number | null;
  }[];
  unexpected: string[];
  instances: { instance_id: string }[];
  observed_at: string;
};
const int = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;
export function readFleet(v: unknown): Fleet {
  const f = v as Fleet,
    p = f?.policy;
  if (
    !p ||
    !int(p.revision) ||
    !Array.isArray(p.expected) ||
    p.expected.some((s) => typeof s !== "string" || !s) ||
    new Set(p.expected).size !== p.expected.length ||
    !int(p.heartbeat_seconds) ||
    !int(p.load_lag_seconds) ||
    typeof f.complete !== "boolean" ||
    !Array.isArray(f.members) ||
    f.members.some(
      (m) =>
        !m ||
        typeof m.instance_id !== "string" ||
        ![
          "missing",
          "clock_skew",
          "stale",
          "error",
          "receipt_unconfirmed",
          "mismatch",
          "load_unconfirmed",
          "aligned",
          "load_late",
        ].includes(m.state) ||
        (m.load_lag_seconds !== null && !int(m.load_lag_seconds)),
    ) ||
    !Array.isArray(f.unexpected) ||
    f.unexpected.some((s) => typeof s !== "string") ||
    !Array.isArray(f.instances) ||
    f.instances.some((i) => typeof i?.instance_id !== "string") ||
    !Number.isFinite(Date.parse(f.observed_at)) ||
    (f.complete &&
      (!p.expected.length ||
        f.members.length !== p.expected.length ||
        f.members.some((m) => m.state !== "aligned") ||
        f.unexpected.length))
  )
    throw Error("Invalid fleet observation");
  return f;
}
export function RoutingFleet() {
  const identity = useSessionQueryIdentity();
  return <FleetView key={JSON.stringify(identity)} />;
}
function FleetView() {
  const identity = useSessionQueryIdentity(),
    { text } = useSettingsText(),
    client = useQueryClient();
  const [draft, setDraft] = useState<Policy | null>(null),
    [ids, setIDs] = useState(""),
    [confirm, setConfirm] = useState(false);
  const query = useQuery({
    queryKey: ["routing-fleet", identity],
    enabled: isAdmin(identity[3]),
    retry: false,
    refetchInterval: 5000,
    queryFn: async ({ signal }) =>
      readFleet(await apiGet("/api/resource/routing-fleet", signal)),
  });
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      assertTokenSession(identity);
      if (!draft) throw Error("Missing fleet draft");
      return apiPut("/api/resource/routing-fleet", {
        ...draft,
        expected: ids.split(/\s+/).filter(Boolean),
        expected_revision: draft.revision,
      });
    },
    onSuccess: () => {
      setDraft(null);
      setConfirm(false);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["routing-fleet"] });
      void client.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
  const f = query.isError ? undefined : query.data;
  return (
    <div className="routing-fleet">
      <strong>
        {text("实例完整性", "Fleet completeness", "اكتمال المثيلات")}:{" "}
        {f
          ? f.complete
            ? text("已核对一致", "Confirmed aligned", "تم التأكد من التطابق")
            : f.policy.expected.length
              ? text("未完整同步", "Incomplete", "غير مكتمل")
              : text(
                  "未登记预期实例",
                  "Expected fleet unconfigured",
                  "المثيلات المتوقعة غير مهيأة",
                )
          : "—"}
      </strong>
      <details>
        <summary>
          {text(
            "查看实例 / 配置预期清单",
            "Inspect fleet / configure expected IDs",
            "فحص المثيلات / تهيئة القائمة",
          )}
        </summary>
        <p>
          {text(
            "使用进程启动 ID 明确登记；重启后需复核登记。完整性仅相对于该清单，不能证明未登记的离线节点不存在。",
            "Register process boot IDs explicitly and review them after restarts. Completeness is relative to this list and cannot prove unregistered offline nodes do not exist.",
            "سجل معرفات بدء العمليات وراجعها بعد إعادة التشغيل. الاكتمال نسبي لهذه القائمة ولا يثبت غياب عقد غير مسجلة.",
          )}
        </p>
        {query.isError && (
          <p role="alert">
            {text(
              "实例状态未确认。",
              "Fleet observation unconfirmed.",
              "حالة المثيلات غير مؤكدة.",
            )}
            <Button onClick={() => void query.refetch()}>
              {text("重试", "Retry", "إعادة المحاولة")}
            </Button>
          </p>
        )}
        {f && (
          <>
            <ul>
              {f.members.map((m) => (
                <li key={m.instance_id}>
                  <bdi>{m.instance_id}</bdi>: {m.state}{" "}
                  {m.load_lag_seconds === null ? "" : `${m.load_lag_seconds}s`}
                </li>
              ))}
            </ul>
            <p>
              {text(
                "未登记的活跃实例",
                "Unexpected active IDs",
                "معرفات نشطة غير مسجلة",
              )}
              : {f.unexpected.join(", ") || "—"}
            </p>
            <p>
              {text(
                "观测进程 ID",
                "Observed process IDs",
                "معرفات العمليات المرصودة",
              )}
              : {f.instances.map((i) => i.instance_id).join(", ") || "—"}
            </p>
          </>
        )}
        {identity[3] === ROLE_ROOT && f && !draft && (
          <Button
            onClick={() => {
              setDraft({ ...f.policy });
              setIDs(f.policy.expected.join("\n"));
              mutation.reset();
            }}
          >
            {text(
              "编辑预期清单",
              "Edit expected fleet",
              "تحرير القائمة المتوقعة",
            )}
          </Button>
        )}
        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                confirm &&
                !mutation.isPending &&
                !query.isError &&
                f?.policy.revision === draft.revision
              )
                mutation.mutate();
            }}
          >
            <label>
              {text(
                "预期启动 ID（每行一个）",
                "Expected boot IDs (one per line)",
                "معرفات البدء المتوقعة",
              )}
              <textarea
                value={ids}
                onChange={(e) => {
                  setIDs(e.target.value);
                  setConfirm(false);
                }}
              />
            </label>
            <label>
              {text(
                "心跳超时（秒）",
                "Heartbeat timeout (seconds)",
                "مهلة النبض (ثوان)",
              )}
              <input
                type="number"
                required
                min="5"
                max="300"
                value={draft.heartbeat_seconds}
                onChange={(e) => {
                  setDraft({
                    ...draft,
                    heartbeat_seconds: Number(e.target.value),
                  });
                  setConfirm(false);
                }}
              />
            </label>
            <label>
              {text(
                "最大加载延迟（秒）",
                "Maximum load lag (seconds)",
                "أقصى تأخر تحميل (ثوان)",
              )}
              <input
                type="number"
                required
                min="0"
                max="300"
                value={draft.load_lag_seconds}
                onChange={(e) => {
                  setDraft({
                    ...draft,
                    load_lag_seconds: Number(e.target.value),
                  });
                  setConfirm(false);
                }}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={confirm}
                onChange={(e) => setConfirm(e.target.checked)}
              />
              {text(
                "确认该清单覆盖部署中所有预期进程。",
                "Confirm this list covers all expected deployment processes.",
                "تأكيد أن القائمة تشمل العمليات المتوقعة.",
              )}
            </label>
            <Button
              type="submit"
              disabled={
                !confirm ||
                mutation.isPending ||
                query.isError ||
                f?.policy.revision !== draft.revision
              }
            >
              {text("保存清单", "Save fleet", "حفظ القائمة")}
            </Button>
            <Button
              type="button"
              disabled={mutation.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    text(
                      "放弃清单草稿？",
                      "Discard fleet draft?",
                      "تجاهل المسودة؟",
                    ),
                  )
                ) {
                  setDraft(null);
                  setConfirm(false);
                }
              }}
            >
              {text(
                "放弃并重新读取",
                "Discard and reload",
                "تجاهل وإعادة التحميل",
              )}
            </Button>
            {(mutation.isError || f?.policy.revision !== draft.revision) && (
              <p role="alert">
                {text(
                  "保存失败或版本已变更，草稿保留。",
                  "Save failed or revision changed; draft retained.",
                  "فشل الحفظ أو تغير الإصدار؛ حُفظت المسودة.",
                )}
              </p>
            )}
          </form>
        )}
      </details>
    </div>
  );
}
