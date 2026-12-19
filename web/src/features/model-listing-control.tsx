import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "../lib/api/http";
import { assertTokenSession } from "../lib/api/tokens";
import { isAdmin, useSessionQueryIdentity } from "../lib/system-access";
import { ConfirmDialog } from "../components/ui/overlay";
import { useSettingsText } from "./settings-text";

interface Listing {
  model: string;
  listed: boolean;
  revision: number;
  updated_at: number;
}

export function ModelListingControl({
  model,
  writable,
}: {
  model: string;
  writable: boolean;
}) {
  const identity = useSessionQueryIdentity();
  return (
    <ListingControl
      key={JSON.stringify(identity)}
      model={model}
      writable={writable}
    />
  );
}
function ListingControl({
  model,
  writable,
}: {
  model: string;
  writable: boolean;
}) {
  const { text } = useSettingsText(),
    identity = useSessionQueryIdentity(),
    client = useQueryClient();
  const [target, setTarget] = useState<Listing | null>(null);
  const query = useQuery({
    queryKey: ["model-listings", identity],
    enabled: identity[1] !== null && isAdmin(identity[3]),
    retry: false,
    staleTime: 30000,
    queryFn: async ({ signal }) => {
      const result = await apiGet<{ schema: string; items: Listing[] }>(
        "/api/plaza/listings",
        signal,
      );
      if (
        !result ||
        result.schema !== "model_listings_v1" ||
        !Array.isArray(result.items) ||
        !result.items.every(
          (row) =>
            typeof row.model === "string" &&
            typeof row.listed === "boolean" &&
            Number.isSafeInteger(row.revision) &&
            row.revision > 0,
        )
      )
        throw Error("Invalid listing catalog");
      return new Map(result.items.map((row) => [row.model, row]));
    },
  });
  const row =
    query.isError || !query.data
      ? undefined
      : (query.data.get(model) ?? {
          model,
          listed: true,
          revision: 0,
          updated_at: 0,
        });
  const mutation = useMutation({
    retry: false,
    mutationFn: async (input: Listing) => {
      assertTokenSession(identity);
      await apiPut("/api/plaza/listings", {
        model,
        listed: !input.listed,
        expected_revision: input.revision,
      });
    },
    onSettled: () => {
      for (const key of [
        "model-listings",
        "plaza-models",
        "plaza-model",
        "plaza-filters",
        "plaza-rank",
        "service-group-configuration",
        "public-status-overview",
      ])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
  return (
    <div className="sm-listing-control">
      <button
        type="button"
        className="system-switch"
        role="switch"
        aria-checked={row?.listed ?? false}
        disabled={!writable || !row || mutation.isPending}
        title={
          row
            ? row.listed
              ? text("已上架", "Listed", "مدرج")
              : text("已下架", "Unlisted", "غير مدرج")
            : text("上架状态未确认", "Listing unconfirmed", "الإدراج غير مؤكد")
        }
        aria-label={`${text("调整上架状态", "Change listing", "تغيير الإدراج")} ${model}`}
        onClick={() => {
          mutation.reset();
          setTarget(row!);
        }}
      >
        <span />
      </button>
      {mutation.isError && (
        <small role="alert">
          {text(
            "未确认变更，请刷新核对后重试。",
            "Change unconfirmed; refresh and verify before retrying.",
            "التغيير غير مؤكد؛ حدّث وتحقق قبل المحاولة.",
          )}
        </small>
      )}
      <ConfirmDialog
        open={!!target}
        onOpenChange={(open) => !open && setTarget(null)}
        title={text(
          "确认模型上架变更",
          "Confirm model listing change",
          "تأكيد تغيير إدراج النموذج",
        )}
        description={`${model} · ${text("下架会拒绝新的模型调用；不会修改渠道、价格或已产生的费用。", "Unlisting rejects new calls without changing channels, prices or past charges.", "إلغاء الإدراج يرفض المكالمات الجديدة دون تغيير القنوات أو الأسعار أو الرسوم السابقة.")}`}
        confirmLabel={text("确认变更", "Confirm change", "تأكيد التغيير")}
        onConfirm={() => {
          if (target) mutation.mutate(target);
          setTarget(null);
        }}
      />
    </div>
  );
}
