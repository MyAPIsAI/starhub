import { useState } from "react";
import { formatTokenCount, parseTokenCount } from "../lib/token-count";

export function TokenCountInput({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(() => formatTokenCount(value));
  return (
    <input
      type="text"
      dir="ltr"
      value={text}
      aria-invalid={!Number.isSafeInteger(value)}
      onChange={(event) => {
        setText(event.target.value);
        onChange(parseTokenCount(event.target.value));
      }}
      onBlur={() => {
        if (Number.isSafeInteger(value)) setText(formatTokenCount(value));
      }}
    />
  );
}
