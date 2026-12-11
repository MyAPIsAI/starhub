import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { parseTokenCount } from "../lib/token-count";

export function TokenCountInput({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(() => String(value));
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
  const valid = Number.isSafeInteger(value) && value >= 0;
  const hint = valid
    ? [
        "支持整数或 K/M（1K = 1024，1M = 1048576）；小数单位四舍五入为整数词元。",
        "Enter whole tokens or K/M (1K = 1024, 1M = 1048576). Fractional units round to whole tokens.",
        "أدخل عددًا صحيحًا أو K/M ‏(1K = 1024، 1M = 1048576). تُقرّب الوحدات الكسرية إلى أقرب رمز صحيح.",
        "정수 또는 K/M을 입력하세요(1K = 1024, 1M = 1048576). 소수 단위는 정수 토큰으로 반올림됩니다.",
      ][index]
    : [
        "请输入非负安全整数或有效的 K/M 数值，例如 128K、1.22M。",
        "Enter a nonnegative safe integer or a valid K/M value, such as 128K or 1.22M.",
        "أدخل عددًا صحيحًا غير سالب ضمن النطاق الآمن أو قيمة K/M صالحة، مثل 128K أو 1.22M.",
        "0 이상의 안전한 정수 또는 128K, 1.22M과 같은 올바른 K/M 값을 입력하세요.",
      ][index];
  return (
    <>
      <input
        type="text"
        dir="ltr"
        value={text}
        aria-invalid={!valid}
        aria-describedby={hintId}
        onChange={(event) => {
          setText(event.target.value);
          onChange(parseTokenCount(event.target.value));
        }}
        onBlur={() => {
          if (valid) setText(String(value));
        }}
      />
      <small id={hintId} role={valid ? undefined : "alert"}>
        {hint}
      </small>
    </>
  );
}
