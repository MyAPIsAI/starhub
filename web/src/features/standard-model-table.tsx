import { useState } from "react";
import { ModelListingControl } from "./model-listing-control";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Search, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../components/ui/button";
import { VendorMark } from "../components/vendor-mark";
import { useSettingsText } from "./settings-text";
import type { ModelMeta } from "../lib/api/plaza-meta";
import { loadStandardModelAvailability } from "../lib/standard-model-availability";
import { useServerPricing } from "../lib/api/pricing-options";
import { useResourceCatalog } from "../lib/api/resource";
import { useSessionQueryIdentity } from "../lib/system-access";
import { summarizeStandardPricing } from "../lib/standard-model-pricing";
import { useServerTokenTimePricing } from "../lib/api/time-token-pricing";
import { StandardModelPriceCell } from "./standard-model-price-cell";
import { ModelRowMenu } from "./model-row-menu";
import { isVideoModelId } from "./channel-media-models";

export function standardModelType(
  tags: string,
  explicit?: string,
  modelId?: string,
): string {
  if (
    explicit &&
    ["text", "embedding", "rerank", "image", "audio", "video"].includes(
      explicit,
    )
  )
    return explicit;
  if (modelId && isVideoModelId(modelId)) return "video";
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
  onDelete,
  onRefresh,
  catalogLoading = false,
  catalogError = false,
}: {
  rows: ModelMeta[];
  writable: boolean;
  onSelect: (id: string) => void;
  onEdit: (row: ModelMeta, tab?: string) => void;
  onDelete?: (row: ModelMeta) => void;
  onRefresh?: () => Promise<unknown>;
  catalogLoading?: boolean;
  catalogError?: boolean;
}) {
  const { text } = useSettingsText();
  const navigate = useNavigate();
  const [refreshing, setRefreshing] = useState(false);
  const schedules = useServerTokenTimePricing(true);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [page, setPage] = useState(0);
  const prices = useServerPricing(true);
  const resources = useResourceCatalog();
  const identity = useSessionQueryIdentity();
  const filtered = rows.filter(
    (row) =>
      (!type ||
        standardModelType(row.tags, row.model_type, row.model) === type) &&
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
    <>
      <section className="standard-model-list">
        <div className="sm-list-toolbar">
          <label className="sm-list-search">
            <Search size={16} aria-hidden="true" />
            <input
              aria-label={text("搜索模型", "Search models", "البحث عن نموذج")}
              placeholder={text(
                "搜索调用名或显示名称",
                "Search API ID or display name",
                "البحث بالمعرف أو الاسم",
              )}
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
          <Button
            className="sm-list-refresh"
            size="small"
            variant="secondary"
            disabled={refreshing || catalogLoading}
            onClick={async () => {
              setRefreshing(true);
              try {
                await (onRefresh
                  ? onRefresh()
                  : Promise.allSettled([
                      prices.refetch(),
                      resources.refetch(),
                      coverage.refetch(),
                      schedules.refetch(),
                    ]));
              } finally {
                setRefreshing(false);
              }
            }}
          >
            {text("刷新", "Refresh", "تحديث")}
          </Button>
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
            <colgroup>
              {[26, 9.5, 7.5, 32, 11.5, 6, 7.5].map((width, index) => (
                <col key={index} style={{ width: width + "%" }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {[
                  text("模型", "Model", "النموذج"),
                  text("厂商", "Vendor", "المزوّد"),
                  text("调用类型", "Call type", "نوع الطلب"),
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
                const summary = summarizeStandardPricing(pricing, row.model);
                const mapped = catalog?.snapshot?.instances.filter(
                  (instance) =>
                    (catalog.placements[instance.id]?.modelId ??
                      instance.canonicalModel) === row.model,
                ).length;
                const date = referenceDate(row.official_reference);
                return (
                  <tr
                    key={row.model}
                    data-server-model={row.model}
                    data-pricing-kind={summary.kind}
                  >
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
                            value ===
                            standardModelType(
                              row.tags,
                              row.model_type,
                              row.model,
                            ),
                        )?.[1]
                      }
                    </td>

                    <td className="sm-standard-price-cell">
                      <StandardModelPriceCell
                        model={row.model}
                        pricing={pricing}
                        windows={
                          schedules.isError
                            ? 0
                            : (schedules.data?.rules[row.model]?.windows
                                .length ?? 0)
                        }
                        scheduleUnknown={schedules.isError || !schedules.data}
                        writable={writable}
                        onEdit={() => onEdit(row, "price")}
                      />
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
                    </td>

                    <td className="sm-row-actions">
                      <Button
                        size="small"
                        variant="secondary"
                        className="sm-row-edit"
                        disabled={!writable}
                        aria-label={`${text("编辑模型", "Edit model", "تحرير النموذج")} ${row.model}`}
                        onClick={() => onEdit(row)}
                      >
                        {text("编辑", "Edit", "تحرير")}
                      </Button>
                      <ModelRowMenu
                        model={row.model}
                        actions={[
                          {
                            label: text(
                              "查看详情",
                              "View details",
                              "عرض التفاصيل",
                            ),
                            run: () => onSelect(row.model),
                          },
                          {
                            label: text(
                              "编辑标准定价",
                              "Edit standard pricing",
                              "تحرير السعر الأساسي",
                            ),
                            run: () => onEdit(row, "price"),
                            disabled: !writable,
                          },
                          {
                            label: text(
                              "编辑基本信息",
                              "Edit metadata",
                              "تحرير البيانات",
                            ),
                            run: () => onEdit(row),
                            disabled: !writable,
                          },
                          {
                            label: text(
                              "官方参考价",
                              "Official reference prices",
                              "الأسعار الرسمية",
                            ),
                            run: () => onEdit(row, "reference"),
                            disabled: !writable,
                          },
                          {
                            label: text(
                              "查看渠道资源",
                              "View channel resources",
                              "عرض موارد القنوات",
                            ),
                            run: () => navigate("/console/system/channels"),
                          },
                          ...(onDelete
                            ? [
                                {
                                  label: text(
                                    "删除元数据",
                                    "Delete metadata",
                                    "حذف البيانات",
                                  ),
                                  run: () => onDelete(row),
                                  disabled: !writable,
                                  danger: true,
                                },
                              ]
                            : []),
                        ]}
                      >
                        <small>
                          {text(
                            "当前投放",
                            "Current availability",
                            "التوفر الحالي",
                          )}
                          :{" "}
                          {model
                            ? model.is_available
                              ? text("可用", "Available", "متاح")
                              : text("不可用", "Unavailable", "غير متاح")
                            : unknown}
                        </small>
                        <small>
                          {text(
                            "启用渠道 / 映射实例",
                            "Enabled channels / mapped instances",
                            "قنوات مفعلة / موارد مرتبطة",
                          )}
                          :{" "}
                          <bdi>
                            {model?.channel_count ?? "—"} /{" "}
                            {catalog ? (mapped ?? 0) : "—"}
                          </bdi>
                        </small>
                        <small>
                          {text("分组", "Groups", "المجموعات")}:{" "}
                          {model
                            ? model.available_groups.join(", ") || "—"
                            : unknown}
                        </small>
                        <small>
                          {text(
                            "来源核验",
                            "Reference checked",
                            "التحقق من المرجع",
                          )}
                          : <bdi>{date ?? "—"}</bdi>
                        </small>
                        {row.enrichment?.locked && (
                          <small>
                            {text("人工锁定", "Manually locked", "مقفل يدويًا")}
                          </small>
                        )}
                      </ModelRowMenu>
                    </td>
                  </tr>
                );
              })}
              {!visible.length && (
                <tr>
                  <td colSpan={7}>
                    {catalogLoading
                      ? text("加载中…", "Loading…", "جارٍ التحميل…")
                      : catalogError
                        ? text(
                            "目录读取失败，请刷新重试",
                            "Catalog unavailable. Refresh to retry",
                            "الفهرس غير متاح؛ أعد التحديث",
                          )
                        : text(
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
      </section>
      {(prices.isError ||
        resources.isError ||
        coverage.isError ||
        schedules.isError) && (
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
                schedules.refetch(),
              ])
            }
          >
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </p>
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
    </>
  );
}
