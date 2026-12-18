import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  Search,
  Cpu,
  ArrowUpRight,
  Sparkles,
  LayoutGrid,
  List,
  Info,
  X,
  ChevronDown,
} from "lucide-react";
import { PublicHeader } from "../../components/product-shell";
import { Button } from "../../components/ui/button";
import { type DirectoryModel } from "../../config/model-directory";
import { usePreferences } from "../../lib/preferences";
import { useModelPricing } from "../../lib/model-pricing";
import { catalogVendor } from "../../lib/catalog-browser";
import { CatalogPriceSummary } from "../../components/catalog-price-summary";
import { ModelIdCopy } from "../../components/model-id-copy";
import { VendorMark } from "../../components/vendor-mark";
import { localizedVendorName } from "../../lib/vendor-labels";
import { type PlazaQuote } from "../../lib/plaza-pricing";
import {
  usePlazaModels,
  usePlazaFilters,
  usePlazaRank,
  plazaToDirectoryModel,
  resolvePlazaVendor,
  type PlazaRankType,
} from "../../lib/api/plaza";
import "../../components/model-pricing.css";
import "../../components/access-center.css";
import "../../components/catalog-browser.css";
import "../../components/catalog-aligned.css";

type CatalogView = "cards" | "list";
const viewPreference = "veyra-catalog-view-v1";
function savedView(): CatalogView {
  try {
    return localStorage.getItem(viewPreference) === "list" ? "list" : "cards";
  } catch {
    return "cards";
  }
}

/** Keep the real detail link for keyboard/browser actions and selectable copy. */
function useCatalogDetailTarget() {
  const gesture = useRef<{
    owner: HTMLElement;
    x: number;
    y: number;
    moved: boolean;
  }>();
  const interactiveTarget = (event: MouseEvent<HTMLElement>) =>
    event.target instanceof Element
      ? event.target.closest(
          "a, button, input, select, textarea, summary, [role='button'], [role='link'], [contenteditable='true']",
        )
      : null;
  const guardNavigation = (event: MouseEvent<HTMLElement>) => {
    const interactive = interactiveTarget(event);
    if (interactive && !interactive.matches(".catalog-model-name")) return;
    // Enter on a focused link is explicit navigation, even with selected text.
    if (interactive && event.detail === 0) return;
    const selection = window.getSelection();
    const selecting = Boolean(
      selection &&
      !selection.isCollapsed &&
      Array.from({ length: selection.rangeCount }, (_, i) =>
        selection.getRangeAt(i),
      ).some((range) => range.intersectsNode(event.currentTarget)),
    );
    const dragging =
      event.detail > 0 &&
      gesture.current?.owner === event.currentTarget &&
      gesture.current.moved;
    if (selecting || dragging) event.preventDefault();
  };
  const activateDetail = (event: MouseEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      interactiveTarget(event) ||
      (event.button !== 0 && event.button !== 1)
    )
      return;
    const link = event.currentTarget.querySelector<HTMLAnchorElement>(
      ".catalog-model-name",
    );
    if (!link) return;
    if (event.button === 1) {
      // Browsers do not activate an anchor for a synthetic auxclick. Open its
      // real href synchronously while this trusted middle click is active.
      event.preventDefault();
      window.open(link.href, "_blank", "noopener");
      return;
    }
    // Dispatch to the actual anchor so modifier clicks retain link behavior.
    link.dispatchEvent(
      new window.MouseEvent(event.type, {
        bubbles: true,
        cancelable: true,
        view: window,
        button: event.button,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      }),
    );
  };
  return {
    onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
      gesture.current = {
        owner: event.currentTarget,
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
    },
    onPointerMoveCapture: (event: PointerEvent<HTMLElement>) => {
      if (
        gesture.current?.owner === event.currentTarget &&
        Math.hypot(
          event.clientX - gesture.current.x,
          event.clientY - gesture.current.y,
        ) > 6
      ) {
        gesture.current.moved = true;
      }
    },
    onPointerCancelCapture: () => {
      if (gesture.current) gesture.current.moved = true;
    },
    onClickCapture: guardNavigation,
    onAuxClickCapture: guardNavigation,
    onClick: activateDetail,
    onAuxClick: activateDetail,
  };
}

export default function ModelSquare() {
  const detailTargetEvents = useCatalogDetailTarget();
  const lang = usePreferences((s) => s.language);
  const text = (zh: string, en: string, ar: string) =>
    lang === "zh" ? zh : lang === "ar" ? ar : en;
  const pricing = useModelPricing((s) => s.config);
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const [initialView] = useState(savedView);
  const viewParam = params.get("view");
  const view: CatalogView =
    viewParam === "list" || viewParam === "cards" ? viewParam : initialView;
  useEffect(() => {
    if (viewParam === "list" || viewParam === "cards") return;
    const next = new URLSearchParams(params);
    next.set("view", initialView);
    setParams(next, { replace: true, state });
  }, [state, params, setParams, viewParam, initialView]);
  const search = params.get("q") ?? "";
  const vendorParam = params.get("vendor") ?? "";
  const plazaFilters = usePlazaFilters();
  const vendor = resolvePlazaVendor(
    vendorParam,
    plazaFilters.data?.vendors ?? [],
  );
  useEffect(() => {
    if (vendor === vendorParam) return;
    const next = new URLSearchParams(params);
    next.set("vendor", vendor);
    setParams(next, { replace: true, state });
  }, [state, params, setParams, vendor, vendorParam]);
  const tag = params.get("tag") ?? "";
  const availableOnly = params.get("available") === "1";
  const sort = params.get("sort") ?? "recommended";
  const mode = params.get("mode") ?? "";
  const [moreFilters, setMoreFilters] = useState(availableOnly);
  const rawPage = Number(params.get("page") ?? "1");
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const plazaQuery = usePlazaModels(
    {
      q: search || undefined,
      vendors: vendor || undefined,
      tags: tag || undefined,
      modes: mode || undefined,
      available_only: availableOnly ? 1 : undefined,
      sort,
      page,
      page_size: 24,
    },
    !vendorParam || Boolean(plazaFilters.data) || plazaFilters.isError,
  );
  const models = plazaQuery.isError
    ? []
    : (plazaQuery.data?.items ?? []).map(plazaToDirectoryModel);
  const vendors = plazaFilters.data?.vendors ?? [];
  const catalogTotal = plazaFilters.data?.total ?? plazaQuery.data?.total ?? 0;
  const [rankType, setRankType] = useState<PlazaRankType>("value");
  const rankQuery = usePlazaRank(rankType);
  const updateFilters = (values: Record<string, string>, replace = false) => {
    const next = new URLSearchParams(params);
    if (
      !Object.hasOwn(values, "page") &&
      Object.keys(values).some((key) => key !== "view")
    )
      next.delete("page");
    // Record view explicitly when navigating so refresh and return are exact.
    next.set("view", view);
    for (const [key, value] of Object.entries(values)) {
      if (!value) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace, state });
  };
  const setView = (next: CatalogView) => {
    try {
      localStorage.setItem(viewPreference, next);
    } catch {
      /* Optional preference. */
    }
    updateFilters({ view: next });
  };
  const returnParams = new URLSearchParams(params);
  returnParams.set("view", view);
  const returnTo = `/models?${returnParams.toString()}`;
  const detailUrl = (model: DirectoryModel) =>
    `/models/${encodeURIComponent(model.id)}?from=${encodeURIComponent(returnTo)}`;
  const vendorLabel = (value: string) =>
    value === "Veyra"
      ? text("Veyra（平台）", "Veyra platform", "منصة Veyra")
      : value;
  // Localize well-known vendor slugs so the plaza does not show Chinese
  // vendor names in the English, Arabic and Korean UI.
  const localizedVendor = (model: DirectoryModel & { vendorId?: string }) =>
    model.vendorId
      ? localizedVendorName(model.vendorId, model.vendor, lang)
      : model.vendor;
  const capabilities: Record<string, string> = {
    text: text("文本", "Text", "نص"),
    code: text("编程", "Code", "برمجة"),
    vision: text("视觉", "Vision", "رؤية"),
    reasoning: text("推理", "Reasoning", "استدلال"),
    image: text("图片", "Image", "صور"),
    video: text("视频", "Video", "فيديو"),
  };
  const renderKind = (model: DirectoryModel) =>
    model.kind === "smart" ? (
      <span className="access-kind catalog-smart-label">
        {text("智能路由", "Smart routing", "توجيه ذكي")}
      </span>
    ) : !model.protocols.length ? (
      <span className="access-kind catalog-specific-label">
        {text(
          "客户端接入未提供",
          "Client connection unavailable",
          "اتصال العميل غير متوفر",
        )}
      </span>
    ) : null;
  const renderCapabilities = (model: DirectoryModel) => (
    <div className="catalog-capabilities">
      {model.capabilities.map((c) => (
        <span key={c}>{capabilities[c] ?? c}</span>
      ))}
    </div>
  );
  const quoteGroup = plazaQuery.data?.group ?? plazaFilters.data?.group ?? "";
  const entries = models.map((model) => ({
    model,
    quote: { model, group: quoteGroup } satisfies PlazaQuote,
  }));
  const renderPrice = ({ model, quote }: (typeof entries)[number]) => (
    <CatalogPriceSummary
      model={model}
      config={pricing}
      plazaQuote={quote}
      expanded={view === "cards"}
    />
  );
  const renderAction = ({ model }: (typeof entries)[number]) => {
    const canConnect = model.online && model.protocols.length > 0;
    return (
      <Link
        state={canConnect ? undefined : state}
        className="catalog-try"
        to={
          canConnect
            ? `/console/connect?model=${encodeURIComponent(model.id)}`
            : detailUrl(model)
        }
      >
        {canConnect
          ? text("接入此模型", "Connect model", "توصيل النموذج")
          : text("查看状态", "View status", "عرض الحالة")}
        <ArrowUpRight size={13} />
      </Link>
    );
  };
  return (
    <div className="brand-home public-refined catalog-refined catalog-browser catalog-aligned">
      <PublicHeader />
      <main className="models-page">
        <section className="catalog-heading">
          <div>
            <h1>{text("模型广场", "Model catalog", "كتالوج النماذج")}</h1>
            <p>
              {text(
                "按用途选模型，对照价格，再开始调用。",
                "Choose a model, compare prices, and start building.",
                "اختر نموذجًا حسب الغرض وقارن الأسعار وابدأ الاستخدام.",
              )}
            </p>
          </div>
          <div className="catalog-heading-actions">
            <span>
              {text(
                `${catalogTotal} 个模型 · 一个接入入口`,
                `${catalogTotal} models · One connection`,
                `${catalogTotal} نموذجًا · اتصال واحد`,
              )}
            </span>
            <Button asChild variant="primary" size="small">
              <Link to="/console/keys?new=1">
                {text("创建访问密钥", "Create API key", "إنشاء مفتاح وصول")}
                <ArrowUpRight size={15} />
              </Link>
            </Button>
          </div>
        </section>
        <section
          className="catalog-filter-panel"
          aria-label={text("筛选模型", "Model filters", "تصفية النماذج")}
        >
          <div className="catalog-filter-main">
            <label className="catalog-search">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                aria-label={text("搜索模型", "Search models", "البحث عن نماذج")}
                placeholder={text(
                  "搜索模型名、标识或厂商",
                  "Search model name, ID, or vendor",
                  "ابحث بالاسم أو المعرف أو المورد",
                )}
                value={search}
                onChange={(event) =>
                  updateFilters({ q: event.target.value }, true)
                }
              />
              {search && (
                <button
                  type="button"
                  aria-label={text("清空搜索", "Clear search", "مسح البحث")}
                  onClick={() => updateFilters({ q: "" }, true)}
                >
                  <X size={15} />
                </button>
              )}
            </label>
            <label className="catalog-filter-select">
              <span className="sr-only">
                {text("计费方式", "Billing mode", "طريقة الفوترة")}
              </span>
              <select
                value={mode}
                onChange={(event) =>
                  updateFilters({ mode: event.target.value })
                }
              >
                <option value="">
                  {text("全部计费方式", "All billing modes", "كل طرق الفوترة")}
                </option>
                <option value="per_token">
                  {text("按词元", "Per token", "لكل رمز")}
                </option>
                <option value="per_request">
                  {text("按次", "Per request", "لكل طلب")}
                </option>
                <option value="tiered">
                  {text("条件计价", "Conditional", "حسب الشروط")}
                </option>
                {mode &&
                  !["per_token", "per_request", "tiered"].includes(mode) && (
                    <option value={mode}>{mode}</option>
                  )}
              </select>
            </label>
            <label className="catalog-filter-select">
              <span className="sr-only">
                {text("模型用途", "Model capability", "قدرة النموذج")}
              </span>
              <select
                value={tag}
                onChange={(event) => updateFilters({ tag: event.target.value })}
              >
                <option value="">
                  {text("全部用途", "All capabilities", "كل القدرات")}
                </option>
                {(plazaFilters.data?.tags ?? []).map((item) => (
                  <option key={item.value} value={item.value}>
                    {capabilities[item.value] ?? item.label} ({item.count})
                  </option>
                ))}
                {tag &&
                  !plazaFilters.data?.tags.some(
                    (item) => item.value === tag,
                  ) && <option value={tag}>{tag}</option>}
              </select>
            </label>
            <button
              className="catalog-more"
              type="button"
              aria-expanded={moreFilters}
              aria-controls="catalog-advanced"
              onClick={() => setMoreFilters((value) => !value)}
            >
              {text("更多筛选", "More filters", "مزيد من التصفية")}
              <ChevronDown size={14} />
            </button>
          </div>
          {moreFilters && (
            <div className="catalog-advanced" id="catalog-advanced">
              <label>
                <input
                  type="checkbox"
                  checked={availableOnly}
                  onChange={(event) =>
                    updateFilters({
                      available: event.target.checked ? "1" : "",
                    })
                  }
                />
                {text(
                  "仅显示当前可用",
                  "Available to this group",
                  "المتاح لهذه المجموعة",
                )}
              </label>
            </div>
          )}
          <div
            className="catalog-tabs catalog-vendor-tabs"
            role="group"
            aria-label={text(
              "按厂商筛选",
              "Filter by vendor",
              "التصفية حسب المورد",
            )}
          >
            {[{ value: "", label: "", count: catalogTotal }, ...vendors].map(
              (item) => (
                <button
                  type="button"
                  key={item.value}
                  data-catalog-vendor={
                    item.value === "all" ? "vendor:all" : item.value || "all"
                  }
                  className={vendor === item.value ? "is-active" : ""}
                  aria-pressed={vendor === item.value}
                  onClick={() => updateFilters({ vendor: item.value })}
                >
                  {item.value && (
                    <VendorMark
                      key={item.value}
                      vendor={item.value + " " + item.label}
                    />
                  )}
                  {!item.value
                    ? text("全部厂商", "All vendors", "كل الموردين")
                    : vendorLabel(
                        localizedVendorName(item.value, item.label, lang),
                      )}
                  <span>{item.count}</span>
                </button>
              ),
            )}
          </div>
        </section>
        <div className="catalog-group-context">
          <div>
            <span>
              {text(
                "当前报价分组",
                "Current quote group",
                "مجموعة التسعير الحالية",
              )}
            </span>
            <bdi>{quoteGroup || "—"}</bdi>
          </div>
          <p>
            {text(
              "报价已包含分组倍率，实际按密钥分组结算。",
              "Quotes include the group multiplier. Billing follows the key group.",
              "الأسعار شاملة معامل المجموعة، والفوترة حسب مجموعة المفتاح.",
            )}
          </p>
        </div>
        <div className="catalog-toolbar">
          <span className="catalog-result-count" role="status">
            {plazaQuery.isPending
              ? text("加载中…", "Loading…", "جار التحميل…")
              : plazaQuery.isError
                ? text("加载失败", "Load failed", "تعذر التحميل")
                : `${plazaQuery.data?.total ?? 0} ${text("个模型", "models", "نماذج")}`}
          </span>
          <div className="catalog-toolbar-end">
            <label className="catalog-filter-select">
              <span className="sr-only">{text("排序", "Sort", "الترتيب")}</span>
              <select
                value={sort}
                onChange={(event) =>
                  updateFilters({ sort: event.target.value })
                }
              >
                {[
                  ["recommended", text("默认顺序", "Recommended", "موصى به")],
                  [
                    "price_asc",
                    text("价格从低到高", "Lowest price", "الأقل سعراً"),
                  ],
                  [
                    "context_desc",
                    text("上下文从大到小", "Largest context", "أكبر سياق"),
                  ],
                  ["newest", text("最新上架", "Newest", "الأحدث")],
                  ["name_asc", text("名称", "Name", "الاسم")],
                ].map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div
              className="catalog-view-switch"
              role="group"
              aria-label={text("展示方式", "Display mode", "طريقة العرض")}
            >
              <button
                type="button"
                data-catalog-view="cards"
                aria-label={text("卡片", "Cards", "بطاقات")}
                aria-pressed={view === "cards"}
                onClick={() => setView("cards")}
              >
                <LayoutGrid size={16} />
              </button>
              <button
                type="button"
                data-catalog-view="list"
                aria-label={text("列表", "List", "قائمة")}
                aria-pressed={view === "list"}
                onClick={() => setView("list")}
              >
                <List size={17} />
              </button>
            </div>
          </div>
        </div>
        <div className="catalog-price-context">
          <Info size={14} aria-hidden="true" />
          <p>
            {text(
              "美元计价 · 平台价格为后端当前分组报价；官方参考由平台维护，适用条件见详情。",
              "USD pricing · Platform prices use the current backend group. Official references are maintained by the platform; see details for conditions.",
              "الأسعار بالدولار لمجموعة الخادم الحالية؛ تدير المنصة المراجع الرسمية، وراجع التفاصيل للشروط.",
            )}
          </p>
        </div>
        <div className="catalog-price-key">
          <span>
            <i aria-hidden="true" />
            {text(
              "浅青色行表示缓存价格",
              "Teal rows show cache pricing",
              "الصفوف الفيروزية لأسعار الذاكرة",
            )}
          </span>
          <details>
            <summary>
              {text(
                "缓存怎么计费？",
                "How is caching billed?",
                "كيف تُحسب الذاكرة؟",
              )}
            </summary>
            <p>
              {text(
                "仅展示已配置的独立缓存费率；未收录的价格显示 —，不代表免费。具体计量和适用条件请查看模型详情。",
                "Only configured cache rates are shown. A missing rate is —, not free. See model details for metering and conditions.",
                "تظهر أسعار الذاكرة المضبوطة فقط؛ — لا تعني المجانية. راجع تفاصيل القياس والشروط.",
              )}
            </p>
          </details>
        </div>
        {plazaQuery.isPending || plazaQuery.isError || !models.length ? (
          <div
            className="catalog-empty"
            role={plazaQuery.isError ? "alert" : "status"}
            aria-busy={plazaQuery.isPending}
          >
            <Cpu size={36} />
            <h2>
              {plazaQuery.isPending
                ? text("正在加载模型", "Loading models", "جار تحميل النماذج")
                : plazaQuery.isError
                  ? text(
                      "模型加载失败",
                      "Failed to load models",
                      "تعذر تحميل النماذج",
                    )
                  : text(
                      "没有符合条件的模型",
                      "No matching models",
                      "لا توجد نماذج مطابقة",
                    )}
            </h2>
            <p>
              {plazaQuery.isPending
                ? text(
                    "正在获取模型目录，请稍候。",
                    "Fetching the model catalog. Please wait.",
                    "جار جلب دليل النماذج. يرجى الانتظار.",
                  )
                : plazaQuery.isError
                  ? text(
                      "暂时无法获取模型目录，请重试。",
                      "The model catalog is unavailable. Please retry.",
                      "دليل النماذج غير متاح حاليًا. يرجى إعادة المحاولة.",
                    )
                  : text(
                      "试试其他厂商或关键词。",
                      "Try another vendor or search term.",
                      "جرّب موردًا أو كلمة بحث أخرى.",
                    )}
            </p>
            {!plazaQuery.isPending && (
              <Button
                variant="secondary"
                onClick={() => {
                  if (plazaQuery.isError) {
                    void plazaQuery.refetch();
                    if (plazaFilters.isError) void plazaFilters.refetch();
                  } else
                    updateFilters({
                      q: "",
                      vendor: "",
                      tag: "",
                      mode: "",
                      available: "",
                      sort: "",
                    });
                }}
              >
                {plazaQuery.isError
                  ? text("重试", "Retry", "إعادة المحاولة")
                  : text("清除筛选", "Clear filters", "مسح عوامل التصفية")}
              </Button>
            )}
          </div>
        ) : view === "cards" ? (
          <div className="catalog-grid">
            {entries.map((entry) => {
              const { model } = entry;
              if (model.id === "myapis-auto")
                return (
                  <article
                    className="catalog-auto"
                    key={model.id}
                    data-model-id={model.id}
                  >
                    <Sparkles size={28} />
                    <div>
                      <div className="catalog-auto-name">
                        <Link state={state} to={detailUrl(model)}>
                          {model.name}
                        </Link>
                        <span>
                          {text("智能路由", "Smart routing", "توجيه ذكي")}
                        </span>
                      </div>
                      <p>
                        {text(
                          "自动选模的范围与费用受密钥授权、分组和请求参数约束。",
                          "Model selection and costs depend on key permissions, group, and request parameters.",
                          "اختيار النماذج والتكاليف يخضع لصلاحيات المفتاح والمجموعة ومعلمات الطلب.",
                        )}
                      </p>
                    </div>
                    <Link
                      className="catalog-auto-action"
                      state={state}
                      to={detailUrl(model)}
                    >
                      {text("了解策略", "Routing details", "تفاصيل التوجيه")}
                      <ArrowUpRight size={15} />
                    </Link>
                  </article>
                );
              return (
                <article
                  className="catalog-card"
                  key={model.id}
                  data-model-id={model.id}
                  {...detailTargetEvents}
                >
                  <div className="catalog-card-top">
                    <VendorMark
                      key={catalogVendor(model)}
                      vendor={catalogVendor(model)}
                    />
                    <span className="catalog-vendor">
                      {vendorLabel(localizedVendor(model))}
                    </span>
                    {renderKind(model)}
                  </div>
                  <Link
                    className="catalog-model-name"
                    state={state}
                    to={detailUrl(model)}
                  >
                    <h2>{model.name}</h2>
                    <ArrowUpRight size={17} />
                  </Link>
                  <ModelIdCopy id={model.id} />
                  {model.description[lang] && (
                    <p className="catalog-description">
                      {model.description[lang]}
                    </p>
                  )}
                  <div className="catalog-model-meta">
                    {renderCapabilities(model)}
                    {model.contextDisplay &&
                      model.protocols.length > 0 &&
                      model.kind !== "smart" && (
                        <span
                          className="catalog-context-info"
                          title={text(
                            "模型上下文",
                            "Model context",
                            "سياق النموذج",
                          )}
                        >
                          <bdi>{model.contextDisplay}</bdi>
                        </span>
                      )}
                  </div>
                  <div className="catalog-card-bottom">
                    {renderPrice(entry)}
                  </div>
                  <div className="catalog-card-status">
                    <div>
                      <small>
                        {text(
                          "资源可用性 · 当前分组",
                          "Resources · Current group",
                          "الموارد · المجموعة الحالية",
                        )}
                      </small>
                      <span
                        className="catalog-availability"
                        data-available={model.online}
                      >
                        {model.online
                          ? text(
                              "当前分组可用",
                              "Available in this group",
                              "متاح في هذه المجموعة",
                            )
                          : text(
                              "当前分组不可用",
                              "Unavailable in this group",
                              "غير متاح في هذه المجموعة",
                            )}
                      </span>
                    </div>
                    <Link state={state} to={detailUrl(model)}>
                      {text(
                        "质量指标见详情",
                        "Quality details",
                        "تفاصيل الجودة",
                      )}
                    </Link>
                  </div>
                  {renderAction(entry)}
                </article>
              );
            })}
          </div>
        ) : (
          <div
            className="catalog-list"
            role="table"
            aria-label={text("模型列表", "Model list", "قائمة النماذج")}
          >
            <div className="catalog-list-head" role="row">
              <div role="columnheader">
                {text("模型 / 标识", "Model / ID", "النموذج / المعرف")}
              </div>
              <div role="columnheader">
                {text(
                  "能力 / 上下文",
                  "Capabilities / context",
                  "القدرات / السياق",
                )}
              </div>
              <div role="columnheader">
                {text("价格对照", "Price comparison", "مقارنة الأسعار")}
              </div>
              <div role="columnheader">
                {text("操作", "Actions", "الإجراءات")}
              </div>
            </div>
            {entries.map((entry) => {
              const { model } = entry;
              return (
                <div
                  className="catalog-list-row"
                  role="row"
                  key={model.id}
                  data-model-id={model.id}
                  {...detailTargetEvents}
                >
                  <div className="catalog-list-identity" role="cell">
                    <div className="catalog-list-vendor">
                      <span>{vendorLabel(localizedVendor(model))}</span>
                      {renderKind(model)}
                    </div>
                    <Link
                      className="catalog-model-name"
                      state={state}
                      to={detailUrl(model)}
                    >
                      <span>{model.name}</span>
                      <ArrowUpRight size={14} />
                    </Link>
                    <ModelIdCopy id={model.id} />
                  </div>
                  <div className="catalog-list-capabilities" role="cell">
                    {renderCapabilities(model)}
                    {model.protocols.length > 0 && model.kind !== "smart" && (
                      <div className="catalog-context-info">
                        {text("上下文", "Context", "السياق")}{" "}
                        <bdi>{model.contextDisplay}</bdi>
                      </div>
                    )}
                  </div>
                  <div className="catalog-list-price" role="cell">
                    {renderPrice(entry)}
                  </div>
                  <div className="catalog-list-actions" role="cell">
                    {renderAction(entry)}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Model ranking */}
        {!plazaQuery.isError && plazaQuery.data && (
          <nav
            className="catalog-pagination"
            aria-label={text("模型分页", "Catalog pages", "صفحات النماذج")}
          >
            <Button
              disabled={page <= 1 || plazaQuery.isFetching}
              onClick={() => updateFilters({ page: String(page - 1) })}
            >
              {text("上一页", "Previous", "السابق")}
            </Button>
            <span>
              {page} / {Math.max(1, Math.ceil(plazaQuery.data.total / 24))}
            </span>
            <Button
              disabled={
                page * 24 >= plazaQuery.data.total || plazaQuery.isFetching
              }
              onClick={() => updateFilters({ page: String(page + 1) })}
            >
              {text("下一页", "Next", "التالي")}
            </Button>
          </nav>
        )}
        <section
          className="catalog-ranking"
          style={{ marginTop: "var(--space-8)" }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-3)",
              marginBottom: "var(--space-4)",
            }}
          >
            <Sparkles size={18} />
            <h2
              style={{
                margin: 0,
                fontSize: "var(--text-lg)",
                fontWeight: "var(--weight-bold)",
              }}
            >
              {text("模型排行榜", "Model ranking", "ترتيب النماذج")}
            </h2>
            <div style={{ display: "flex", gap: 4 }}>
              {(
                [
                  { id: "value", label: text("性价比", "Value", "القيمة") },
                  { id: "hot", label: text("热门", "Popular", "الشائع") },
                  { id: "new", label: text("最新", "Newest", "الأحدث") },
                ] as { id: PlazaRankType; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setRankType(tab.id)}
                  style={{
                    padding: "4px 10px",
                    fontSize: "var(--text-xs)",
                    fontWeight: rankType === tab.id ? 600 : 400,
                    background:
                      rankType === tab.id ? "var(--brand)" : "var(--subtle)",
                    color:
                      rankType === tab.id
                        ? "var(--on-brand)"
                        : "var(--secondary)",
                    border: "none",
                    borderRadius: "var(--radius-sm)",
                    cursor: "pointer",
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          {rankQuery.isLoading ? (
            <p style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}>
              {text("加载中…", "Loading…", "جارٍ التحميل…")}
            </p>
          ) : rankQuery.data?.items?.length ? (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
                gap: "var(--space-3)",
              }}
            >
              {rankQuery.data.items.map((item) => (
                <Link
                  key={item.model.id}
                  state={state}
                  to={`/models/${encodeURIComponent(item.model.id)}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--space-3)",
                    padding: "var(--space-3) var(--space-4)",
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius-md)",
                    textDecoration: "none",
                    color: "inherit",
                  }}
                >
                  <span
                    className="mono"
                    style={{
                      fontSize: "var(--text-lg)",
                      fontWeight: 700,
                      color: item.rank <= 3 ? "var(--brand)" : "var(--muted)",
                      minWidth: 28,
                    }}
                  >
                    #{item.rank}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{ fontWeight: 600, fontSize: "var(--text-sm)" }}
                    >
                      {item.model.name}
                    </div>
                    <div
                      style={{
                        fontSize: "var(--text-xs)",
                        color: "var(--muted)",
                      }}
                    >
                      {localizedVendorName(
                        item.model.vendor,
                        item.model.vendor_display,
                        lang,
                      )}
                    </div>
                  </div>
                  <div style={{ textAlign: "end" }}>
                    <div
                      style={{
                        fontSize: "var(--text-xs)",
                        color: "var(--muted)",
                      }}
                    >
                      {item.metric_label}
                    </div>
                    <div
                      className="mono"
                      style={{
                        fontSize: "var(--text-sm)",
                        fontWeight: 600,
                        color: "var(--brand)",
                      }}
                    >
                      {item.metric_value}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <p style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}>
              {text("暂无排行榜数据", "No ranking data", "لا بيانات ترتيب")}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
