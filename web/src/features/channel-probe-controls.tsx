import { ConsoleTime as ConsoleTimestamp } from "../components/console-time";
import { useState } from "react";
import { Activity } from "lucide-react";
import { Button } from "../components/ui/button";
import {
  useTestChannel,
  type AdminChannel,
  type ChannelTestResult,
} from "../lib/api/admin";
import { useSessionQueryIdentity } from "../lib/system-access";
import { ArkImageProbe } from "./ark-image-probe";
import { ArkVideoProbe } from "./ark-video-probe";
import { ChannelProbeResult } from "./channel-probe-result";
import { useSettingsText } from "./settings-text";
import {
  defaultChannelProbeProtocol,
  isChannelVideoModel,
  isChannelImageModel,
} from "./channel-media-models";
import "./channel-probe-controls.css";
import { Modal } from "../components/ui/overlay";

export function ChannelProbeControls({
  channel,
  compact = false,
  model,
}: {
  channel: AdminChannel;
  compact?: boolean;
  model?: string;
}) {
  const identity = useSessionQueryIdentity();
  // Keep temporary images scoped to the tested connection and signed-in session.
  const signature = JSON.stringify([
    identity,
    channel.type,
    channel.base_url,
    channel.api_version,
    channel.models,
    channel.model_capabilities,
    channel.task_plugin_id,
    model,
  ]);
  return (
    <ProbeControls
      key={signature}
      channel={channel}
      compact={compact}
      model={model}
    />
  );
}

function ProbeControls({
  channel,
  compact,
  model,
}: {
  channel: AdminChannel;
  compact: boolean;
  model?: string;
}) {
  const { text } = useSettingsText();
  const test = useTestChannel();
  const [result, setResult] = useState<ChannelTestResult>();
  const [image, setImage] = useState<ChannelTestResult>();
  const [probeOpen, setProbeOpen] = useState(false);
  const [probeModel, setProbeModel] = useState(
    model ?? channel.models.split(",")[0]?.trim() ?? "",
  );
  const [protocol, setProtocol] = useState(
    defaultChannelProbeProtocol(channel, probeModel),
  );
  const hasPreviousResult =
    !!result &&
    Object.values(channel.protocol_probes ?? {}).some(
      (entry) =>
        entry.model === result.model &&
        entry.protocol === result.protocol &&
        entry.scope !== "protected_skip",
    );
  const imagePending = test.isPending && test.variables?.mode === "image";
  const hasVideo =
    (channel.type === 32 || channel.type === 1) &&
    channel.models
      .split(",")
      .some((id) => isChannelVideoModel(channel, id.trim()));
  const run = (model?: string, mode?: "image", selectedProtocol?: string) => {
    if (test.isPending) return;
    setResult(undefined);
    if (mode === "image") setImage(undefined);
    const finish = (response: ChannelTestResult) => {
      const { image_data: _inline, ...summary } = response;
      setResult(summary);
      if (mode === "image") setImage(response);
    };
    test.mutate(
      { id: channel.id, model, mode, protocol: selectedProtocol },
      {
        onSuccess: finish,
        onError: (error) =>
          finish({
            ok: false,
            model: model || channel.models.split(",")[0],
            scope: mode === "image" ? "image" : "",
            code: mode === "image" ? "image_probe_result_uncertain" : undefined,
            elapsed_ms: 0,
            status: channel.status,
            message:
              error instanceof Error
                ? error.message
                : text(
                    "测试请求失败",
                    "Test request failed",
                    "فشل طلب الاختبار",
                  ),
          }),
      },
    );
  };
  const mediaActions = (
    <>
      <ArkImageProbe
        channel={channel}
        disabled={test.isPending}
        pending={imagePending}
        result={image}
        onRelease={() => {
          setImage((previous) =>
            previous?.image_data
              ? {
                  ...previous,
                  image_data: undefined,
                  preview_status: "not_saved",
                }
              : previous,
          );
          if (!test.isPending) test.reset();
        }}
        onProbe={(model) => run(model, "image")}
      />
      <ArkVideoProbe channel={channel} disabled={test.isPending} />
    </>
  );
  return (
    <div
      className={`channel-probe-controls${hasVideo ? " channel-probe-controls--video" : ""}${compact ? " channel-probe-controls--compact" : ""}`}
    >
      <div className="channel-probe-actions">
        <Button
          size={compact ? "icon" : "small"}
          aria-label={
            compact
              ? `${text("测试渠道连接", "Test channel connection", "اختبار اتصال القناة")} ${channel.name}${model ? ` · ${model}` : ""}`
              : undefined
          }
          disabled={test.isPending}
          onClick={() => setProbeOpen(true)}
        >
          <Activity size={14} aria-hidden="true" />
          {!compact &&
            (test.isPending && !imagePending
              ? text("测试中…", "Testing…", "اختبار…")
              : text("测试连通", "Test", "اختبار"))}
        </Button>
        {!compact && mediaActions}
      </div>
      <Modal
        open={probeOpen}
        onOpenChange={(open) => !test.isPending && setProbeOpen(open)}
        title={text(
          "渠道连接测试",
          "Channel connection test",
          "اختبار اتصال القناة",
        )}
        description={text(
          "选择模型及实际请求格式。测试可能产生上游费用，结果只代表所选模型和协议。",
          "Choose a model and wire protocol. Tests may incur upstream charges; results apply only to that model and protocol.",
          "اختر النموذج وبروتوكول الطلب. قد يترتب على الاختبار رسوم ويخص النموذج والبروتوكول المحددين فقط.",
        )}
        footer={
          <>
            <Button
              disabled={test.isPending}
              onClick={() => setProbeOpen(false)}
            >
              {text("关闭", "Close", "إغلاق")}
            </Button>
            <Button
              variant="primary"
              disabled={test.isPending || !probeModel}
              onClick={() => run(probeModel, undefined, protocol)}
            >
              {text(
                "开始连接测试",
                "Run connection test",
                "بدء اختبار الاتصال",
              )}
            </Button>
          </>
        }
      >
        <div className="cm-form">
          <label>
            {text("测试模型", "Test model", "نموذج الاختبار")}
            <select
              aria-label={text("测试模型", "Test model", "نموذج الاختبار")}
              value={probeModel}
              disabled={test.isPending}
              onChange={(event) => {
                const model = event.target.value;
                setProbeModel(model);
                setProtocol(defaultChannelProbeProtocol(channel, model));
                setResult(undefined);
              }}
            >
              {(model ?? channel.models)
                .split(",")
                .map((model) => model.trim())
                .filter(Boolean)
                .map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {text("测试协议", "Test protocol", "بروتوكول الاختبار")}
            <select
              aria-label={text(
                "测试协议",
                "Test protocol",
                "بروتوكول الاختبار",
              )}
              value={protocol}
              disabled={test.isPending}
              onChange={(event) => setProtocol(event.target.value)}
            >
              {(isChannelVideoModel(channel, probeModel) ||
                isChannelImageModel(channel, probeModel)) &&
              (channel.type === 1 || channel.type === 32) ? (
                <option
                  value={
                    isChannelVideoModel(channel, probeModel)
                      ? "VideoTasks"
                      : "ImageModels"
                  }
                >
                  {text(
                    "媒体模型（只读检查）",
                    "Media model (read-only check)",
                    "نموذج وسائط (فحص للقراءة فقط)",
                  )}
                </option>
              ) : (
                <>
                  <option value="">
                    {text(
                      "渠道原生协议",
                      "Channel native protocol",
                      "بروتوكول القناة الأصلي",
                    )}
                  </option>
                  <option value="OpenAI">
                    OpenAI Chat (/v1/chat/completions)
                  </option>
                  {channel.type !== 3 && (
                    <>
                      <option value="Responses">
                        OpenAI Responses (/v1/responses)
                      </option>
                      <option value="Anthropic">
                        Anthropic (/v1/messages)
                      </option>
                      <option value="Gemini">Gemini (generateContent)</option>
                    </>
                  )}
                </>
              )}
            </select>
          </label>
        </div>
        {compact && <div className="channel-probe-actions">{mediaActions}</div>}
        {result && (
          <>
            <p>
              <bdi>{result.model}</bdi> ·{" "}
              {result.protocol ||
                text("渠道原生协议", "Native protocol", "البروتوكول الأصلي")}
            </p>
            <ChannelProbeResult
              result={result}
              hasPreviousResult={hasPreviousResult}
            />
          </>
        )}
        {!!Object.keys(channel.protocol_probes ?? {}).length && (
          <details>
            <summary>
              {text(
                "已保存的协议测试",
                "Saved protocol tests",
                "اختبارات البروتوكول المحفوظة",
              )}
            </summary>
            <ul>
              {Object.values(channel.protocol_probes ?? {}).map((entry) => (
                <li key={`${entry.model}/${entry.protocol}`}>
                  <bdi>
                    {entry.model} · {entry.protocol}
                  </bdi>{" "}
                  ·{" "}
                  {entry.code === "image_probe_result_uncertain"
                    ? text("未确认", "Unconfirmed", "غير مؤكدة")
                    : entry.scope === "protected_skip"
                      ? text("未执行", "Not run", "لم يُنفذ")
                      : entry.ok
                        ? text("成功", "Passed", "نجح")
                        : text("失败", "Failed", "فشل")}{" "}
                  · {entry.elapsed_ms} ms ·{" "}
                  <ConsoleTimestamp value={entry.checked_at * 1000} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </Modal>
      {!compact && result?.protocol && (
        <small>
          <bdi>
            {result.model} · {result.protocol}
          </bdi>
        </small>
      )}
      {!compact && result && (
        <ChannelProbeResult
          result={result}
          compact
          hasPreviousResult={hasPreviousResult}
        />
      )}
      {!compact && hasVideo && (
        <details className="channel-probe-video">
          <summary>
            {text("视频接入", "Video integration", "ربط الفيديو")}
          </summary>
          <p>
            {text(
              "测试连通只读取视频任务接口或模型目录，不生成视频。“生成视频”会按所选协议提交计费测试任务，并自动查询结果。",
              "Connectivity tests read the video task API or model catalog without generating video. Generate video submits a paid test task using the selected protocol and polls its result.",
              "يقرأ اختبار الاتصال واجهة مهام الفيديو أو دليل النماذج دون توليد فيديو. يرسل توليد الفيديو مهمة مدفوعة بالبروتوكول المحدد ويتابع نتيجتها.",
            )}
          </p>
          <code dir="ltr">POST /v1/video/generations</code>
          <code dir="ltr">GET /v1/video/generations/&#123;id&#125;</code>
        </details>
      )}
    </div>
  );
}
