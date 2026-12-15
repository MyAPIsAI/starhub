import { describe, expect, it } from "vitest";
import {
  parseIncidentDetails,
  parseIncidentList,
  parseIncidentUpdate,
} from "../src/lib/incident-observation";
const incident = {
  id: 1,
  title: "Saved notice",
  description: "Original",
  component: "OpenAI",
  severity: "warning",
  status: "investigating",
  created_at: 1,
  updated_at: 2,
};
const update = {
  id: 2,
  incident_id: 1,
  status: "monitoring",
  message: "Saved update",
  created_at: 3,
};
describe("saved incident observations", () => {
  it("accepts empty and legacy lists without invented timeline entries", () => {
    expect(parseIncidentList(null)).toEqual([]);
    expect(parseIncidentList([incident])[0].latest_update).toBeUndefined();
  });
  it("accepts a latest update belonging to its exact incident", () =>
    expect(
      parseIncidentList([{ ...incident, latest_update: update }])[0]
        .latest_update,
    ).toEqual(update));
  it.each([
    {},
    [null],
    [{ ...incident, id: 0 }],
    [{ ...incident, id: Number.MAX_SAFE_INTEGER + 1 }],
    [incident, incident],
    [{ ...incident, latest_update: { ...update, incident_id: 2 } }],
  ])("rejects invalid incident list %j", (value) =>
    expect(() => parseIncidentList(value)).toThrow(),
  );
  it("requires every history entry to belong to the selected incident", () => {
    expect(
      parseIncidentDetails({ incident, updates: [update] }, 1).updates,
    ).toEqual([update]);
    expect(() =>
      parseIncidentDetails({ incident, updates: [update] }, 2),
    ).toThrow();
    expect(() =>
      parseIncidentDetails(
        { incident, updates: [{ ...update, incident_id: 2 }] },
        1,
      ),
    ).toThrow();
    expect(() =>
      parseIncidentDetails({ incident, updates: [update, update] }, 1),
    ).toThrow();
  });
  it("confirms an update only when the server echoes the correct incident, state and message", () => {
    const input = { id: 1, status: "monitoring", message: "Saved update" };
    expect(parseIncidentUpdate(update, input)).toEqual(update);
    for (const value of [
      null,
      { ...update, incident_id: 2 },
      { ...update, status: "resolved" },
      { ...update, message: "other" },
    ])
      expect(() => parseIncidentUpdate(value, input)).toThrow();
  });
  it("checks that the public update acknowledgement contains the submitted translations", () => {
    const input = {
      id: 1,
      status: update.status,
      message: update.message,
      messages: { en: " English text " },
    };
    const saved = { ...update, messages: { en: "English text" } };
    expect(parseIncidentUpdate(saved, input)).toEqual(saved);
    expect(() => parseIncidentUpdate(update, input)).toThrow();
    expect(() =>
      parseIncidentList([{ ...incident, titles: { en: 1 } }]),
    ).toThrow();
  });
});
