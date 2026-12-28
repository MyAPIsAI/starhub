import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/button";
import { apiGet, apiPost, apiPut } from "../lib/api/http";
import { useServiceGroupCatalog } from "../lib/api/service-group";
import {
  useSessionQueryIdentity,
  sessionQueryIdentity,
  useSystemAccess,
  isAdmin,
} from "../lib/system-access";
import { formatMoney, exactNano } from "../lib/money";
import {
  emptyVideoAction,
  parseVideoExpression,
  buildVideoExpression,
  newVideoPolicy,
  readVideoPolicyState,
  videoPolicyDraftDirty,
  videoPolicyFormValid,
  type VideoPolicy,
  type VideoPolicyState,
  type VideoPricingAction,
  type VideoPricingDraft,
  type VideoBillingMode,
} from "../lib/video-pricing";
import { useSettingsText } from "./settings-text";
import "./video-pricing-editor.css";
import { VideoMatrixEditor } from "./video-matrix-editor";
import {
  newVideoMatrixPolicy,
  videoResolutions,
  videoInputs,
} from "../lib/video-pricing";

export interface VideoPricingHandle {
  commit: () => void;
}
interface Props {
  model: string;
  draft: VideoPricingDraft | null;
  onDraft: (draft: VideoPricingDraft | null) => void;
  onAction: (action: VideoPricingAction) => void;
}
interface Quote {
  version: number;
  base_usd: string;
  final_nano: string;
  reserve_nano: string;
  time_window: string;
  evidence: {
    capped_usd?: string;
    matched_tier?: string;
    items?: {
      field: string;
      quantity: string;
      unit: string;
      unit_usd: string;
      usd: string;
    }[];
  };
}

export const VideoPricingEditor = forwardRef<VideoPricingHandle, Props>(
  function VideoPricingEditor({ model, draft, onDraft, onAction }, ref) {
    const { text } = useSettingsText();
    const identity = JSON.stringify(useSessionQueryIdentity());
    const scope = JSON.stringify([identity, model]);
    const client = useQueryClient();
    const groups = useServiceGroupCatalog(true);
    const query = useQuery({
      queryKey: ["video-pricing", identity, model],
      retry: false,
      staleTime: 0,
      queryFn: async ({ signal }) =>
        readVideoPolicyState(
          await apiGet<VideoPolicyState>(
            `/api/model-pricing/${encodeURIComponent(model)}`,
            signal,
          ),
          model,
        ),
    });
    const [busy, setBusy] = useState(false),
      [error, setError] = useState(""),
      [notice, setNotice] = useState("");
    const [expanded, setExpanded] = useState(false),
      [review, setReview] = useState("");
    const [quote, setQuote] = useState<{
      signature: string;
      value: Quote;
    } | null>(null);
    const currentDraft = draft?.scope === scope ? draft : null;
    const signature = JSON.stringify(currentDraft);
    const current = useRef(signature);
    current.current = signature;
    const availableGroups = groups.isError
      ? []
      : (groups.data?.groups.filter((group) => group.enabled) ?? []);
    useEffect(() => {
      if (query.data && !query.isError && !currentDraft) {
        const sample = query.data.policy?.matrix?.rows.find(
          (row) => row.status === "priced" || row.status === "free",
        );
        onDraft({
          scope,
          version: query.data.version,
          policy: structuredClone(query.data.policy ?? newVideoPolicy()),
          original: query.data.policy,
          modes: {},
          group: availableGroups[0]?.group_id ?? "default",
          status: "succeeded",
          facts: {
            prompt_tokens: "1000",
            completion_tokens: "20000",
            total_tokens: "21000",
            seconds: "4",
            total_output_seconds: "4",
            output_count: "1",
            n: "1",
            task_status: "1",
            height: "720",
            ...(query.data.policy?.schema === 2
              ? {
                  resolution: sample?.resolution ?? "720p",
                  video_input: sample?.video_input ?? "none",
                  input_images: "0",
                }
              : {}),
          },
          removeTokenSchedule: false,
        });
      }
    }, [
      query.data,
      query.isError,
      scope,
      currentDraft,
      availableGroups[0]?.group_id,
      onDraft,
    ]);
    const dirty = videoPolicyDraftDirty(currentDraft);
    const conflict =
      !!currentDraft &&
      (!query.data ||
        query.isError ||
        query.data.version !== currentDraft.version);
    const valid =
      !!currentDraft &&
      videoPolicyFormValid(currentDraft.policy) &&
      !conflict &&
      query.data?.eligible === true;
    const label =
      review === signature
        ? text("确认发布价格", "Publish pricing", "نشر الأسعار")
        : text(
            "预览计费变更",
            "Review pricing changes",
            "مراجعة تغييرات التسعير",
          );
    useEffect(() => {
      onAction({
        ...emptyVideoAction,
        dirty,
        pending: busy,
        enabled: valid && dirty && !busy,
        label,
        expanded,
      });
    }, [dirty, busy, valid, label, expanded, onAction]);
    const authorized = () => {
      const state = useSystemAccess.getState();
      if (
        !isAdmin(state.role) ||
        identity !== JSON.stringify(sessionQueryIdentity(state))
      )
        throw Error("Administrative session changed");
    };
    const runQuote = async () => {
      if (!currentDraft) return null;
      authorized();
      const attempt = signature;
      const result = await apiPost<Quote>(
        `/api/model-pricing/${encodeURIComponent(model)}/preview`,
        {
          policy: currentDraft.policy,
          facts:
            currentDraft.policy.schema === 2
              ? currentDraft.facts
              : Object.fromEntries(
                  Object.entries(currentDraft.facts).filter(
                    ([name]) =>
                      !["resolution", "video_input", "input_images"].includes(
                        name,
                      ),
                  ),
                ),
          group: currentDraft.group,
          status: currentDraft.status,
        },
      );
      authorized();
      exactNano(result.final_nano);
      exactNano(result.reserve_nano);
      if (current.current !== attempt) return null;
      if (
        !Number.isSafeInteger(result.version) ||
        result.version !== currentDraft.version
      )
        throw Error(
          text(
            "配置已变化，请刷新并重新审阅。",
            "Configuration changed; refresh and review again.",
            "تغيرت الإعدادات؛ حدّث وراجع مجددًا.",
          ),
        );
      setQuote({ signature: attempt, value: result });
      return result;
    };
    const commit = async () => {
      if (!valid || !dirty || !currentDraft || busy) return;
      setBusy(true);
      setError("");
      setNotice("");
      try {
        if (review !== signature) {
          const result = await runQuote();
          if (result) setReview(signature);
          return;
        }
        authorized();
        const attempt = signature;
        const result = await apiPut<{
          version: number;
          current_process_loaded: boolean;
        }>(`/api/model-pricing/${encodeURIComponent(model)}`, {
          expected_version: currentDraft.version,
          policy: currentDraft.policy,
          remove_token_schedule: currentDraft.removeTokenSchedule,
          ...(currentDraft.rollbackVersion === undefined
            ? {}
            : { rollback_version: currentDraft.rollbackVersion }),
        });
        authorized();
        if (attempt !== current.current) return;
        setNotice(
          text(
            `价格已保存 v${result.version}；${result.current_process_loaded ? "当前进程已加载" : "当前进程尚待加载"}，其他实例请查看配置同步。`,
            `Pricing saved at v${result.version}; ${result.current_process_loaded ? "this process loaded it" : "reload is pending"}. Check configuration sync for other instances.`,
            `حُفظت الأسعار بالإصدار ${result.version}. راجع مزامنة الإعدادات لجميع النسخ.`,
          ),
        );
        for (const key of [
          "video-pricing",
          "server-pricing",
          "option-history",
          "option-status",
          "plaza-models",
          "plaza-model",
          "plaza-filters",
          "plaza-rank",
          "resource-publication-context",
        ])
          void client.invalidateQueries({ queryKey: [key] });
        const fresh = await query.refetch();
        if (fresh.data && !fresh.isError) onDraft(null);
        setReview("");
        setQuote(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      } finally {
        setBusy(false);
      }
    };
    useImperativeHandle(ref, () => ({
      commit: () => {
        void commit();
      },
    }));
    const patch = (change: Partial<VideoPolicy>) => {
      if (!currentDraft || busy) return;
      setReview("");
      setQuote(null);
      setError("");
      onDraft({
        ...currentDraft,
        policy: { ...currentDraft.policy, ...change },
        facts:
          change.schema === 2
            ? {
                resolution: "720p",
                video_input: "none",
                input_images: "0",
                ...currentDraft.facts,
              }
            : currentDraft.facts,
        rollbackVersion: undefined,
      });
    };
    const compileMatrix = async () => {
      if (!currentDraft || busy) return false;
      const attempt = signature;
      setBusy(true);
      setError("");
      try {
        authorized();
        const result = await apiPost<{ policy: VideoPolicy }>(
          `/api/model-pricing/${encodeURIComponent(model)}/compile`,
          { policy: currentDraft.policy },
        );
        authorized();
        if (
          current.current !== attempt ||
          result.policy.schema !== 2 ||
          !result.policy.matrix
        )
          return false;
        onDraft({
          ...currentDraft,
          policy: result.policy,
          rollbackVersion: undefined,
        });
        setReview("");
        setQuote(null);
        return true;
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
        return false;
      } finally {
        setBusy(false);
      }
    };
    const modeLabel = (mode: VideoBillingMode) =>
      ({
        per_token: text("按 Token", "Per token", "حسب الرموز"),
        per_request: text("按次", "Per task", "لكل مهمة"),
        expression: text("表达式", "Expression", "تعبير"),
      })[mode];
    const policySummary = (policy: VideoPolicy | null) =>
      !policy
        ? text(
            "未发布视频契约；原有规则仍生效",
            "No video contract; legacy pricing remains active",
            "لا يوجد عقد فيديو؛ التسعير السابق فعّال",
          )
        : policy.mode === "per_request"
          ? `${policy.per_request_usd} USD / ${text("任务", "task", "مهمة")}`
          : policy.schema === 2
            ? `${text("任务计价矩阵", "Task pricing matrix", "مصفوفة تسعير المهام")} · ${policy.matrix?.rows.length ?? "—"} ${text("个组合", "combinations", "تركيبات")}`
            : policy.mode === "expression"
              ? `${modeLabel(policy.mode)}: ${policy.expression}`
              : `${policy.input_per_m === undefined ? text("输入不计费", "Input not billed", "الإدخال غير مفوتر") : `${policy.input_per_m} USD/M input`} · ${policy.output_per_m === undefined ? text("输出不计费", "Output not billed", "الإخراج غير مفوتر") : `${policy.output_per_m} USD/M output`}`;
    if (query.isPending)
      return (
        <p role="status">
          {text(
            "正在读取视频定价…",
            "Loading video pricing…",
            "جارٍ تحميل تسعير الفيديو…",
          )}
        </p>
      );
    if (query.isError || !query.data || !currentDraft)
      return (
        <div>
          <p role="alert">
            {text(
              "无法确认视频定价，已暂停编辑。",
              "Video pricing is unavailable; editing is paused.",
              "تسعير الفيديو غير متاح؛ تم إيقاف التحرير.",
            )}
          </p>
          <Button onClick={() => void query.refetch()}>
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </div>
      );
    const p = currentDraft.policy;
    const visual = parseVideoExpression(p.expression ?? "");
    const currentQuote = quote?.signature === signature ? quote.value : null;
    const field = (
      label: string,
      value: string,
      update: (value: string) => void,
      unit?: string,
    ) => (
      <label key={label} className="vp-field">
        <span>{label}</span>
        <span className="vp-money">
          <input
            aria-label={label}
            inputMode="decimal"
            dir="ltr"
            value={value}
            disabled={busy}
            onChange={(event) => update(event.target.value)}
          />
          {unit && <span>{unit}</span>}
        </span>
      </label>
    );
    return (
      <section className="video-pricing-editor">
        {!query.data.eligible && (
          <p role="status" className="vp-current">
            {text(
              "该模型尚未确认为视频类型。请先在模型资料中将调用类型设置为视频，保存后重新打开定价。",
              "This model is not confirmed as video. Set its call type to video in model details, save, and reopen pricing.",
              "لم يُؤكد هذا النموذج كنموذج فيديو. اضبط نوعه على فيديو في تفاصيل النموذج واحفظ ثم أعد فتح التسعير.",
            )}
          </p>
        )}
        <div className="vp-current">
          <strong>
            {text("当前生效价格", "Active pricing", "التسعير الفعّال")} · v
            {query.data.policy?.revision ?? query.data.version}
          </strong>
          <p>{policySummary(query.data.policy)}</p>
        </div>
        <div className="vp-heading">
          <h3>{text("视频计费", "Video billing", "فوترة الفيديو")}</h3>
          <Button size="small" onClick={() => setExpanded(!expanded)}>
            {expanded
              ? text("收起编辑", "Collapse editor", "طي المحرر")
              : text("展开编辑", "Expand editor", "توسيع المحرر")}
          </Button>
        </div>
        {review === signature ? (
          <div className="vp-review">
            <h4>
              {text("待发布变更", "Changes to publish", "التغييرات للنشر")}
            </h4>
            <dl>
              <dt>{text("原规则", "Before", "قبل")}</dt>
              <dd>{policySummary(currentDraft.original)}</dd>
              <dt>{text("新规则", "After", "بعد")}</dt>
              <dd>{policySummary(p)}</dd>
              <dt>
                {text(
                  "失败 / 取消",
                  "Failure / cancellation",
                  "الفشل / الإلغاء",
                )}
              </dt>
              <dd>
                {p.on_failure} / {p.on_cancel}
              </dd>
              <dt>
                {text(
                  "最高最终收费",
                  "Maximum final charge",
                  "الحد الأقصى النهائي",
                )}
              </dt>
              <dd>
                {p.max_charge_usd ??
                  text(
                    "按固定价及倍率计算",
                    "Fixed price with captured multipliers",
                    "سعر ثابت مع المعاملات",
                  )}
              </dd>
            </dl>
            {p.schema === 2 && p.matrix && (
              <ul className="vp-matrix-review">
                {p.matrix.rows.map((row) => (
                  <li key={`${row.resolution}/${row.video_input}`}>
                    <bdi>{row.label}</bdi> ·{" "}
                    {
                      {
                        priced: text("已定价", "Priced", "مسعّر"),
                        free: text("确认免费", "Confirmed free", "مجاني مؤكد"),
                        disabled: text("不支持", "Unsupported", "غير مدعوم"),
                        unpriced: text("未定价", "Unpriced", "غير مسعّر"),
                      }[row.status]
                    }{" "}
                    · Token: <bdi>{row.unit_prices.tokens ?? "—"} USD/M</bdi> ·{" "}
                    {text("基础费", "Base", "أساسي")}:{" "}
                    <bdi>{row.base_usd} USD</bdi>
                    {row.unit_prices.input_images !== undefined && (
                      <>
                        {" "}
                        · {text("参考图", "Reference", "مرجع")}:{" "}
                        <bdi>{row.unit_prices.input_images} USD/image</bdi>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p>
              {text(
                "仅影响发布后新任务；在途任务使用原价格。资料草稿单独保存。",
                "Applies to new tasks only; in-flight prices stay frozen. Metadata drafts save separately.",
                "ينطبق على المهام الجديدة فقط. تُحفظ مسودات البيانات الوصفية منفصلة.",
              )}
            </p>
            <Button onClick={() => setReview("")}>
              {text("返回编辑", "Back to edit", "العودة للتحرير")}
            </Button>
          </div>
        ) : (
          <>
            <div
              className="vp-modes"
              role="group"
              aria-label={text("计费模式", "Billing mode", "نمط الفوترة")}
            >
              {(["per_token", "per_request", "expression"] as const).map(
                (mode) => (
                  <Button
                    key={mode}
                    aria-pressed={p.mode === mode}
                    disabled={busy}
                    onClick={() => {
                      const next =
                        currentDraft.modes[mode] ?? newVideoPolicy(mode);
                      onDraft({
                        ...currentDraft,
                        policy: next,
                        modes: { ...currentDraft.modes, [p.mode]: p },
                        rollbackVersion: undefined,
                      });
                      setReview("");
                      setQuote(null);
                    }}
                  >
                    {modeLabel(mode)}
                  </Button>
                ),
              )}
            </div>
            <div className="vp-form">
              {p.mode === "per_request" && (
                <>
                  {field(
                    text("固定价格", "Fixed task price", "سعر المهمة الثابت"),
                    p.per_request_usd ?? "",
                    (value) => patch({ per_request_usd: value }),
                    "USD / task",
                  )}
                  <p className="vp-note">
                    {text(
                      "每个成功生成任务收费一次，包含一个视频。失败和取消退费，轮询与下载不重复收费。",
                      "One charge per successful task containing one video. Failed/cancelled tasks are refunded; polling and downloads add no generation charge.",
                      "رسم واحد لكل مهمة ناجحة لفيديو واحد. تُرد رسوم الفشل والإلغاء؛ الاستعلام والتنزيل دون رسوم توليد إضافية.",
                    )}
                  </p>
                </>
              )}
              {p.mode === "per_token" && (
                <>
                  {(["input_per_m", "output_per_m"] as const).map((key) => (
                    <div key={key}>
                      <label className="vp-check">
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={p[key] !== undefined}
                          onChange={(event) =>
                            patch({
                              [key]: event.target.checked ? "" : undefined,
                            })
                          }
                        />
                        {key === "input_per_m"
                          ? text(
                              "输入 Token 计费",
                              "Bill input tokens",
                              "فوترة رموز الإدخال",
                            )
                          : text(
                              "输出 Token 计费",
                              "Bill output tokens",
                              "فوترة رموز الإخراج",
                            )}
                      </label>
                      {p[key] !== undefined &&
                        field(
                          key === "input_per_m"
                            ? text("输入价格", "Input price", "سعر الإدخال")
                            : text("输出价格", "Output price", "سعر الإخراج"),
                          p[key]!,
                          (value) => patch({ [key]: value }),
                          "USD / 1M Token",
                        )}
                    </div>
                  ))}
                  <p className="vp-note">
                    {text(
                      "只按上游明确报告的用量结算；未启用的项目不计费，缺失值不会补零。",
                      "Bills explicitly reported upstream usage. Disabled lanes are not billed; missing facts are never filled with zero.",
                      "تُفوتر المقادير المبلّغة من المصدر فقط؛ القيم المفقودة لا تتحول إلى صفر.",
                    )}
                  </p>
                </>
              )}
              {p.mode === "expression" && (
                <label className="vp-field">
                  <span>
                    {text("表达式类型", "Expression type", "نوع التعبير")}
                  </span>
                  <select
                    data-video-expression-type
                    disabled={busy}
                    value={p.schema === 2 ? "matrix" : "numeric"}
                    onChange={(event) => {
                      const format = event.target.value as "numeric" | "matrix";
                      const next =
                        currentDraft.expressionFormats?.[format] ??
                        (format === "matrix"
                          ? newVideoMatrixPolicy(p)
                          : {
                              ...newVideoPolicy("expression"),
                              max_charge_usd: p.max_charge_usd,
                              matrix: undefined,
                            });
                      onDraft({
                        ...currentDraft,
                        policy: next,
                        expressionFormats: {
                          ...currentDraft.expressionFormats,
                          [p.schema === 2 ? "matrix" : "numeric"]: p,
                        },
                        facts: {
                          resolution: "720p",
                          video_input: "none",
                          input_images: "0",
                          ...currentDraft.facts,
                        },
                        rollbackVersion: undefined,
                      });
                      setReview("");
                      setQuote(null);
                    }}
                  >
                    <option value="numeric">
                      {text("数值表达式", "Numeric expression", "تعبير رقمي")}
                    </option>
                    <option value="matrix">
                      {text(
                        "任务计价矩阵",
                        "Task pricing matrix",
                        "مصفوفة تسعير المهام",
                      )}
                    </option>
                  </select>
                </label>
              )}
              {p.mode === "expression" && p.schema === 2 && (
                <VideoMatrixEditor
                  policy={p}
                  busy={busy}
                  onChange={patch}
                  onCompile={compileMatrix}
                />
              )}
              {p.mode === "expression" && p.schema !== 2 && (
                <>
                  <label className="vp-field">
                    <span>
                      {text("可视化模板", "Pricing template", "قالب التسعير")}
                    </span>
                    <select
                      disabled={busy}
                      value=""
                      onChange={(event) => {
                        if (event.target.value)
                          patch({ expression: event.target.value });
                      }}
                    >
                      <option value="">
                        {text(
                          "选择模板，或保留自定义表达式",
                          "Choose a template or keep your expression",
                          "اختر قالبًا أو احتفظ بالتعبير",
                        )}
                      </option>
                      <option value="total_output_seconds * 0.05">
                        {text("按总秒数", "Total seconds", "مجموع الثواني")}
                      </option>
                      <option value="output_count * 0.20">
                        {text(
                          "按成功成片数量",
                          "Delivered outputs",
                          "مخرجات ناجحة",
                        )}
                      </option>
                      <option value="height <= 720 ? total_output_seconds * 0.05 : total_output_seconds * 0.08">
                        {text("分辨率阶梯", "Resolution tiers", "شرائح الدقة")}
                      </option>
                      <option value="0.10 + total_output_seconds * 0.04">
                        {text(
                          "固定费加时长",
                          "Fixed fee plus duration",
                          "رسم ثابت ومدة",
                        )}
                      </option>
                    </select>
                  </label>
                  {visual && (
                    <div className="vp-visual-fields">
                      {visual.kind === "resolution" &&
                        field(
                          text(
                            "首档最大高度",
                            "First-tier maximum height",
                            "أقصى ارتفاع للشريحة الأولى",
                          ),
                          visual.threshold ?? "",
                          (value) =>
                            patch({
                              expression: buildVideoExpression({
                                ...visual,
                                threshold: value,
                              }),
                            }),
                          "px",
                        )}
                      {visual.prices.map((rate, index) =>
                        field(
                          visual.kind === "fixed_seconds" && index === 0
                            ? text(
                                "每任务固定费用",
                                "Fixed charge per task",
                                "رسم ثابت لكل مهمة",
                              )
                            : visual.kind === "resolution"
                              ? `${index === 0 ? "≤" : ">"} ${visual.threshold}px · ${text("单价", "Unit price", "سعر الوحدة")}`
                              : text("单位价格", "Unit price", "سعر الوحدة"),
                          rate,
                          (value) => {
                            const prices = [...visual.prices];
                            prices[index] = value;
                            patch({
                              expression: buildVideoExpression({
                                ...visual,
                                prices,
                              }),
                            });
                          },
                          visual.kind === "count"
                            ? "USD / video"
                            : visual.kind === "fixed_seconds" && index === 0
                              ? "USD / task"
                              : "USD / s",
                        ),
                      )}
                    </div>
                  )}
                  <label className="vp-field">
                    <span>
                      {text(
                        "计费表达式（结果为 USD）",
                        "Billing expression (USD result)",
                        "تعبير الفوترة (النتيجة بالدولار)",
                      )}
                    </span>

                    <textarea
                      dir="ltr"
                      spellCheck={false}
                      value={p.expression}
                      maxLength={512}
                      disabled={busy}
                      onChange={(event) =>
                        patch({ expression: event.target.value })
                      }
                    />
                  </label>
                  <p className="vp-note">
                    {text(
                      "总秒数不再乘数量。使用精确十进制运算；模板直接生成下方唯一执行表达式，自定义内容不会自动改写。",
                      "Total seconds are not multiplied by count again. Exact decimal evaluation; templates generate the single expression, and custom formulas stay unchanged.",
                      "لا يُضرب مجموع الثواني بالعدد مجددًا. حساب عشري دقيق؛ لا تُعدّل التعبيرات المخصصة تلقائيًا.",
                    )}
                  </p>
                </>
              )}
              {p.mode !== "per_request" &&
                field(
                  text(
                    "最高最终收费（含分组与分时倍率）",
                    "Maximum final charge (including multipliers)",
                    "الحد الأقصى النهائي (شامل المعاملات)",
                  ),
                  p.max_charge_usd ?? "",
                  (value) => patch({ max_charge_usd: value }),
                  "USD / task",
                )}
              <details className="vp-advanced">
                <summary>
                  {text(
                    "规格与结算规则",
                    "Limits and settlement",
                    "الحدود والتسوية",
                  )}
                </summary>
                <div className="vp-form">
                  {field(
                    text("单任务最大时长", "Maximum duration", "أقصى مدة"),
                    String(p.max_seconds),
                    (value) => patch({ max_seconds: Number(value) }),
                    "s",
                  )}
                  <label className="vp-field">
                    <span>
                      {text("时长计量依据", "Duration source", "مصدر المدة")}
                    </span>
                    <select
                      disabled={busy}
                      value={p.duration_source}
                      onChange={(event) =>
                        patch({
                          duration_source: event.target
                            .value as VideoPolicy["duration_source"],
                        })
                      }
                    >
                      <option value="request">
                        {text(
                          "按请求规格",
                          "Frozen request specification",
                          "مواصفات الطلب",
                        )}
                      </option>
                      <option value="upstream">
                        {text(
                          "按上游实际时长",
                          "Measured upstream duration",
                          "مدة المصدر الفعلية",
                        )}
                      </option>
                    </select>
                  </label>
                  {field(
                    text(
                      "用量补报等待时间",
                      "Usage reporting window",
                      "مهلة إبلاغ الاستخدام",
                    ),
                    String(p.usage_wait_seconds),
                    (value) => patch({ usage_wait_seconds: Number(value) }),
                    "s (60–86400)",
                  )}
                  {p.mode !== "per_request" &&
                    (["on_failure", "on_cancel"] as const).map((key) => (
                      <label className="vp-field" key={key}>
                        <span>
                          {key === "on_failure"
                            ? text(
                                "失败收费策略",
                                "Failed task policy",
                                "سياسة الفشل",
                              )
                            : text(
                                "取消收费策略",
                                "Cancelled task policy",
                                "سياسة الإلغاء",
                              )}
                        </span>
                        <select
                          disabled={busy}
                          value={p[key]}
                          onChange={(event) =>
                            patch({ [key]: event.target.value })
                          }
                        >
                          <option value="refund">
                            {text("全额退款", "Full refund", "استرداد كامل")}
                          </option>
                          <option value="usage">
                            {text(
                              "按真实用量收费",
                              "Charge measured usage",
                              "فوترة الاستخدام الفعلي",
                            )}
                          </option>
                        </select>
                      </label>
                    ))}
                  <label className="vp-check">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={currentDraft.removeTokenSchedule}
                      onChange={(event) =>
                        onDraft({
                          ...currentDraft,
                          removeTokenSchedule: event.target.checked,
                        })
                      }
                    />
                    {text(
                      "发布时移除本模型旧独立 Token 时段配置",
                      "Remove this model's legacy independent token schedule on publish",
                      "إزالة جدول الرموز القديم لهذا النموذج عند النشر",
                    )}
                  </label>
                </div>
              </details>
            </div>
          </>
        )}
        <section className="vp-simulator">
          <h4>
            {text(
              "价格试算 · 待发布草稿",
              "Price simulation · draft",
              "محاكاة السعر · مسودة",
            )}
          </h4>
          <label className="vp-field">
            <span>{text("服务分组", "Service group", "مجموعة الخدمة")}</span>
            <select
              disabled={busy || groups.isError}
              value={currentDraft.group}
              onChange={(event) =>
                onDraft({ ...currentDraft, group: event.target.value })
              }
            >
              {availableGroups.map((group) => (
                <option key={group.group_id} value={group.group_id}>
                  {group.name} · {group.multiplier}×
                </option>
              ))}
            </select>
          </label>
          <div className="vp-samples">
            {p.schema === 2 && (
              <>
                {(["resolution", "video_input"] as const).map((name) => (
                  <label className="vp-field" key={name}>
                    <span>
                      {name === "resolution"
                        ? text("分辨率", "Resolution", "الدقة")
                        : text("输入视频", "Video input", "إدخال فيديو")}
                    </span>
                    <select
                      disabled={busy}
                      value={
                        currentDraft.facts[name] ??
                        (name === "resolution" ? "720p" : "none")
                      }
                      onChange={(event) =>
                        onDraft({
                          ...currentDraft,
                          facts: {
                            ...currentDraft.facts,
                            [name]: event.target.value,
                          },
                        })
                      }
                    >
                      {(name === "resolution"
                        ? videoResolutions
                        : videoInputs
                      ).map((value) => (
                        <option key={value} value={value}>
                          {value === "none"
                            ? text("无输入视频", "No video input", "دون فيديو")
                            : value === "video"
                              ? text(
                                  "有输入视频",
                                  "With video input",
                                  "مع فيديو",
                                )
                              : value}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </>
            )}
            {(p.mode === "per_request"
              ? []
              : p.mode === "per_token"
                ? ([
                    p.input_per_m === undefined ? null : "prompt_tokens",
                    p.output_per_m === undefined ? null : "completion_tokens",
                  ].filter(Boolean) as string[])
                : p.schema === 2
                  ? ["completion_tokens", "input_images"]
                  : ["seconds", "height", "prompt_tokens", "completion_tokens"]
            ).map((name) =>
              field(
                (
                  {
                    input_images: text(
                      "参考图片数量",
                      "Reference image count",
                      "عدد الصور المرجعية",
                    ),
                    seconds: text(
                      "单视频秒数",
                      "Seconds per video",
                      "ثوانٍ لكل فيديو",
                    ),
                    total_output_seconds: text(
                      "总输出秒数",
                      "Total output seconds",
                      "مجموع الثواني",
                    ),
                    output_count: text(
                      "成功视频数",
                      "Delivered videos",
                      "فيديوهات ناجحة",
                    ),
                    height: text(
                      "高度像素",
                      "Height in pixels",
                      "الارتفاع بالبكسل",
                    ),
                    prompt_tokens: text(
                      "输入 Token",
                      "Input tokens",
                      "رموز الإدخال",
                    ),
                    completion_tokens: text(
                      "输出 Token",
                      "Output tokens",
                      "رموز الإخراج",
                    ),
                  } as Record<string, string>
                )[name],
                currentDraft.facts[name],
                (value) => {
                  const facts = { ...currentDraft.facts, [name]: value };
                  if (name === "seconds") facts.total_output_seconds = value;
                  if (
                    /^\d+$/.test(facts.prompt_tokens) &&
                    /^\d+$/.test(facts.completion_tokens)
                  )
                    facts.total_tokens = (
                      BigInt(facts.prompt_tokens) +
                      BigInt(facts.completion_tokens)
                    ).toString();
                  onDraft({ ...currentDraft, facts });
                },
              ),
            )}
          </div>
          <label className="vp-field">
            <span>
              {text(
                "样例任务状态",
                "Sample task status",
                "حالة المهمة النموذجية",
              )}
            </span>
            <select
              disabled={busy}
              value={currentDraft.status}
              onChange={(event) => {
                const status = event.target
                  .value as VideoPricingDraft["status"];
                onDraft({
                  ...currentDraft,
                  status,
                  facts: {
                    ...currentDraft.facts,
                    task_status:
                      status === "succeeded"
                        ? "1"
                        : status === "cancelled"
                          ? "0.5"
                          : "0",
                  },
                });
              }}
            >
              <option value="succeeded">
                {text("成功", "Succeeded", "نجاح")}
              </option>
              <option value="failed">{text("失败", "Failed", "فشل")}</option>
              <option value="cancelled">
                {text("取消", "Cancelled", "إلغاء")}
              </option>
            </select>
          </label>
          <Button
            disabled={!valid || busy || groups.isError}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await runQuote();
              } catch (caught) {
                setError(
                  caught instanceof Error ? caught.message : String(caught),
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {text("试算价格", "Simulate price", "محاكاة السعر")}
          </Button>
          {currentQuote && (
            <dl className="vp-result">
              <dt>{text("基础费用", "Base charge", "الرسم الأساسي")}</dt>
              <dd>
                <bdi>${currentQuote.base_usd}</bdi>
              </dd>
              {currentQuote.evidence.matched_tier && (
                <>
                  <dt>
                    {text("命中档位", "Matched tier", "الشريحة المطابقة")}
                  </dt>
                  <dd>
                    <bdi>{currentQuote.evidence.matched_tier}</bdi>
                  </dd>
                </>
              )}
              {currentQuote.evidence.items?.map((item) => (
                <div className="vp-charge-item" key={item.field}>
                  <dt>
                    <code>{item.field}</code> ·{" "}
                    <bdi>
                      {item.quantity} × {item.unit_usd} USD/
                      {item.unit === "million_tokens"
                        ? text("百万词元", "million tokens", "مليون رمز")
                        : item.unit === "image"
                          ? text("张图片", "image", "صورة")
                          : text("任务", "task", "مهمة")}
                    </bdi>
                  </dt>
                  <dd>
                    <bdi>${item.usd}</bdi>
                  </dd>
                </div>
              ))}
              <dt>
                {text(
                  "分组后最终费用",
                  "Final group charge",
                  "الرسم النهائي للمجموعة",
                )}
              </dt>
              <dd>
                <bdi>{formatMoney(currentQuote.final_nano, "detail")}</bdi>
              </dd>
              <dt>
                {text("预计临时冻结", "Temporary reservation", "الحجز المؤقت")}
              </dt>
              <dd>
                <bdi>{formatMoney(currentQuote.reserve_nano, "detail")}</bdi>
              </dd>
              {currentQuote.evidence.capped_usd && (
                <>
                  <dt>
                    {text(
                      "超过封顶金额",
                      "Amount above cap",
                      "المبلغ فوق الحد",
                    )}
                  </dt>
                  <dd>{currentQuote.evidence.capped_usd} USD</dd>
                </>
              )}
            </dl>
          )}
        </section>
        <p className="vp-note">
          {text(
            "当前支持每任务一个视频。免费任务仍需临时冻结 1 nano-USD，结算后全额返还；零余额暂不能调用。分组与一般分时倍率在提交时冻结。",
            "One video per task. Free tasks require a refundable 1 nano-USD hold; a zero balance cannot submit. Group and general time multipliers freeze at admission.",
            "فيديو واحد لكل مهمة. تتطلب المهام المجانية حجزًا مستردًا بقيمة نانو دولار واحد؛ لا يمكن الإرسال برصيد صفر.",
          )}
        </p>
        <details className="vp-history">
          <summary>
            {text(
              "视频契约历史（最近 100 条相关配置范围）",
              "Contract history (latest 100 policy records)",
              "سجل العقود (آخر 100 سجل إعداد)",
            )}
          </summary>
          {query.data.history.length ? (
            query.data.history.map((change) => (
              <div key={change.version}>
                <p>
                  <bdi>v{change.version}</bdi> · {policySummary(change.policy)}
                </p>
                {change.policy && (
                  <Button
                    size="small"
                    disabled={
                      busy ||
                      change.policy.revision === query.data.policy?.revision
                    }
                    onClick={() => {
                      onDraft({
                        ...currentDraft,
                        policy: structuredClone(change.policy!),
                        rollbackVersion: change.version,
                      });
                      setReview("");
                      setQuote(null);
                    }}
                  >
                    {text(
                      "载入此版本并审阅",
                      "Load this version for review",
                      "تحميل هذا الإصدار للمراجعة",
                    )}
                  </Button>
                )}
              </div>
            ))
          ) : (
            <p>
              {text(
                "此查询范围内暂无契约变更。",
                "No contract changes in this query range.",
                "لا تغييرات ضمن نطاق الاستعلام.",
              )}
            </p>
          )}
        </details>
        {conflict && (
          <p role="alert">
            {text(
              "配置版本已变化，草稿保留；请刷新后重新审阅。",
              "Configuration changed. Your draft is retained; refresh and review again.",
              "تغير إصدار الإعدادات. حُفظت المسودة؛ حدّث وراجع مجددًا.",
            )}
          </p>
        )}
        {conflict && (
          <Button
            disabled={busy}
            onClick={async () => {
              const fresh = await query.refetch();
              if (fresh.data && !fresh.isError)
                onDraft({
                  ...currentDraft,
                  version: fresh.data.version,
                  original: fresh.data.policy,
                });
              setReview("");
              setQuote(null);
            }}
          >
            {text(
              "刷新版本并保留草稿",
              "Refresh version, keep draft",
              "تحديث الإصدار مع الاحتفاظ بالمسودة",
            )}
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </section>
    );
  },
);
