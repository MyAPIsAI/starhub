import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import { apiRequest, ApiError } from "../lib/api/http";
import {
  useSessionQueryIdentity,
  sessionQueryIdentity,
  useSystemAccess,
} from "../lib/system-access";
import { useSettingsText } from "./settings-text";

type Plan = {
  committed?: boolean;
  pricing_version?: number;
  pricing_ready?: boolean;
  reload_pending?: boolean;
  pricing_policy?: "preserve_source";
  pricing_conflicts?: { option: string; source: unknown; target: unknown }[];
  old_model: string;
  new_model: string;
  digest: string;
  channels: number;
  tokens: number;
  regions: number;
  placements: number;
  inventory_models: number;
  routing_chains: number;
  pricing_options: string[];
  republish_channels: string[];
  affinity_review: boolean;
};
export function ModelIdentifierCorrection({
  model,
  onCorrected,
}: {
  model: string;
  onCorrected: (
    id: string,
    pricingReady: boolean,
    reloadPending: boolean,
  ) => void;
}) {
  const identity = useSessionQueryIdentity();
  return (
    <CorrectionEditor
      key={JSON.stringify([identity, model])}
      model={model}
      onCorrected={onCorrected}
    />
  );
}
function CorrectionEditor({
  model,
  onCorrected,
}: {
  model: string;
  onCorrected: (
    id: string,
    pricingReady: boolean,
    reloadPending: boolean,
  ) => void;
}) {
  const { text } = useSettingsText(),
    client = useQueryClient(),
    identity = useSessionQueryIdentity();
  const [open, setOpen] = useState(false),
    [next, setNext] = useState(""),
    [plan, setPlan] = useState<Plan | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [ack, setAck] = useState(false);
  const [priceAck, setPriceAck] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (
        JSON.stringify(identity) !==
        JSON.stringify(sessionQueryIdentity(useSystemAccess.getState()))
      )
        throw Error("Administrative session changed");
      const result = await apiRequest<Plan>("/api/plaza/meta/identifier", {
        method: plan ? "PUT" : "POST",
        body: JSON.stringify({
          old_model: model,
          new_model: next,
          ...(plan
            ? { digest: plan.digest, pricing_policy: plan.pricing_policy ?? "" }
            : {}),
        }),
      });
      if (
        JSON.stringify(identity) !==
        JSON.stringify(sessionQueryIdentity(useSystemAccess.getState()))
      )
        throw Error("Administrative session changed");
      if (plan) {
        if (
          result.committed !== true ||
          typeof result.pricing_ready !== "boolean" ||
          typeof result.reload_pending !== "boolean"
        )
          throw Error(
            "Migration acknowledgement is unconfirmed; refresh the model catalog before retrying.",
          );
        for (const key of [
          "plaza-meta",
          "plaza-models",
          "plaza-model",
          "plaza-filters",
          "plaza-rank",
          "server-pricing",
          "time-pricing",
          "time-token-pricing",
          "options",
          "option-status",
          "option-history",
          "channels",
          "channel-list",
          "admin-channels",
          "token-choices",
          "resource-binding-state",
          "tokens",
          "owned-tokens",
          "owned-token-choices",
          "resource-catalog",
          "resource-publication-context",
          "resource-publication-state",
          "region-profiles",
        ])
          void client.invalidateQueries({ queryKey: [key] });
        setOpen(false);
        onCorrected(
          result.new_model,
          result.pricing_ready,
          result.reload_pending,
        );
      } else {
        setPlan(result);
        setAck(false);
        setPriceAck(false);
        setUncertain(false);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      if (
        plan &&
        !(caught instanceof ApiError && [400, 409].includes(caught.status))
      ) {
        // Retain the original digest so an uncertain write retries one receipt.
        setUncertain(true);
      } else {
        setPlan(null);
        setAck(false);
        setPriceAck(false);
        setUncertain(false);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
          setPlan(null);
          setError("");
          setNext("");
          setAck(false);
          setPriceAck(false);
          setUncertain(false);
        }}
      >
        {text("纠正模型标识", "Correct model ID", "تصحيح معرف النموذج")}
      </Button>
      <Modal
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
        title={text("纠正模型标识", "Correct model ID", "تصحيح معرف النموذج")}
        description={text(
          "先检查引用范围，再迁移当前配置。历史调用、任务、账单与冻结价格保留原标识。此操作不会合并已有模型。",
          "Review references before migrating current configuration. Historical calls, tasks, ledger entries and frozen prices retain their original IDs. Existing model identities cannot be merged.",
          "راجع المراجع قبل ترحيل الإعدادات الحالية. تحتفظ المكالمات والمهام والفواتير والأسعار التاريخية بمعرفاتها الأصلية. لا يمكن دمج نماذج موجودة.",
        )}
        footer={
          <>
            <Button disabled={busy} onClick={() => setOpen(false)}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            {plan && (
              <Button
                disabled={busy || uncertain}
                onClick={() => {
                  setPlan(null);
                  setAck(false);
                }}
              >
                {text("返回编辑", "Back to edit", "العودة للتحرير")}
              </Button>
            )}
            <Button
              variant="primary"
              disabled={
                busy ||
                !next ||
                next === model ||
                (!!plan &&
                  (!ack || (!!plan.pricing_conflicts?.length && !priceAck)))
              }
              onClick={() => void submit()}
            >
              {uncertain
                ? text(
                    "重试并确认迁移结果",
                    "Retry and confirm migration result",
                    "أعد المحاولة وأكد نتيجة الترحيل",
                  )
                : plan
                  ? text(
                      "确认迁移模型标识",
                      "Confirm model ID migration",
                      "تأكيد ترحيل المعرف",
                    )
                  : text(
                      "检查关联范围",
                      "Review affected references",
                      "مراجعة المراجع المتأثرة",
                    )}
            </Button>
          </>
        }
      >
        <p>
          <bdi>{model}</bdi> → <bdi>{next || "…"}</bdi>
        </p>
        {plan ? (
          <>
            <dl>
              {[
                [text("渠道", "Channels", "القنوات"), plan.channels],
                [
                  text("密钥策略", "Key policies", "سياسات المفاتيح"),
                  plan.tokens,
                ],
                [
                  text("区域授权", "Region allowlists", "صلاحيات المناطق"),
                  plan.regions,
                ],
                [
                  text("资源投放", "Resource placements", "تعيينات الموارد"),
                  plan.placements,
                ],
                [
                  text(
                    "清单标准模型",
                    "Inventory canonical models",
                    "نماذج المخزون القياسية",
                  ),
                  plan.inventory_models,
                ],
                [
                  text("路由链", "Routing chains", "سلاسل التوجيه"),
                  plan.routing_chains,
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p>
              {text(
                "迁移的价格配置",
                "Pricing configuration to migrate",
                "إعدادات الأسعار المرحّلة",
              )}
              : <bdi>{plan.pricing_options.join(", ") || "—"}</bdi>
            </p>
            {!!plan.pricing_conflicts?.length && (
              <section
                aria-label={text(
                  "目标价格冲突",
                  "Target price conflicts",
                  "تعارض أسعار الهدف",
                )}
              >
                <h3>
                  {text(
                    "目标价格冲突",
                    "Target price conflicts",
                    "تعارض أسعار الهدف",
                  )}
                </h3>
                <p>
                  {text(
                    "目标只有价格配置，尚未被模型或权限引用。以下价格可能来自内置默认值或人工配置；本次明确保留来源模型的当前计费规则，覆盖目标冲突项。空来源表示删除该目标覆盖项。",
                    "The target has prices but no model or permission references. Prices may be built-in or manually configured. This migration preserves the source billing rules and replaces conflicting target entries. A null source removes that target override.",
                    "توجد أسعار للهدف دون مراجع هوية أو صلاحيات. قد تكون افتراضية أو يدوية. يحافظ الترحيل على قواعد المصدر ويستبدل التعارضات؛ تعني القيمة الفارغة حذف تجاوز الهدف.",
                  )}
                </p>
                {plan.pricing_conflicts.map((conflict) => (
                  <div key={conflict.option}>
                    <bdi>{conflict.option}</bdi>
                    <p>{text("目标已有", "Existing target", "الهدف الحالي")}</p>
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {JSON.stringify(conflict.target, null, 2)}
                    </pre>
                    <p>
                      {text(
                        "来源有效配置（迁移后采用）",
                        "Source rules (used after migration)",
                        "قواعد المصدر بعد الترحيل",
                      )}
                    </p>
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {JSON.stringify(conflict.source, null, 2)}
                    </pre>
                  </div>
                ))}
                <label style={{ display: "flex", gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={priceAck}
                    onChange={(event) => setPriceAck(event.target.checked)}
                  />
                  {text(
                    "我确认以来源模型规则替换以上目标价格冲突项。",
                    "I confirm replacing these target price conflicts with the source model rules.",
                    "أؤكد استبدال تعارضات أسعار الهدف بقواعد نموذج المصدر.",
                  )}
                </label>
              </section>
            )}
            {plan.republish_channels.length > 0 && (
              <p role="alert">
                {text(
                  "以下托管渠道的整个资源发布将撤销（包括同渠道其他模型），防止标识变化后误路由；资源上游名称保持不变，迁移后请重新预览并发布：",
                  "The entire resource publication on these managed channels will be revoked, including other models on each channel, to prevent routing under an invalid identity. Upstream resource names stay unchanged. Review and publish again after migration:",
                  "سيُلغى نشر الموارد بالكامل لهذه القنوات المُدارة، بما فيه النماذج الأخرى فيها، لمنع التوجيه الخاطئ. تبقى أسماء المنبع ثابتة؛ راجع وأعد النشر بعد الترحيل:",
                )}
                {plan.republish_channels.join("; ")}
              </p>
            )}
            {plan.affinity_review && (
              <p>
                {text(
                  "已配置会话亲和正则规则；正则不自动改写。请核对新标识是否仍匹配预期规则。",
                  "Affinity regular expressions are configured and are not rewritten. Check that the new ID matches the intended rules.",
                  "توجد قواعد تعبيرات نمطية للألفة ولن تُعاد كتابتها. تحقق من مطابقة المعرف الجديد للقواعد المطلوبة.",
                )}
              </p>
            )}
            <label style={{ display: "flex", alignItems: "start", gap: 8 }}>
              <input
                type="checkbox"
                checked={ack}
                onChange={(event) => setAck(event.target.checked)}
              />
              {text(
                "我已核对以上影响：客户端须改用新标识并开始新会话；普通渠道向上游发送新标识。已有密钥增加新标识授权并保留旧标识供历史访问，未授权旧模型的密钥不新增权限。",
                "I reviewed the impact: clients must use the new ID and start new conversations; ordinary channels send the new ID upstream. Keys already allowed the old model gain the new ID while retaining historical access. Other keys receive no new grant.",
                "راجعت الأثر: يجب أن تستخدم التطبيقات المعرف الجديد وتبدأ محادثات جديدة؛ ترسل القنوات العادية المعرف الجديد للمنبع. تُضاف الصلاحية للمفاتيح المخولة سابقًا مع الاحتفاظ بالوصول التاريخي دون منح مفاتيح أخرى صلاحيات جديدة.",
              )}
            </label>
          </>
        ) : (
          <label style={{ display: "grid", gap: 8 }}>
            {text("新的模型标识", "New model ID", "معرف النموذج الجديد")}
            <input
              aria-label={text(
                "新的模型标识",
                "New model ID",
                "معرف النموذج الجديد",
              )}
              dir="ltr"
              maxLength={128}
              value={next}
              onChange={(event) => {
                setNext(event.target.value);
                setPlan(null);
                setAck(false);
              }}
            />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
      </Modal>
    </>
  );
}
