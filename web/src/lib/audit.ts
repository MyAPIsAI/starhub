export interface AuditLogEntry {
  id: number;
  user_id: number;
  username: string;
  method: string;
  path: string;
  status: number;
  ip: string;
  reason?: string;
  actor_role?: number;
  changes?: { field: string; before: string | null; after: string | null }[];
  created_at: number;
}
export interface AuditLogPage {
  items: AuditLogEntry[];
  total: number;
}
export interface AuditFilters {
  search: string;
  method: string;
  actor: string;
  days: string;
}
export interface AuditOptions {
  actors: string[];
  methods: string[];
  actors_limited: boolean;
}
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export function parseAuditPage(value: unknown): AuditLogPage {
  if (!object(value) || !Array.isArray(value.items) || !integer(value.total))
    throw Error("Invalid audit page");
  const ids = new Set<number>();
  for (const row of value.items) {
    if (
      !object(row) ||
      !integer(row.id) ||
      row.id === 0 ||
      ids.has(row.id) ||
      !integer(row.user_id) ||
      !integer(row.status) ||
      row.status > 599 ||
      !integer(row.created_at) ||
      row.created_at > 8_640_000_000_000 ||
      !["username", "method", "path", "ip"].every(
        (key) => typeof row[key] === "string",
      ) ||
      (row.reason !== undefined && typeof row.reason !== "string") ||
      (row.actor_role !== undefined && !integer(row.actor_role)) ||
      (row.changes !== undefined &&
        (!Array.isArray(row.changes) ||
          row.changes.length > 100 ||
          !row.changes.every(
            (change) =>
              object(change) &&
              typeof change.field === "string" &&
              [change.before, change.after].every(
                (value) => value === null || typeof value === "string",
              ),
          )))
    )
      throw Error("Invalid audit entry");
    ids.add(row.id);
  }
  if (value.items.length > 100 || value.items.length > value.total)
    throw Error("Inconsistent audit total");
  return value as unknown as AuditLogPage;
}
export function parseAuditOptions(value: unknown): AuditOptions {
  if (!object(value) || typeof value.actors_limited !== "boolean")
    throw Error("Invalid audit options");
  for (const key of ["actors", "methods"])
    if (
      !Array.isArray(value[key]) ||
      !value[key].every(
        (item) => typeof item === "string" && item.length > 0,
      ) ||
      new Set(value[key]).size !== value[key].length
    )
      throw Error("Invalid audit options");
  return value as unknown as AuditOptions;
}
export function auditURL(
  page: number,
  pageSize: number,
  filters: AuditFilters,
) {
  const params = new URLSearchParams({
    p: String(page),
    page_size: String(pageSize),
  });
  if (filters.search.trim()) params.set("q", filters.search.trim());
  if (filters.method) params.set("method", filters.method);
  if (filters.actor) params.set("actor", filters.actor);
  if (filters.days !== "all") params.set("days", filters.days);
  return `/api/audit?${params}`;
}
