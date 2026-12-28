import { Drawer } from "../components/ui/overlay";
import { useState } from "react";
import { Activity, PanelRightOpen } from "lucide-react";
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
  onInstances,
  onNotice,
}: {
  resource: DirectoryResource;
  groupNames: Map<string, string>;
  byChannel: boolean;
  onEdit: () => void;
  onInstances: () => void;
  onNotice: (message: string, failed?: boolean) => void;
}) {
  const { text } = useSettingsText();
  const mutation = useSetChannelResourceStatus();
  const [details, setDetails] = useState(false);
  const [pending, setPending] = useState(false);
  const upstream = resource.upstreamModels;
  const probeModel =
    !resource.channel.local_resources &&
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
        <Button
          aria-label={`${text("资源详情", "Resource details", "تفاصيل المورد")} ${resource.model}`}
          variant="ghost"
          size="icon"
          onClick={() => setDetails(true)}
        >
          <PanelRightOpen size={15} />
        </Button>
        <Drawer
          open={details}
          onOpenChange={setDetails}
          title={text("资源详情", "Resource details", "تفاصيل المورد")}
          description={`${resource.channel.name} · ${resource.model}`}
          footer={
            resource.channel.local_resources ? (
              <Button
                onClick={() => {
                  setDetails(false);
                  onInstances();
                }}
              >
                {text(
                  "查看独立实例",
                  "View individual instances",
                  "عرض المثيلات المستقلة",
                )}
              </Button>
            ) : (
              <Button
                onClick={() => {
                  setDetails(false);
                  onEdit();
                }}
              >
                {text("编辑所属渠道", "Edit parent channel", "تحرير القناة")}
              </Button>
            )
          }
        >
          <dl className="scd-facts">
            {[
              [
                text("上游映射", "Upstream mapping", "تعيين المنبع"),
                upstream?.join(" · "),
              ],
              [
                text("标准模型", "Standard model", "النموذج القياسي"),
                resource.model,
              ],
              [
                text("启用状态", "Enabled state", "حالة التفعيل"),
                resource.enabled === undefined
                  ? unknown
                  : resource.enabled
                    ? text("启用", "Enabled", "مفعّل")
                    : text("关闭", "Closed", "مغلق"),
              ],
              [
                text("服务分组", "Service groups", "المجموعات"),
                resource.groups
                  ?.map((id) => groupNames.get(id) || id)
                  .join(" · "),
              ],
              [
                text(
                  "最近探测协议",
                  "Latest probe protocol",
                  "بروتوكول آخر فحص",
                ),
                probe?.protocol,
              ],
              [
                text("最近探测时间", "Latest probe time", "وقت آخر فحص"),
                probe?.checked_at
                  ? new Date(probe.checked_at * 1000).toISOString()
                  : "",
              ],
              [
                text("探测结果", "Probe result", "نتيجة الفحص"),
                probe
                  ? `${readOnlyProbe ? text("目录／本地", "Catalog/local", "محلي") : "HTTP"} · ${probe.code || probe.http_status} · ${probe.elapsed_ms} ms`
                  : "",
              ],
            ].map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>
                  <bdi>{value || unknown}</bdi>
                </dd>
              </div>
            ))}
          </dl>
          <p>
            {text(
              "此处显示渠道与标准模型的资源映射。实例级路由、权重及继承来源未确认。",
              "This view shows the channel-to-model mapping. Instance-level routing, weight and inheritance are unconfirmed.",
              "يعرض هذا القسم تعيين القناة إلى النموذج. لا تتوفر معلومات مؤكدة عن التوجيه والوزن والوراثة على مستوى المثيل.",
            )}
          </p>
        </Drawer>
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
        {resource.channel.local_resources ? (
          <Button size="small" variant="secondary" onClick={onInstances}>
            {text("实例启停", "Instance controls", "ضوابط المثيل")}
          </Button>
        ) : resource.enabled === undefined ? (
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
