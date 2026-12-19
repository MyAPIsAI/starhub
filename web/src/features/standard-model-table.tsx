import { useState } from "react";
import { ModelListingControl } from "./model-listing-control";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Search, Pencil, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../components/ui/button";
import { VendorMark } from "../components/vendor-mark";
import { useSettingsText } from "./settings-text";
import type { ModelMeta } from "../lib/api/plaza-meta";
import { loadStandardModelAvailability } from "../lib/standard-model-availability";
import { useServerPricing } from "../lib/api/pricing-options";
import { useResourceCatalog } from "../lib/api/resource";
import { useSessionQueryIdentity } from "../lib/system-access";
import { ownPrice, serverPricingMode } from "../lib/server-pricing";

export function standardModelType(tags: string, explicit?: string): string {
  if (
    explicit &&
    ["text", "embedding", "rerank", "image", "audio", "video"].includes(
      explicit,
    )
  )
    return explicit;
  const values = tags.toLowerCase().split(/[,\s]+/);
  return (
    ["video", "image", "audio", "embedding", "rerank"].find((v) =>
      values.includes(v),
    ) ??
    (values.some((v) =>
      [
        "text",
        "chat",
        "code",
        "reasoning",
        "vision",
        "function_call",
        "responses",
      ].includes(v),
    )
      ? "text"
      : "unknown")
  );
}

export function referenceDate(raw: string | undefined): string | undefined {
  try {
    const value = JSON.parse(raw ?? "");
    const url = new URL(value.source_url);
    if (
      url.protocol !== "https:" ||
      typeof value.retrieved_at !== "string" ||
      !Number.isFinite(Date.parse(value.retrieved_at))
    )
      return;
    return new Date(value.retrieved_at).toISOString().slice(0, 10);
  } catch {
    return;
  }
}

export function StandardModelTable({
  rows,
  writable,
  onSelect,
  onEdit,
}: {
  rows: ModelMeta[];
  writable: boolean;
  onSelect: (id: string) => void;
  onEdit: (row: ModelMeta) => void;
}) {
  const { text } = useSettingsText();
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [page, setPage] = useState(0);
  const prices = useServerPricing(true);
  const resources = useResourceCatalog();
  const identity = useSessionQueryIdentity();
  const filtered = rows.filter(
    (row) =>
      (!type || standardModelType(row.tags, row.model_type) === type) &&
      `${row.model} ${row.display_name ?? ""} ${row.vendor} ${row.vendor_display} ${row.tags} ${row.description}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  const current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * 20, (current + 1) * 20);
  const coverage = useQuery({
    queryKey: ["plaza-models", identity, "standard-model-availability"],
    queryFn: ({ signal }) => loadStandardModelAvailability(signal),
    retry: false,
    staleTime: 30_000,
  });
  const pricing = prices.isError ? undefined : prices.data;
  const catalog = resources.isError ? undefined : resources.data;
  const types = [
    ["text", text("文本对话", "Text chat", "محادثة نصية")],
    ["embedding", text("向量", "Embedding", "تضمين")],
    ["rerank", text("重排序", "Reranking", "إعادة ترتيب")],
    ["image", text("图片", "Image", "صور")],
    ["audio", text("音频", "Audio", "صوت")],
    ["video", text("视频", "Video", "فيديو")],
    ["unknown", text("未标注", "Unspecified", "غير محدد")],
  ];
  const unknown = text("未确认", "Unconfirmed", "غير مؤكد");
  return (
    <section className="standard-model-list">
      <div className="sm-list-toolbar">
        <label className="sm-list-search">
          <Search size={16} aria-hidden="true" />
          <input
            aria-label={text("搜索模型", "Search models", "البحث عن نموذج")}
            placeholder={text("搜索模型", "Search models", "البحث عن نموذج")}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <select
          aria-label={text("模型类型", "Model type", "نوع النموذج")}
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setPage(0);
          }}
        >
          <option value="">
            {text("全部类型", "All types", "كل الأنواع")}
          </option>
          {types.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div
        className="cm-table sm-model-table"
        role="region"
        tabIndex={0}
        aria-label={text(
          "标准模型与价格，可横向滚动",
          "Standard models and pricing, horizontally scrollable",
          "النماذج والأسعار، قابلة للتمرير أفقيًا",
        )}
      >
        <table>
          <thead>
            <tr>
              {[
                text("模型", "Model", "النموذج"),
                text("厂商", "Vendor", "المزوّد"),
                text("能力类型", "Capability", "القدرة"),
                text("标准定价", "Standard pricing", "السعر الأساسي"),
                text(
                  "关联资源实例数",
                  "Resource instances",
                  "الموارد المرتبطة",
                ),
                text("状态", "Status", "الحالة"),
                text("操作", "Actions", "الإجراءات"),
              ].map((label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const model = coverage.isError
                ? undefined
                : coverage.data?.[row.model];
              const input = pricing && ownPrice(pricing.input, row.model);
              const output = pricing && ownPrice(pricing.completion, row.model);
              const mode = pricing && serverPricingMode(pricing, row.model);
              const displayMode =
                pricing?.videoPolicies?.[row.model]?.mode ?? mode;
              const mapped = catalog?.snapshot?.instances.filter(
                (instance) =>
                  (catalog.placements[instance.id]?.modelId ??
                    instance.canonicalModel) === row.model,
              ).length;
              const date = referenceDate(row.official_reference);
              return (
                <tr key={row.model} data-server-model={row.model}>
                  <td>
                    <button
                      className="sm-model-identity"
                      onClick={() => onSelect(row.model)}
                      title={`${row.description}\n${row.tags}\n${row.context_length} / ${row.max_output} tokens`}
                    >
                      <VendorMark
                        vendor={row.vendor_display || row.vendor || row.model}
                      />
                      <span>
                        <strong>
                          <bdi>{row.display_name || row.model}</bdi>
                        </strong>
                        <code>
                          <bdi>{row.model}</bdi>
                        </code>
                      </span>
                    </button>
                  </td>
                  <td>{row.vendor_display || row.vendor || "—"}</td>

                  <td>
                    {
                      types.find(
                        ([value]) =>
                          value === standardModelType(row.tags, row.model_type),
                      )?.[1]
                    }
                  </td>

                  <td>
                    <div className="system-badges">
                      <span>
                        {!displayMode
                          ? text(
                              "计费方式未确认",
                              "Pricing mode unconfirmed",
                              "طريقة التسعير غير مؤكدة",
                            )
                          : displayMode === "per_token"
                            ? text("按词元", "Per token", "لكل رمز")
                            : displayMode === "per_request"
                              ? text("按次", "Per request", "لكل طلب")
                              : text(
                                  "规格 / 表达式",
                                  "Specification / expression",
                                  "مواصفات / تعبير",
                                )}
                      </span>
                    </div>
                    <Link
                      className="sm-base-price"
                      to={`/console/system/pricing?model=${encodeURIComponent(row.model)}`}
                    >
                      {!pricing ? (
                        unknown
                      ) : pricing.videoPolicies?.[row.model] ? (
                        <bdi>
                          {pricing.videoPolicies[row.model].mode ===
                          "per_request"
                            ? `${pricing.videoPolicies[row.model].per_request_usd} USD / ${text("任务", "task", "مهمة")}`
                            : pricing.videoPolicies[row.model].mode ===
                                "per_token"
                              ? `${pricing.videoPolicies[row.model].input_per_m === undefined ? "" : `${pricing.videoPolicies[row.model].input_per_m} USD/M input · `}${pricing.videoPolicies[row.model].output_per_m === undefined ? "" : `${pricing.videoPolicies[row.model].output_per_m} USD/M output`}`
                              : text(
                                  "按规格计价",
                                  "Specification pricing",
                                  "تسعير حسب المواصفات",
                                )}
                        </bdi>
                      ) : mode === "expression" ? (
                        text("表达式计价", "Expression pricing", "تسعير بتعبير")
                      ) : mode === "per_request" ? (
                        <bdi>
                          ${ownPrice(pricing.perRequest, row.model)} /{" "}
                          {text("请求", "request", "طلب")}
                        </bdi>
                      ) : (
                        <bdi
                          title={text(
                            "输入 / 输出",
                            "Input / output",
                            "إدخال / إخراج",
                          )}
                        >
                          {input === undefined ? "—" : `$${input}`} /{" "}
                          {input === undefined || output === undefined
                            ? "—"
                            : `$${Number((input * output).toPrecision(12))}`}
                        </bdi>
                      )}
                    </Link>
                    <small>
                      {displayMode === "per_token"
                        ? text(
                            "USD / 百万词元 · 常规基准",
                            "USD / M tokens · base rate",
                            "دولار / مليون رمز · أساسي",
                          )
                        : text(
                            "平台计费基准",
                            "Platform base rate",
                            "سعر المنصة الأساسي",
                          )}
                    </small>
                  </td>
                  <td>
                    <Link to="/console/system/channels">
                      {catalog ? (mapped ?? 0) : "—"}
                    </Link>
                  </td>

                  <td>
                    <ModelListingControl
                      model={row.model}
                      writable={writable}
                    />
                    <span
                      className={`sm-availability ${model?.is_available ? "is-available" : ""}`}
                    >
                      <i aria-hidden="true" />
                      {model
                        ? model.is_available
                          ? text("可用", "Available", "متاح")
                          : text("不可用", "Unavailable", "غير متاح")
                        : unknown}
                    </span>
                  </td>

                  <td>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={!writable}
                      aria-label={`${text("编辑模型", "Edit model", "تحرير النموذج")} ${row.model}`}
                      onClick={() => onEdit(row)}
                    >
                      <Pencil size={15} />
                    </Button>
                    <details className="system-row-more">
                      <summary>{text("更多", "More", "المزيد")}</summary>
                      <small>
                        {text(
                          "启用渠道 / 映射实例",
                          "Enabled channels / mapped instances",
                          "قنوات مفعلة / موارد مرتبطة",
                        )}{" "}
                        <bdi>
                          {model?.channel_count ?? "—"} /{" "}
                          {catalog ? (mapped ?? 0) : "—"}
                        </bdi>
                      </small>
                      {model ? (
                        model.available_groups.length ? (
                          <div className="sm-deployment-groups">
                            {model.available_groups.slice(0, 3).map((group) => (
                              <Link key={group} to="/console/system/channels">
                                <bdi>{group}</bdi>
                              </Link>
                            ))}
                            {model.available_groups.length > 3 && (
                              <small>
                                +{model.available_groups.length - 3}
                              </small>
                            )}
                          </div>
                        ) : (
                          <span className="sm-muted">
                            {text(
                              "暂无可用分组",
                              "No eligible groups",
                              "لا مجموعات مؤهلة",
                            )}
                          </span>
                        )
                      ) : (
                        unknown
                      )}

                      <button
                        className="sm-reference"
                        onClick={() => onSelect(row.model)}
                      >
                        {date ? (
                          <>
                            {row.enrichment?.fetched_at &&
                            ["complete", "stale"].includes(
                              row.enrichment.price_status,
                            )
                              ? text("同步于", "Synced", "تمت المزامنة")
                              : text("核验于", "Verified", "تم التحقق")}
                            <small>
                              <bdi>{date}</bdi>
                            </small>
                          </>
                        ) : row.official_reference ? (
                          unknown
                        ) : (
                          text("未填写", "Not provided", "غير متوفر")
                        )}
                      </button>
                      {row.enrichment && (
                        <small className="sm-muted">
                          {row.enrichment.locked
                            ? text("人工锁定", "Manually locked", "مقفل يدويًا")
                            : row.enrichment.price_status === "stale"
                              ? text(
                                  "资料待更新",
                                  "Source update needed",
                                  "تحتاج البيانات إلى تحديث",
                                )
                              : row.enrichment.price_status === "pending"
                                ? text(
                                    "正在补全",
                                    "Enrichment pending",
                                    "استكمال البيانات قيد الانتظار",
                                  )
                                : row.enrichment.price_status === "unmatched"
                                  ? text(
                                      "待匹配来源",
                                      "Source match needed",
                                      "يلزم مطابقة المصدر",
                                    )
                                  : row.enrichment.price_status === "failed"
                                    ? text(
                                        "补全失败",
                                        "Enrichment failed",
                                        "فشل الاستكمال",
                                      )
                                    : row.enrichment.price_status === "manual"
                                      ? text(
                                          "保留人工值",
                                          "Manual values retained",
                                          "تم الاحتفاظ بالقيم اليدوية",
                                        )
                                      : text(
                                          "自动补全",
                                          "Auto enriched",
                                          "استكمال تلقائي",
                                        )}
                        </small>
                      )}
                    </details>
                  </td>
                </tr>
              );
            })}
            {!visible.length && (
              <tr>
                <td colSpan={7}>
                  {text(
                    "暂无匹配的模型",
                    "No matching models",
                    "لا نماذج مطابقة",
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {(prices.isError || resources.isError || coverage.isError) && (
        <p role="alert">
          {text(
            "部分价格或投放数据读取失败，未确认的数据以 — 显示。",
            "Some pricing or deployment data could not be loaded. Unconfirmed values remain unknown.",
            "تعذر تحميل بعض الأسعار أو بيانات النشر؛ تبقى القيم غير مؤكدة.",
          )}{" "}
          <Button
            size="small"
            onClick={() =>
              void Promise.allSettled([
                prices.refetch(),
                resources.refetch(),
                coverage.refetch(),
              ])
            }
          >
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </p>
      )}
      {pages > 1 && (
        <div className="sm-list-pagination">
          <span>
            {filtered.length} · {current + 1} / {pages}
          </span>
          <Button
            size="icon"
            variant="ghost"
            aria-label={text("上一页", "Previous", "السابق")}
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft size={16} />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={text("下一页", "Next", "التالي")}
            disabled={current + 1 >= pages}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={16} />
          </Button>
        </div>
      )}
      <details className="system-more sm-list-notes">
        <summary>
          {text(
            "计价与覆盖说明",
            "Pricing and coverage notes",
            "ملاحظات الأسعار والتغطية",
          )}
        </summary>{" "}
        <p className="sm-list-note">
          {text(
            "投放与资源清单分别统计：渠道数为单个分组的最大启用覆盖数，映射实例为清单配置数。独立上架开关控制新请求准入，可用状态还取决于当前账号分组与渠道；最终计费受分组与时段规则影响。",
            "Channel coverage is the maximum enabled count within a single group. Mapped instances are counted separately. Independent listing controls new admissions; availability also depends on the account group and channels. Group and time rules affect final charges.",
            "عدد القنوات هو أكبر تغطية مفعلة ضمن مجموعة واحدة. تُحسب الموارد المرتبطة بشكل منفصل. يتحكم الإدراج المستقل في قبول الطلبات الجديدة، ويعتمد التوفر أيضًا على المجموعة والقنوات. تتأثر الرسوم بالمجموعة والفترة.",
          )}
        </p>
      </details>
    </section>
  );
}
