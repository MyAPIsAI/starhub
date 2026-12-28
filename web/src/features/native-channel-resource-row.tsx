import { useState } from "react";
import { Activity } from "lucide-react";
import { Button } from "../components/ui/button";
import { useSetChannelResourceStatus } from "../lib/api/channel";
import type { DirectoryResource } from "../lib/system-channel-directory";
import { ChannelProbeControls } from "./channel-probe-controls";
import { ModelRowMenu } from "./model-row-menu";
import { useSettingsText } from "./settings-text";

export function NativeChannelResourceRow({
  resource,
  groupNames,
  byChannel,
  onEdit,
  onNotice,
}: {
  resource: DirectoryResource;
  groupNames: Map<string, string>;
  byChannel: boolean;
  onEdit: () => void;
  onNotice: (message: string, failed?: boolean) => void;
}) {
  const { text } = useSettingsText();
  const mutation = useSetChannelResourceStatus();
  const [pending, setPending] = useState(false);
  const upstream = resource.upstreamModels;
  const probeModel =
    upstream?.length === 1 &&
    resource.channel.models
      .split(",")
      .map((id) => id.trim())
      .includes(upstream[0])
      ? upstream[0]
      : undefined;
  const probe = probeModel
    ? Object.values(resource.channel.protocol_probes ?? {})
        .filter(
          (entry) =>
            entry.model === probeModel && entry.scope !== "protected_skip",
        )
        .sort((left, right) => right.checked_at - left.checked_at)[0]
    : undefined;
  const readOnlyProbe = probe?.scope === "catalog" || probe?.scope === "local";
  const unknown = text("未确认", "Unconfirmed", "غير مؤكد");
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotice(
        text("已复制到剪贴板", "Copied to clipboard", "نُسخ إلى الحافظة"),
      );
    } catch {
      onNotice(
        text(
          "复制失败，请重试。",
          "Copy failed. Retry.",
          "فشل النسخ. أعد المحاولة.",
        ),
        true,
      );
    }
  };
  const toggle = async () => {
    if (pending || mutation.isPending || resource.enabled === undefined) return;
    setPending(true);
    try {
      await mutation.mutateAsync({
        id: resource.channel.id,
        model: resource.model,
        enabled: !resource.enabled,
      });
      onNotice(
        text(
          "资源状态已更新",
          "Resource status updated",
          "تم تحديث حالة المورد",
        ),
      );
    } catch {
      onNotice(
        text(
          "状态更新失败，请刷新核对后重试。",
          "Status update failed. Refresh to check before retrying.",
          "تعذر تحديث الحالة. حدّث للتحقق قبل إعادة المحاولة.",
        ),
        true,
      );
    } finally {
      setPending(false);
    }
  };
  const label = byChannel
    ? upstream?.join(" / ") || unknown
    : resource.channel.name;
  return (
    <div className="scd-resource-grid" data-native-resource={resource.model}>
      <div className="scd-resource-name">
        <strong>
          <bdi>{label}</bdi>
        </strong>
        <small>
          <bdi>
            #{resource.channel.id} · {resource.model}
          </bdi>
        </small>
      </div>
      <span
        data-column={text("映射标准模型", "Standard model", "النموذج القياسي")}
      >
        <bdi>{resource.model}</bdi>
      </span>
      <span
        className="system-badges scd-groups"
        data-column={text("服务分组", "Service groups", "مجموعات الخدمة")}
      >
        {resource.groups?.length
          ? resource.groups.map((id) => (
              <span key={id} title={id}>
                <bdi>{groupNames.get(id) || id}</bdi>
              </span>
            ))
          : unknown}
      </span>
      <span
        className="scd-resource-health"
        data-health={
          probe
            ? !probe.ok
              ? "failed"
              : readOnlyProbe
                ? "unknown"
                : "success"
            : "unknown"
        }
        data-column={text("探活状态", "Probe status", "حالة الفحص")}
        title={
          probe
            ? `${probe.protocol} · ${probe.code || probe.http_status}`
            : undefined
        }
      >
        {!probe ? (
          text("未探测", "Not probed", "لم يُفحص")
        ) : readOnlyProbe ? (
          probe.ok ? (
            text(
              "仅目录／本地检查",
              "Catalog/local check only",
              "فحص الدليل أو محلي فقط",
            )
          ) : (
            text(
              "目录／本地检查失败",
              "Catalog/local check failed",
              "فشل فحص الدليل أو الفحص المحلي",
            )
          )
        ) : probe.ok ? (
          <>
            <i aria-hidden="true" />
            {probe.elapsed_ms} {text("毫秒", "ms", "مللي ثانية")}
          </>
        ) : (
          text("探测失败", "Probe failed", "فشل الفحص")
        )}
      </span>
      <div className="scd-row-actions">
        {probeModel ? (
          <ChannelProbeControls
            channel={resource.channel}
            compact
            model={probeModel}
          />
        ) : (
          <Button
            variant="ghost"
            size="icon"
            disabled
            aria-label={text(
              "上游映射未确认，暂不能探测",
              "Upstream mapping unconfirmed; probe unavailable",
              "تعيين المزود غير مؤكد؛ الفحص غير متاح",
            )}
          >
            <Activity size={14} />
          </Button>
        )}
        {resource.enabled === undefined ? (
          <span
            className="scd-unknown-status"
            aria-label={text(
              "资源状态未确认",
              "Resource state unconfirmed",
              "حالة المورد غير مؤكدة",
            )}
          >
            —
          </span>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className="scd-resource-switch"
            role="switch"
            aria-checked={resource.enabled === true}
            data-channel-status={resource.enabled ? "enabled" : "closed"}
            disabled={
              pending || mutation.isPending || resource.channel.status !== 1
            }
            aria-label={`${text("启用资源", "Enable resource", "تفعيل المورد")} ${resource.model} · ${resource.channel.name}`}
            onClick={() => void toggle()}
          >
            <span aria-hidden="true" />
          </Button>
        )}
        <ModelRowMenu
          model={resource.model}
          triggerLabel={`${text("更多资源操作", "More resource actions", "المزيد من إجراءات المورد")} ${resource.model} · ${resource.channel.name}`}
          actions={[
            {
              label: text("编辑渠道", "Edit channel", "تحرير القناة"),
              run: onEdit,
            },
            {
              label: text(
                "复制标准模型 ID",
                "Copy standard model ID",
                "نسخ معرف النموذج القياسي",
              ),
              run: () => void copy(resource.model),
            },
            {
              label: text(
                "复制上游模型",
                "Copy upstream models",
                "نسخ نماذج المزود",
              ),
              disabled: !upstream?.length,
              run: () => void copy(upstream?.join(",") ?? ""),
            },
          ]}
        />
      </div>
    </div>
  );
}
