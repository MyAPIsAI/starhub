import { describe, expect, it } from "vitest";
import {
  requestFailureReason,
  requestFailureDestination,
} from "./request-failure";

describe("gateway rejection guidance", () => {
  it("distinguishes provider failures from local key or wallet problems", () => {
    const codes = [
      "upstream_credential_rejected",
      "upstream_quota_exhausted",
      "upstream_model_unavailable",
      "upstream_rate_limited",
      "upstream_request_rejected",
      "upstream_unavailable",
    ];
    for (const code of codes) {
      expect(requestFailureDestination(code)).toBe("upstream");
      for (const language of ["zh-CN", "en", "ar", "ko"])
        expect(requestFailureReason(code, language)).toBeTruthy();
    }
    expect(requestFailureReason(codes[0], "zh")).toContain(
      "上游渠道凭据被拒绝",
    );
    expect(requestFailureReason(codes[1], "en")).toContain("provider balance");
    expect(requestFailureDestination("invalid_api_key")).toBe("keys");
    expect(requestFailureDestination("upstream_unknown_failure")).toBe("keys");
  });
  it("does not invent a budget comparison for authentication-stage quota exhaustion", () => {
    expect(
      requestFailureReason(
        "token_quota_exhausted",
        "en",
        undefined,
        "authentication",
      ),
    ).toContain("budget was not calculated");
    expect(
      requestFailureReason("token_quota_exhausted", "en", undefined, "billing"),
    ).toContain("cannot cover this reservation");
    expect(
      requestFailureReason(
        "token_quota_exhausted",
        "zh",
        undefined,
        "authentication",
      ),
    ).toContain("预算尚未计算");
  });
  it("recognizes actual backend validation, authentication, pricing and quota codes", () => {
    for (const language of ["zh", "en", "ar", "ko"])
      for (const code of [
        "invalid_json",
        "invalid_request_body",
        "model_required",
        "model_not_allowed",
        "model_pricing_not_configured",
        "invalid_api_key",
        "token_disabled",
        "token_expired",
        "ip_not_allowed",
        "token_not_found",
        "playground_unlock_required",
        "token_lookup_failed",
        "unsupported_stream_format",
        "insufficient_balance",
        "token_quota_exhausted",
        "insufficient_quota",
        "key_unavailable",
        "user_unavailable",
        "key_decryption_failed",
        "login_required",
        "session_security_changed",
        "user_lookup_failed",
        "expected_account_invalid",
        "session_account_mismatch",
        "staff_security_required",
        "billing_recovery_unavailable",
        "billing_execution_unavailable",
      ]) {
        expect(requestFailureReason(code, language)).toBeTruthy();
      }
  });
  it("distinguishes recovered billing from the original response outcome", () => {
    expect(
      requestFailureReason("settlement_failed", "en", "recovered"),
    ).toContain("does not change the original response outcome");
    expect(
      requestFailureReason("settlement_failed", "en", "pending"),
    ).toContain("without another model call");
    expect(
      requestFailureReason("settlement_failed", "en", "unknown"),
    ).not.toContain("has now recovered");
    expect(
      requestFailureReason("settlement_failed", "en", "unknown"),
    ).toContain("unconfirmed");
  });
  it("routes pricing and settlement failures to review without replaying a model", () => {
    expect(requestFailureDestination("model_pricing_not_configured")).toBe(
      "models",
    );
    expect(requestFailureDestination("settlement_failed")).toBe("billing");
    expect(requestFailureDestination("key_decryption_failed")).toBe("support");
    expect(requestFailureDestination("session_security_changed")).toBe(
      "session",
    );
  });
  it("does not guess the cause of historical generic failures", () => {
    expect(requestFailureReason("request_failed", "zh")).toBeUndefined();
    expect(requestFailureReason(undefined, "en")).toBeUndefined();
    expect(
      requestFailureReason("model_pricing_not_configured", "zh"),
    ).toContain("暂不可调用");
  });
});
