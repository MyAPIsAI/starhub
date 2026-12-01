import type { MoneyEntry, SpendableWallet } from "./api/money-wallet";

export function billingOverview(
  entries: MoneyEntry[],
  total: number,
  wallet: SpendableWallet,
  now: number,
) {
  const today = Math.floor(now / 86400000) * 86400;
  const date = new Date(today * 1000);
  const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
  const from = today - 29 * 86400;
  const horizon = Math.min(from, month, today - 7 * 86400);
  const oldest = entries.at(-1);
  if (
    !entries.length ||
    entries[0].sequence !== wallet.revision ||
    entries[0].available_after_nano !== wallet.balance_nano ||
    entries[0].reserved_after_nano !== wallet.reserved_nano ||
    entries[0].spent_after_nano !== wallet.spent_nano
  )
    throw Error("Billing overview snapshot changed");
  for (let i = 0; i < entries.length; i++) {
    if (
      entries[i].user_id !== wallet.user_id ||
      entries[i].created_at > Math.floor(now / 1000) ||
      (i > 0 &&
        (entries[i - 1].sequence !== entries[i].sequence + 1 ||
          entries[i - 1].created_at < entries[i].created_at))
    )
      throw Error("Billing overview history is inconsistent");
  }
  if (
    !(entries.length === total && oldest!.sequence === 1) &&
    oldest!.created_at >= horizon
  )
    return null;
  const funding = (row: MoneyEntry) =>
    !["opening", "reservation", "release", "consumption"].includes(row.type);
  const change = (row: MoneyEntry) =>
    BigInt(row.available_delta_nano) + BigInt(row.reserved_delta_nano);
  const monthly = entries.filter((row) => row.created_at >= month);
  const credits = monthly.filter((row) => funding(row) && change(row) > 0n);
  const debits = monthly.filter((row) => funding(row) && change(row) < 0n);
  const spent = monthly.reduce(
    (sum, row) => sum + BigInt(row.spent_delta_nano),
    0n,
  );
  const week = entries
    .filter(
      (row) => row.created_at >= today - 7 * 86400 && row.created_at < today,
    )
    .reduce((sum, row) => sum + BigInt(row.spent_delta_nano), 0n);
  const latest = entries.find((row) => funding(row) && change(row) > 0n);
  const series = Array.from({ length: 30 }, (_, index) => {
    const time = from + index * 86400;
    const row = entries.find((row) => row.created_at < time + 86400);
    return {
      date: new Date(time * 1000).toISOString().slice(0, 10),
      exact: row?.available_after_nano ?? null,
      value: row ? Number(row.available_after_nano) / 1e9 : null,
    };
  });
  return {
    month: new Date(month * 1000).toISOString().slice(0, 10),
    series,
    credits: credits.reduce((sum, row) => sum + change(row), 0n).toString(),
    creditCount: credits.length,
    debits: debits.reduce((sum, row) => sum + change(row), 0n).toString(),
    spent: spent.toString(),
    latest: latest
      ? {
          amount: change(latest).toString(),
          date: new Date(latest.created_at * 1000).toISOString().slice(0, 10),
        }
      : null,
    days:
      week > 0n ? ((BigInt(wallet.balance_nano) * 7n) / week).toString() : null,
  };
}
