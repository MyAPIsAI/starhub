import { useState } from "react";
import { Button } from "../components/ui/button";
import {
  videoMatrixExpression,
  type VideoPolicy,
  type VideoMatrixRow,
  type MatrixRowStatus,
} from "../lib/video-pricing";
import { useSettingsText } from "./settings-text";

interface Props {
  policy: VideoPolicy;
  busy: boolean;
  onChange: (change: Partial<VideoPolicy>) => void;
  onCompile: () => Promise<boolean>;
}

export function VideoMatrixEditor({
  policy,
  busy,
  onChange,
  onCompile,
}: Props) {
  const { text } = useSettingsText();
  const [raw, setRaw] = useState(false);
  const [fillField, setFillField] = useState("tokens");
  const [fillValue, setFillValue] = useState("");
  const [fillReview, setFillReview] = useState(false);
  const matrix = policy.matrix;
  const rawMode = raw || !matrix;
  const images =
    matrix?.rows.some((row) => row.unit_prices.input_images !== undefined) ??
    false;
  const fillValid = /^(0|[1-9][0-9]*)(\.[0-9]{1,9})?$/.test(fillValue);
  const statusText = (status: MatrixRowStatus) =>
    ({
      priced: text("已定价", "Priced", "مسعّر"),
      free: text("确认免费", "Confirmed free", "مجاني مؤكد"),
      disabled: text("不支持", "Unsupported", "غير مدعوم"),
      unpriced: text("未定价", "Unpriced", "غير مسعّر"),
    })[status];
  const changeRows = (rows: VideoMatrixRow[]) => {
    if (matrix) {
      onChange({ matrix: { ...matrix, rows }, expression: "" });
      setFillReview(false);
    }
  };
  const update = (index: number, row: VideoMatrixRow) => {
    if (matrix)
      changeRows(matrix.rows.map((value, i) => (i === index ? row : value)));
  };
  const setStatus = (index: number, status: MatrixRowStatus) => {
    const row = matrix!.rows[index];
    update(
      index,
      status === "free"
        ? {
            ...row,
            status,
            base_usd: "0",
            unit_prices: Object.fromEntries(
              Object.keys(row.unit_prices).map((key) => [key, "0"]),
            ),
          }
        : { ...row, status, base_usd: row.base_usd || "0" },
    );
  };
  const quoteExpression =
    policy.expression || (matrix ? videoMatrixExpression(matrix) : "");
  return (
    <section
      className="vp-matrix"
      aria-label={text(
        "任务计价矩阵",
        "Task pricing matrix",
        "مصفوفة تسعير المهام",
      )}
    >
      <p className="vp-note">
        {text(
          "按分辨率与输入视频选择档位。计费 Token 使用上游实测输出 Token；未定价和不支持的组合会在提交前拒绝。",
          "Selects a tier by resolution and reference video. Billing tokens are measured upstream output tokens. Unpriced and unsupported combinations are rejected before submission.",
          "تُختار الشريحة حسب الدقة والفيديو المرجعي. تُستخدم رموز الإخراج الفعلية. تُرفض التركيبات غير المسعّرة وغير المدعومة قبل الإرسال.",
        )}
      </p>
      <div className="vp-matrix-tools">
        <Button
          size="small"
          disabled={busy}
          aria-pressed={!rawMode}
          onClick={async () => {
            if (!matrix) {
              if (await onCompile()) setRaw(false);
            } else setRaw(false);
          }}
        >
          {text("可视化矩阵", "Visual matrix", "مصفوفة مرئية")}
        </Button>
        <Button
          size="small"
          disabled={busy}
          aria-pressed={rawMode}
          onClick={() => setRaw(true)}
        >
          {text("原始表达式", "Raw expression", "التعبير الأصلي")}
        </Button>
      </div>
      {rawMode ? (
        <div className="vp-form">
          <label className="vp-field">
            <span>{text("任务表达式", "Task expression", "تعبير المهمة")}</span>
            <textarea
              dir="ltr"
              spellCheck={false}
              maxLength={16384}
              value={quoteExpression}
              disabled={busy}
              onChange={(event) =>
                onChange({ matrix: undefined, expression: event.target.value })
              }
            />
          </label>
          <p className="vp-note">
            {text(
              "支持 u()、枚举条件和 tier()。导入中的零价行保持未定价，需在矩阵中确认免费；无明确覆盖范围的兜底会被拒绝。视频不支持正价输出图片分档。",
              "Supports u(), enum conditions and tier(). Imported zero rows stay unpriced until confirmed free. Ambiguous fallbacks and positive output-image charges are rejected.",
              "يدعم u() والشروط وtier(). تبقى صفوف الصفر غير مسعّرة حتى تأكيد المجانية. تُرفض البدائل المبهمة ورسوم صور الإخراج الموجبة.",
            )}
          </p>
          <Button
            disabled={busy || !quoteExpression.trim()}
            onClick={async () => {
              if (await onCompile()) setRaw(false);
            }}
          >
            {text(
              "校验并转换为矩阵",
              "Validate and convert to matrix",
              "تحقق وحوّل إلى مصفوفة",
            )}
          </Button>
        </div>
      ) : (
        matrix && (
          <>
            <label className="vp-check">
              <input
                type="checkbox"
                checked={images}
                disabled={busy}
                onChange={(event) => {
                  changeRows(
                    matrix.rows.map((row) => {
                      const unit_prices = { ...row.unit_prices };
                      if (event.target.checked) unit_prices.input_images = "0";
                      else delete unit_prices.input_images;
                      return { ...row, unit_prices };
                    }),
                  );
                  if (!event.target.checked) setFillField("tokens");
                }}
              />
              {text(
                "按参考图片数量加收费用",
                "Charge reference images separately",
                "فرض رسوم منفصلة على الصور المرجعية",
              )}
            </label>
            <div className="vp-matrix-scroll">
              <table className="vp-matrix-table">
                <thead>
                  <tr>
                    <th scope="col">
                      {text(
                        "分辨率 / 输入视频",
                        "Resolution / video input",
                        "الدقة / إدخال الفيديو",
                      )}
                    </th>
                    <th scope="col">
                      {text("Token 单价", "Token price", "سعر الرموز")}
                      <small>USD / 1M Token</small>
                    </th>
                    {images && (
                      <th scope="col">
                        {text(
                          "参考图片单价",
                          "Reference image price",
                          "سعر الصورة المرجعية",
                        )}
                        <small>USD / image</small>
                      </th>
                    )}
                    <th scope="col">
                      {text("基础费用", "Base charge", "رسم أساسي")}
                      <small>USD / task</small>
                    </th>
                    <th scope="col">{text("状态", "Status", "الحالة")}</th>
                  </tr>
                </thead>
                <tbody>
                  {matrix.rows.map((row, index) => {
                    const label = `${row.resolution} · ${row.video_input === "video" ? text("有输入视频", "With video", "مع فيديو") : text("无输入视频", "No video", "دون فيديو")}`;
                    const inactive =
                      row.status === "disabled" || row.status === "free";
                    return (
                      <tr
                        key={`${row.resolution}/${row.video_input}`}
                        data-matrix-row={`${row.resolution}/${row.video_input}`}
                      >
                        <th scope="row">
                          <bdi>{row.resolution}</bdi>
                          <span>
                            {row.video_input === "video"
                              ? text("有输入视频", "With video", "مع فيديو")
                              : text("无输入视频", "No video", "دون فيديو")}
                          </span>
                          <small className="vp-tier-name" dir="ltr">
                            {row.label}
                          </small>
                        </th>
                        <td
                          data-label={text(
                            "Token 单价 · USD/百万",
                            "Token price · USD/M",
                            "سعر الرموز · دولار/مليون",
                          )}
                        >
                          <input
                            dir="ltr"
                            inputMode="decimal"
                            aria-label={`${label} · ${text("Token 单价", "Token price", "سعر الرموز")}`}
                            value={row.unit_prices.tokens ?? ""}
                            disabled={busy || inactive}
                            onChange={(event) =>
                              update(index, {
                                ...row,
                                unit_prices: {
                                  ...row.unit_prices,
                                  tokens: event.target.value,
                                },
                              })
                            }
                          />
                        </td>
                        {images && (
                          <td
                            data-label={text(
                              "参考图 · USD/张",
                              "Reference · USD/image",
                              "مرجع · دولار/صورة",
                            )}
                          >
                            <input
                              dir="ltr"
                              inputMode="decimal"
                              aria-label={`${label} · ${text("参考图片单价", "Reference image price", "سعر الصورة المرجعية")}`}
                              value={row.unit_prices.input_images ?? "0"}
                              disabled={busy || inactive}
                              onChange={(event) =>
                                update(index, {
                                  ...row,
                                  unit_prices: {
                                    ...row.unit_prices,
                                    input_images: event.target.value,
                                  },
                                })
                              }
                            />
                          </td>
                        )}
                        <td
                          data-label={text(
                            "基础费 · USD/任务",
                            "Base · USD/task",
                            "أساسي · دولار/مهمة",
                          )}
                        >
                          <input
                            dir="ltr"
                            inputMode="decimal"
                            aria-label={`${label} · ${text("基础费用", "Base charge", "رسم أساسي")}`}
                            value={row.base_usd}
                            disabled={busy || inactive}
                            onChange={(event) =>
                              update(index, {
                                ...row,
                                base_usd: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td data-label={text("状态", "Status", "الحالة")}>
                          <select
                            aria-label={`${label} · ${text("状态", "Status", "الحالة")}`}
                            value={row.status}
                            disabled={busy}
                            onChange={(event) =>
                              setStatus(
                                index,
                                event.target.value as MatrixRowStatus,
                              )
                            }
                          >
                            {(
                              [
                                "unpriced",
                                "priced",
                                "free",
                                "disabled",
                              ] as const
                            ).map((status) => (
                              <option key={status} value={status}>
                                {statusText(status)}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <details className="vp-advanced">
              <summary>
                {text(
                  "批量填充单价",
                  "Fill a price column",
                  "تعبئة عمود أسعار",
                )}
              </summary>
              <div className="vp-matrix-fill">
                <label className="vp-field">
                  <span>{text("填充字段", "Price column", "عمود السعر")}</span>
                  <select
                    value={fillField}
                    disabled={busy}
                    onChange={(event) => {
                      setFillField(event.target.value);
                      setFillReview(false);
                    }}
                  >
                    <option value="tokens">Token · USD / 1M</option>
                    <option value="base">
                      {text(
                        "基础费用 · USD/任务",
                        "Base · USD/task",
                        "أساسي · دولار/مهمة",
                      )}
                    </option>
                    {images && (
                      <option value="input_images">
                        {text(
                          "参考图片 · USD/张",
                          "Reference · USD/image",
                          "مرجع · دولار/صورة",
                        )}
                      </option>
                    )}
                  </select>
                </label>
                <label className="vp-field">
                  <span>{text("填充价格", "Fill price", "سعر التعبئة")}</span>
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    value={fillValue}
                    disabled={busy}
                    onChange={(event) => {
                      setFillValue(event.target.value);
                      setFillReview(false);
                    }}
                  />
                </label>
                <p className="vp-note">
                  {text(
                    "仅填充已定价和未定价行；不改变状态，保留已确认免费和不支持的组合。",
                    "Fills priced and unpriced rows, keeping their status. Confirmed free and unsupported rows stay unchanged.",
                    "يملأ الصفوف المسعّرة وغير المسعّرة دون تغيير حالتها. تبقى الصفوف المجانية وغير المدعومة كما هي.",
                  )}
                </p>
                {fillReview ? (
                  <>
                    <p role="status">
                      {text("将填充", "Will fill", "ستتم تعبئة")}{" "}
                      {
                        matrix.rows.filter(
                          (row) =>
                            row.status === "priced" ||
                            row.status === "unpriced",
                        ).length
                      }{" "}
                      · <bdi>{fillValue}</bdi>
                    </p>
                    <Button
                      disabled={busy || !fillValid}
                      onClick={() =>
                        changeRows(
                          matrix.rows.map((row) =>
                            row.status === "priced" || row.status === "unpriced"
                              ? fillField === "base"
                                ? { ...row, base_usd: fillValue }
                                : {
                                    ...row,
                                    unit_prices: {
                                      ...row.unit_prices,
                                      [fillField]: fillValue,
                                    },
                                  }
                              : row,
                          ),
                        )
                      }
                    >
                      {text("应用填充", "Apply fill", "تطبيق التعبئة")}
                    </Button>
                  </>
                ) : (
                  <Button
                    disabled={busy || !fillValid}
                    onClick={() => setFillReview(true)}
                  >
                    {text(
                      "预览填充范围",
                      "Review fill scope",
                      "راجع نطاق التعبئة",
                    )}
                  </Button>
                )}
              </div>
            </details>
            <details>
              <summary>
                {text(
                  "查看生成的表达式",
                  "View generated expression",
                  "عرض التعبير الناتج",
                )}
              </summary>
              <pre className="vp-matrix-expression" dir="ltr">
                {quoteExpression}
              </pre>
            </details>
          </>
        )
      )}
    </section>
  );
}
