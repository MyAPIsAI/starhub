import { Link } from "react-router-dom";
import { useServerPricing } from "../lib/api/pricing-options";
import { ownPrice, serverPricingMode } from "../lib/server-pricing";
import { useSettingsText } from "./settings-text";
import { useServerTokenTimePricing } from "../lib/api/time-token-pricing";
import {
  tokenPriceValue,
  type TokenPriceKey,
} from "../lib/server-time-token-pricing";

export function ModelPriceSummary({
  model,
  showEditLink = true,
}: {
  model: string;
  showEditLink?: boolean;
}) {
  const { text } = useSettingsText();
  const query = useServerPricing(true);
  const tariffs = useServerTokenTimePricing(true);
  const schedule = tariffs.isError ? undefined : tariffs.data?.rules[model];
  const data = query.isError ? undefined : query.data;
  const input = data && ownPrice(data.input, model);
  const completion = data && ownPrice(data.completion, model);
  const mode = data && serverPricingMode(data, model);
  const video = data?.videoPolicies?.[model];
  if (video)
    return (
      <section>
        <h3>
          {text("平台计费基准价", "Platform base price", "سعر المنصة الأساسي")}
        </h3>
        <p>
          {video.mode === "per_request"
            ? `${video.per_request_usd} USD / ${text("任务", "task", "مهمة")}`
            : video.mode === "expression"
              ? text(
                  "按规格表达式计价",
                  "Expression pricing by specification",
                  "تسعير التعبير حسب المواصفات",
                )
              : `${video.input_per_m === undefined ? text("输入不计费", "Input not billed", "الإدخال غير مفوتر") : `${video.input_per_m} USD/M input`} · ${video.output_per_m === undefined ? text("输出不计费", "Output not billed", "الإخراج غير مفوتر") : `${video.output_per_m} USD/M output`}`}
        </p>
        {video.expression && <code>{video.expression}</code>}
        <p>v{video.revision}</p>
        {showEditLink && (
          <Link
            to={`/console/model-pricing?model=${encodeURIComponent(model)}`}
          >
            {text("编辑视频定价", "Edit video pricing", "تحرير تسعير الفيديو")}
          </Link>
        )}
      </section>
    );
  if (["myapis-auto", "veyra-auto"].includes(model))
    return (
      <p className="sm-panel-note">
        {text(
          "自动路由按实际执行的模型计费，没有独立基准价。",
          "Auto routing is billed using the executed model and has no independent base price.",
          "تُحسب رسوم التوجيه التلقائي حسب النموذج المنفذ ولا يوجد سعر أساسي مستقل.",
        )}
      </p>
    );
  return (
    <section>
      <h3>
        {text("平台计费基准价", "Platform base price", "السعر الأساسي للمنصة")}
      </h3>
      {data ? (
        <dl className="sm-references">
          {mode === "expression" ? (
            <div>
              <dt>{text("计费方式", "Billing mode", "طريقة الفوترة")}</dt>
              <dd>{text("表达式计价", "Expression", "تعبير")}</dd>
            </div>
          ) : mode === "per_request" ? (
            <div>
              <dt>
                {text("按次 USD/请求", "Per request USD", "دولار لكل طلب")}
              </dt>
              <dd>${ownPrice(data.perRequest, model)}</dd>
            </div>
          ) : (
            <>
              <div>
                <dt>
                  {text(
                    "输入 USD/百万词元",
                    "Input USD/M tokens",
                    "الإدخال دولار/مليون رمز",
                  )}
                </dt>
                <dd>{input === undefined ? "—" : `$${input}`}</dd>
              </div>
              <div>
                <dt>
                  {text(
                    "输出 USD/百万词元",
                    "Output USD/M tokens",
                    "الإخراج دولار/مليون رمز",
                  )}
                </dt>
                <dd>
                  {input === undefined || completion === undefined
                    ? "—"
                    : `$${Number((input * completion).toPrecision(12))}`}
                </dd>
              </div>
            </>
          )}
        </dl>
      ) : (
        <p role={query.isError ? "alert" : "status"}>
          {text(
            "正在读取计费价格，或暂时无法确认。",
            "Billing prices are loading or unavailable.",
            "أسعار الفوترة قيد التحميل أو غير متاحة.",
          )}
        </p>
      )}
      {tariffs.isError && (
        <p role="alert">
          {text(
            "独立时段单价暂时无法确认，请刷新核对；常规基准价不能代表最终匹配费率。",
            "Independent window prices are unavailable. Refresh to verify them; base prices alone do not identify the final matched tariff.",
            "تعذر تأكيد أسعار الفترات المستقلة. حدّث للتحقق؛ السعر الأساسي وحده لا يحدد السعر النهائي.",
          )}
        </p>
      )}
      {mode !== "expression" &&
        mode !== "per_request" &&
        schedule &&
        schedule.windows.length > 0 && (
          <div>
            <h4>
              {text(
                "独立时段单价（覆盖常规词元基准）",
                "Independent window prices (override token base rates)",
                "أسعار الفترات المستقلة (تحل محل أسعار الرموز الأساسية)",
              )}
            </h4>
            {schedule.windows.map((window) => (
              <section key={window.id}>
                <p>
                  <bdi>
                    {window.label} · {schedule.timezone} ·{" "}
                    {window.days.join(",")} · {window.start}–{window.end}
                  </bdi>
                </p>
                <dl className="sm-references">
                  {(
                    [
                      ["input_per_m", text("输入", "Input", "إدخال")],
                      ["output_per_m", text("输出", "Output", "إخراج")],
                      [
                        "cache_read_per_m",
                        text("缓存读取", "Cache read", "قراءة الذاكرة"),
                      ],
                      [
                        "cache_write_per_m",
                        text(
                          "缓存写入·期限未知",
                          "Cache write · unknown TTL",
                          "كتابة بمدة غير معروفة",
                        ),
                      ],
                      [
                        "cache_write_5m_per_m",
                        text(
                          "缓存写入·5分钟",
                          "Cache write · 5m",
                          "كتابة 5 دقائق",
                        ),
                      ],
                      [
                        "cache_write_1h_per_m",
                        text(
                          "缓存写入·1小时",
                          "Cache write · 1h",
                          "كتابة ساعة",
                        ),
                      ],
                      [
                        "audio_input_per_m",
                        text("音频输入", "Audio input", "إدخال صوتي"),
                      ],
                      [
                        "audio_output_per_m",
                        text("音频输出", "Audio output", "إخراج صوتي"),
                      ],
                    ] as [TokenPriceKey, string][]
                  ).map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>
                        <bdi>${tokenPriceValue(window.prices, key)}/1M</bdi>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            <small>
              {text(
                "星期按0=周日、6=周六记录；仅在相应时区与时段匹配时使用以上单价。",
                "Weekdays use 0=Sunday through 6=Saturday; prices apply only within the stated timezone and windows.",
                "الأيام من 0 للأحد إلى 6 للسبت؛ تطبق الأسعار ضمن المنطقة الزمنية والفترات المحددة فقط.",
              )}
            </small>
          </div>
        )}
      <p>
        {text(
          "最终费用按密钥分组及请求时匹配的费率结算。",
          "Final charges use the key's group and rates matched at request time.",
          "تُحسب الرسوم النهائية حسب مجموعة المفتاح والأسعار المطابقة وقت الطلب.",
        )}
      </p>
      {showEditLink && (
        <Link to="/admin?tab=pricing">
          {text("编辑平台定价", "Edit platform pricing", "تحرير أسعار المنصة")}
        </Link>
      )}
    </section>
  );
}
