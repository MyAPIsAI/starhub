import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/primitives";
import { Modal } from "../components/ui/overlay";
import type { AdminChannel } from "../lib/api/admin";
import {
  useCreateChannel,
  useChannelConfiguration,
  useUpdateChannel,
  type ChannelInput,
} from "../lib/api/channel";
import {
  useTaskPlugins,
  TASK_PLUGIN_CHANNEL_TYPE,
} from "../lib/api/task-plugin";
import { newChannelDraft, selectedChannelModels } from "../lib/channel-editor";
import { channelTypeOption, channelTypeOptions } from "../lib/channel-types";
import { useSessionQueryIdentity } from "../lib/system-access";
import { ChannelGroupPicker } from "./channel-group-picker";
import { ChannelModelDiscovery } from "./channel-model-discovery";
import { ChannelRoutingNotice } from "./channel-routing-notice";
import { ChannelTrafficFields } from "./channel-traffic-fields";
import { TaskPluginChannel } from "./task-plugin-channel";
import { useSettingsText } from "./settings-text";
import "./native-channel-editor.css";

export function NativeChannelEditor(props: {
  initialValue: ChannelInput;
  channel?: AdminChannel;
  channelId?: number;
  onClose: () => void;
  onAfterClose?: () => void;
}) {
  const identity = useSessionQueryIdentity();
  return <ChannelEditor key={JSON.stringify(identity)} {...props} />;
}

function ChannelEditor({
  initialValue,
  channel,
  channelId,
  onClose,
  onAfterClose,
}: {
  initialValue: ChannelInput;
  channel?: AdminChannel;
  channelId?: number;
  onClose: () => void;
  onAfterClose?: () => void;
}) {
  const { text } = useSettingsText();
  const editingId = channelId ?? channel?.id;
  const [draft, setDraft] = useState(initialValue);
  const [showKey, setShowKey] = useState(false);
  const [pluginBusy, setPluginBusy] = useState(false);
  const [error, setError] = useState("");
  const creating = useCreateChannel(),
    updating = useUpdateChannel();
  const plugins = useTaskPlugins();
  const configuration = useChannelConfiguration();
  const nameInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const saving = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const pending = creating.isPending || updating.isPending;
  const type = draft.type ?? 1;
  const pluginUnavailable =
    type === TASK_PLUGIN_CHANNEL_TYPE &&
    (draft.status ?? 1) === 1 &&
    !plugins.data?.some(
      (plugin) => plugin.id === draft.task_plugin_id && plugin.enabled,
    );
  const busy = pending || pluginBusy;
  const close = () => {
    if (!busy) onClose();
  };
  const save = async () => {
    if (
      busy ||
      saving.current ||
      pluginUnavailable ||
      !configuration.data ||
      configuration.isError ||
      configuration.isFetching
    )
      return;
    setError("");
    if (!draft.name.trim()) {
      nameInput.current?.scrollIntoView({ block: "center" });
      nameInput.current?.focus();
      return;
    }
    if (!draft.group?.split(",").some((group) => group.trim())) {
      setError(
        text(
          "至少选择一个启用的分组。",
          "Select at least one enabled group.",
          "اختر مجموعة مفعلة واحدة على الأقل.",
        ),
      );
      return;
    }
    if (
      !channel?.local_resources &&
      !draft.models.split(",").some((model) => model.trim())
    ) {
      setError(
        text(
          "请添加至少一个上游模型。",
          "Add at least one upstream model.",
          "أضف نموذجًا واحدًا على الأقل من المزود.",
        ),
      );
      return;
    }
    if (!draft.supported_protocols?.length) {
      setError(
        text(
          "请至少选择一种客户端请求协议。",
          "Select at least one client request protocol.",
          "اختر بروتوكول طلب عميل واحدًا على الأقل.",
        ),
      );
      return;
    }
    saving.current = true;
    try {
      const input = { ...draft, name: draft.name.trim() };
      if (editingId) await updating.mutateAsync({ ...input, id: editingId });
      else await creating.mutateAsync(input);
      if (mounted.current) onClose();
    } catch {
      if (mounted.current)
        setError(
          text(
            "未能确认保存结果。请刷新渠道列表核对后重试，表单内容已保留。",
            "Save could not be confirmed. Refresh the channel list before retrying. Your draft is preserved.",
            "تعذر تأكيد الحفظ. حدّث قائمة القنوات قبل المحاولة مجددًا. تم الاحتفاظ بالمسودة.",
          ),
        );
    } finally {
      saving.current = false;
    }
  };
  return (
    <Modal
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
      onAfterClose={onAfterClose}
      className="native-channel-editor"
      preventOutsideClose
      title={
        editingId
          ? text("编辑渠道", "Edit channel", "تحرير القناة")
          : text("新增渠道", "New channel", "قناة جديدة")
      }
      description={text(
        "选择协议预设，确认上游地址和支持的模型。",
        "Choose a protocol preset, upstream URL and models.",
        "اختر إعداد البروتوكول وعنوان المزود والنماذج.",
      )}
      footer={
        <>
          {error && (
            <p className="native-channel-save-error" role="alert">
              {error}
            </p>
          )}
          <Button disabled={busy} onClick={close}>
            {text("取消", "Cancel", "إلغاء")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="native-channel-form"
            disabled={
              busy ||
              pluginUnavailable ||
              !configuration.data ||
              configuration.isError ||
              configuration.isFetching
            }
            loading={pending}
          >
            {text("保存渠道", "Save channel", "حفظ القناة")}
          </Button>
        </>
      }
    >
      {configuration.isFetching && (
        <p role="status">
          {text(
            "正在确认渠道配置能力…",
            "Checking channel configuration support…",
            "جارٍ التحقق من دعم إعداد القناة…",
          )}
        </p>
      )}
      {configuration.isError && (
        <p role="alert">
          {text(
            "当前服务未确认支持这些渠道配置，保存已暂停。请同步更新后端后重试。",
            "The server has not confirmed support for these settings. Saving is paused. Update the backend and retry.",
            "لم يؤكد الخادم دعم هذه الإعدادات. الحفظ موقوف. حدّث الخادم وأعد المحاولة.",
          )}{" "}
          <Button size="small" onClick={() => void configuration.refetch()}>
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </p>
      )}
      {editingId && <ChannelRoutingNotice onOpenBindings={close} />}
      <form
        id="native-channel-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="native-channel-form"
      >
        <fieldset disabled={pending} className="native-channel-fields">
          <label htmlFor="native-channel-name">
            {text("渠道名称", "Channel name", "اسم القناة")}
            <Input
              id="native-channel-name"
              ref={nameInput}
              required
              maxLength={128}
              placeholder={text(
                "OpenAI 主渠道",
                "Primary OpenAI channel",
                "قناة OpenAI الأساسية",
              )}
              value={draft.name}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  name: event.target.value,
                }))
              }
            />
          </label>
          <label htmlFor="native-channel-type">
            {text("协议预设", "Protocol preset", "إعداد البروتوكول")}
            <select
              id="native-channel-type"
              value={type}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  type: Number(event.target.value),
                  supported_protocols: newChannelDraft(
                    Number(event.target.value),
                  ).supported_protocols,
                  api_version:
                    Number(event.target.value) === 3
                      ? "2025-04-01-preview"
                      : "",
                  task_plugin_id: 0,
                  model_capabilities: {},
                  model_observations: {},
                }))
              }
            >
              {channelTypeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {text(...option.label)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="native-channel-nature">
            {text("渠道性质", "Channel category", "فئة القناة")}
            <select
              id="native-channel-nature"
              value={draft.category ?? ""}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  category: event.target.value as ChannelInput["category"],
                }))
              }
            >
              {[
                ["", text("未标注", "Unspecified", "غير محددة")],
                [
                  "official",
                  text("原厂", "Official provider", "المزوّد الأصلي"),
                ],
                ["cloud", text("云平台", "Cloud platform", "منصة سحابية")],
                ["self_hosted", text("自建", "Self-hosted", "استضافة ذاتية")],
                ["reseller", text("中转服务", "Reseller", "خدمة وسيطة")],
              ].map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="native-channel-base">
            {text("上游接口地址", "Upstream URL", "عنوان واجهة المزود")}
            <Input
              id="native-channel-base"
              dir="ltr"
              required={type === 3}
              value={draft.base_url ?? ""}
              placeholder={
                type === 3
                  ? "https://your-resource.openai.azure.com"
                  : (channelTypeOption(type)?.defaultBaseURL ??
                    (type === 32
                      ? "https://ark.cn-beijing.volces.com/api/v3"
                      : "https://api.openai.com"))
              }
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  base_url: event.target.value,
                  model_capabilities: {},
                  model_observations: {},
                }))
              }
            />
          </label>
          <div className="native-channel-wide">
            <label htmlFor="native-channel-vendor">
              {text("厂商", "Vendor", "المزوّد")}
              <Input
                id="native-channel-vendor"
                list="native-channel-vendors"
                maxLength={64}
                value={draft.vendor ?? ""}
                placeholder={text(
                  "留空沿用标准模型厂商",
                  "Use model vendor when empty",
                  "استخدام مزوّد النموذج عند تركه فارغًا",
                )}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    vendor: event.target.value,
                  }))
                }
              />
              <datalist id="native-channel-vendors">
                {[
                  "OpenAI",
                  "Anthropic",
                  "Google",
                  "DeepSeek",
                  "Zhipu",
                  "Moonshot",
                  "ByteDance",
                ].map((vendor) => (
                  <option key={vendor} value={vendor} />
                ))}
              </datalist>
            </label>
            <p className="native-channel-hint">
              {text(
                "厂商名称会公开显示在模型广场，用于模型分组。请勿填写密钥或内部信息；更改厂商不会修改协议、地址或价格。",
                "The vendor name is public in the model catalog and vendor filters. Do not enter credentials or internal information. It does not change the protocol, URL or prices.",
                "يظهر اسم المزوّد علنًا في دليل النماذج وتصفياته. لا تُدخل بيانات اعتماد أو معلومات داخلية. لا يغيّر البروتوكول أو العنوان أو الأسعار.",
              )}
            </p>
          </div>
          <label htmlFor="native-channel-key" className="native-channel-wide">
            {text("接口密钥", "API key", "مفتاح الواجهة")}
            <span className="native-channel-secret">
              <Input
                id="native-channel-key"
                type={showKey ? "text" : "password"}
                autoComplete="new-password"
                required={!editingId}
                value={draft.key}
                placeholder={
                  editingId
                    ? text(
                        "留空则不修改",
                        "Leave empty to keep",
                        "اتركه فارغًا للإبقاء",
                      )
                    : "sk-…"
                }
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    key: event.target.value,
                  }))
                }
              />
              <Button
                size="small"
                aria-pressed={showKey}
                onClick={() => setShowKey(!showKey)}
              >
                {showKey
                  ? text("隐藏", "Hide", "إخفاء")
                  : text("显示", "Show", "إظهار")}
              </Button>
            </span>
          </label>
          <fieldset className="native-channel-protocols native-channel-wide">
            <legend>
              {text("支持协议", "Supported protocols", "البروتوكولات المدعومة")}
            </legend>
            {["OpenAI", "Responses", "Anthropic", "Gemini"].map((id) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={draft.supported_protocols?.includes(id) ?? false}
                  disabled={
                    pending ||
                    (id === "Responses" && ![1, 3].includes(type)) ||
                    (type === TASK_PLUGIN_CHANNEL_TYPE && id !== "OpenAI")
                  }
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      supported_protocols: event.target.checked
                        ? [...(current.supported_protocols ?? []), id]
                        : current.supported_protocols?.filter(
                            (value) => value !== id,
                          ),
                    }))
                  }
                />
                {id === "OpenAI"
                  ? "OpenAI Chat"
                  : id === "Responses"
                    ? "OpenAI Responses"
                    : id === "Anthropic"
                      ? "Anthropic Messages"
                      : id}
              </label>
            ))}
            <p className="native-channel-hint">
              {text(
                "限制客户端可使用的请求格式；转换由协议预设处理。Responses 仍需模型、端点与凭据验证。",
                "Restricts client request formats; the preset handles conversion. Responses still requires model, endpoint and credential validation.",
                "يحدد تنسيقات طلبات العميل المسموحة؛ يعالج الإعداد التحويل. تتطلب Responses التحقق من النموذج ونقطة النهاية وبيانات الاعتماد.",
              )}
            </p>
          </fieldset>
          <fieldset
            className="native-channel-policies native-channel-wide"
            disabled={pending}
          >
            {[
              [
                "empty_response",
                text(
                  "空响应不计费",
                  "Do not bill empty responses",
                  "عدم فوترة الردود الفارغة",
                ),
              ],
              [
                "content_filtered",
                text(
                  "内容被过滤不计费",
                  "Do not bill filtered content",
                  "عدم فوترة المحتوى المُرشّح",
                ),
              ],
              [
                "interrupted",
                text(
                  "中途断开不计费",
                  "Do not bill interrupted requests",
                  "عدم فوترة الطلبات المنقطعة",
                ),
              ],
            ].map(([id, label]) => (
              <label key={id}>
                <input
                  type="checkbox"
                  role="switch"
                  checked={
                    draft.billing_policy?.[
                      id as keyof NonNullable<ChannelInput["billing_policy"]>
                    ] ?? false
                  }
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      billing_policy: {
                        ...{
                          empty_response: false,
                          content_filtered: false,
                          interrupted: false,
                        },
                        ...current.billing_policy,
                        [id]: event.target.checked,
                      },
                    }))
                  }
                />
                {label}
              </label>
            ))}
            <p className="native-channel-hint">
              {text(
                "默认关闭，按实际用量结算。适用于 HTTP 生成响应，命中条件后实扣为零并保留用量；异步任务按最终结果判断，客户端断开不免单；WebSocket 长连接不适用。",
                "Off by default. Applies to HTTP generation responses: matching charges are waived while usage is retained. Async tasks use their final result; client disconnects do not waive tasks. WebSocket sessions are excluded.",
                "معطّلة افتراضيًا. تخص ردود توليد HTTP: تُعفى الرسوم المطابقة مع حفظ الاستخدام. تعتمد المهام غير المتزامنة على نتيجتها النهائية دون إعفاء بسبب قطع اتصال العميل. جلسات WebSocket مستثناة.",
              )}
            </p>
          </fieldset>
          {type === TASK_PLUGIN_CHANNEL_TYPE && (
            <div className="native-channel-wide">
              <TaskPluginChannel
                value={draft.task_plugin_id ?? 0}
                onChange={(id) =>
                  setDraft((current) => ({ ...current, task_plugin_id: id }))
                }
                disabled={pending}
                onBusyChange={setPluginBusy}
              />
            </div>
          )}
          <div className="native-channel-models native-channel-wide">
            {channel?.local_resources ? (
              <p>
                {text(
                  "模型映射由独立资源实例维护。",
                  "Model mappings are maintained in resource instances.",
                  "تدار تعيينات النماذج عبر مثيلات الموارد.",
                )}
              </p>
            ) : (
              <ChannelModelDiscovery
                compact
                connection={{
                  channel_id: editingId,
                  task_plugin_id: draft.task_plugin_id,
                  type,
                  base_url: draft.base_url ?? "",
                  key: draft.key || undefined,
                }}
                models={draft.models}
                capabilities={draft.model_capabilities}
                observations={draft.model_observations}
                savedKeyStatuses={channel?.multi_key_status ?? []}
                plugin={plugins.data?.find(
                  (plugin) => plugin.id === draft.task_plugin_id,
                )}
                disabled={pending}
                onChange={(models, capabilities, observations) =>
                  setDraft((current) =>
                    selectedChannelModels(
                      current,
                      models,
                      capabilities,
                      observations,
                    ),
                  )
                }
              />
            )}
          </div>
          <div className="native-channel-wide">
            <ChannelGroupPicker
              compact
              value={draft.group ?? "default"}
              onChange={(group) =>
                setDraft((current) => ({ ...current, group }))
              }
            />
          </div>
          <ChannelTrafficFields draft={draft} onChange={setDraft} />
          <details className="native-channel-advanced native-channel-wide native-channel-scheduling">
            <summary>
              {text(
                "调度与连接设置",
                "Scheduling and connection settings",
                "إعدادات الجدولة والاتصال",
              )}
            </summary>
            <div className="native-channel-advanced-fields">
              {type === 3 && (
                <label>
                  {text("API 版本", "API version", "إصدار الواجهة")}
                  <Input
                    dir="ltr"
                    pattern="[0-9]{4}-[0-9]{2}-[0-9]{2}(-preview)?"
                    maxLength={32}
                    value={draft.api_version ?? ""}
                    placeholder="2025-04-01-preview"
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        api_version: event.target.value,
                        model_observations: {},
                      }))
                    }
                  />
                </label>
              )}
              <label>
                {text("密钥选择方式", "Key selection", "اختيار المفتاح")}
                <select
                  value={draft.key_mode ?? ""}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      key_mode: event.target.value,
                    }))
                  }
                >
                  <option value="">
                    {text("默认随机", "Default random", "عشوائي افتراضي")}
                  </option>
                  <option value="random">
                    {text("随机", "Random", "عشوائي")}
                  </option>
                  <option value="round_robin">
                    {text("轮询", "Round robin", "بالتناوب")}
                  </option>
                </select>
              </label>
              <label>
                {text("优先级", "Priority", "الأولوية")}
                <Input
                  type="number"
                  step="1"
                  value={draft.priority ?? 0}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      priority: Number(event.target.value),
                    }))
                  }
                />
              </label>
              <label>
                {text("权重", "Weight", "الوزن")}
                <Input
                  type="number"
                  step="1"
                  min="0"
                  value={draft.weight ?? 1}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      weight: Number(event.target.value),
                    }))
                  }
                />
              </label>
              <label>
                {text("渠道状态", "Channel status", "حالة القناة")}
                <select
                  value={draft.status ?? 1}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      status: Number(event.target.value),
                    }))
                  }
                >
                  <option value={1}>{text("启用", "Enabled", "مفعلة")}</option>
                  <option value={2}>{text("关闭", "Closed", "متوقفة")}</option>
                </select>
              </label>
              <p className="native-channel-hint native-channel-wide">
                {text(
                  "地址留空使用协议默认值。Azure 请填写资源根地址，不追加部署路径。",
                  "An empty URL uses the protocol default. For Azure, enter the resource root without deployment paths.",
                  "يستخدم العنوان الفارغ الإعداد الافتراضي. في Azure أدخل جذر المورد دون مسارات نشر.",
                )}
              </p>
            </div>
          </details>
        </fieldset>
      </form>
    </Modal>
  );
}
