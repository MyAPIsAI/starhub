type Fraction = { n: bigint; d: bigint };
function decimal(value: string): Fraction {
  value = value
    .trim()
    .replace(/^\+/, "")
    .replace(/^\./, "0.")
    .replace(/\.(?=e|$)/i, ".0");
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if (!match || value.length > 80) throw Error("Invalid estimate decimal");
  const exponent = Number(match[3] ?? 0) - (match[2]?.length ?? 0);
  if (Math.abs(exponent) > 40) throw Error("Invalid estimate exponent");
  const n = BigInt(match[1] + (match[2] ?? ""));
  return exponent >= 0
    ? { n: n * 10n ** BigInt(exponent), d: 1n }
    : { n, d: 10n ** BigInt(-exponent) };
}
const times = (a: Fraction, b: Fraction): Fraction => ({
  n: a.n * b.n,
  d: a.d * b.d,
});

/** Estimates base usage only; admission, time rules and settlement are separate. */
export function estimateModelBaseNano(
  inputPrice: string,
  completionRatio: string,
  multiplier: string,
  input: number,
  output: number,
): string {
  if (
    ![input, output].every(
      (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1e9,
    )
  )
    throw Error("Invalid estimated usage");
  const ratio = decimal(completionRatio);
  const weighted = {
    n: BigInt(input) * ratio.d + BigInt(output) * ratio.n,
    d: ratio.d * 1_000_000n,
  };
  const total = times(
    times(decimal(inputPrice), decimal(multiplier)),
    weighted,
  );
  return ((total.n * 1_000_000_000n + total.d - 1n) / total.d).toString();
}

export function estimateRequestBaseNano(
  price: string,
  multiplier: string,
): string {
  const total = times(decimal(price), decimal(multiplier));
  return ((total.n * 1_000_000_000n + total.d - 1n) / total.d).toString();
}
