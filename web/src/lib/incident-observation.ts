import type {
  IncidentDetails,
  IncidentUpdate,
  ServiceIncident,
} from "./api/incident";
import {
  isLocalizedText,
  translationLanguages,
  type LocalizedText,
} from "./localized-text";

const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const record = (v: unknown): v is ServiceIncident =>
  object(v) &&
  integer(v.id) &&
  v.id > 0 &&
  ["title", "description", "component", "status", "severity"].every(
    (key) => typeof v[key] === "string",
  ) &&
  (v.titles === undefined || isLocalizedText(v.titles)) &&
  (v.descriptions === undefined || isLocalizedText(v.descriptions)) &&
  integer(v.created_at) &&
  integer(v.updated_at) &&
  (v.revision === undefined || integer(v.revision));
const update = (v: unknown): v is IncidentUpdate =>
  object(v) &&
  integer(v.id) &&
  v.id > 0 &&
  integer(v.incident_id) &&
  v.incident_id > 0 &&
  typeof v.status === "string" &&
  typeof v.message === "string" &&
  (v.messages === undefined || isLocalizedText(v.messages)) &&
  integer(v.created_at) &&
  (v.public === undefined || typeof v.public === "boolean");

export function parseIncidentList(value: unknown): ServiceIncident[] {
  if (value == null) return [];
  if (
    !Array.isArray(value) ||
    !value.every(
      (v) =>
        record(v) &&
        (v.latest_update === undefined ||
          (update(v.latest_update) && v.latest_update.incident_id === v.id)),
    ) ||
    new Set(value.map((v) => v.id)).size !== value.length
  )
    throw Error("Invalid incident list");
  return value;
}

export function parseIncidentDetails(
  value: unknown,
  id: number,
): IncidentDetails {
  if (
    !object(value) ||
    !record(value.incident) ||
    value.incident.id !== id ||
    !(
      value.updates === null ||
      (Array.isArray(value.updates) &&
        value.updates.every((v) => update(v) && v.incident_id === id))
    )
  )
    throw Error("Invalid incident history");
  const rows = value.updates ?? [];
  if (new Set(rows.map((v) => v.id)).size !== rows.length)
    throw Error("Duplicate incident updates");
  return value as unknown as IncidentDetails;
}

export function parseIncidentUpdate(
  value: unknown,
  input: {
    id: number;
    status: string;
    message: string;
    messages?: LocalizedText;
  },
): IncidentUpdate {
  if (
    !update(value) ||
    value.incident_id !== input.id ||
    value.status !== input.status ||
    value.message !== input.message ||
    (input.messages &&
      translationLanguages.some(
        ([language]) =>
          (value.messages?.[language] ?? "") !==
          (input.messages?.[language]?.trim() ?? ""),
      ))
  )
    throw Error("Incident update result could not be confirmed");
  return value;
}
