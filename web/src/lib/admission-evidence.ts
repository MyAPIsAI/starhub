export interface AdmissionEvidence {
  schema: 1;
  scope: "account" | "token_lifetime" | "token_period";
  required_nano: string;
  available_nano: string;
  reserved_nano: string;
  captured_at: number;
  period_id?: number;
}

export function readAdmissionEvidence(
  value: unknown,
): AdmissionEvidence | undefined {
  if (!value || typeof value !== "object") return;
  const row = value as Record<string, unknown>;
  const amount = (v: unknown): v is string =>
    typeof v === "string" && v.length <= 64 && /^(0|[1-9]\d*)$/.test(v);
  if (
    row.schema !== 1 ||
    !["account", "token_lifetime", "token_period"].includes(
      String(row.scope),
    ) ||
    !amount(row.required_nano) ||
    !amount(row.available_nano) ||
    !amount(row.reserved_nano) ||
    !Number.isSafeInteger(row.captured_at) ||
    Number(row.captured_at) <= 0 ||
    (row.period_id !== undefined &&
      (!Number.isSafeInteger(row.period_id) || Number(row.period_id) <= 0))
  )
    return;
  return {
    schema: 1,
    scope: row.scope as AdmissionEvidence["scope"],
    required_nano: row.required_nano,
    available_nano: row.available_nano,
    reserved_nano: row.reserved_nano,
    captured_at: Number(row.captured_at),
    ...(row.period_id !== undefined
      ? { period_id: Number(row.period_id) }
      : {}),
  };
}
