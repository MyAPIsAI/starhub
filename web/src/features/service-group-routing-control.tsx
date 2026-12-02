import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "../lib/api/http";
import { assertTokenSession } from "../lib/api/tokens";
import { useSessionQueryIdentity } from "../lib/system-access";
import {
  readGroupRoutingPolicy,
  type GroupRoutingPolicy,
} from "../lib/group-routing-policy";
import { Modal } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import { useSettingsText } from "./settings-text";

type Props = {
  group: string;
  id: number;
  writable: boolean;
  policy?: GroupRoutingPolicy;
};
export function ServiceGroupRoutingControl(props: Props) {
  const identity = useSessionQueryIdentity();
  return <RoutingControl key={JSON.stringify(identity)} {...props} />;
}
function RoutingControl({ group, id, writable, policy }: Props) {
  const { text } = useSettingsText(),
    identity = useSessionQueryIdentity(),
    client = useQueryClient();
  const [open, setOpen] = useState(false),
    [draft, setDraft] = useState<GroupRoutingPolicy | null>(null),
    [tier, setTier] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const query = useQuery({
    queryKey: ["group-routing-policy", identity, group, id],
    enabled: open && writable && id > 0,
    retry: false,
    queryFn: async ({ signal }) =>
      readGroupRoutingPolicy(
        await apiGet(
          `/api/service-group/${encodeURIComponent(group)}/routing`,
          signal,
        ),
        group,
      ),
  });
  useEffect(() => {
    if (open && query.data && !draft) {
      setDraft({ ...query.data });
      setTier(
        query.data.price_tier === null ? "" : String(query.data.price_tier),
      );
      setConfirmed(false);
    }
  }, [open, query.data, draft]);
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      assertTokenSession(identity);
      if (!draft) throw Error("Missing policy draft");
      return apiPut(`/api/service-group/${encodeURIComponent(group)}/routing`, {
        expected_group_id: id,
        expected_revision: draft.revision,
        max_resource_ratio: draft.max_resource_ratio,
        minimum_quality: draft.minimum_quality,
        price_tier: tier === "" ? null : Number(tier),
        require_scored: draft.require_scored,
      });
    },
    onSuccess: () => {
      setOpen(false);
      setDraft(null);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["group-routing-policy"] });
      void client.invalidateQueries({
        queryKey: ["service-group-configuration"],
      });
      void client.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
  const conflict =
    !!draft && !!query.data && draft.revision !== query.data.revision;
  const valid =
    !!draft &&
    /^(?:\d+)(?:\.\d{1,8})?$/.test(draft.max_resource_ratio) &&
    Number(draft.max_resource_ratio) <= 100 &&
    (tier === "" || (/^\d{1,7}$/.test(tier) && Number(tier) <= 1000000));
  const close = () => {
    if (mutation.isPending) return;
    if (
      draft &&
      !window.confirm(
        text(
          "关闭并放弃本次路由草稿？",
          "Close and discard this routing draft?",
          "إغلاق مسودة التوجيه وتجاهلها؟",
        ),
      )
    )
      return;
    setOpen(false);
    setDraft(null);
  };
  return (
    <>
      <Button
        variant="ghost"
        size="small"
        disabled={!writable || id <= 0}
        onClick={() => {
          mutation.reset();
          setDraft(null);
          setOpen(true);
        }}
        aria-label={`${text("配置分组路由", "Configure group routing", "إعداد توجيه المجموعة")} ${group}`}
      >
        {policy?.require_scored
          ? `${policy.price_tier === null ? text("全部档位", "All tiers", "كل المستويات") : `T${policy.price_tier}`} / ${policy.minimum_quality}`
          : text(
              "配置档位 / 质量",
              "Configure tier / quality",
              "إعداد المستوى / الجودة",
            )}
      </Button>
      <Modal
        open={open}
        onOpenChange={(next) => !next && close()}
        title={text(
          "分组资源路由策略",
          "Group resource routing policy",
          "سياسة توجيه موارد المجموعة",
        )}
        description={text(
          "启用后仅使用有评分证据且满足资源档位、采购倍率上限和最低质量的资源，无匹配资源时拒绝调用。最低质量仅用于文本评分，不是成功率承诺；客户计费倍率不变。",
          "When enabled, only scored resources matching the tier, procurement-ratio cap and quality floor may serve calls. No eligible resource means rejection. Quality applies to text scoring, not a success-rate commitment; customer billing is unchanged.",
          "عند التفعيل تُستخدم موارد مسجلة تحقق المستوى وحد التكلفة والجودة فقط، ويُرفض الطلب عند غيابها. الجودة لتقييم النص وليست ضمان نجاح؛ لا تتغير فوترة العميل.",
        )}
        footer={
          <>
            <Button disabled={mutation.isPending} onClick={close}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            <Button
              type="submit"
              form={`group-routing-${id}`}
              disabled={
                !draft ||
                !valid ||
                !confirmed ||
                conflict ||
                query.isError ||
                query.isFetching ||
                mutation.isPending
              }
            >
              {text("保存策略", "Save policy", "حفظ السياسة")}
            </Button>
          </>
        }
      >
        {query.isError && (
          <p role="alert">
            {text(
              "策略未确认，请重新读取。",
              "Policy unconfirmed; reload before saving.",
              "السياسة غير مؤكدة؛ أعد تحميلها قبل الحفظ.",
            )}
          </p>
        )}
        {!draft ? (
          <p role="status">{text("正在读取…", "Loading…", "جارٍ التحميل…")}</p>
        ) : (
          <form
            id={`group-routing-${id}`}
            className="sgm-routing-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (
                valid &&
                confirmed &&
                !conflict &&
                !mutation.isPending &&
                !query.isError
              )
                mutation.mutate();
            }}
          >
            <label>
              <input
                type="checkbox"
                checked={draft.require_scored}
                onChange={(event) => {
                  setDraft({ ...draft, require_scored: event.target.checked });
                  setConfirmed(false);
                }}
              />
              {text(
                "强制评分资源约束",
                "Enforce scored-resource constraints",
                "فرض قيود الموارد المسجلة",
              )}
            </label>
            <label>
              {text(
                "资源档位编号（留空为全部）",
                "Resource tier ID (blank for all)",
                "معرف مستوى المورد (فارغ للكل)",
              )}
              <input
                type="number"
                min="0"
                max="1000000"
                value={tier}
                disabled={!draft.require_scored}
                onChange={(event) => {
                  setTier(event.target.value);
                  setConfirmed(false);
                }}
              />
            </label>
            <label>
              {text(
                "采购倍率上限",
                "Maximum procurement ratio",
                "الحد الأقصى لمعامل الشراء",
              )}
              <input
                value={draft.max_resource_ratio}
                disabled={!draft.require_scored}
                onChange={(event) => {
                  setDraft({
                    ...draft,
                    max_resource_ratio: event.target.value,
                  });
                  setConfirmed(false);
                }}
              />
            </label>
            <label>
              {text(
                "最低文本质量",
                "Minimum text quality",
                "الحد الأدنى لجودة النص",
              )}
              <select
                value={draft.minimum_quality}
                disabled={!draft.require_scored}
                onChange={(event) => {
                  setDraft({
                    ...draft,
                    minimum_quality: event.target
                      .value as GroupRoutingPolicy["minimum_quality"],
                  });
                  setConfirmed(false);
                }}
              >
                {["S0", "S1", "S2"].map((quality) => (
                  <option key={quality}>{quality}</option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              {text(
                "已核对策略，理解无匹配资源时会拒绝调用；关闭约束会恢复默认路由限制。",
                "I reviewed this policy and understand calls fail without eligible resources; disabling restores default routing limits.",
                "راجعت السياسة وأفهم أن الطلب يفشل دون موارد مؤهلة؛ التعطيل يستعيد القيود الافتراضية.",
              )}
            </label>
            {(mutation.isError || conflict) && (
              <p role="alert">
                {text(
                  "策略可能已变化，草稿已保留。请核对当前策略后再保存。",
                  "Policy may have changed; the draft is preserved. Verify current policy before saving.",
                  "قد تكون السياسة تغيرت؛ حُفظت المسودة. تحقق قبل الحفظ.",
                )}
              </p>
            )}
            <Button
              type="button"
              disabled={query.isFetching || mutation.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    text(
                      "放弃草稿并读取当前策略？",
                      "Discard the draft and load current policy?",
                      "تجاهل المسودة وتحميل السياسة الحالية؟",
                    ),
                  )
                ) {
                  setDraft(null);
                  void query.refetch();
                }
              }}
            >
              {text(
                "放弃草稿并重新读取",
                "Discard draft and reload",
                "تجاهل المسودة وإعادة التحميل",
              )}
            </Button>
          </form>
        )}
      </Modal>
    </>
  );
}
