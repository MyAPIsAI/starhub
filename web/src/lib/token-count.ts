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
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*([kKmM])?$/);
  if (!match) return NaN;
  const scaled =
    Number(match[1]) *
    (match[2]?.toLowerCase() === "m" ? 1024 ** 2 : match[2] ? 1024 : 1);
  const tokens = match[2] ? Math.round(scaled) : scaled;
  return Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : NaN;
}
