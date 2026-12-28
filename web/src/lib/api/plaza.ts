// Plaza API hooks — calls the Go backend /api/plaza/* endpoints.
//
// The backend returns plazaRow objects with snake_case JSON keys and
// a nested pricing object. The adapter (plazaToDirectoryModel)
// converts these to the frontend DirectoryModel shape used by the
// catalog pages.

import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./http";
import { formatTokenCount } from "../token-count";
import { useSessionQueryIdentity } from "../system-access";
import type { DirectoryModel } from "../../config/model-directory";
import type { LocalizedText } from "../localized-text";
import type { VideoPolicy } from "../video-pricing";
import type { TierId } from "../../config/placeholders";
import type { ServiceLevel } from "../service-level";
import { timeQuoteRefreshDelay, type TimeQuote } from "../time-quote";

// --- Backend response types (mirror controller/plaza_pricing.go) ---

export interface PlazaPricing {
  video_policy?: VideoPolicy;
  mode: string;
  input_per_m: number | null;
  output_per_m: number | null;
  cache_read_per_m: number | null;
  cache_write_per_m: number | null;
  cache_write_5m_per_m?: number | null;
  cache_write_1h_per_m?: number | null;
  audio_input_per_m?: number | null;
  audio_output_per_m?: number | null;
  per_request: number | null;
  expression: string | null;
  official_input_per_m: number | null;
  official_output_per_m: number | null;
  official_cache_read_per_m: number | null;
  official_cache_write_per_m: number | null;
  official_per_request: number | null;
  group_ratio: number;
  explicit: boolean;
  currency: string;
  time_pricing?: TimeQuote;
}

export interface PlazaRow {
  channel_vendors?: { id: string; name: string }[];
  model_type?: string;
  input_modalities?: string[];
  output_modalities?: string[];
  id: string;
  name: string;
  vendor: string;
  vendor_display: string;
  description: string;
  descriptions?: LocalizedText;
  tags: string[];
  context_length: number;
  max_output: number;
  protocols: string[];
  supports_chat_completions?: boolean;
  pricing: PlazaPricing;
  available_groups: string[];
  is_available: boolean;
  unavailable_reason: string | null;
  score: number | null;
  calls_7d: number | null;
  channel_count: number;
  created_at: number;
  sort_weight: number;
}

export interface PlazaListResponse {
  browse_controls_v1?: boolean;
  total: number;
  has_available_models?: boolean;
  page: number;
  page_size: number;
  group: string;
  group_sla?: ServiceLevel | null;
  items: PlazaRow[];
}

export interface PlazaVendorFacet {
  value: string;
  label: string;
  count: number;
}

export interface PlazaPriceBucket {
  bucket: string;
  from: number;
  to: number;
  count: number;
}

export interface PlazaFiltersResponse {
  browse_controls_v1?: boolean;
  groups?: { id: string; name: string }[];
  call_types?: PlazaVendorFacet[];
  input_modalities?: PlazaVendorFacet[];
  output_modalities?: PlazaVendorFacet[];
  vendors: PlazaVendorFacet[];
  tags: PlazaVendorFacet[];
  price_histogram: PlazaPriceBucket[];
  total: number;
  group: string;
}

export interface PlazaDetailResponse {
  model: PlazaRow;
  group: string;
  group_sla?: ServiceLevel | null;
  related: {
    same_vendor: PlazaRow[];
    same_price: PlazaRow[];
  };
  max_output: number;
  meta: {
    score: number | null;
    sort_weight: number;
    created_at: number;
    per_request: number | null;
    expression: string | null;
  } | null;
}

// --- Query params ---

export interface PlazaQuery {
  group?: string;
  ids?: string;
  call_types?: string;
  input_modalities?: string;
  output_modalities?: string;
  q?: string;
  vendors?: string;
  tags?: string;
  context_min?: number;
  price_max?: number;
  modes?: string;
  available_only?: number;
  chat_completions_only?: number;
  discounted_only?: number;
  sort?: string;
  page?: number;
  page_size?: number;
}

function buildQueryString(query: PlazaQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }
  const s = params.toString();
  return s ? `?${s}` : "";
}

// --- Hooks ---

export function usePlazaModels(
  query: PlazaQuery = {},
  enabled = true,
  fresh = false,
) {
  const identity = usePlazaIdentity();
  return useQuery<PlazaListResponse>({
    queryKey: ["plaza-models", identity, query],
    enabled,
    ...(fresh ? { staleTime: 0, refetchOnMount: "always" as const } : {}),
    refetchInterval: (state) =>
      timeQuoteRefreshDelay(
        state.state.data?.items.map((row) => row.pricing.time_pricing) ?? [],
      ),
    queryFn: async ({ signal }) => {
      const data = await apiGet<PlazaListResponse>(
        `/api/plaza/models${buildQueryString(query)}`,
        signal,
      );
      if (query.group && data.group !== query.group)
        throw Error("Browsing group was not confirmed");
      if (
        (query.ids !== undefined ||
          query.call_types ||
          query.input_modalities ||
          query.output_modalities) &&
        data.browse_controls_v1 !== true
      )
        throw Error("Catalog browse filters unsupported");
      return data;
    },
  });
}

export function usePlazaModel(id: string | undefined, group?: string) {
  const identity = usePlazaIdentity();
  return useQuery<PlazaDetailResponse>({
    queryKey: ["plaza-model", identity, id, ...(group ? [{ group }] : [])],
    enabled: Boolean(id),
    refetchInterval: (state) =>
      timeQuoteRefreshDelay([state.state.data?.model.pricing.time_pricing]),
    queryFn: async ({ signal }) => {
      const data = await apiGet<PlazaDetailResponse>(
        `/api/plaza/models/${encodeURIComponent(id!)}${group ? `?group=${encodeURIComponent(group)}` : ""}`,
        signal,
      );
      if (group && data.group !== group)
        throw Error("Browsing group was not confirmed");
      return data;
    },
  });
}

export function usePlazaFilters(group?: string) {
  const identity = usePlazaIdentity();
  return useQuery({
    queryKey: ["plaza-filters", identity, ...(group ? [group] : [])],
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const data = await apiGet<PlazaFiltersResponse>(
        `/api/plaza/filters${group ? `?group=${encodeURIComponent(group)}` : ""}`,
        signal,
      );
      if (group && data.group !== group)
        throw Error("Browsing group was not confirmed");
      return data;
    },
  });
}

// --- Plaza rank (GET /api/plaza/rank?type=value|hot|new) ---

export type PlazaRankType = "value" | "hot" | "new";

export interface PlazaRankItem {
  rank: number;
  model: PlazaRow;
  metric_label: string;
  metric_value: string;
}

export interface PlazaRankResponse {
  type: string;
  items: PlazaRankItem[];
}

export function usePlazaRank(rankType: PlazaRankType = "value") {
  const identity = usePlazaIdentity();
  return useQuery<PlazaRankResponse>({
    queryKey: ["plaza-rank", identity, rankType] as const,
    refetchInterval: (state) =>
      timeQuoteRefreshDelay(
        state.state.data?.items.map((row) => row.model.pricing.time_pricing) ??
          [],
      ),
    queryFn: ({ signal }) =>
      apiGet<PlazaRankResponse>(`/api/plaza/rank?type=${rankType}`, signal),
  });
}

// Session transitions rotate the cache even between accounts with the same role.
// The backend still resolves the actual group from its cookie on every request.
function usePlazaIdentity() {
  return useSessionQueryIdentity();
}

// --- Adapter: PlazaRow -> DirectoryModel ---

function formatContextDisplay(length: number): string {
  if (length <= 0) return "";
  return formatTokenCount(length);
}

const TIER_IDS: TierId[] = ["ultra", "pro", "standard", "lite"];

export type PlazaDirectoryModel = DirectoryModel & {
  vendorId: string;
  pricing: PlazaPricing;
  availableGroups: string[];
  // Directory-level unavailability cause (channel_missing,
  // pricing_not_configured, ...) used to explain browse cards.
  unavailable_reason: string | null;
};

/** Resolve older display-name URLs while preserving vendor identifiers. */
export function resolvePlazaVendor(
  value: string,
  vendors: readonly PlazaVendorFacet[],
): string {
  if (
    ["bytedance", "byte dance", "字节跳动", "豆包", "doubao"].includes(
      value.trim().toLowerCase(),
    ) &&
    vendors.some((vendor) => vendor.value === "bytedance")
  )
    return "bytedance";
  return (
    vendors.find((vendor) => vendor.value === value)?.value ??
    vendors.find((vendor) => vendor.label === value)?.value ??
    value
  );
}

/** Convert a backend PlazaRow to the frontend DirectoryModel shape. */
export function plazaToDirectoryModel(row: PlazaRow): PlazaDirectoryModel {
  const tags = [...new Set([...(row.tags ?? []), row.model_type ?? ""])];
  const capabilities = tags.filter(
    (t): t is DirectoryModel["capabilities"][number] =>
      ["text", "code", "vision", "reasoning", "image", "video"].includes(t),
  ) as DirectoryModel["capabilities"];

  // Derive tierAvailability from available_groups: any group means
  // available at all tiers (the backend doesn't expose per-tier yet).
  const tierAvailability = TIER_IDS.reduce(
    (acc, tier) => {
      acc[tier] = row.is_available;
      return acc;
    },
    {} as Record<TierId, boolean>,
  );

  return {
    id: row.id,
    name: row.name,
    vendor: row.vendor_display || row.vendor,
    vendorId: row.vendor,
    channelVendors: row.channel_vendors,
    kind: "specified",
    capabilities,
    contextLength: row.context_length,
    contextDisplay: formatContextDisplay(row.context_length),
    protocols: (row.protocols ?? []).filter(
      (protocol): protocol is DirectoryModel["protocols"][number] =>
        protocol === "OpenAI" ||
        protocol === "Anthropic" ||
        protocol === "Gemini" ||
        protocol === "Responses",
    ),
    pricing: row.pricing,
    availableGroups: row.available_groups,
    unavailable_reason: row.unavailable_reason ?? null,
    description: {
      en: row.descriptions?.en ?? "",
      zh: row.descriptions?.zh ?? row.description ?? "",
      ar: row.descriptions?.ar ?? "",
      ko: row.descriptions?.ko,
    },
    tierAvailability,
    online: row.is_available,
  };
}
