import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  Search,
  SlidersHorizontal,
  LayoutGrid,
  List,
  ArrowRight,
  X,
  RefreshCw,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import { usePreferences } from "../lib/preferences";
import { useSystemAccess } from "../lib/system-access";
import {
  usePlazaModels,
  usePlazaFilters,
  resolvePlazaVendor,
  type PlazaVendorFacet,
} from "../lib/api/plaza";
import { localizedVendorName } from "../lib/vendor-labels";
import {
  favoriteStorageKey,
  MAX_MODEL_COMPARISON,
  MAX_MODEL_FAVORITES,
  modalityLabel,
  modelTypeLabel,
  plazaText,
  readModelFavorites,
  toggleModelFavorite,
  workspacePage,
} from "../lib/workspace-models";
import {
  WorkspaceModelCard,
  WorkspaceVendorMark,
} from "./workspace-model-card";
import { WorkspaceModelComparison } from "./workspace-model-comparison";
import {
  ModelQualityDialog,
  type ModelQualityTarget,
} from "./model-quality-dialog";
import { recentQualityHours } from "../lib/model-quality";
import "./workspace-model-square.css";

export function WorkspaceModelSquare() {
  const language = usePreferences((s) => s.language),
    text = plazaText(language),
    session = useSystemAccess((s) => s.session);
  const [params, setParams] = useSearchParams(),
    location = useLocation();
  const state = {
    ...(location.state && typeof location.state === "object"
      ? location.state
      : {}),
    inConsole: true,
  };
  const storageKey = favoriteStorageKey(String(session.accountId ?? ""));
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      return readModelFavorites(localStorage.getItem(storageKey));
    } catch {
      return [];
    }
  });
  const [message, setMessage] = useState(""),
    [favoriteManager, setFavoriteManager] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [comparisonOpen, setComparisonOpen] = useState(false);
  const [quality, setQuality] = useState<ModelQualityTarget | null>(null);
  const [qualityHours, setQualityHours] = useState(() => recentQualityHours());
  useEffect(() => {
    const timer = window.setInterval(
      () => setQualityHours(recentQualityHours()),
      60000,
    );
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const listener = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null)
        setFavorites(readModelFavorites(event.newValue));
    };
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  }, [storageKey]);
  const [initialView] = useState(() => {
    try {
      return localStorage.getItem("veyra-catalog-view-v1") === "list"
        ? "list"
        : "cards";
    } catch {
      return "cards";
    }
  });
  const view =
    params.get("view") === "list"
      ? "list"
      : params.get("view") === "cards"
        ? "cards"
        : initialView;
  const favoriteOnly = params.get("tab") === "favorites",
    group = params.get("group") || undefined,
    page = workspacePage(params.get("page"));
  const q = params.get("q") ?? "",
    type = params.get("type") ?? "",
    input = params.get("input") ?? "",
    output = params.get("output") ?? "",
    tag = params.get("tag") ?? "",
    mode = params.get("mode") ?? "",
    available = params.get("available") === "1";
  const sortOptions = [
    ["recommended", text("默认顺序", "Recommended", "موصى به")],
    ["price_asc", text("价格从低到高", "Lowest price", "الأقل سعراً")],
    ["context_desc", text("上下文从大到小", "Largest context", "أكبر سياق")],
    ["newest", text("最新上架", "Newest", "الأحدث")],
    ["name_asc", text("名称", "Name", "الاسم")],
  ];
  const sort = sortOptions.some(([value]) => value === params.get("sort"))
    ? params.get("sort")!
    : "recommended";
  const [more, setMore] = useState(available || !!mode);
  const baseFacets = usePlazaFilters(),
    groupFacets = usePlazaFilters(group),
    facets = group ? groupFacets : baseFacets,
    facetData = facets.isError ? undefined : facets.data;
  const vendorParam = params.get("vendor") ?? "",
    vendor = resolvePlazaVendor(vendorParam, facetData?.vendors ?? []);
  const query = usePlazaModels(
    {
      q: q || undefined,
      vendors: vendor || undefined,
      tags: tag || undefined,
      modes: mode || undefined,
      call_types: type || undefined,
      input_modalities: input || undefined,
      output_modalities: output || undefined,
      available_only: available ? 1 : undefined,
      group,
      ids: favoriteOnly ? JSON.stringify(favorites) : undefined,
      sort,
      page,
      page_size: 24,
    },
    !vendorParam || !!facetData || facets.isError,
  );
  const rows = query.isError ? [] : (query.data?.items ?? []),
    quoteGroup = query.isError
      ? ""
      : (query.data?.group ?? facetData?.group ?? group ?? "");
  const baseline = baseFacets.isError ? undefined : baseFacets.data;
  const selectedGroup = group ?? quoteGroup;
  const groups =
    baseline?.groups ??
    facetData?.groups ??
    (baseline?.group
      ? [{ id: baseline.group, name: baseline.group }]
      : facetData?.group
        ? [{ id: facetData.group, name: facetData.group }]
        : []);
  // Commit event navigation before another control reads its search params.
  const update = (
    values: Record<string, string>,
    replace = false,
    flushSync = true,
  ) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("view", view);
        if (
          !Object.hasOwn(values, "page") &&
          Object.keys(values).some((key) => key !== "view")
        )
          next.delete("page");
        for (const [key, value] of Object.entries(values)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace, state, flushSync },
    );
  useEffect(() => {
    if (!["cards", "list"].includes(params.get("view") ?? ""))
      update({ view }, true, false);
  }, [params.get("view"), view]);
  const changeView = (value: string) => {
    try {
      localStorage.setItem("veyra-catalog-view-v1", value);
    } catch {}
    update({ view: value });
  };
  const detailURL = (id: string) => {
    const back = new URLSearchParams(params);
    back.set("view", view);
    const search = new URLSearchParams({ from: `/models?${back}` });
    if (quoteGroup) search.set("group", quoteGroup);
    return `/models/${encodeURIComponent(id)}?${search}`;
  };
  const toggleFavorite = (id: string) => {
    const next = toggleModelFavorite(favorites, id);
    if (!next) {
      setMessage(
        text(
          `最多收藏 ${MAX_MODEL_FAVORITES} 个模型。`,
          `Save up to ${MAX_MODEL_FAVORITES} favorites.`,
          `احفظ حتى ${MAX_MODEL_FAVORITES} نموذجًا.`,
        ),
      );
      return;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setFavorites(next);
      setMessage("");
    } catch {
      setMessage(
        text(
          "浏览器未允许保存收藏，收藏状态未更改。",
          "The browser could not save favorites. Nothing was changed.",
          "تعذر حفظ المفضلة في المتصفح. لم يتغير شيء.",
        ),
      );
    }
  };
  const toggleCompare = (id: string) => {
    if (selected.includes(id)) {
      setSelected(selected.filter((value) => value !== id));
      setMessage("");
    } else if (selected.length < MAX_MODEL_COMPARISON) {
      setSelected([...selected, id]);
      if (selected.length === 1 && quoteGroup && !query.isError)
        setComparisonOpen(true);
      setMessage("");
    } else
      setMessage(
        text(
          "最多对比 4 个模型，请先移除一项。",
          "Compare up to 4 models; remove one first.",
          "قارن حتى 4 نماذج؛ أزل أحدها أولاً.",
        ),
      );
  };
  const clear = (extra: Record<string, string> = {}) =>
    update({
      q: "",
      vendor: "",
      type: "",
      input: "",
      output: "",
      tag: "",
      mode: "",
      available: "",
      sort: "",
      ...extra,
    });
  const filterSelect = (
    label: string,
    all: string,
    value: string,
    key: string,
    options: PlazaVendorFacet[],
    labelOf: (value: string) => string,
  ) => (
    <label className="mwp-select">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(event) => update({ [key]: event.target.value })}
      >
        <option value="">{all}</option>
        {options.map((option) => (
          <option value={option.value} key={option.value}>
            {labelOf(option.value)}
            {option.count >= 0 ? ` (${option.count})` : ""}
          </option>
        ))}
        {value && !options.some((option) => option.value === value) && (
          <option value={value}>{labelOf(value)}</option>
        )}
      </select>
    </label>
  );
  const total =
    query.isError || query.isPending ? undefined : query.data?.total;
  return (
    <main className="mwp-page" data-workspace-models>
      <header className="mwp-heading">
        <h1>{text("模型广场", "Model catalog", "كتالوج النماذج")}</h1>
        <Button asChild variant="primary" size="small">
          <Link to="/console/keys?create=1">
            {text("创建访问密钥", "Create API key", "إنشاء مفتاح وصول")}
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </Button>
      </header>
      <div
        className="mwp-tabs"
        role="group"
        aria-label={text("模型范围", "Model scope", "نطاق النماذج")}
      >
        <button
          type="button"
          aria-pressed={!favoriteOnly}
          onClick={() => update({ tab: "" })}
        >
          {text("全部模型", "All models", "كل النماذج")}
        </button>
        <button
          type="button"
          aria-pressed={favoriteOnly}
          title={text(
            "收藏按账号保存在当前浏览器。",
            "Favorites are saved per account in this browser.",
            "تُحفظ المفضلة لكل حساب في هذا المتصفح.",
          )}
          onClick={() => update({ tab: "favorites" })}
        >
          {text("我的收藏", "My favorites", "مفضلتي")} (
          <bdi>{favorites.length}</bdi>)
        </button>
      </div>
      {favoriteOnly && (
        <p className="mwp-scope-note">
          {text(
            "收藏按账号仅保存在当前浏览器，可在更多筛选中管理已保存的标识。",
            "Favorites are saved per account in this browser. Manage saved IDs under More filters.",
            "تُحفظ المفضلة لكل حساب في هذا المتصفح. أدر المعرفات المحفوظة من المرشحات الأخرى.",
          )}
        </p>
      )}
      <section
        className="mwp-filters"
        aria-label={text("筛选模型", "Filter models", "تصفية النماذج")}
      >
        <div className="mwp-filter-main">
          <label className="mwp-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label={text("搜索模型", "Search models", "بحث النماذج")}
              placeholder={text(
                "搜索模型名、标识或能力",
                "Search model name, ID, or capability",
                "ابحث بالاسم أو المعرف أو القدرات",
              )}
              maxLength={256}
              value={q}
              onChange={(event) => update({ q: event.target.value }, true)}
            />
            {q && (
              <button
                type="button"
                aria-label={text("清空搜索", "Clear search", "مسح البحث")}
                onClick={() => update({ q: "" })}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </label>
          {filterSelect(
            text("调用类型", "Call type", "نوع الاستدعاء"),
            text("全部调用类型", "All call types", "كل أنواع الاستدعاء"),
            type,
            "type",
            facetData?.call_types ?? [],
            (value) => modelTypeLabel(value, language),
          )}
          {filterSelect(
            text("输入模态", "Input modality", "وسائط الإدخال"),
            text("全部输入模态", "All inputs", "كل وسائط الإدخال"),
            input,
            "input",
            facetData?.input_modalities ?? [],
            (value) => modalityLabel(value, language),
          )}
          {filterSelect(
            text("输出模态", "Output modality", "وسائط الإخراج"),
            text("全部输出模态", "All outputs", "كل وسائط الإخراج"),
            output,
            "output",
            facetData?.output_modalities ?? [],
            (value) => modalityLabel(value, language),
          )}
          {filterSelect(
            text("模型用途", "Model capability", "قدرات النموذج"),
            text("全部用途", "All capabilities", "كل القدرات"),
            tag,
            "tag",
            facetData?.tags ?? [],
            (value) =>
              ({
                code: text("编程", "Code", "برمجة"),
                vision: text("视觉", "Vision", "رؤية"),
                reasoning: text("推理", "Reasoning", "استدلال"),
                function_call: text(
                  "工具调用",
                  "Tool calls",
                  "استدعاء الأدوات",
                ),
              })[value] ?? modalityLabel(value, language),
          )}
          <button
            type="button"
            className="mwp-more"
            aria-expanded={more}
            aria-controls="mwp-more-filters"
            onClick={() => setMore(!more)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            {text("更多筛选", "More filters", "مرشحات أخرى")}
            {(available || mode) && <i aria-hidden="true" />}
          </button>
        </div>
        {more && (
          <div className="mwp-more-filters" id="mwp-more-filters">
            <label>
              <input
                type="checkbox"
                checked={available}
                onChange={(event) =>
                  update({ available: event.target.checked ? "1" : "" })
                }
              />
              {text(
                "仅显示当前分组可用",
                "Available in this group",
                "المتاح في هذه المجموعة",
              )}
            </label>
            {filterSelect(
              text("计费方式", "Billing mode", "طريقة الفوترة"),
              text("全部计费方式", "All billing modes", "كل طرق الفوترة"),
              mode,
              "mode",
              [
                { value: "per_token", label: "", count: -1 },
                { value: "per_request", label: "", count: -1 },
                { value: "tiered", label: "", count: -1 },
              ],
              (value) =>
                ({
                  per_token: text("按词元", "Per token", "لكل رمز"),
                  per_request: text("按次", "Per request", "لكل طلب"),
                  tiered: text("条件计价", "Conditional", "مشروط"),
                })[value] ?? value,
            )}
            <Button
              className="mwp-clear-filters"
              size="small"
              onClick={() => clear()}
            >
              {text("清空筛选", "Clear filters", "مسح المرشحات")}
            </Button>
            <Button
              className="mwp-manage-favorites"
              size="small"
              onClick={() => setFavoriteManager(true)}
            >
              {text(
                "管理本机收藏",
                "Manage local favorites",
                "إدارة المفضلة المحلية",
              )}{" "}
              (<bdi>{favorites.length}</bdi>)
            </Button>
            <small>
              {text(
                "收藏仅保存在当前浏览器；报价采用美元，独立缓存价格和适用条件见详情。",
                "Favorites are local to this browser. Prices are USD; see details for cache rates and conditions.",
                "المفضلة محلية لهذا المتصفح. الأسعار بالدولار؛ راجع أسعار الذاكرة والشروط في التفاصيل.",
              )}
            </small>
          </div>
        )}
        <div
          className="mwp-vendors"
          role="group"
          aria-label={text(
            "按厂商筛选",
            "Filter by vendor",
            "التصفية حسب المزوّد",
          )}
        >
          {[
            {
              value: "",
              label: text("全部厂商", "All vendors", "كل المزوّدين"),
              count: facetData?.total,
            },
            ...(facetData?.vendors ?? []),
          ].map((item) => (
            <button
              type="button"
              key={item.value}
              aria-pressed={vendor === item.value}
              data-catalog-vendor={item.value || "all"}
              onClick={() => update({ vendor: item.value })}
            >
              {item.value && (
                <WorkspaceVendorMark vendor={item.value} label={item.label} />
              )}
              <span>
                {item.value
                  ? localizedVendorName(item.value, item.label, language)
                  : item.label}
              </span>
              <bdi>{item.count ?? "—"}</bdi>
            </button>
          ))}
        </div>
      </section>
      {facets.isError && (
        <p className="mwp-message" role="alert">
          {text(
            "筛选目录读取失败；未确认的分组和筛选项已隐藏。",
            "Filter metadata could not be read; unconfirmed options are hidden.",
            "تعذرت قراءة بيانات المرشحات؛ أُخفيت الخيارات غير المؤكدة.",
          )}{" "}
          <button type="button" onClick={() => void facets.refetch()}>
            {text("重试", "Retry", "أعد المحاولة")}
          </button>
        </p>
      )}
      <div className="mwp-toolbar">
        <div className="mwp-group">
          <label>
            {text("服务分组", "Service group", "مجموعة الخدمة")}
            <select
              aria-label={text("服务分组", "Service group", "مجموعة الخدمة")}
              value={selectedGroup}
              disabled={!groups.length}
              title={text(
                "仅切换浏览报价；实际调用按密钥分组和授权执行。",
                "Changes browse quotes only; requests use the key group and permissions.",
                "يغير أسعار التصفح فقط؛ تتبع الطلبات مجموعة المفتاح وصلاحياته.",
              )}
              onChange={(event) => update({ group: event.target.value })}
            >
              {!groups.length && (
                <option value={selectedGroup}>{selectedGroup || "—"}</option>
              )}
              {groups.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
              {selectedGroup &&
                groups.length > 0 &&
                !groups.some((item) => item.id === selectedGroup) && (
                  <option value={selectedGroup}>
                    {selectedGroup} ·{" "}
                    {text(
                      "当前不可用",
                      "Currently unavailable",
                      "غير متاح حاليًا",
                    )}
                  </option>
                )}
            </select>
          </label>
          <strong role="status">
            {query.isPending ? (
              text("加载中…", "Loading…", "جارٍ التحميل…")
            ) : query.isError ? (
              text("加载失败", "Load failed", "تعذر التحميل")
            ) : (
              <>
                <bdi>{total ?? "—"}</bdi> {text("个模型", "models", "نماذج")}
              </>
            )}
          </strong>
        </div>
        <div className="mwp-toolbar-end">
          <label className="mwp-select">
            <span className="sr-only">{text("排序", "Sort", "الترتيب")}</span>
            <select
              value={sort}
              onChange={(event) => update({ sort: event.target.value })}
            >
              {sortOptions.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div
            className="mwp-view"
            role="group"
            aria-label={text("展示方式", "Display mode", "طريقة العرض")}
          >
            <button
              type="button"
              aria-label={text("卡片", "Cards", "بطاقات")}
              aria-pressed={view === "cards"}
              onClick={() => changeView("cards")}
            >
              <LayoutGrid size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={text("列表", "List", "قائمة")}
              aria-pressed={view === "list"}
              onClick={() => changeView("list")}
            >
              <List size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      {message && (
        <p className="mwp-message" role="alert">
          {message}
        </p>
      )}
      {query.isPending || query.isError || !rows.length ? (
        <div className="mwp-empty" role={query.isError ? "alert" : "status"}>
          <h2>
            {query.isPending
              ? text("正在加载模型…", "Loading models…", "جارٍ تحميل النماذج…")
              : query.isError
                ? text(
                    "模型加载失败",
                    "Models could not be loaded",
                    "تعذر تحميل النماذج",
                  )
                : favoriteOnly && !favorites.length
                  ? text("暂无收藏", "No favorites yet", "لا مفضلة بعد")
                  : text(
                      "没有符合条件的模型",
                      "No matching models",
                      "لا نماذج مطابقة",
                    )}
          </h2>
          <p>
            {query.isError
              ? text(
                  "报价或筛选未确认，旧数据已隐藏。请确认服务已更新后重试。",
                  "Quotes or filters were not confirmed; cached data is hidden. Check service support and retry.",
                  "لم تُؤكد الأسعار أو المرشحات؛ أُخفيت البيانات السابقة. تحقق من دعم الخدمة وأعد المحاولة.",
                )
              : text(
                  "可以调整筛选或查看全部模型。",
                  "Adjust the filters or browse all models.",
                  "عدّل المرشحات أو تصفح كل النماذج.",
                )}
          </p>
          {!query.isPending && (
            <Button
              onClick={() => {
                if (query.isError) {
                  void query.refetch();
                  void facets.refetch();
                  void baseFacets.refetch();
                } else {
                  clear(favoriteOnly ? { tab: "" } : {});
                }
              }}
            >
              {query.isError ? (
                <>
                  <RefreshCw size={14} />
                  {text("重试", "Retry", "أعد المحاولة")}
                </>
              ) : (
                text("查看全部模型", "View all models", "عرض كل النماذج")
              )}
            </Button>
          )}
        </div>
      ) : (
        <div className="mwp-models" data-view={view}>
          {rows.map((row) => (
            <WorkspaceModelCard
              key={row.id}
              row={row}
              lang={language}
              detailURL={detailURL(row.id)}
              state={state}
              favorite={favorites.includes(row.id)}
              compared={selected.includes(row.id)}
              onFavorite={() => toggleFavorite(row.id)}
              onCompare={() => toggleCompare(row.id)}
              group={quoteGroup}
              qualityHours={qualityHours}
              onQuality={(at) =>
                setQuality({ model: row.id, group: quoteGroup, at })
              }
            />
          ))}
        </div>
      )}
      {!query.isError && !query.isPending && query.data && (
        <nav
          className="mwp-pagination"
          aria-label={text("模型分页", "Catalog pages", "صفحات النماذج")}
        >
          <Button
            size="small"
            disabled={page <= 1 || query.isFetching}
            onClick={() => update({ page: String(page - 1) })}
          >
            {text("上一页", "Previous", "السابق")}
          </Button>
          <bdi>
            {page} / {Math.max(1, Math.ceil(query.data.total / 24))}
          </bdi>
          <Button
            size="small"
            disabled={page * 24 >= query.data.total || query.isFetching}
            onClick={() => update({ page: String(page + 1) })}
          >
            {text("下一页", "Next", "التالي")}
          </Button>
        </nav>
      )}
      {!!selected.length && (
        <aside
          className="mwp-comparison-dock"
          aria-label={text(
            "已选对比模型",
            "Selected comparison models",
            "النماذج المحددة للمقارنة",
          )}
        >
          <strong>
            {text("模型对比", "Model comparison", "مقارنة النماذج")} (
            <bdi>{selected.length} / 4</bdi>)
          </strong>
          <div>
            {selected.map((id) => (
              <button
                type="button"
                key={id}
                title={id}
                onClick={() => toggleCompare(id)}
                aria-label={text(
                  `移出对比 ${id}`,
                  `Remove ${id}`,
                  `إزالة ${id}`,
                )}
              >
                <bdi>{id}</bdi>
                <X size={12} aria-hidden="true" />
              </button>
            ))}
          </div>
          <Button size="small" onClick={() => setSelected([])}>
            {text("清空", "Clear", "مسح")}
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={selected.length < 2 || !quoteGroup || query.isError}
            onClick={() => setComparisonOpen(true)}
          >
            {text("开始对比", "Compare models", "بدء المقارنة")}
          </Button>
        </aside>
      )}
      <Link
        className="mwp-public-link"
        to="/models"
        state={{ inConsole: false }}
      >
        {text(
          "查看公开目录与模型排行榜",
          "Public catalog and rankings",
          "الدليل العام وترتيب النماذج",
        )}
      </Link>
      {comparisonOpen && (
        <WorkspaceModelComparison
          ids={selected}
          group={quoteGroup}
          lang={language}
          state={state}
          detailURL={detailURL}
          onClose={() => setComparisonOpen(false)}
          onReplace={(id, replacement) =>
            setSelected((previous) =>
              previous.includes(replacement)
                ? previous
                : previous.map((value) => (value === id ? replacement : value)),
            )
          }
          onRemove={(id) =>
            setSelected(selected.filter((value) => value !== id))
          }
        />
      )}
      {quality && quality.group === quoteGroup && (
        <ModelQualityDialog
          target={quality}
          lang={language}
          onClose={() => setQuality(null)}
        />
      )}
      <Modal
        open={favoriteManager}
        onOpenChange={setFavoriteManager}
        title={text(
          "管理本机收藏",
          "Manage local favorites",
          "إدارة المفضلة المحلية",
        )}
        description={text(
          "仅在当前浏览器为当前账号保存。可移除已下架或不再需要的模型标识。",
          "Saved for this account in this browser only. Remove unlisted or unwanted model IDs.",
          "محفوظة لهذا الحساب في هذا المتصفح فقط. أزل معرفات النماذج غير المنشورة أو غير المرغوبة.",
        )}
        className="mwp-favorites-dialog"
        footer={
          <Button onClick={() => setFavoriteManager(false)}>
            {text("关闭", "Close", "إغلاق")}
          </Button>
        }
      >
        {favorites.length ? (
          <ul className="mwp-favorites-list">
            {favorites.map((id) => (
              <li key={id}>
                <code dir="ltr">{id}</code>
                <Button
                  size="small"
                  onClick={() => toggleFavorite(id)}
                  aria-label={text(
                    `取消收藏 ${id}`,
                    `Unfavorite ${id}`,
                    `إلغاء حفظ ${id}`,
                  )}
                >
                  {text("移除", "Remove", "إزالة")}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p role="status">
            {text("暂无收藏", "No favorites yet", "لا مفضلة بعد")}
          </p>
        )}
        {message && (
          <p role="alert" className="mwp-message">
            {message}
          </p>
        )}
      </Modal>
    </main>
  );
}
