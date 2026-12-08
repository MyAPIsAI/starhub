import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import { apiGet, apiRequest, ApiError } from "../lib/api/http";
import {
  ROLE_ROOT,
  useSessionQueryIdentity,
  useSystemAccess,
} from "../lib/system-access";
import { useSettingsText } from "./settings-text";

type ImportStatus = {
  configured: boolean;
  interval_seconds: number;
  status: {
    source: string;
    revision: number;
    imported_at: number;
    checked_at: number;
    bindings: unknown[];
  };
};
type TakeoverPreview = {
  resource_revision: number;
  channel_revision: number;
  previous_snapshot: string;
  retired_resources: string[];
  revoked_channel_ids: string[];
  revoked_routes: number;
  channels: { id: string; name: string }[];
  resources: { id: string; canonicalModel: string }[];
  review_digest: string;
};

export function ResourceEntrySync({
  revision,
  hasSnapshot,
}: {
  revision?: number;
  hasSnapshot: boolean;
}) {
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const root = useSystemAccess((state) => state.role === ROLE_ROOT);
  const client = useQueryClient();
  const status = useQuery({
    queryKey: ["resource-entry-import", identity],
    retry: false,
    queryFn: ({ signal }) =>
      apiGet<ImportStatus>("/api/resource/entry-import", signal),
  });
  const [preview, setPreview] = useState<TakeoverPreview | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [notice, setNotice] = useState("");
  const invalidate = async () => {
    for (const key of [
      "resource-entry-import",
      "resource-catalog",
      "resource-publication-context",
      "resource-publication-state",
      "admin-channels",
      "admin-audit",
    ])
      await client.invalidateQueries({ queryKey: [key] });
  };
  const action = useMutation({
    retry: false,
    mutationFn: async (kind: "sync" | "preview" | "takeover") => {
      const path =
        kind === "sync"
          ? ""
          : kind === "preview"
            ? "/takeover-preview"
            : "/takeover";
      return apiRequest<TakeoverPreview>(`/api/resource/entry-import${path}`, {
        method: "POST",
        body: JSON.stringify(
          kind === "takeover" ? { review_digest: preview?.review_digest } : {},
        ),
      });
    },
    onSuccess: async (result, kind) => {
      if (kind === "preview") {
        setPreview(result);
        setAccepted(false);
        return;
      }
      setPreview(null);
      setNotice(
        text(
          "资源已同步，尚未自动发布。",
          "Resources synchronized. Publication remains separate.",
          "تمت مزامنة الموارد. يبقى النشر خطوة منفصلة.",
        ),
      );
      await invalidate();
    },
    onError: (_error, kind) => {
      if (kind === "takeover") {
        setPreview(null);
        setAccepted(false);
      }
    },
  });
  const run = (kind: "sync" | "preview" | "takeover") => {
    setNotice("");
    action.mutate(kind);
  };
  const configured = status.data?.configured && !status.error;
  const state = status.data?.status ?? {
    source: "",
    revision: 0,
    imported_at: 0,
    checked_at: 0,
    bindings: [],
  };
  const interval = status.data?.interval_seconds ?? 0;
  const legacy = hasSnapshot && status.data?.status.imported_at === 0;
  const stale = Boolean(preview && preview.resource_revision !== revision);
  const failure =
    action.error instanceof ApiError && action.error.status === 409
      ? text(
          "目录所有权或版本已变化。旧目录请先预览接管；已有预览请重新生成。",
          "Catalog ownership or version changed. Preview legacy takeover, or generate a fresh preview.",
          "تغيرت ملكية الدليل أو نسخته. عاين نقل الدليل القديم أو أنشئ معاينة جديدة.",
        )
      : action.error instanceof ApiError && action.error.status === 503
        ? text(
            "同步连接或接管备份尚未配置，请检查服务配置。",
            "The import connection or takeover backup is not configured. Check the service configuration.",
            "اتصال الاستيراد أو النسخ الاحتياطي للنقل غير مهيأ. تحقق من إعدادات الخدمة.",
          )
        : text(
            "同步失败，现有目录保留。请检查来源配置后重试。",
            "Synchronization failed; existing inventory was preserved. Check source configuration and retry.",
            "فشلت المزامنة وحُفظ المخزون الحالي. تحقق من إعدادات المصدر وأعد المحاولة.",
          );
  return (
    <section
      className="ri-boundary ri-entry-sync"
      aria-label={text(
        "资源录入同步",
        "Resource entry synchronization",
        "مزامنة إدخال الموارد",
      )}
    >
      <div className="ri-actions">
        <strong>
          {text(
            "资源录入同步",
            "Resource entry synchronization",
            "مزامنة إدخال الموارد",
          )}
        </strong>
        <div className="ri-actions">
          <Button
            disabled={!configured || action.isPending}
            onClick={() => run("sync")}
          >
            {text(
              "同步资源录入",
              "Synchronize resource entries",
              "مزامنة إدخالات الموارد",
            )}
          </Button>
          {root && legacy && (
            <Button
              disabled={!configured || action.isPending}
              onClick={() => run("preview")}
            >
              {text(
                "预览接管旧目录",
                "Preview legacy takeover",
                "معاينة نقل الدليل القديم",
              )}
            </Button>
          )}
          <Button
            disabled={status.isFetching || action.isPending}
            onClick={() => {
              void status.refetch();
            }}
          >
            {text(
              "刷新同步状态",
              "Refresh synchronization status",
              "تحديث حالة المزامنة",
            )}
          </Button>
        </div>
      </div>
      <p className="ri-sync-summary">
        {status.error
          ? text(
              "无法读取同步状态，服务可能尚未更新。",
              "Synchronization status is unavailable; the service may need updating.",
              "حالة المزامنة غير متاحة؛ قد تحتاج الخدمة إلى تحديث.",
            )
          : status.isPending
            ? text(
                "正在读取同步状态…",
                "Loading synchronization status…",
                "جارٍ تحميل حالة المزامنة…",
              )
            : !configured
              ? text(
                  "尚未配置资源录入连接。",
                  "Resource entry connection is not configured.",
                  "لم يتم إعداد اتصال إدخال الموارد.",
                )
              : state.imported_at === 0
                ? text(
                    "已配置连接，尚未成功同步。",
                    "Connection configured; no successful synchronization yet.",
                    "تم إعداد الاتصال؛ لم تنجح المزامنة بعد.",
                  )
                : text(
                    `已同步来源 ${state.source}，修订 ${state.revision}。`,
                    `Synchronized source ${state.source}, revision ${state.revision}.`,
                    `تمت مزامنة المصدر ${state.source}، المراجعة ${state.revision}.`,
                  )}
        {configured && (
          <>
            {" · "}
            {interval === 0
              ? text(
                  "当前为手动同步；同步后仍需单独配置投放和发布。",
                  "Manual synchronization. Placements and publication remain separate.",
                  "المزامنة يدوية. تبقى إعدادات النشر والتفعيل منفصلة.",
                )
              : text(
                  `自动同步间隔 ${interval} 秒。`,
                  `Automatic synchronization every ${interval} seconds.`,
                  `مزامنة تلقائية كل ${interval} ثانية.`,
                )}
          </>
        )}
      </p>
      {action.isPending && (
        <p role="status">
          {text("正在处理…", "Processing…", "جارٍ المعالجة…")}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {action.error && <p role="alert">{failure}</p>}
      <Modal
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open && !action.isPending) {
            setPreview(null);
            setAccepted(false);
            action.reset();
          }
        }}
        title={text(
          "接管旧资源目录",
          "Take over legacy inventory",
          "نقل ملكية المخزون القديم",
        )}
        description={text(
          "提交前自动备份。旧目录归档，相关托管路由撤销；已有渠道凭据和发布历史保留。",
          "A backup is created before commit. Legacy inventory is archived and affected managed routes are revoked; existing channel credentials and publication history are retained.",
          "تُنشأ نسخة احتياطية قبل التنفيذ. يُؤرشف المخزون القديم وتُلغى المسارات المُدارة المتأثرة مع الاحتفاظ ببيانات اعتماد القنوات وسجل النشر.",
        )}
        footer={
          <>
            <Button
              disabled={action.isPending}
              onClick={() => {
                setPreview(null);
                action.reset();
              }}
            >
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            <Button
              disabled={!accepted || stale || action.isPending}
              onClick={() => run("takeover")}
            >
              {text(
                "备份并接管",
                "Back up and take over",
                "نسخ احتياطي ونقل الملكية",
              )}
            </Button>
          </>
        }
      >
        {preview && (
          <div className="ri-entry-review">
            <p>
              {text("旧快照", "Legacy snapshot", "اللقطة القديمة")}:{" "}
              {preview.previous_snapshot}
            </p>
            <p>
              {text(
                "退出当前目录的资源",
                "Resources leaving active inventory",
                "الموارد الخارجة من المخزون النشط",
              )}
              : {preview.retired_resources.length}
            </p>
            <ul>
              {preview.retired_resources.map((id) => (
                <li key={id}>
                  <bdi>{id}</bdi>
                </li>
              ))}
            </ul>
            <p>
              {text(
                "撤销托管路由",
                "Managed routes to revoke",
                "المسارات المُدارة المراد إلغاؤها",
              )}
              : {preview.revoked_routes}
            </p>
            <p>
              {text("受影响渠道", "Affected channels", "القنوات المتأثرة")}:{" "}
              <bdi>{preview.revoked_channel_ids.join(", ") || "—"}</bdi>
            </p>
            <p>
              {text(
                "新录入渠道及资源",
                "Incoming channels and resources",
                "القنوات والموارد الواردة",
              )}
              : {preview.channels.length} / {preview.resources.length}
            </p>
            <ul>
              {preview.channels.map((row) => (
                <li key={row.id}>{row.name}</li>
              ))}
            </ul>
            <ul>
              {preview.resources.map((row) => (
                <li key={row.id}>
                  <bdi>{row.canonicalModel}</bdi>
                </li>
              ))}
            </ul>
            <label>
              <input
                type="checkbox"
                checked={accepted}
                onChange={(event) => setAccepted(event.target.checked)}
              />{" "}
              {text(
                "我已核对影响，同意归档旧目录并撤销上述路由。",
                "I reviewed the impact and approve archiving legacy inventory and revoking these routes.",
                "راجعت التأثير وأوافق على أرشفة المخزون القديم وإلغاء هذه المسارات.",
              )}
            </label>
            {stale && (
              <p role="alert">
                {text(
                  "目录已变化，请取消后重新预览。",
                  "Inventory changed. Cancel and preview again.",
                  "تغير المخزون. ألغِ العملية وأنشئ معاينة جديدة.",
                )}
              </p>
            )}
          </div>
        )}
      </Modal>
    </section>
  );
}
