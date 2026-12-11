import { useId } from "react";
import { useTranslation } from "react-i18next";
import { parseTokenCount } from "../lib/token-count";

export function TokenCountInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const hintId = useId();
  const { i18n } = useTranslation();
  const language = i18n.language;
  const index = language.startsWith("zh")
    ? 0
    : language.startsWith("ar")
      ? 2
      : language.startsWith("ko")
        ? 3
        : 1;
  const parsed = parseTokenCount(value);
  const valid = Number.isSafeInteger(parsed) && parsed >= 0;
  const hint = valid
    ? [
        "支持整数或 K/M（1K = 1024，1M = 1048576）；小数单位四舍五入，正数结果至少为 1；未知请输入 0。",
        "Enter whole tokens or K/M (1K = 1024, 1M = 1048576). Fractional units round to whole tokens; positive results must be at least 1. Enter 0 for unknown.",
        "أدخل عددًا صحيحًا أو K/M ‏(1K = 1024، 1M = 1048576). تُقرّب الوحدات الكسرية؛ يجب ألا تقل النتيجة الموجبة عن 1. أدخل 0 للقيمة غير المعروفة.",
        "정수 또는 K/M을 입력하세요(1K = 1024, 1M = 1048576). 소수 단위는 반올림하며 양수 결과는 1 이상이어야 합니다. 알 수 없으면 0을 입력하세요.",
      ][index]
    : [
        "请输入非负安全整数或有效的 K/M 数值；正数换算后须至少为 1 个词元，未知请输入 0。",
        "Enter a nonnegative safe integer or valid K/M value. Positive values must round to at least 1 token; enter 0 for unknown.",
        "أدخل عددًا صحيحًا غير سالب ضمن النطاق الآمن أو قيمة K/M صالحة. يجب تقريب القيم الموجبة إلى رمز واحد على الأقل؛ أدخل 0 للقيمة غير المعروفة.",
        "0 이상의 안전한 정수 또는 올바른 K/M 값을 입력하세요. 양수는 반올림 후 1토큰 이상이어야 합니다. 알 수 없으면 0을 입력하세요.",
      ][index];
  return (
    <>
      <input
        type="text"
        dir="ltr"
        value={value}
        aria-invalid={!valid}
        aria-describedby={hintId}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onBlur={() => {
          if (valid) onChange(String(parsed));
        }}
      />
      <small id={hintId} role={valid ? undefined : "alert"}>
        {hint}
      </small>
    </>
  );
}
