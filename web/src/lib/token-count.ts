export function formatTokenCount(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) return "—";
  for (const [size, suffix] of [
    [1024 ** 2, "M"],
    [1024, "K"],
  ] as const) {
    if (value >= size) return `${Number((value / size).toFixed(2))}${suffix}`;
  }
  return String(value);
}

export function parseTokenCount(value: string): number {
  if (value.length > 256) return NaN;
  const match = value.trim().match(/^(\d+)(?:\.(\d+))?\s*([kKmM])?$/);
  if (!match) return NaN;
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  const denominator = 10n ** BigInt(fraction.length);
  const unit = match[3]?.toLowerCase();
  const numerator =
    BigInt(match[1] + fraction) * (unit === "m" ? 1048576n : unit ? 1024n : 1n);
  if (!unit && numerator % denominator !== 0n) return NaN;
  const tokens = unit
    ? (numerator + denominator / 2n) / denominator
    : numerator / denominator;
  if (numerator > 0n && tokens === 0n) return NaN;
  return tokens <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(tokens) : NaN;
}
