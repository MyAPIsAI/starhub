import { formatMoney } from "../lib/money";
import type { BillingDetails } from "../lib/billing-details";
import type { TokenBillingFact } from "../lib/api/usage";

type Text = (zh: string, en: string, ar: string) => string;
export function FrozenBillingDetails({
  details,
  facts,
  text,
}: {
  details: BillingDetails;
  facts?: TokenBillingFact[];
  text: Text;
}) {
  const names: Record<string, string> = {
    input: text("输入", "Input", "الإدخال"),
    output: text("输出", "Output", "الإخراج"),
    read: text("缓存读取", "Cache read", "قراءة التخزين"),
    write: text("缓存写入", "Cache write", "كتابة التخزين"),
    "5m": text("5分钟缓存写入", "5m cache write", "كتابة 5 دقائق"),
    "1h": text("1小时缓存写入", "1h cache write", "كتابة ساعة"),
    audio_in: text("音频输入", "Audio input", "إدخال الصوت"),
    audio_out: text("音频输出", "Audio output", "إخراج الصوت"),
    per_call: text("每次或单位", "Per call or unit", "لكل طلب أو وحدة"),
    group: text("分组", "Group", "المجموعة"),
    account: text("账号与分组", "Account and group", "الحساب والمجموعة"),
    time: text("时段", "Time", "الوقت"),
    other: text("其他计费因子", "Other billing factors", "عوامل فوترة أخرى"),
    effective: text("合计倍率", "Combined multiplier", "المعامل الإجمالي"),
  };
  const modes: Record<string, string> = {
    tokens: text("词元", "Tokens", "رموز"),
    per_call: text("按次", "Per call", "لكل طلب"),
    expression: text("表达式", "Expression", "صيغة"),
    native_units: text("媒体单位", "Media units", "وحدات وسائط"),
    plugin: text("任务用量", "Task usage", "استخدام المهمة"),
  };
  return (
    <>
      {details.error === "pricing_expression_failed" && (
        <div>
          <dt>{text("计费异常", "Billing error", "خطأ في الفوترة")}</dt>
          <dd role="alert">
            {text(
              "调用时的表达式未能计算有效费用。本次未扣费，预扣已退还；下方保留原费率和用量依据。",
              "The expression captured for this call could not produce a valid price. No charge was collected and the reservation was refunded. The original prices and usage remain below.",
              "تعذر على الصيغة المثبتة لهذا الطلب حساب رسوم صالحة. لم تُحصّل رسوم وأُعيد المبلغ المحجوز. تُحفظ الأسعار والاستخدام الأصليان أدناه.",
            )}
          </dd>
        </div>
      )}
      <div>
        <dt>
          {text(
            "冻结计价依据",
            "Frozen billing evidence",
            "أساس الفوترة المثبت",
          )}
        </dt>
        <dd>
          {details.available ? (
            <>
              {modes[details.mode ?? ""] ?? details.mode} · {details.unit} · v
              {details.price_version}
            </>
          ) : (
            text(
              "历史计价证据未记录或无法验证",
              "Historical price evidence is missing or unverifiable",
              "دليل السعر التاريخي مفقود أو غير قابل للتحقق",
            )
          )}
        </dd>
      </div>
      {details.available && (
        <>
          <div>
            <dt>
              {text(
                "调用时服务分组",
                "Service group at admission",
                "مجموعة الخدمة وقت القبول",
              )}
            </dt>
            <dd>
              <code>{details.group || "—"}</code>
            </dd>
          </div>
          {details.rates && (
            <div>
              <dt>
                {text(
                  "冻结基准单价",
                  "Frozen base rates",
                  "الأسعار الأساسية المثبتة",
                )}
              </dt>
              <dd>
                {Object.entries(details.rates)
                  .filter(([, rate]) => rate !== "")
                  .map(([key, rate]) => (
                    <p key={key}>
                      {names[key] ?? key}:{" "}
                      <bdi>
                        ${rate} · {details.unit}
                      </bdi>
                    </p>
                  ))}
              </dd>
            </div>
          )}
          {facts && (
            <div>
              <dt>{text("分类词元", "Token classes", "فئات الرموز")}</dt>
              <dd>
                {facts.map((fact) => (
                  <p key={fact.kind}>
                    {names[fact.kind] ?? fact.kind}:{" "}
                    <bdi>{fact.tokens.toLocaleString()}</bdi>
                  </p>
                ))}
              </dd>
            </div>
          )}
          {details.multipliers && (
            <div>
              <dt>
                {text(
                  "冻结计费倍率",
                  "Frozen billing multipliers",
                  "معاملات الفوترة المثبتة",
                )}
              </dt>
              <dd>
                {Object.entries(details.multipliers).map(([key, value]) => (
                  <p key={key}>
                    {names[key] ?? key}: <bdi>× {value}</bdi>
                  </p>
                ))}
              </dd>
            </div>
          )}
          {details.window && (
            <div>
              <dt>{text("调用时段", "Billing window", "فترة الفوترة")}</dt>
              <dd>
                {details.window} · {details.timezone}
              </dd>
            </div>
          )}
          {details.expression && (
            <div>
              <dt>
                {text("冻结表达式", "Frozen expression", "الصيغة المثبتة")}
              </dt>
              <dd>
                <code style={{ overflowWrap: "anywhere" }}>
                  {details.expression}
                </code>
              </dd>
            </div>
          )}
          {(details.native || details.plugin) && (
            <div>
              <dt>
                {text(
                  "媒体或任务计量依据",
                  "Media or task metering",
                  "قياس الوسائط أو المهمة",
                )}
              </dt>
              <dd>
                <pre
                  style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                >
                  {JSON.stringify(details.native ?? details.plugin, null, 2)}
                </pre>
              </dd>
            </div>
          )}
          {details.video && (
            <div>
              <dt>
                {text(
                  "视频计费事实",
                  "Video billing facts",
                  "حقائق فوترة الفيديو",
                )}
              </dt>
              <dd>
                <p>
                  {text("生成状态", "Generation status", "حالة التوليد")}:{" "}
                  {details.video.status}
                </p>
                {details.video.matched_tier && (
                  <p>
                    {text("命中档位", "Matched tier", "الشريحة المطابقة")}:{" "}
                    <bdi>{details.video.matched_tier}</bdi>
                  </p>
                )}
                {details.video.items?.map((item) => (
                  <p key={item.field}>
                    <code>{item.field}</code>:{" "}
                    <bdi>
                      {item.quantity} × {item.unit_usd} USD/{item.unit} ={" "}
                      {item.usd} USD
                    </bdi>
                  </p>
                ))}
                {Object.entries(details.video.facts).map(([name, value]) => (
                  <p key={name}>
                    <code>{name}</code>: <bdi>{value}</bdi> ·{" "}
                    {details.video?.sources?.[name]}
                  </p>
                ))}
                {details.video.refund_reason && (
                  <p>
                    {text("退款原因", "Refund reason", "سبب الاسترداد")}:{" "}
                    {details.video.refund_reason}
                  </p>
                )}
                {details.video.capped_usd && (
                  <p>
                    {text(
                      "封顶差额（USD）",
                      "Amount above cap (USD)",
                      "المبلغ فوق الحد (دولار)",
                    )}
                    : <bdi>{details.video.capped_usd}</bdi>
                  </p>
                )}
              </dd>
            </div>
          )}
        </>
      )}
      {details.unfunded_nano !== "0" && (
        <div>
          <dt>{text("未收金额", "Uncollected amount", "المبلغ غير المحصل")}</dt>
          <dd>{formatMoney(details.unfunded_nano, "detail")}</dd>
        </div>
      )}
      {details.reservation_id && (
        <div>
          <dt>{text("预扣编号", "Reservation ID", "معرف الحجز")}</dt>
          <dd style={{ overflowWrap: "anywhere" }}>
            <code>{details.reservation_id}</code>
          </dd>
        </div>
      )}
    </>
  );
}
