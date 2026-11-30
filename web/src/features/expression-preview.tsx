import { useEffect, useRef, useState } from "react";
import { apiPost } from "../lib/api/http";
import {
  useSessionQueryIdentity,
  useSystemAccess,
  sessionQueryIdentity,
} from "../lib/system-access";
import { useSettingsText } from "./settings-text";
import { Button } from "../components/ui/button";

export function ExpressionPreview({
  expression,
  onValidated,
}: {
  expression: string;
  onValidated: (expression: string) => void;
}) {
  const { text } = useSettingsText();
  const identity = JSON.stringify(useSessionQueryIdentity());
  const [mode, setMode] = useState("text"),
    [prompt, setPrompt] = useState("1000"),
    [output, setOutput] = useState("500"),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState(""),
    [error, setError] = useState("");
  const signature = JSON.stringify([
    expression,
    mode,
    prompt,
    output,
    identity,
  ]);
  const current = useRef(signature);
  current.current = signature;
  useEffect(() => {
    setResult("");
    setError("");
    onValidated("");
  }, [signature]);
  const check = async () => {
    const attempt = signature;
    setBusy(true);
    setError("");
    try {
      const response = await apiPost<{
        valid: boolean;
        expression: string;
        base_usd: string;
      }>("/api/option/pricing/expression/preview", {
        expression,
        mode,
        variables: {
          prompt_tokens: Number(prompt),
          completion_tokens: Number(output),
          ...(mode === "image"
            ? { count: 1, size: 1024, quality: 1 }
            : mode === "video"
              ? { seconds: 4, n: 1, task_status: 1 }
              : {}),
        },
      });
      if (
        current.current !== attempt ||
        identity !==
          JSON.stringify(sessionQueryIdentity(useSystemAccess.getState()))
      )
        return;
      if (
        !response.valid ||
        response.expression !== expression ||
        typeof response.base_usd !== "string"
      )
        throw Error("Unconfirmed pricing preview");
      setResult(response.base_usd);
      onValidated(expression);
    } catch (caught) {
      if (current.current === attempt) {
        setError(caught instanceof Error ? caught.message : String(caught));
        onValidated("");
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stp-expression-preview">
      <p>
        {text(
          "样例试算仅计算基础美元金额；分组与分时倍率在请求计费时应用。时间规则请使用分时定价。",
          "Samples compute base USD only. Group and time multipliers apply during request billing. Configure schedules in time pricing.",
          "تحسب العينات المبلغ الأساسي بالدولار فقط. تطبق معاملات المجموعة والوقت عند الفوترة.",
        )}
      </p>
      <label>
        {text("试算计费路径", "Sample billing path", "مسار فوترة العينة")}
        <select value={mode} onChange={(event) => setMode(event.target.value)}>
          <option value="text">{text("词元", "Tokens", "الرموز")}</option>
          <option value="image">
            {text(
              "图片（1张，1024像素，标准质量）",
              "Image (1, 1024px, standard)",
              "صورة (1، 1024 بكسل)",
            )}
          </option>
          <option value="video">
            {text(
              "视频（4秒，1路，成功）",
              "Video (4s, 1, success)",
              "فيديو (4 ثوان، نجاح)",
            )}
          </option>
        </select>
      </label>
      <label>
        prompt_tokens
        <input
          inputMode="numeric"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </label>
      <label>
        completion_tokens
        <input
          inputMode="numeric"
          value={output}
          onChange={(event) => setOutput(event.target.value)}
        />
      </label>
      <Button
        disabled={
          busy ||
          !expression.trim() ||
          ![prompt, output].every(
            (value) =>
              /^\d+$/.test(value) && Number.isSafeInteger(Number(value)),
          )
        }
        onClick={() => void check()}
      >
        {text("校验并试算", "Validate and calculate", "التحقق والحساب")}
      </Button>
      {result !== "" && (
        <p role="status">
          {text("样例基础费用", "Sample base charge", "رسوم العينة الأساسية")}:
          ${result}
        </p>
      )}
      {error && (
        <p role="alert">
          {text(
            "表达式校验失败",
            "Expression validation failed",
            "فشل التحقق من التعبير",
          )}
          : {error}
        </p>
      )}
    </div>
  );
}
