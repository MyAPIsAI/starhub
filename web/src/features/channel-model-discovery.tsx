import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/primitives";
import {
  fetchChannelModels,
  type ChannelModelsInput,
  type ChannelModelObservation,
} from "../lib/api/channel";
import { ApiError } from "../lib/api/http";
import {
  TASK_PLUGIN_CHANNEL_TYPE,
  type TaskPluginVersion,
} from "../lib/api/task-plugin";
import { useSessionQueryIdentity } from "../lib/system-access";
import { channelTypeOption } from "../lib/channel-types";
import { useSettingsText } from "./settings-text";
import { arkVideoReferenceModels, isArkVideoModel } from "./ark-video-models";
import "./channel-model-discovery.css";

const errors: Record<string, [string, string, string]> = {
  invalid_models_base_url: [
    "请填写有效的 HTTP 或 HTTPS 上游根地址，不包含查询参数或凭证。",
    "Enter a valid HTTP or HTTPS upstream root URL without query parameters or credentials.",
    "أدخل عنوان جذر HTTP أو HTTPS صالحًا دون معاملات أو بيانات اعتماد.",
  ],
  models_base_url_contains_v1: [
    "请去掉上游地址末尾的 /v1；系统会自动追加接口路径。",
    "Remove the trailing /v1 from the upstream URL; endpoint paths are added automatically.",
    "احذف /v1 من نهاية العنوان؛ تُضاف مسارات الواجهة تلقائيًا.",
  ],
  models_changed_connection_requires_key: [
    "上游地址或类型已改变，请输入用于新配置的密钥后重新获取。",
    "The upstream URL or type changed. Enter a key for the new connection and fetch again.",
    "تغيّر العنوان أو النوع. أدخل مفتاح الاتصال الجديد وأعد الجلب.",
  ],
  models_key_required: [
    "请填写密钥；已有渠道需要至少一个启用的密钥。",
    "Enter a key. Saved channels need at least one enabled key.",
    "أدخل مفتاحًا. تحتاج القناة المحفوظة إلى مفتاح مُفعّل واحد على الأقل.",
  ],
  models_key_selection_invalid: [
    "所选密钥不存在或已停用，请刷新渠道并重新选择。",
    "The selected key is unavailable or disabled. Refresh the channel and select again.",
    "المفتاح المحدد غير متاح أو معطّل. حدّث القناة واختر مجددًا.",
  ],
  models_channel_unavailable: [
    "渠道已不存在或凭证无法读取，请刷新后重试。",
    "The channel or its credential is unavailable. Refresh and retry.",
    "القناة أو بيانات اعتمادها غير متاحة. حدّث وأعد المحاولة.",
  ],
  models_channel_type_unsupported: [
    "当前类型暂不支持自动获取模型，请手动填写。",
    "Model discovery is not supported for this type. Enter models manually.",
    "الجلب غير مدعوم لهذا النوع. أدخل النماذج يدويًا.",
  ],
  models_plugin_unavailable: [
    "请选择可用的插件版本后重试。",
    "Select an available plugin version and retry.",
    "اختر إصدار إضافة متاحًا وأعد المحاولة.",
  ],
  upstream_models_authentication_failed: [
    "上游返回 401：认证失败，请检查 API Key 是否正确、有效且属于当前上游。",
    "Upstream returned 401: authentication failed. Check that the API key is valid and belongs to this upstream.",
    "أعاد المزود 401: فشلت المصادقة. تحقق من صلاحية المفتاح وانتمائه لهذا المزود.",
  ],
  upstream_models_permission_denied: [
    "上游返回 403：访问受限，请检查密钥、项目权限及上游访问策略。",
    "Upstream returned 403: access denied. Check the key, project permissions and upstream access policies.",
    "أعاد المزود 403: الوصول مرفوض. تحقق من المفتاح وصلاحيات المشروع وسياسات الوصول.",
  ],
  models_key_format_invalid: [
    "请填写 API Key 原文，不要包含 Bearer 前缀或空白字符。",
    "Enter the raw API key without a Bearer prefix or whitespace.",
    "أدخل المفتاح دون بادئة Bearer أو مسافات.",
  ],
  upstream_models_not_found: [
    "上游模型目录不存在，请检查渠道类型和地址，或手动填写模型。",
    "The upstream model catalog was not found. Check the channel type and URL, or enter models manually.",
    "لم يُعثر على دليل النماذج. تحقق من نوع القناة والعنوان أو أدخل النماذج يدويًا.",
  ],
  upstream_models_rate_limited: [
    "上游请求过于频繁，请稍后重试。",
    "Upstream rate limit reached. Retry later.",
    "تم بلوغ حد طلبات المزود. أعد المحاولة لاحقًا.",
  ],
  upstream_models_timeout: [
    "获取上游模型超时，请重试。",
    "Fetching upstream models timed out. Retry.",
    "انتهت مهلة جلب النماذج. أعد المحاولة.",
  ],
  upstream_models_network_error: [
    "无法连接上游，请检查地址和网络后重试。",
    "Cannot reach upstream. Check the URL and network, then retry.",
    "تعذر الاتصال بالمزود. تحقق من العنوان والشبكة ثم أعد المحاولة.",
  ],
  upstream_models_redirect_refused: [
    "上游返回了重定向，请直接填写正确的上游根地址。",
    "Upstream redirected the request. Enter the correct root URL directly.",
    "أعاد المزود توجيه الطلب. أدخل عنوان الجذر الصحيح مباشرةً.",
  ],
  upstream_models_too_large: [
    "上游列表超过大小限制，请手动填写需要的模型。",
    "The upstream list exceeds size limits. Enter the required models manually.",
    "تجاوزت القائمة حد الحجم. أدخل النماذج المطلوبة يدويًا.",
  ],
  upstream_models_pagination_unsupported: [
    "上游返回分页列表，当前无法获取完整目录，请手动填写模型。",
    "Upstream returned a paginated list. Enter models manually until pagination is supported.",
    "أعاد المزود قائمة مقسمة لصفحات. أدخل النماذج يدويًا حاليًا.",
  ],
  upstream_models_invalid_id: [
    "上游返回了无法保存的模型标识，请手动填写。",
    "Upstream returned a model ID that cannot be saved. Enter models manually.",
    "أعاد المزود معرّف نموذج لا يمكن حفظه. أدخل النماذج يدويًا.",
  ],
  upstream_models_invalid_response: [
    "上游返回的模型列表格式不正确，请重试或手动填写。",
    "Upstream returned an invalid model list. Retry or enter models manually.",
    "أعاد المزود قائمة نماذج غير صالحة. أعد المحاولة أو أدخلها يدويًا.",
  ],
};

const domains: Record<string, [string, string, string]> = {
  LLM: ["文本生成", "Text generation", "توليد النصوص"],
  VLM: ["多模态理解", "Multimodal understanding", "فهم متعدد الوسائط"],
  ImageGeneration: ["图片生成", "Image generation", "توليد الصور"],
  VideoGeneration: ["视频生成", "Video generation", "توليد الفيديو"],
  "3DGeneration": ["三维生成", "3D generation", "توليد ثلاثي الأبعاد"],
  Audio: ["音频", "Audio", "الصوت"],
  Embedding: ["向量化", "Embeddings", "التضمينات"],
};

export function ChannelModelDiscovery({
  connection,
  models,
  onChange,
  disabled,
  plugin,
  capabilities = {},
  observations = {},
  savedKeyStatuses = [],
  compact = false,
}: {
  connection: ChannelModelsInput;
  models: string;
  onChange: (
    models: string,
    capabilities?: Record<string, string>,
    observations?: Record<string, ChannelModelObservation>,
  ) => void;
  disabled: boolean;
  compact?: boolean;
  plugin?: TaskPluginVersion;
  capabilities?: Record<string, string>;
  observations?: Record<string, ChannelModelObservation>;
  savedKeyStatuses?: number[];
}) {
  const { text } = useSettingsText();
  const identity = JSON.stringify(useSessionQueryIdentity());
  const draftKeys = (connection.key ?? "")
    .split(/\r?\n/)
    .map((key) => key.trim())
    .filter(Boolean);
  const keyStatuses = draftKeys.length
    ? draftKeys.map(() => 1)
    : savedKeyStatuses;
  const keyScope = JSON.stringify([identity, connection, keyStatuses]);
  const [keyChoice, setKeyChoice] = useState<{
    scope: string;
    index: number;
  }>();
  const chosenIndex =
    keyChoice?.scope === keyScope ? keyChoice.index : undefined;
  const keyIndex =
    chosenIndex ?? keyStatuses.findIndex((status) => status === 1);
  useEffect(() => setKeyChoice(undefined), [keyScope]);
  const signature = JSON.stringify([keyScope, keyIndex, disabled]);
  const latest = useRef(signature);
  latest.current = signature;
  const active = useRef<AbortController>();
  const sequence = useRef(0);
  const [state, setState] = useState<{
    status: "idle" | "loading" | "success" | "error" | "stale";
    signature?: string;
    models: string[];
    observations?: Record<string, ChannelModelObservation>;
    capabilities?: Record<string, string>;
    error?: string;
    diagnostic?: {
      upstream_status?: number;
      provider_code?: string;
      request_id?: string;
      upstream_host?: string;
      catalog_path?: string;
      key_source?: "saved" | "draft";
      key_index?: number;
    };
  }>({ status: "idle", models: [] });
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [builtin, setBuiltin] = useState(false);

  useEffect(() => {
    sequence.current++;
    active.current?.abort();
    setState((previous) =>
      previous.status === "idle" ? previous : { status: "stale", models: [] },
    );
    setSelected([]);
    setSearch("");
    setNotice("");
    setBuiltin(false);
    return () => {
      sequence.current++;
      active.current?.abort();
    };
  }, [signature]);

  const isPlugin = connection.type === TASK_PLUGIN_CHANNEL_TYPE;
  const invalidArkName =
    connection.type === 32 &&
    models
      .split(",")
      .some((id) =>
        /^doubao-(seedream|seedance)-[0-9]+\.[0-9]+(-(pro|lite|fast|mini))?$/.test(
          id.trim(),
        ),
      );
  const typeOption = channelTypeOption(connection.type);
  const supported = typeOption?.discovery === true;
  let declaredModels: string[] = [];
  if (isPlugin && plugin) {
    try {
      const metadata = JSON.parse(plugin.meta_json);
      if (Array.isArray(metadata.models))
        declaredModels = metadata.models.filter(
          (value: unknown): value is string => typeof value === "string",
        );
    } catch {
      // Invalid stored metadata must not populate the channel form.
    }
  }
  const coherent = state.signature === signature;
  const loading = coherent && state.status === "loading";
  const success = builtin || (coherent && state.status === "success");
  const arkVideoModels = arkVideoReferenceModels(connection.base_url);
  const shownModels = builtin ? arkVideoModels : state.models;
  const shownCapabilities = builtin
    ? Object.fromEntries(arkVideoModels.map((id) => [id, "VideoGeneration"]))
    : state.capabilities;
  const current = [
    ...new Set(
      models
        .split(",")
        .map((model) => model.trim())
        .filter(Boolean),
    ),
  ];
  const fetched = new Set(shownModels);
  const unlisted = current.filter((model) => !fetched.has(model));
  const filtered = shownModels.filter((model) =>
    model.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const fetchModels = async () => {
    if (!supported || disabled || loading) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const request = ++sequence.current;
    setState({ status: "loading", signature, models: [] });
    setSelected([]);
    setNotice("");
    setBuiltin(false);
    try {
      const catalog = await fetchChannelModels(
        { ...connection, key_index: keyIndex >= 0 ? keyIndex : undefined },
        controller.signal,
      );
      const found = catalog.map((entry) => entry.id);
      if (
        request !== sequence.current ||
        controller.signal.aborted ||
        latest.current !== signature
      )
        return;
      setState({
        status: "success",
        signature,
        models: found,
        observations: Object.fromEntries(
          catalog.map(({ id, domain: _domain, ...evidence }) => [id, evidence]),
        ),
        capabilities: Object.fromEntries(
          catalog
            .filter((entry) => entry.domain)
            .map((entry) => [entry.id, entry.domain!]),
        ),
      });
      setSelected(current.filter((model) => found.includes(model)));
    } catch (error) {
      if (
        request !== sequence.current ||
        controller.signal.aborted ||
        latest.current !== signature
      )
        return;
      const details =
        error instanceof ApiError
          ? (error.details as Record<string, unknown> | undefined)
          : undefined;
      const safeID = (value: unknown) =>
        typeof value === "string" && /^[a-zA-Z0-9_-]{8,128}$/.test(value)
          ? value
          : undefined;
      setState({
        status: "error",
        signature,
        models: [],
        error:
          error instanceof ApiError ? error.message : "upstream_models_failed",
        diagnostic: {
          upstream_status:
            typeof details?.upstream_status === "number" &&
            Number.isInteger(details.upstream_status) &&
            details.upstream_status >= 100 &&
            details.upstream_status < 600
              ? details.upstream_status
              : undefined,
          provider_code:
            typeof details?.provider_code === "string" &&
            /^[a-zA-Z]{1,64}$/.test(details.provider_code)
              ? details.provider_code
              : undefined,
          request_id: safeID(details?.request_id),
          upstream_host:
            typeof details?.upstream_host === "string" &&
            /^[a-zA-Z0-9.:[\]-]{1,300}$/.test(details.upstream_host)
              ? details.upstream_host
              : undefined,
          catalog_path:
            details?.catalog_path === "/api/v3/models" ||
            details?.catalog_path === "/v1/models"
              ? details.catalog_path
              : undefined,
          key_source:
            details?.key_source === "saved" || details?.key_source === "draft"
              ? details.key_source
              : undefined,
          key_index:
            typeof details?.key_index === "number" &&
            Number.isSafeInteger(details.key_index) &&
            details.key_index >= 0
              ? details.key_index
              : undefined,
        },
      });
    }
  };
  const failure = state.error && errors[state.error];
  const applySelection = (replace = false) => {
    const ids = [...new Set([...(replace ? [] : current), ...selected])];
    const hints = { ...capabilities, ...shownCapabilities };
    const evidence = {
      ...observations,
      ...(builtin ? {} : state.observations),
    };
    onChange(
      ids.join(","),
      Object.fromEntries(
        ids.filter((id) => hints[id]).map((id) => [id, hints[id]]),
      ),
      Object.fromEntries(
        ids.filter((id) => evidence[id]).map((id) => [id, evidence[id]]),
      ),
    );
    setNotice(
      text(
        "所选模型已填入表单，请保存渠道后生效。",
        "Selected models filled into the form. Save the channel to apply.",
        "أُضيفت النماذج إلى النموذج. احفظ القناة للتطبيق.",
      ),
    );
  };

  const [manualModels, setManualModels] = useState("");
  const addManualModels = () => {
    const added = manualModels
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    if (!added.length || disabled) return;
    onChange([...new Set([...current, ...added])].join(","));
    setManualModels("");
  };
  return (
    <div className="channel-model-discovery">
      <div className="channel-model-heading">
        <label htmlFor="ch-models">
          {compact
            ? text("上游可用模型", "Upstream models", "نماذج المزود")
            : connection.type === 3
              ? text(
                  "部署名称（逗号分隔）",
                  "Deployment names (comma-separated)",
                  "أسماء النشر (مفصولة بفواصل)",
                )
              : text(
                  "模型（逗号分隔）",
                  "Models (comma-separated)",
                  "النماذج (مفصولة بفواصل)",
                )}
        </label>
        {compact && (
          <small className="channel-model-count">
            {text(
              `已勾选 ${current.length} / 已发现 ${coherent ? state.models.length : 0} 个模型`,
              `${current.length} selected / ${coherent ? state.models.length : 0} discovered`,
              `${current.length} محدد / ${coherent ? state.models.length : 0} مكتشف`,
            )}
          </small>
        )}
        {supported && (
          <Button
            size="small"
            type="button"
            loading={loading}
            disabled={disabled || (isPlugin && !connection.task_plugin_id)}
            onClick={() => void fetchModels()}
          >
            {loading
              ? text("获取中…", "Fetching…", "جارٍ الجلب…")
              : text(
                  "获取上游模型",
                  "Fetch upstream models",
                  "جلب نماذج المزود",
                )}
          </Button>
        )}
        {connection.type === 32 && (
          <Button
            size="small"
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => {
              sequence.current++;
              active.current?.abort();
              setState((previous) =>
                previous.status === "loading"
                  ? { status: "idle", models: [] }
                  : previous,
              );
              setBuiltin(true);
              setSelected(current.filter((id) => arkVideoModels.includes(id)));
              setSearch("");
              setNotice("");
            }}
          >
            {text(
              "选择内置视频模型",
              "Choose built-in video models",
              "اختيار نماذج الفيديو المضمنة",
            )}
          </Button>
        )}
      </div>
      {connection.type === 3 && (
        <p className="channel-model-hint">
          {text(
            "手动填写 Azure 中的部署名称；当前不提供自动部署列表。",
            "Enter your Azure deployment names manually. Automatic deployment discovery is unavailable.",
            "أدخل أسماء نشر Azure يدويًا. الاكتشاف التلقائي لعمليات النشر غير متاح.",
          )}
        </p>
      )}
      <div className={compact ? "channel-model-manual" : undefined}>
        <Input
          id="ch-models"
          disabled={disabled}
          value={compact ? manualModels : models}
          onChange={(event) =>
            compact
              ? setManualModels(event.target.value)
              : onChange(event.target.value)
          }
          onKeyDown={(event) => {
            if (compact && event.key === "Enter") {
              event.preventDefault();
              addManualModels();
            }
          }}
          required={!compact}
          aria-invalid={invalidArkName || undefined}
          ref={(node) =>
            node?.setCustomValidity(
              invalidArkName
                ? text(
                    "请获取并选择准确模型版本，替换当前短名后保存。",
                    "Fetch an exact model version and replace the short name before saving.",
                    "اجلب إصدار النموذج الدقيق واستبدل الاسم المختصر قبل الحفظ.",
                  )
                : "",
            )
          }
          placeholder={
            compact
              ? text(
                  "手动输入模型名（回车添加，支持逗号分隔）",
                  "Enter models (Enter to add, comma-separated)",
                  "أدخل النماذج (Enter للإضافة، مفصولة بفواصل)",
                )
              : connection.type === 3
                ? "prod-east-chat,prod-west-chat"
                : typeOption?.chatOnly
                  ? text(
                      "填写上游模型 ID，多个用逗号分隔",
                      "Upstream model IDs, separated by commas",
                      "معرّفات نماذج المزوّد مفصولة بفواصل",
                    )
                  : "gpt-4.1,claude-sonnet-4-20250514"
          }
        />
        {compact && (
          <Button
            size="small"
            disabled={disabled || !manualModels.trim()}
            onClick={addManualModels}
          >
            {text("添加", "Add", "إضافة")}
          </Button>
        )}
      </div>
      {compact && !!current.length && (
        <div className="channel-model-selected">
          {current.map((id) => (
            <span key={id}>
              <bdi>{id}</bdi>
              <button
                type="button"
                disabled={disabled}
                aria-label={text(
                  `移除模型 ${id}`,
                  `Remove model ${id}`,
                  `إزالة النموذج ${id}`,
                )}
                onClick={() =>
                  onChange(current.filter((model) => model !== id).join(","))
                }
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {supported && (
        <p className="channel-model-hint">
          {connection.key?.trim()
            ? text(
                "本次获取使用表单新填的密钥，优先于已保存密钥。",
                "Discovery uses the key entered in this form instead of the saved key.",
                "يستخدم الجلب المفتاح المُدخل في النموذج بدلًا من المفتاح المحفوظ.",
              )
            : connection.channel_id
              ? chosenIndex !== undefined
                ? text(
                    `本次获取使用已保存的第 ${keyIndex + 1} 个密钥；不会自动尝试其他密钥。`,
                    `Discovery uses saved key ${keyIndex + 1}; other keys are not tried automatically.`,
                    `يستخدم الجلب المفتاح المحفوظ ${keyIndex + 1}؛ لن تُجرّب المفاتيح الأخرى تلقائيًا.`,
                  )
                : text(
                    "本次获取使用已保存的首个启用密钥；填写新密钥可替换本次查询凭据。",
                    "Discovery uses the first enabled saved key. Enter a new key to override it for this query.",
                    "يستخدم الجلب أول مفتاح محفوظ مُفعّل. أدخل مفتاحًا جديدًا لاستبداله لهذا الاستعلام.",
                  )
              : text(
                  "请先填写当前上游的 API Key，再获取模型。",
                  "Enter this upstream's API key before fetching models.",
                  "أدخل مفتاح هذا المزود قبل جلب النماذج.",
                )}
        </p>
      )}
      {supported && keyStatuses.length > 1 && (
        <div className="channel-model-key">
          <label htmlFor="ch-model-key">
            {text("查询使用的密钥", "Key for discovery", "مفتاح الجلب")}
          </label>
          <select
            id="ch-model-key"
            className="input"
            value={keyIndex}
            disabled={disabled}
            onChange={(event) =>
              setKeyChoice({
                scope: keyScope,
                index: Number(event.target.value),
              })
            }
          >
            {keyIndex < 0 && (
              <option value={-1} disabled>
                {text(
                  "无启用密钥",
                  "No enabled keys",
                  "لا توجد مفاتيح مُفعّلة",
                )}
              </option>
            )}
            {keyStatuses.map((status, index) => (
              <option key={index} value={index} disabled={status !== 1}>
                {text(
                  `密钥 ${index + 1}`,
                  `Key ${index + 1}`,
                  `المفتاح ${index + 1}`,
                )}
                {status !== 1
                  ? text("（已停用）", " (disabled)", " (معطّل)")
                  : ""}
              </option>
            ))}
          </select>
        </div>
      )}
      {invalidArkName && (
        <p role="alert" className="channel-model-error">
          {text(
            "当前使用了模型短名。请获取上游模型，并用“仅使用所选模型”替换。",
            "A model short name is configured. Fetch upstream models and use “Use selected models only” to replace it.",
            "تم إدخال اسم مختصر. اجلب نماذج المزود واستبدله باستخدام النماذج المحددة فقط.",
          )}
        </p>
      )}
      {connection.type === 32 && (
        <p className="channel-model-hint">
          {text(
            "请使用目录中的准确版本 ID 或方舟 Endpoint ID。模型短名不会自动转换；可用所选模型替换旧短名。",
            "Use an exact catalog version ID or Ark Endpoint ID. Short names are not converted automatically; replace old names with selected models.",
            "استخدم معرّف الإصدار الدقيق أو معرّف نقطة Ark. لا تُحوّل الأسماء المختصرة تلقائيًا؛ استبدلها بالنماذج المحددة.",
          )}
        </p>
      )}
      {connection.type === 32 &&
        current.some(
          (id) =>
            capabilities?.[id] === "VideoGeneration" || isArkVideoModel(id),
        ) && (
          <p className="channel-model-hint">
            {text(
              "视频模型通过异步任务 API 生成；测试连通仅检查目录，不生成视频。请填写当前上游的 API Key 原文，不含 Bearer 前缀；方舟官方地址须使用方舟 API Key。",
              "Video models generate through the asynchronous task API. Connectivity tests only check the catalog and do not generate videos. Enter the upstream API key without a Bearer prefix; official Ark URLs require an Ark API key.",
              "تولد نماذج الفيديو عبر واجهة المهام غير المتزامنة. يفحص اختبار الاتصال الدليل فقط. أدخل مفتاح المزود دون بادئة Bearer؛ تتطلب عناوين Ark الرسمية مفتاح Ark.",
            )}
          </p>
        )}
      {isPlugin && (
        <>
          <p className="channel-model-hint">
            {text(
              "目录路径可由插件指定，目前读取 OpenAI 格式目录，且仅显示插件支持的模型。上游不提供兼容目录时，可使用插件声明模型或手动填写；声明不代表上游实测可用。",
              "Plugins can specify the catalog path. Discovery reads OpenAI-format catalogs and lists supported models only. If no compatible catalog exists, use declared models or enter them manually. Declarations do not verify upstream availability.",
              "يمكن للإضافة تحديد مسار الدليل. يُقرأ دليل بصيغة OpenAI وتظهر النماذج المدعومة فقط. إن لم يتوفر دليل متوافق، استخدم نماذج الإضافة أو أدخلها يدويًا. التصريح لا يؤكد توفرها لدى المزود.",
            )}
          </p>
          <Button
            size="small"
            disabled={disabled || !declaredModels.length}
            onClick={() => onChange(declaredModels.join(","))}
          >
            {text(
              "使用插件声明模型",
              "Use plugin models",
              "استخدام نماذج الإضافة",
            )}
          </Button>
        </>
      )}
      {!supported && connection.type !== 3 && (
        <p className="channel-model-hint">
          {text(
            "当前类型暂未接入模型目录，请按供应商控制台手动填写模型 ID。",
            "Model discovery is not configured for this type. Enter model IDs from the provider’s console.",
            "دليل النماذج غير مُعدّ لهذا النوع. أدخل المعرّفات من لوحة المزوّد.",
          )}
        </p>
      )}
      <div aria-live="polite">
        {loading && (
          <p role="status">
            {text(
              "正在读取上游模型目录…",
              "Reading the upstream model catalog…",
              "جارٍ قراءة دليل نماذج المزود…",
            )}
          </p>
        )}
        {coherent && state.status === "error" && (
          <p role="alert" className="channel-model-error">
            {failure
              ? text(...failure)
              : text(
                  "无法获取模型，请重试。现有模型保持不变。",
                  "Cannot fetch models. Retry; existing models are preserved.",
                  "تعذر جلب النماذج. أعد المحاولة؛ النماذج الحالية محفوظة.",
                )}
            {(state.diagnostic?.provider_code ||
              state.diagnostic?.request_id) && (
              <small style={{ display: "block", overflowWrap: "anywhere" }}>
                {state.diagnostic.provider_code}
                {state.diagnostic.request_id && (
                  <>
                    {" "}
                    · {text("请求 ID", "Request ID", "معرّف الطلب")}:{" "}
                    <bdi>{state.diagnostic.request_id}</bdi>
                  </>
                )}
              </small>
            )}
            {state.diagnostic?.upstream_host && (
              <small style={{ display: "block", overflowWrap: "anywhere" }}>
                {text("实际查询：", "Actual request: ", "الطلب الفعلي: ")}
                <bdi>
                  GET {state.diagnostic.upstream_host}
                  {state.diagnostic.catalog_path ?? " /…/models"}
                </bdi>
                {state.diagnostic.key_source &&
                  state.diagnostic.key_index !== undefined && (
                    <>
                      {" "}
                      ·{" "}
                      {state.diagnostic.key_source === "saved"
                        ? text("已保存密钥", "Saved key", "المفتاح المحفوظ")
                        : text("表单密钥", "Form key", "مفتاح النموذج")}{" "}
                      {state.diagnostic.key_index + 1}
                    </>
                  )}
              </small>
            )}
          </p>
        )}
        {coherent &&
          connection.type === 32 &&
          state.error === "upstream_models_authentication_failed" && (
            <p className="channel-model-hint">
              {text(
                "请核对上方密钥来源。方舟官方地址需使用方舟 API Key；若编辑时想用原密钥，请清空新填密钥后重试。可在方舟控制台核对密钥有效性，并通过请求 ID 排查认证失败。",
                "Check the key source above. Official Ark URLs require an Ark API key. To use the saved key while editing, clear the entered key and retry. Check key validity in the Ark console and use the request ID to investigate authentication failures.",
                "تحقق من مصدر المفتاح أعلاه. تتطلب عناوين Ark الرسمية مفتاح Ark. لاستخدام المفتاح المحفوظ أثناء التعديل، امسح المفتاح المُدخل وأعد المحاولة. تحقق من صلاحيته في لوحة Ark واستخدم معرّف الطلب لتتبع فشل المصادقة.",
              )}
            </p>
          )}
        {(state.status === "stale" ||
          (!coherent && state.status !== "idle")) && (
          <p role="status">
            {text(
              "连接配置已变化，请重新获取模型。",
              "Connection settings changed. Fetch models again.",
              "تغيّرت إعدادات الاتصال. أعد جلب النماذج.",
            )}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </div>
      {success && (
        <section
          className="channel-model-results"
          aria-label={
            builtin
              ? text(
                  "内置视频模型选择",
                  "Built-in video model selection",
                  "اختيار نماذج الفيديو المضمنة",
                )
              : text(
                  "上游模型选择",
                  "Upstream model selection",
                  "اختيار نماذج المزود",
                )
          }
        >
          <p>
            {builtin
              ? text(
                  `内置 ${shownModels.length} 个参考模型，已选 ${selected.length} 个。`,
                  `Built-in references: ${shownModels.length}; ${selected.length} selected.`,
                  `نماذج مرجعية مضمنة: ${shownModels.length}؛ المحدد ${selected.length}.`,
                )
              : text(
                  `获取到 ${shownModels.length} 个模型，已选 ${selected.length} 个。`,
                  `Fetched ${shownModels.length} models; ${selected.length} selected.`,
                  `تم جلب ${shownModels.length} نموذجًا؛ المحدد ${selected.length}.`,
                )}
          </p>
          <p className="channel-model-hint">
            {builtin
              ? text(
                  "软件内置参考列表；账号权限与视频生成尚未验证。请确认账号已开通所选版本；列表可能不完整，其他版本或 Endpoint ID 可手动填写。",
                  "Software-provided reference list; account access and video generation are unverified. Confirm access to the selected version. Other versions or Endpoint IDs can be entered manually.",
                  "قائمة مرجعية مضمنة؛ لم تُختبر صلاحيات الحساب أو توليد الفيديو. تحقق من إتاحة الإصدار لحسابك. يمكن إدخال إصدارات أخرى أو معرّفات نقاط النهاية يدويًا.",
                )
              : text(
                  "目录不代表实测可用。只填入表单，保存后生效；已有模型会保留。",
                  "Catalog entries are not tested. Fill the form, then save to apply. Existing models are retained.",
                  "عناصر الدليل غير مختبرة. املأ النموذج ثم احفظ للتطبيق. تُحفظ النماذج الحالية.",
                )}
          </p>
          {shownModels.length === 0 ? (
            <p>
              {text(
                "上游未返回模型，可重试或手动填写。",
                "Upstream returned no models. Retry or enter models manually.",
                "لم يُرجع المزود نماذج. أعد المحاولة أو أدخلها يدويًا.",
              )}
            </p>
          ) : (
            <>
              <Input
                type="search"
                placeholder={text(
                  "搜索模型…",
                  "Search models…",
                  "ابحث عن نموذج…",
                )}
                aria-label={text(
                  "搜索上游模型",
                  "Search upstream models",
                  "البحث في نماذج المزود",
                )}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.nativeEvent.isComposing &&
                    event.keyCode !== 229
                  )
                    event.preventDefault();
                }}
              />
              <div className="channel-model-actions">
                <Button
                  size="small"
                  onClick={() =>
                    setSelected([...new Set([...selected, ...filtered])])
                  }
                  disabled={disabled || filtered.length === 0}
                >
                  {text(
                    "选择搜索结果",
                    "Select search results",
                    "اختيار نتائج البحث",
                  )}
                </Button>
                <Button
                  size="small"
                  onClick={() => setSelected([])}
                  disabled={disabled || !selected.length}
                >
                  {text("取消勾选", "Deselect all", "إلغاء تحديد الكل")}
                </Button>
              </div>
              <div className="channel-model-list">
                {filtered.length === 0 && (
                  <p>
                    {text(
                      "没有匹配的模型。",
                      "No matching models.",
                      "لا توجد نماذج مطابقة.",
                    )}
                  </p>
                )}
                {filtered.map((model) => (
                  <label key={model} className="channel-model-option">
                    <input
                      type="checkbox"
                      checked={selected.includes(model)}
                      disabled={disabled}
                      onChange={(event) =>
                        setSelected((previous) =>
                          event.target.checked
                            ? [...previous, model]
                            : previous.filter((item) => item !== model),
                        )
                      }
                    />
                    <span dir="auto">
                      {model}
                      {domains[shownCapabilities?.[model] ?? ""]
                        ? ` · ${text(...domains[shownCapabilities![model]])}`
                        : ""}
                    </span>
                  </label>
                ))}
              </div>
              <Button
                size="small"
                disabled={disabled || !selected.length}
                onClick={() => applySelection()}
              >
                {text(
                  "添加所选模型",
                  "Add selected models",
                  "إضافة النماذج المحددة",
                )}
              </Button>
              {connection.type === 32 && (
                <Button
                  size="small"
                  disabled={disabled || !selected.length}
                  onClick={() => applySelection(true)}
                >
                  {text(
                    "仅使用所选模型",
                    "Use selected models only",
                    "استخدام النماذج المحددة فقط",
                  )}
                </Button>
              )}
            </>
          )}
          {unlisted.length > 0 && (
            <p className="channel-model-hint">
              {text(
                "现有但未在此列表中的模型仍保留：",
                "Existing models absent from this list are retained:",
                "تُحفظ النماذج الحالية غير الواردة في هذه القائمة:",
              )}{" "}
              <span dir="auto">{unlisted.join(", ")}</span>
            </p>
          )}
        </section>
      )}
    </div>
  );
}
