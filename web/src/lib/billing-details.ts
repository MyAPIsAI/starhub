export interface BillingDetails {
  exemption_reason?: "empty_response" | "content_filtered" | "interrupted";
  video?: {
    matched_tier?: string;
    items?: {
      field: string;
      quantity: string;
      unit: string;
      unit_usd: string;
      usd: string;
    }[];
    facts: Record<string, string>;
    sources?: Record<string, string>;
    status: string;
    refund_reason?: string;
    capped_usd?: string;
  };
  schema: "billing_details_v1";
  available: boolean;
  error?: string;
  kind?: string;
  mode?: string;
  group?: string;
  price_version?: string;
  unit?: string;
  rates?: Record<string, string>;
  multipliers?: Record<string, string>;
  expression?: string;
  window?: string;
  timezone?: string;
  usage?: unknown;
  native?: unknown;
  plugin?: unknown;
  charged_nano: string;
  unfunded_nano: string;
  reservation_id?: string;
}
