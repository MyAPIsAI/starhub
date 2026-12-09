export interface ModelPriceChange {
  id: number;
  version: number;
  key: string;
  before: string;
  after: string;
  createdAt: number;
}

const keys = new Set([
  "model_ratio",
  "completion_ratio",
  "model_price",
  "model_price_expr",
  "model_billing_policies",
]);

export function modelPriceChanges(
  value: unknown,
  model: string,
): ModelPriceChange[] {
  if (!Array.isArray(value) || value.length > 100)
    throw Error("Invalid price history");
  const rows: ModelPriceChange[] = [];
  for (const row of value) {
    if (!row || typeof row.key !== "string")
      throw Error("Invalid price history entry");
    if (!keys.has(row.key)) continue;
    if (
      ![row.id, row.version, row.created_at].every(
        (v) => Number.isSafeInteger(v) && v >= 0,
      )
    )
      throw Error("Invalid price history version");
    if (row.created_at > 8_640_000_000_000)
      throw Error("Invalid history timestamp");
    const read = (raw: unknown) => {
      if (typeof raw !== "string") throw Error("Invalid price history map");
      const parsed: unknown = raw === "" ? {} : JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw Error("Invalid price history map");
      if (!Object.prototype.hasOwnProperty.call(parsed, model)) return "—";
      const price = (parsed as Record<string, unknown>)[model];
      if (row.key === "model_billing_policies") {
        if (
          !price ||
          typeof price !== "object" ||
          !("schema" in price) ||
          price.schema !== 1
        )
          throw Error("Invalid video pricing history");
        return JSON.stringify(price);
      }
      if (
        typeof price !== "string" &&
        (typeof price !== "number" || !Number.isFinite(price))
      )
        throw Error("Invalid historical price");
      return String(price);
    };
    const before = read(row.old_value),
      after = read(row.new_value);
    if (before !== after)
      rows.push({
        id: row.id,
        version: row.version,
        key: row.key,
        before,
        after,
        createdAt: row.created_at,
      });
  }
  return rows;
}
