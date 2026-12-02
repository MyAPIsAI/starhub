import { describe, expect, it } from "vitest";
import {
  featureChanges,
  parseRegionFlags,
  parseRegionProfileOverview,
} from "../src/lib/region-profile";
const profile = {
  id: "me",
  name: "Saved region",
  default_language: "ar",
  supported_languages: "ar,en",
  currency: "AED",
  timezone: "Asia/Dubai",
  country_code: "AE",
  allowed_vendors: "OpenAI",
  allowed_models: "",
  auth_plugins: "password",
  payment_plugins: "mock",
  legal_version: "v1",
  feature_flags: '{"future_flag":false}',
  enabled: true,
  revision: 0,
  created_at: 1,
  updated_at: 2,
};
const overview = () => ({
  active_id: "me",
  profile: { ...profile },
  persisted: true,
  policy_available: true,
  country_calling_code: 971,
  password_login_allowed: true,
  phone_login_available: false,
  accounting_currency: "USD",
  history: null,
});
describe("deployment region configuration", () => {
  it("accepts a saved revision zero without inventing history", () => {
    expect(parseRegionProfileOverview(overview()).profile.revision).toBe(0);
    expect(parseRegionProfileOverview(overview()).history).toBeNull();
  });
  it("accepts identified legacy defaults without treating them as saved profiles", () => {
    const value = overview();
    value.persisted = false;
    value.profile.id = "";
    expect(parseRegionProfileOverview(value).persisted).toBe(false);
  });
  it.each([null, [], "invalid", '{"sms":"true"}', '{"sms":null}'])(
    "rejects invalid boolean flag maps %j",
    (value) =>
      expect(() =>
        parseRegionFlags(
          typeof value === "string" ? value : JSON.stringify(value),
        ),
      ).toThrow(),
  );
  it("rejects mismatched region identities and malformed revisions", () => {
    const value = overview();
    value.profile.id = "other";
    expect(() => parseRegionProfileOverview(value)).toThrow();
    value.profile.id = "me";
    value.profile.revision = -1;
    expect(() => parseRegionProfileOverview(value)).toThrow();
  });
  it("rejects wrong-region and duplicate history records", () => {
    const value = {
      ...overview(),
      history: [
        {
          profile_id: "other",
          revision: 0,
          feature_flags: "{}",
          actor_id: "1",
          created_at: 1,
          kind: "features",
        },
      ],
    };
    expect(() => parseRegionProfileOverview(value)).toThrow();
    value.history[0].profile_id = "me";
    value.history.push({ ...value.history[0] });
    expect(() => parseRegionProfileOverview(value)).toThrow();
  });
  it("uses default allow semantics and sends only changed supported feature keys", () => {
    expect(
      featureChanges(
        { future_flag: false },
        { future_flag: true, registration: true },
      ),
    ).toEqual({});
    expect(
      featureChanges(
        { future_flag: false },
        { future_flag: false, registration: false },
      ),
    ).toEqual({ registration: false });
    expect(featureChanges({ sms: false }, { sms: true })).toEqual({
      sms: true,
    });
  });
});
