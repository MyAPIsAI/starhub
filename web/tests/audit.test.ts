import { describe, expect, it } from "vitest";
import { auditURL, parseAuditOptions, parseAuditPage } from "../src/lib/audit";
const row = {
  id: 1,
  user_id: 0,
  username: "former-operator",
  method: "CLI",
  path: "/operator/action",
  status: 200,
  ip: "",
  created_at: 100,
  reason: "Recorded reason",
};
describe("recorded audit data", () => {
  it("preserves recorded actor names, reasons and unknown outcomes", () => {
    expect(
      parseAuditPage({ items: [{ ...row, status: 0 }], total: 1 }).items[0],
    ).toEqual({ ...row, status: 0 });
    expect(parseAuditPage({ items: [], total: 0 }).total).toBe(0);
  });
  it.each([
    { items: [row, row], total: 2 },
    { items: [row], total: 0 },
    { items: [{ ...row, user_id: Number.MAX_SAFE_INTEGER + 1 }], total: 1 },
    { items: [{ ...row, status: 600 }], total: 1 },
    { items: [{ ...row, created_at: -1 }], total: 1 },
    { items: [{ ...row, reason: {} }], total: 1 },
  ])("rejects malformed records and inconsistent totals %#", (page) => {
    expect(() => parseAuditPage(page)).toThrow();
  });
  it("preserves recorded roles and safe field differences without inventing old roles", () => {
    const recorded = {
      ...row,
      actor_role: 100,
      changes: [{ field: "enabled", before: "true", after: "false" }],
    };
    expect(parseAuditPage({ items: [recorded], total: 1 }).items[0]).toEqual(
      recorded,
    );
    expect(
      parseAuditPage({ items: [row], total: 1 }).items[0].actor_role,
    ).toBeUndefined();
    expect(() =>
      parseAuditPage({
        items: [
          {
            ...recorded,
            changes: [{ field: "enabled", before: {}, after: "false" }],
          },
        ],
        total: 1,
      }),
    ).toThrow();
  });
  it("encodes literal searches and exact filters for server pagination", () => {
    const url = new URL(
      auditURL(2, 20, {
        search: "  %_! & 账户  ",
        method: "PUT",
        actor: "name & old",
        days: "7",
      }),
      "http://fixture",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      p: "2",
      page_size: "20",
      q: "%_! & 账户",
      method: "PUT",
      actor: "name & old",
      days: "7",
    });
    expect(
      auditURL(1, 20, { search: "", method: "", actor: "", days: "all" }),
    ).toBe("/api/audit?p=1&page_size=20");
  });
  it("validates options independently of the current result page", () => {
    expect(
      parseAuditOptions({
        actors: ["deleted-actor"],
        methods: ["CLI"],
        actors_limited: true,
      }).actors_limited,
    ).toBe(true);
    expect(() =>
      parseAuditOptions({
        actors: ["actor", "actor"],
        methods: [],
        actors_limited: false,
      }),
    ).toThrow();
    expect(() =>
      parseAuditOptions({ actors: [], methods: [null], actors_limited: false }),
    ).toThrow();
  });
});
