import { exactNano } from "./money";

export interface BillingOverview {
  schema: "billing_overview_v1";
  user_id: number;
  amount_unit: "usd_nano";
  revision: number;
  as_of: number;
  month: string;
  series: { date: string; exact: string | null }[];
  credits: string;
  creditCount: number;
  debits: string;
  spent: string;
  latest: { amount: string; date: string } | null;
  days: string | null;
}

export function validateBillingOverview(value: BillingOverview, owner: number) {
  if (
    value?.schema !== "billing_overview_v1" ||
    value.user_id !== owner ||
    value.amount_unit !== "usd_nano" ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1 ||
    !Number.isSafeInteger(value.as_of) ||
    value.as_of <= 0 ||
    !Number.isSafeInteger(value.creditCount) ||
    value.creditCount < 0 ||
    !Array.isArray(value.series) ||
    value.series.length !== 30
  )
    throw Error("Billing overview was not confirmed");
  const today = Math.floor(value.as_of / 86400) * 86400000;
  const month = new Date(today).toISOString().slice(0, 7) + "-01";
  if (
    value.month !== month ||
    BigInt(exactNano(value.credits)) < 0n ||
    BigInt(exactNano(value.debits)) > 0n ||
    BigInt(exactNano(value.spent)) < 0n ||
    (value.days !== null &&
      (typeof value.days !== "string" || !/^(0|[1-9]\d*)$/.test(value.days)))
  )
    throw Error("Billing overview amounts or dates were not confirmed");
  if (
    value.latest !== null &&
    (!value.latest ||
      BigInt(exactNano(value.latest.amount)) <= 0n ||
      typeof value.latest.date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.latest.date) ||
      !Number.isFinite(Date.parse(value.latest.date + "T00:00:00Z")) ||
      new Date(value.latest.date + "T00:00:00Z").toISOString().slice(0, 10) !==
        value.latest.date ||
      value.latest.date > new Date(today).toISOString().slice(0, 10))
  )
    throw Error("Latest funding was not confirmed");
  const series = value.series.map((point, index) => {
    const date = new Date(today - (29 - index) * 86400000)
      .toISOString()
      .slice(0, 10);
    if (
      !point ||
      point.date !== date ||
      (point.exact !== null && BigInt(exactNano(point.exact)) < 0n)
    )
      throw Error("Billing balance history was not confirmed");
    // Floating-point values are only used for chart geometry; tooltips retain exact strings.
    const amount = point.exact === null ? null : Number(point.exact) / 1e9;
    if (amount !== null && !Number.isFinite(amount))
      throw Error("Billing chart amount is not finite");
    return { ...point, value: amount };
  });
  if (series.at(-1)!.exact === null)
    throw Error("Current billing balance was not confirmed");
  return { ...value, series };
}
