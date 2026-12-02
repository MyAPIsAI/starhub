export const accountActivityTabs = [
  "keys",
  "logs",
  "ledger",
  "orders",
  "sessions",
] as const;
export type AccountActivityTab = (typeof accountActivityTabs)[number];
export interface AccountActivityItem {
  user_id: number;
  id?: number;
  name?: string;
  group?: string;
  status?: number | string;
  expired_time?: number;
  amount_nano?: string;
  spent_nano?: string;
  balance_nano?: string;
  model?: string;
  requested_model?: string;
  request_id?: string;
  sequence?: number;
  type?: string;
  reason?: string;
  order_number?: string;
  funding_source?: string;
  created_at?: number;
  last_active?: number;
  expires_at?: number;
  device?: string;
  ip?: string;
  is_current?: boolean;
  session_id?: string;
  token_name?: string;
  error_code?: string;
  prompt_tokens?: string;
  completion_tokens?: string;
  duration_ms?: number;
  http_status?: number;
  request_group?: string;
  protocol?: string;
  operation_id?: string;
}
export interface AccountActivity {
  user_id: number;
  tab: AccountActivityTab;
  page: number;
  page_size: number;
  total: number;
  items: AccountActivityItem[];
  concurrency_limit: number;
  concurrency_scope: "platform_per_account";
  concurrency_editable: false;
}
export function readAccountActivity(
  data: AccountActivity,
  owner: number,
  tab: AccountActivityTab,
  page: number,
) {
  const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
  if (
    !data ||
    data.user_id !== owner ||
    data.tab !== tab ||
    data.page !== page ||
    data.page_size !== 20 ||
    !count(data.total) ||
    !count(data.concurrency_limit) ||
    data.concurrency_scope !== "platform_per_account" ||
    data.concurrency_editable !== false ||
    !Array.isArray(data.items) ||
    data.items.length > 20 ||
    data.items.length > data.total ||
    data.items.some(
      (row) =>
        !row ||
        (row.session_id !== undefined &&
          (typeof row.session_id !== "string" ||
            !/^[a-f0-9]{64}$/.test(row.session_id))) ||
        (
          [
            "token_name",
            "error_code",
            "request_group",
            "protocol",
            "operation_id",
          ] as const
        ).some(
          (key) => row[key] !== undefined && typeof row[key] !== "string",
        ) ||
        (["prompt_tokens", "completion_tokens"] as const).some(
          (key) =>
            row[key] !== undefined &&
            (typeof row[key] !== "string" || !/^\d{1,64}$/.test(row[key]!)),
        ) ||
        (["duration_ms", "http_status"] as const).some(
          (key) => row[key] !== undefined && !count(row[key]),
        ) ||
        row.user_id !== owner ||
        (tab !== "sessions" && (!count(row.id) || row.id === 0)) ||
        (tab === "keys" &&
          (typeof row.name !== "string" ||
            typeof row.group !== "string" ||
            !count(row.status) ||
            !Number.isSafeInteger(row.expired_time))) ||
        (tab === "logs" &&
          (typeof row.model !== "string" ||
            typeof row.request_id !== "string" ||
            !count(row.status))) ||
        (tab === "orders" &&
          (typeof row.order_number !== "string" ||
            typeof row.status !== "string" ||
            typeof row.funding_source !== "string")) ||
        (tab === "ledger" &&
          (typeof row.type !== "string" || !count(row.sequence))) ||
        (tab === "sessions" &&
          (typeof row.device !== "string" ||
            typeof row.ip !== "string" ||
            typeof row.is_current !== "boolean" ||
            !count(row.last_active) ||
            !count(row.expires_at))) ||
        (tab !== "keys" && !count(row.created_at)) ||
        (tab !== "sessions" &&
          (typeof row.amount_nano !== "string" ||
            !/^-?\d{1,64}$/.test(row.amount_nano))) ||
        (tab === "ledger" &&
          [row.balance_nano, row.spent_nano].some(
            (v) => typeof v !== "string" || !/^-?\d{1,64}$/.test(v),
          )),
    )
  )
    throw Error("Account activity scope or values were not confirmed");
  return data;
}
