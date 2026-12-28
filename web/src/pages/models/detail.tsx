import { useState, useEffect } from "react";
import {
  useParams,
  Link,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { PublicHeader } from "../../components/product-shell";
import { Button } from "../../components/ui/button";
import { type DirectoryRate } from "../../config/model-directory";
import { plazaAmounts, plazaUnavailableCopy } from "../../lib/plaza-pricing";
import { CatalogPriceComparison } from "../../components/catalog-price-comparison";
import { ModelIdCopy } from "../../components/model-id-copy";
import { DirectoryPrice } from "../../components/directory-price";
import { formatMoney } from "../../lib/money";
import { usePreferences } from "../../lib/preferences";
import { useTokens } from "../../lib/api/tokens";
import { useSystemAccess } from "../../lib/system-access";
import { reusableModelToken } from "../../lib/token-model-access";
import { usePlazaModel, plazaToDirectoryModel } from "../../lib/api/plaza";
import { useServiceQuality } from "../../lib/api/service-quality";
import { ModelRequestTrend } from "../../components/model-request-trend";
import { ServiceLevelValue } from "../../components/service-level-value";
import { ApiError } from "../../lib/api/http";
import "../../components/model-pricing.css";
import "../../components/access-center.css";

export default function ModelDetail() {
  const { id } = useParams<{ id: string }>();
  const lang = usePreferences((s) => s.language);
  const text = (zh: string, en: string, ar: string) =>
    lang === "zh" ? zh : lang === "ar" ? ar : en;
  const session = useSystemAccess((s) => s.session);
  const tokenQuery = useTokens();
  const [selectedTier, setTier] = useState<string | null>(null);
  const { state, hash } = useLocation();
  const [params] = useSearchParams();
  const from = params.get("from");
  // Only a relative marketplace path is a supported return destination.
  const returnTo =
    from && (from === "/models" || from.startsWith("/models?"))
      ? from
      : "/models";
  const plazaDetail = usePlazaModel(id, params.get("group") || undefined);
  const model =
    !plazaDetail.isError && plazaDetail.data?.model
      ? plazaToDirectoryModel(plazaDetail.data.model)
      : undefined;
  const quoteGroup = plazaDetail.data?.group ?? "";
  useEffect(() => {
    if (hash !== "#quality" || !model) return;
    const frame = requestAnimationFrame(() =>
      document.getElementById("quality")?.scrollIntoView({ block: "center" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [hash, model?.id]);
  // Only the confirmed browse group has a quote; never copy it to other groups.
  const groups = model && quoteGroup ? [{ id: quoteGroup }] : [];
  const tier = groups.some((group) => group.id === selectedTier)
    ? selectedTier
    : quoteGroup;
  const amounts = model ? plazaAmounts(model.pricing) : undefined;
  // Fetch service quality summary to show a per-model metric panel inline.
  // The backend returns per-model aggregates in by_model.
  const qualityQuery = useServiceQuality(168, id);
  const modelQuality =
    model && !qualityQuery.isError
      ? qualityQuery.data?.by_model.find((m) => m.model === model.id)
      : undefined;
  const measuredP95 =
    modelQuality &&
    Number.isFinite(modelQuality.p95_duration_ms) &&
    modelQuality.p95_duration_ms > 0
      ? modelQuality.p95_duration_ms
      : null;
  const noLatencyData = text(
    "暂无耗时数据",
    "No latency data",
    "لا توجد بيانات زمن الاستجابة",
  );
  const isLoading = plazaDetail.isPending;
  const hasLoadError =
    plazaDetail.isError &&
    !(
      plazaDetail.error instanceof ApiError && plazaDetail.error.status === 404
    );
  const compatibleKey =
    model?.online && !tokenQuery.isError
      ? reusableModelToken(tokenQuery.data ?? [], session, model.id, quoteGroup)
      : undefined;
  const connectUrl = model
    ? `/console/connect?model=${encodeURIComponent(model.id)}${compatibleKey ? `&key=${encodeURIComponent(compatibleKey.id)}` : ""}`
    : "/models";
  const price = model
    ? {
        available: model.online,
        rates: [] as DirectoryRate[],
        canEstimate: false,
        minAmountNano: undefined,
        maxAmountNano: undefined,
      }
    : null;
  const supportsClient = Boolean(model?.protocols.length);
  const canConnect = Boolean(model?.online && supportsClient);
  const unavailable = plazaUnavailableCopy(model?.unavailable_reason, lang);
  const tierPrices =
    model && model.kind !== "smart"
      ? groups.map((item) => ({
          tier: item,
          price,
        }))
      : [];
  return (
    <div className="brand-home public-refined model-detail-refined">
      <PublicHeader />
      <main className="access-model-detail">
        <Button asChild variant="secondary" size="small">
          <Link state={state} to={returnTo}>
            <ArrowLeft size={14} />
            {text("返回模型目录", "Back to models", "العودة إلى النماذج")}
          </Link>
        </Button>
        {!model ? (
          <section
            className="access-empty"
            role={hasLoadError ? "alert" : "status"}
            aria-busy={isLoading}
          >
            <h1>
              {isLoading
                ? text("正在加载模型", "Loading model", "جار تحميل النموذج")
                : hasLoadError
                  ? text(
                      "模型加载失败",
                      "Failed to load model",
                      "تعذر تحميل النموذج",
                    )
                  : text("模型不存在", "Model not found", "النموذج غير موجود")}
            </h1>
            <p>
              {isLoading
                ? text(
                    "正在获取模型详情，请稍候。",
                    "Fetching model details. Please wait.",
                    "جار جلب تفاصيل النموذج. يرجى الانتظار.",
                  )
                : hasLoadError
                  ? text(
                      "暂时无法获取模型详情，请重试。",
                      "Model details are unavailable. Please retry.",
                      "تفاصيل النموذج غير متاحة حاليًا. يرجى إعادة المحاولة.",
                    )
                  : text(
                      "没有找到此模型标识，请返回目录选择可用模型。不会替换成其他模型。",
                      "This model ID was not found. Return to the catalog to choose a model; no substitution was made.",
                      "لم يتم العثور على معرف النموذج. اختر نموذجًا من الدليل؛ لم يتم استبداله.",
                    )}
            </p>
            <code>{id}</code>
            {hasLoadError ? (
              <Button onClick={() => void plazaDetail.refetch()}>
                {text("重试", "Retry", "إعادة المحاولة")}
              </Button>
            ) : !isLoading ? (
              <Button asChild>
                <Link state={state} to={returnTo}>
                  {text(
                    "查看模型目录",
                    "View model directory",
                    "عرض دليل النماذج",
                  )}
                </Link>
              </Button>
            ) : null}
          </section>
        ) : (
          <>
            <section className="access-detail-heading">
              <div>
                <span className="access-kind">
                  {model.kind === "smart"
                    ? text("智能路由", "Smart routing", "توجيه ذكي")
                    : text("指定模型", "Specific model", "نموذج محدد")}
                </span>
                <h1>
                  {model.name}
                  {lang === "zh" && model.kind === "smart"
                    ? "（智能路由）"
                    : ""}
                </h1>
                <ModelIdCopy id={model.id} />
                {model.description[lang] && <p>{model.description[lang]}</p>}
                {!!model.channelVendors?.length && (
                  <p>
                    {text(
                      "渠道厂商：",
                      "Channel vendors: ",
                      "مزوّدو القنوات: ",
                    )}
                    {model.channelVendors
                      .map((vendor) => vendor.name)
                      .join(" · ")}
                  </p>
                )}
              </div>
              <div className="access-actions">
                {canConnect ? (
                  <>
                    <Button asChild variant="primary">
                      <Link to={connectUrl}>
                        <ArrowRight size={15} />
                        {compatibleKey
                          ? text(
                              "复用密钥并接入",
                              "Reuse key & connect",
                              "استخدام المفتاح والتوصيل",
                            )
                          : text("开始接入", "Connect a tool", "توصيل أداة")}
                      </Link>
                    </Button>
                    <Button asChild variant="secondary">
                      <Link
                        to={`/console/playground?model=${encodeURIComponent(model.id)}${compatibleKey ? `&key=${compatibleKey.id}` : ""}`}
                      >
                        <Terminal size={15} />
                        {text(
                          "真实调用测试（按用量计费）",
                          "Test a real call (usage charges apply)",
                          "اختبار طلب فعلي (برسوم الاستخدام)",
                        )}
                      </Link>
                    </Button>
                  </>
                ) : (
                  <Button variant="secondary" disabled>
                    {model.online
                      ? text(
                          "客户端接入未提供",
                          "Client connection unavailable",
                          "اتصال العميل غير متوفر",
                        )
                      : (unavailable?.status ??
                        text(
                          "当前分组不可接入",
                          "Unavailable in this group",
                          "غير متاح في المجموعة",
                        ))}
                  </Button>
                )}
              </div>
            </section>
            {!model.online && (
              <div className="access-notice access-error">
                {unavailable?.detail ??
                  text(
                    "此模型在当前分组暂不可接入。",
                    "This model is currently unavailable in your group.",
                    "هذا النموذج غير متاح حاليًا في مجموعتك.",
                  )}
              </div>
            )}
            {model.online && !supportsClient && (
              <div className="access-notice">
                {text(
                  "当前分组尚未提供可用的客户端协议，请检查渠道配置。",
                  "No supported client protocol is available in this group. Check channel configuration.",
                  "لا يوجد بروتوكول عميل مدعوم في المجموعة الحالية. تحقق من إعدادات القناة.",
                )}
              </div>
            )}
            {canConnect && (
              <div className="access-notice">
                <KeyRound size={18} />
                <span>
                  {compatibleKey
                    ? text(
                        `可复用「${compatibleKey.name}」。切换模型无需更换密钥；仍受原授权及额度约束。`,
                        `Reuse “${compatibleKey.name}”. Changing models does not require a new key; existing permissions and limits apply.`,
                        `يمكن إعادة استخدام «${compatibleKey.name}» مع الالتزام بالصلاحيات والحدود.`,
                      )
                    : text(
                        "创建密钥时只选服务分组与额度。此模型仅作为接入示例，不会自动设置单模型白名单。",
                        "New keys select a service group and budget. This model is only a configuration example, not an automatic single-model allowlist.",
                        "اختر المجموعة والميزانية عند إنشاء المفتاح. هذا النموذج مثال للإعداد فقط ولا يقيد الصلاحيات تلقائيًا.",
                      )}
                </span>
              </div>
            )}
            <section className="access-facts">
              <div>
                <small>{text("支持协议", "Protocols", "البروتوكولات")}</small>
                <strong>
                  {supportsClient
                    ? model.protocols.join(" / ")
                    : text(
                        "当前分组未提供",
                        "Unavailable in this group",
                        "غير متوفرة في المجموعة الحالية",
                      )}
                </strong>
              </div>
              <div>
                <small>{text("上下文", "Context", "السياق")}</small>
                <strong>{model.contextDisplay}</strong>
              </div>
              <div>
                <small>
                  {text("调用方式", "Request behavior", "سلوك الطلب")}
                </small>
                <strong>
                  {model.kind === "smart"
                    ? text(
                        "授权候选内选择",
                        "Authorized candidate selection",
                        "اختيار ضمن الصلاحيات",
                      )
                    : text(
                        "严格使用请求模型",
                        "Exact requested model",
                        "النموذج المطلوب نفسه",
                      )}
                </strong>
              </div>
            </section>

            {model.kind === "smart" && (
              <section className="access-panel">
                <h2>
                  <Sparkles size={20} />
                  {text(
                    "费用优先路由",
                    "Cost-first routing",
                    "التوجيه حسب التكلفة",
                  )}
                </h2>
                <p>
                  {text(
                    "按本次请求的预计输入、输出用量，在满足能力和协议的已授权候选中选择估算费用最低的模型。工具调用链固定实际模型，后续不兼容时明确报错。",
                    "Select the lowest estimated cost among authorized candidates that satisfy the request protocol and capabilities, using estimated request usage. Tool chains retain the actual model; incompatible continuation fails explicitly.",
                    "يختار أقل تكلفة مقدرة ضمن النماذج المصرح بها والمتوافقة مع الطلب. تحتفظ سلسلة الأدوات بالنموذج الفعلي ويرفض الاستمرار غير المتوافق بوضوح.",
                  )}
                </p>
                <p>
                  {text(
                    "智能路由属于调用策略。按实际模型计费一次，候选按文本、编程、视觉与推理等请求能力过滤；页面示例使用估算用量，实际请求按真实用量结算。",
                    "Smart routing is a request strategy. Charge once at the actual model rate. Candidates are filtered for capabilities such as text, code, vision and reasoning; page examples use estimated usage, while actual requests settle incurred usage.",
                    "التوجيه الذكي استراتيجية للطلبات. تُحسب التكلفة مرة واحدة بسعر النموذج الفعلي. تُرشّح النماذج حسب القدرات المطلوبة؛ تستخدم أمثلة الصفحة استخدامًا تقديريًا وتُسوّى الطلبات الفعلية وفق الاستخدام المتحقق.",
                  )}
                </p>
              </section>
            )}
            <div className="access-detail-columns">
              <section className="access-panel">
                <div className="access-panel-heading">
                  <h2>
                    {text(
                      "当前分组价格",
                      "Your service group rates",
                      "أسعار مجموعة الخدمة",
                    )}
                  </h2>
                  <label className="access-inline-label">
                    {text("服务分组", "Service group", "مجموعة الخدمة")}
                    <select
                      value={tier ?? ""}
                      disabled={!groups.length}
                      onChange={(e) => setTier(e.target.value)}
                    >
                      {!groups.length && (
                        <option value="">
                          {text(
                            "暂无可用分组",
                            "No available group",
                            "لا توجد مجموعة متاحة",
                          )}
                        </option>
                      )}
                      {groups.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.id}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="access-muted">
                  {text(
                    "后端报价 · 按模型计价方式及单位展示 · 已计入当前分组倍率",
                    "Backend quotes · Configured billing units · Current group multiplier included",
                    "أسعار الخادم حسب وحدات النموذج وشاملة معامل المجموعة الحالية",
                  )}
                </p>
                {!price?.available ? (
                  <div className="access-notice access-error">
                    {text(
                      "当前服务分组暂无可用模型。请选择其他分组查看，不会自动换模。",
                      "No model is available in this group. Choose another group to inspect rates.",
                      "لا يوجد نموذج متاح في هذه المجموعة. اختر مجموعة أخرى لعرض الأسعار.",
                    )}
                  </div>
                ) : (
                  <>
                    {model.kind === "smart" && (
                      <div className="access-price-estimate">
                        <strong dir={price.canEstimate ? "ltr" : undefined}>
                          {price.canEstimate
                            ? `${formatMoney(price.minAmountNano!, "call")}–${formatMoney(price.maxAmountNano!, "call")}`
                            : text(
                                "暂不可估算",
                                "Estimate unavailable",
                                "التقدير غير متاح",
                              )}
                        </strong>
                        <span>
                          {text(
                            price.rates.every(
                              (rate) => rate.rule.mode === "tokens",
                            )
                              ? "每次模拟请求估算：普通输入 1,000 + 输出 300 词元，不含缓存。报价失败的候选不计入区间；具体原因见下表。下方仅含支持客户端协议的文本候选，实际范围还需满足密钥白名单及请求能力。"
                              : "候选采用不同计价规则；区间按下方各自示例用量估算，不是统一词元单价。报价失败候选未计入区间；实际仍受密钥授权、协议和能力约束。",
                            price.rates.every(
                              (rate) => rate.rule.mode === "tokens",
                            )
                              ? "Estimate per request: 1,000 uncached input + 300 output tokens, no cache. Candidates below are further limited by the key allowlist and request capabilities."
                              : "Candidates use different pricing rules and the example usage shown below. This is not a common token unit rate. Failed quotes are excluded; key permissions, protocols and capabilities still apply.",
                            price.rates.every(
                              (rate) => rate.rule.mode === "tokens",
                            )
                              ? "تقدير لكل طلب: 1000 رمز إدخال + 300 إخراج بلا تخزين. تخضع القائمة لصلاحيات المفتاح وقدرات الطلب."
                              : "للمرشحين قواعد فوترة واستخدام أمثلة مختلفة كما هو مبين أدناه، وليس سعرا موحدا للرموز. تستثنى عروض الأسعار الفاشلة وتبقى قيود المفتاح والبروتوكولات والقدرات.",
                          )}
                        </span>
                      </div>
                    )}
                    {model.kind === "specified" ? (
                      <div className="directory-detail-single">
                        <DirectoryPrice
                          plazaPricing={model.pricing}
                          unavailableReason={model.unavailable_reason}
                          lang={lang}
                        />
                        {model.pricing.mode === "per_token" && (
                          <p className="access-muted">
                            {text(
                              "缓存读取 / 写入（美元 / 百万词元）：",
                              "Cache read / write (USD / million tokens): ",
                              "قراءة / كتابة التخزين (دولار / مليون رمز): ",
                            )}
                            {amounts?.cacheRead !== undefined
                              ? `$${amounts.cacheRead}`
                              : "—"}{" "}
                            /{" "}
                            {amounts?.cacheWrite !== undefined
                              ? `$${amounts.cacheWrite}`
                              : "—"}
                          </p>
                        )}
                      </div>
                    ) : (
                      <>
                        <div
                          className="access-table-wrap"
                          tabIndex={0}
                          role="region"
                          aria-label={text(
                            "模型价格表，可横向滚动",
                            "Model price table, horizontally scrollable",
                            "جدول الأسعار قابل للتمرير أفقيًا",
                          )}
                        >
                          <table className="access-table">
                            <thead>
                              <tr>
                                <th>{text("模型", "Model", "النموذج")}</th>
                                <th>
                                  {text(
                                    "当前报价与估算假设",
                                    "Current quote and assumptions",
                                    "التسعير الحالي وافتراضات التقدير",
                                  )}
                                </th>
                                <th>
                                  {text(
                                    "缓存单价",
                                    "Cache unit rates",
                                    "أسعار التخزين",
                                  )}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {price.rates.map((rate) => (
                                <tr key={rate.model.id}>
                                  <td>
                                    <Link
                                      state={state}
                                      to={`/models/${encodeURIComponent(rate.model.id)}?from=${encodeURIComponent(returnTo)}`}
                                    >
                                      {rate.model.name}
                                    </Link>
                                  </td>
                                  <td>
                                    <DirectoryPrice rate={rate} lang={lang} />
                                  </td>
                                  <td>
                                    {rate.rule.mode === "tokens" &&
                                    rate.quote ? (
                                      <>
                                        {text(
                                          "读取 / 写入",
                                          "Read / write",
                                          "قراءة / كتابة",
                                        )}
                                        <br />
                                        {rate.cacheRead !== undefined
                                          ? `$${rate.cacheRead}`
                                          : "—"}{" "}
                                        /{" "}
                                        {rate.cacheWrite !== undefined
                                          ? `$${rate.cacheWrite}`
                                          : "—"}
                                        <br />
                                        <small>
                                          {text(
                                            "美元 / 百万词元",
                                            "USD / million tokens",
                                            "دولار / مليون رمز",
                                          )}
                                        </small>
                                      </>
                                    ) : (
                                      text(
                                        "以左侧规则为准",
                                        "See configured rule",
                                        "حسب القاعدة المحددة",
                                      )
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                    <p className="access-muted">
                      {text(
                        `分组倍率 ${model.pricing.group_ratio}× 已包含在上述售价中，不重复计算。未配置缓存价格显示 —，不代表免费。历史账单保留请求当时费率。`,
                        `Group multiplier ${model.pricing.group_ratio}× is already included. An unconfigured cache rate is —, not free. Historical bills retain their original rates.`,
                        `معامل المجموعة ${model.pricing.group_ratio}× محسوب بالفعل. — لا تعني المجانية. تحتفظ الفواتير السابقة بالأسعار الأصلية.`,
                      )}
                    </p>
                  </>
                )}
                {tierPrices.length > 0 && (
                  <details className="access-details">
                    <summary>
                      {text(
                        "查看当前分组价格",
                        "Current group rates",
                        "أسعار المجموعة الحالية",
                      )}
                    </summary>
                    <p className="access-muted">
                      {text(
                        "SLA 为运营方发布的分组目标，与模型实测统计分开，不代表合同保证。空白指标未发布。",
                        "SLA values are operator-published group targets, separate from model observations and without a contractual guarantee. Blank metrics are unpublished.",
                        "قيم SLA أهداف للمجموعة ينشرها المشغّل، منفصلة عن إحصاءات النموذج وليست ضمانًا تعاقديًا. المقاييس الفارغة غير منشورة.",
                      )}
                    </p>
                    <div
                      className="access-table-wrap"
                      tabIndex={0}
                      role="region"
                      aria-label={text(
                        "模型价格表，可横向滚动",
                        "Model price table, horizontally scrollable",
                        "جدول الأسعار قابل للتمرير أفقيًا",
                      )}
                    >
                      <table className="access-table">
                        <thead>
                          <tr>
                            <th>{text("分组", "Group", "المجموعة")}</th>
                            <th>
                              {text(
                                "当前实际价格",
                                "Current effective price",
                                "السعر الفعلي الحالي",
                              )}
                            </th>
                            <th>
                              {text(
                                "模型7天成功率/P95",
                                "Model success/P95 (7d)",
                                "نجاح النموذج/P95 (7 أيام)",
                              )}
                            </th>
                            <th>
                              {text("SLA 目标", "SLA targets", "أهداف SLA")}
                            </th>
                            <th>{text("辅助倍率", "Multiplier", "المعامل")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tierPrices.map(
                            ({ tier: group, price: groupPrice }) => (
                              <tr
                                key={group.id}
                                className={
                                  !groupPrice?.available
                                    ? "detail-group-unavailable"
                                    : ""
                                }
                              >
                                <td>{group.id}</td>
                                <td>
                                  {groupPrice?.available ? (
                                    <div
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 8,
                                      }}
                                    >
                                      <DirectoryPrice
                                        plazaPricing={model.pricing}
                                        unavailableReason={
                                          model.unavailable_reason
                                        }
                                        lang={lang}
                                        compact
                                      />
                                      <Link
                                        to={`/console/keys?create=1&model=${encodeURIComponent(model.id)}&group=${encodeURIComponent(group.id)}`}
                                        style={{
                                          fontSize: "var(--text-xs)",
                                          color: "var(--brand)",
                                          textDecoration: "none",
                                          whiteSpace: "nowrap",
                                        }}
                                      >
                                        {text(
                                          "用此分组",
                                          "Use group",
                                          "استخدم",
                                        )}
                                      </Link>
                                    </div>
                                  ) : (
                                    <span style={{ color: "var(--muted)" }}>
                                      {text(
                                        "暂不可用",
                                        "Unavailable",
                                        "غير متاح",
                                      )}
                                    </span>
                                  )}
                                </td>
                                <td>
                                  {modelQuality &&
                                  modelQuality.total_requests > 0 ? (
                                    <span
                                      className="mono"
                                      style={{ fontSize: "var(--text-xs)" }}
                                      dir="ltr"
                                    >
                                      {(
                                        modelQuality.success_rate * 100
                                      ).toFixed(1)}
                                      % /{" "}
                                      {measuredP95 === null
                                        ? noLatencyData
                                        : `${measuredP95}ms`}
                                    </span>
                                  ) : (
                                    <Link
                                      to={`/console/service-quality?model=${encodeURIComponent(model.id)}`}
                                      style={{
                                        fontSize: "var(--text-xs)",
                                        color: "var(--brand)",
                                        textDecoration: "none",
                                      }}
                                    >
                                      {text("查看", "View", "عرض")}
                                    </Link>
                                  )}
                                </td>
                                <td>
                                  {groupPrice?.available ? (
                                    <ServiceLevelValue
                                      value={plazaDetail.data?.group_sla}
                                      text={text}
                                    />
                                  ) : (
                                    "—"
                                  )}
                                </td>
                                <td>{model.pricing.group_ratio}×</td>
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  </details>
                )}
              </section>
              <section className="access-panel access-performance">
                <div id="quality" style={{ scrollMarginTop: 100 }}>
                  <small>
                    {text("服务质量", "Service quality", "جودة الخدمة")}
                  </small>
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "var(--space-2)",
                      alignItems: "center",
                      marginTop: 4,
                    }}
                  >
                    {modelQuality && modelQuality.total_requests > 0 ? (
                      <>
                        <span
                          className="mono"
                          style={{
                            fontSize: "var(--text-xs)",
                            color: "var(--muted)",
                          }}
                          dir="ltr"
                        >
                          {text("成功率", "Success", "النجاح")}:{" "}
                          <strong
                            style={{
                              color:
                                modelQuality.success_rate >= 0.99
                                  ? "var(--success)"
                                  : modelQuality.success_rate >= 0.97
                                    ? "var(--warning, #e0a030)"
                                    : "var(--danger)",
                            }}
                          >
                            {(modelQuality.success_rate * 100).toFixed(1)}%
                          </strong>
                        </span>
                        <span
                          className="mono"
                          style={{
                            fontSize: "var(--text-xs)",
                            color: "var(--muted)",
                          }}
                          dir="ltr"
                        >
                          {text("P95 延迟", "P95 latency", "زمن P95")}:{" "}
                          <strong
                            style={{
                              color:
                                measuredP95 === null
                                  ? "var(--muted)"
                                  : measuredP95 < 3000
                                    ? "var(--success)"
                                    : "var(--danger)",
                            }}
                          >
                            {measuredP95 === null
                              ? noLatencyData
                              : `${measuredP95}ms`}
                          </strong>
                        </span>
                        <span
                          className="mono"
                          style={{
                            fontSize: "var(--text-xs)",
                            color: "var(--muted)",
                          }}
                          dir="ltr"
                        >
                          {text("请求数", "Requests", "الطلبات")}:{" "}
                          <strong>{modelQuality.total_requests}</strong>
                        </span>
                      </>
                    ) : (
                      <span
                        style={{
                          fontSize: "var(--text-xs)",
                          color: "var(--muted)",
                        }}
                      >
                        {text(
                          "暂无请求数据",
                          "No request data yet",
                          "لا توجد بيانات طلبات بعد",
                        )}
                      </span>
                    )}
                    <Link
                      to={`/console/service-quality?model=${encodeURIComponent(model.id)}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        color: "var(--brand)",
                        fontSize: "var(--text-xs)",
                        textDecoration: "none",
                      }}
                    >
                      <ShieldCheck size={13} />
                      {text("查看趋势", "View trends", "عرض الاتجاهات")}
                    </Link>
                  </div>
                </div>
                <details className="access-detail-fold">
                  <summary>
                    {text(
                      "30 天请求趋势",
                      "30-day request trends",
                      "اتجاه الطلبات خلال 30 يومًا",
                    )}
                  </summary>
                  <ModelRequestTrend model={model.id} />
                </details>
              </section>
            </div>
            <details className="access-panel access-detail-fold access-public-comparison">
              <summary>
                {text(
                  "官方参考与平台报价",
                  "Official reference and platform prices",
                  "المرجع الرسمي وأسعار المنصة",
                )}
              </summary>
              <p className="access-muted">
                {text(
                  "平台报价来自后端当前分组，已包含分组倍率，实际按密钥分组计费。官方参考由平台维护，不自动改变平台计费。",
                  "Backend quotes include the current group multiplier; billing follows your key group. Official references are maintained by the platform and do not change billing.",
                  "أسعار الخادم شاملة معامل المجموعة الحالية؛ الفوترة حسب مجموعة المفتاح. يدير المسؤول المرجع الرسمي دون تغيير الفوترة.",
                )}
              </p>
              <CatalogPriceComparison
                model={model}
                plazaQuote={{ model, group: quoteGroup }}
                detailed
              />
            </details>

            {model.pricing.mode === "per_token" && (
              <section className="access-panel">
                <h2>{text("定价详情", "Pricing details", "تفاصيل التسعير")}</h2>
                <p className="access-muted">
                  {text(
                    "以下展示模型的定价结构与缓存折扣。实际费用取决于请求时的用量、缓存命中和分组倍率。",
                    "The following shows the model's pricing structure and cache discounts. Actual cost depends on request usage, cache hits, and group multiplier.",
                    "يعرض ما يلي هيكل تسعير النموذج وخصومات التخزين. التكلفة الفعلية تعتمد على الاستخدام وذاكرة التخزين المؤقتة ومعامل المجموعة.",
                  )}
                </p>
                <div className="access-table-wrap" tabIndex={0} role="region">
                  <table className="access-table">
                    <thead>
                      <tr>
                        <th>{text("计费项", "Billing item", "بند الفوترة")}</th>
                        <th>
                          {text(
                            "单价（美元/百万 Token）",
                            "Rate (USD/M tokens)",
                            "السعر (دولار/مليون رمز)",
                          )}
                        </th>
                        <th>{text("说明", "Description", "الوصف")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>
                          {text("输入 Token", "Input tokens", "رموز الإدخال")}
                        </td>
                        <td className="mono">${amounts?.input ?? "—"}</td>
                        <td>
                          {text(
                            "请求中的提示词和对话内容",
                            "Prompt and conversation content in the request",
                            "المحتوى التلقيني والمحادثة في الطلب",
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td>
                          {text("输出 Token", "Output tokens", "رموز الإخراج")}
                        </td>
                        <td className="mono">${amounts?.output ?? "—"}</td>
                        <td>
                          {text(
                            "模型生成的回复内容",
                            "Model-generated response content",
                            "محتوى الاستجابة المُنشأ بواسطة النموذج",
                          )}
                        </td>
                      </tr>
                      {amounts?.cacheRead !== undefined && (
                        <tr>
                          <td>
                            {text("缓存读取", "Cache read", "قراءة التخزين")}
                          </td>
                          <td className="mono">${amounts.cacheRead}</td>
                          <td>
                            {text(
                              "命中缓存的输入按折扣价计费",
                              "Cached input is billed at a discounted rate",
                              "الإدخال المخزن يُحاسب بسعر مخفض",
                            )}
                          </td>
                        </tr>
                      )}
                      {amounts?.cacheWrite !== undefined && (
                        <tr>
                          <td>
                            {text("缓存写入", "Cache write", "كتابة التخزين")}
                          </td>
                          <td className="mono">${amounts.cacheWrite}</td>
                          <td>
                            {text(
                              "首次写入缓存的输入内容",
                              "Initial write of input to cache",
                              "الكتابة الأولى للإدخال إلى التخزين",
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div
                  className="pricing-mobile-cards"
                  style={{ display: "none" }}
                >
                  {[
                    {
                      label: text("输入 Token", "Input tokens", "رموز الإدخال"),
                      value: amounts?.input,
                    },
                    {
                      label: text(
                        "输出 Token",
                        "Output tokens",
                        "رموز الإخراج",
                      ),
                      value: amounts?.output,
                    },
                    ...(amounts?.cacheRead !== undefined
                      ? [
                          {
                            label: text(
                              "缓存读取",
                              "Cache read",
                              "قراءة التخزين",
                            ),
                            value: amounts.cacheRead,
                          },
                        ]
                      : []),
                    ...(amounts?.cacheWrite !== undefined
                      ? [
                          {
                            label: text(
                              "缓存写入",
                              "Cache write",
                              "كتابة التخزين",
                            ),
                            value: amounts.cacheWrite,
                          },
                        ]
                      : []),
                  ].map((item) => (
                    <div key={item.label} className="pricing-mobile-card">
                      <span className="pricing-mobile-label">{item.label}</span>
                      <span className="mono pricing-mobile-value">
                        ${item.value ?? "—"}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="access-muted">
                  {text(
                    `当前分组倍率：${model.pricing.group_ratio}×（已包含在上方售价中）。历史账单保留请求当时费率。`,
                    `Current group multiplier: ${model.pricing.group_ratio}× (included above). Historical bills retain their original rates.`,
                    `معامل المجموعة الحالي: ${model.pricing.group_ratio}× (مضمّن أعلاه). تحتفظ الفواتير السابقة بأسعارها الأصلية.`,
                  )}
                </p>
              </section>
            )}
            {(model.pricing.mode === "tiered" ||
              model.pricing.mode === "expression") &&
              model.pricing.expression?.trim() && (
                <section className="access-panel">
                  <h2>
                    {text("表达式定价", "Expression pricing", "تسعير بالتعبير")}
                  </h2>
                  <p className="access-muted">
                    {text(
                      "此模型使用表达式定价规则，实际费用取决于请求时的用量变量。下方为平台配置的表达式。",
                      "This model uses expression-based pricing. Actual cost depends on request usage variables. Below is the platform-configured expression.",
                      "يستخدم هذا النموذج تسعيرًا قائمًا على التعبيرات. التكلفة الفعلية تعتمد على متغيرات الاستخدام. أدناه التعبير المكون.",
                    )}
                  </p>
                  <div
                    className="docs-code"
                    style={{ marginBottom: "var(--space-4)" }}
                  >
                    <div>
                      <span>
                        {text(
                          "计价表达式",
                          "Pricing expression",
                          "تعبير التسعير",
                        )}
                      </span>
                    </div>
                    <pre dir="ltr" tabIndex={0}>
                      <code className="mono">{model.pricing.expression}</code>
                    </pre>
                  </div>
                </section>
              )}

            {model.pricing.mode === "per_request" &&
              model.pricing.per_request !== null &&
              model.pricing.per_request > 0 && (
                <section className="access-panel">
                  <h2>
                    {text("计量定价", "Per-request pricing", "تسعير لكل طلب")}
                  </h2>
                  <p className="access-muted">
                    {text(
                      "此模型按次计费，每次请求收取固定费用。实际费用取决于请求次数。",
                      "This model is billed per request at a fixed rate. Actual cost depends on the number of requests.",
                      "يُحاسب هذا النموذج لكل طلب بسعر ثابت. التكلفة الفعلية تعتمد على عدد الطلبات.",
                    )}
                  </p>
                  <div className="access-table-wrap" tabIndex={0} role="region">
                    <table className="access-table">
                      <thead>
                        <tr>
                          <th>
                            {text("计费项", "Billing item", "بند الفوترة")}
                          </th>
                          <th>
                            {text(
                              "单价（美元/次）",
                              "Rate (USD/request)",
                              "السعر (دولار/طلب)",
                            )}
                          </th>
                          <th>{text("说明", "Description", "الوصف")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>{text("每次请求", "Per request", "لكل طلب")}</td>
                          <td className="mono">
                            ${model.pricing.per_request.toFixed(6)}
                          </td>
                          <td>
                            {text(
                              "无论用量多少，每次 API 请求收取固定费用",
                              "A fixed charge per API request regardless of usage",
                              "رسم ثابت لكل طلب API بغض النظر عن الاستخدام",
                            )}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            {supportsClient && (
              <details className="access-panel access-detail-fold">
                <summary>
                  {text(
                    "快速接入 · 在工具中选择模型",
                    "Select the model in your tool",
                    "اختر النموذج في أداتك",
                  )}
                </summary>
                <p>
                  {text(
                    "接入中心会根据目标工具生成正确的协议、地址和模型默认值。复制配置后，可发起真实请求验证（可能产生费用），再到调用明细查看实际模型与费用。",
                    "The connection center generates protocol, endpoint, and model defaults for your target tool. Validate with a real request (usage charges may apply) and inspect the actual model and charge in request details.",
                    "ينشئ مركز الاتصال البروتوكول والعنوان والنموذج لأداتك. تحقق بطلب فعلي قد تترتب عليه رسوم ثم راجع النموذج الفعلي والتكلفة.",
                  )}
                </p>
                <Button asChild variant="primary" disabled={!canConnect}>
                  <Link
                    to={connectUrl}
                    aria-disabled={!canConnect}
                    tabIndex={canConnect ? 0 : -1}
                    onClick={(e) => {
                      if (!canConnect) e.preventDefault();
                    }}
                  >
                    {text(
                      "前往接入中心",
                      "Open connection center",
                      "فتح مركز الاتصال",
                    )}
                    <ArrowRight size={16} />
                  </Link>
                </Button>
              </details>
            )}
          </>
        )}
      </main>
    </div>
  );
}
