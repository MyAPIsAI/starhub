import { Input } from "../components/ui/primitives";
import type { ChannelInput } from "../lib/api/channel";
import { newChannelDraft } from "../lib/channel-editor";
import { useSettingsText } from "./settings-text";

export function ChannelTrafficFields({
  draft,
  onChange,
}: {
  draft: ChannelInput;
  onChange: (next: ChannelInput) => void;
}) {
  const { text } = useSettingsText();
  const policy = {
    ...newChannelDraft().traffic_policy!,
    ...draft.traffic_policy,
  };
  const fields = [
    [
      "max_concurrency",
      text(
        "单进程最大并发",
        "Max concurrency per process",
        "أقصى تزامن لكل عملية",
      ),
      100000,
    ],
    [
      "first_byte_timeout_ms",
      text(
        "首字节超时（毫秒）",
        "First-byte timeout (ms)",
        "مهلة أول بايت (مللي ثانية)",
      ),
      300000,
    ],
    [
      "total_timeout_ms",
      text(
        "总超时（毫秒）",
        "Total timeout (ms)",
        "المهلة الإجمالية (مللي ثانية)",
      ),
      300000,
    ],
    [
      "slow_response_threshold_ms",
      text(
        "慢响应阈值（毫秒）",
        "Slow-response threshold (ms)",
        "عتبة الاستجابة البطيئة (مللي ثانية)",
      ),
      300000,
    ],
    [
      "slow_response_consecutive",
      text(
        "连续慢响应次数",
        "Consecutive slow responses",
        "عدد الاستجابات البطيئة المتتالية",
      ),
      10000,
    ],
    [
      "cooldown_seconds",
      text("冷却时间（秒）", "Cooldown (seconds)", "مدة التهدئة (ثوانٍ)"),
      86400,
    ],
  ] as const;
  return (
    <details className="native-channel-advanced native-channel-wide">
      <summary>
        {text(
          "高级设置 · 外部关联与流量限制",
          "Advanced settings · References and traffic",
          "إعدادات متقدمة · المراجع وحركة المرور",
        )}
      </summary>
      <div className="native-channel-advanced-fields">
        <label htmlFor="native-channel-external-id">
          {text("外部渠道编号", "External channel ID", "معرّف القناة الخارجية")}
          <Input
            id="native-channel-external-id"
            dir="ltr"
            maxLength={128}
            value={draft.external_channel_id ?? ""}
            onChange={(event) =>
              onChange({ ...draft, external_channel_id: event.target.value })
            }
          />
        </label>
        <label htmlFor="native-channel-endpoint-code">
          {text("端点代号", "Endpoint code", "رمز نقطة النهاية")}
          <Input
            id="native-channel-endpoint-code"
            dir="ltr"
            maxLength={128}
            value={draft.endpoint_code ?? ""}
            onChange={(event) =>
              onChange({ ...draft, endpoint_code: event.target.value })
            }
          />
        </label>
        <fieldset className="native-channel-traffic native-channel-wide">
          <legend>
            {text(
              "渠道并发与超时",
              "Channel concurrency and timeouts",
              "التزامن والمهل للقناة",
            )}
          </legend>
          <div className="native-channel-traffic-grid">
            {fields.map(([id, label, max]) => (
              <label key={id} htmlFor={`native-channel-${id}`}>
                {label}
                <Input
                  id={`native-channel-${id}`}
                  type="number"
                  dir="ltr"
                  min={0}
                  max={max}
                  step={1}
                  value={policy[id]}
                  onChange={(event) =>
                    onChange({
                      ...draft,
                      traffic_policy: {
                        ...policy,
                        [id]: Number(event.target.value),
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
          <p className="native-channel-hint">
            {text(
              "首字节超时和总超时最多可填 300000 毫秒（300 秒）。0 表示沿用网关限制。后三项均大于 0 时，连续慢响应会让新请求暂时跳过此渠道。",
              "First-byte and total timeouts allow up to 300000 ms (300 s). Zero inherits gateway limits. When all three slow-response values are positive, consecutive slow responses temporarily exclude this channel from new requests.",
              "الحد الأقصى لمهلة أول بايت والمهلة الإجمالية 300000 مللي ثانية (300 ثانية). الصفر يرث حدود البوابة. عند تفعيل القيم الثلاث للبطء، تستبعد الاستجابات البطيئة المتتالية القناة مؤقتًا من الطلبات الجديدة.",
            )}
          </p>
          <p className="native-channel-hint">
            {text(
              "慢响应按上游首个响应体字节耗时统计。限制作用于本进程 HTTP 调用与任务提交；任务执行、轮询和 WebSocket 沿用原规则。",
              "Slow responses measure the first upstream body byte. Limits cover HTTP calls and task submissions in this process; task execution, polling and WebSocket retain their existing rules.",
              "يُقاس البطء بزمن أول بايت من جسم رد المنبع. تنطبق الحدود على استدعاءات HTTP وإرسال المهام في هذه العملية؛ يظل تنفيذ المهام واستطلاعها وWebSocket وفق القواعد الحالية.",
            )}
          </p>
        </fieldset>
      </div>
    </details>
  );
}
