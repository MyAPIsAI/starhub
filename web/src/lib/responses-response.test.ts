import { expect, it } from "vitest";
import { readResponsesGatewayResponse } from "./responses-response";
import { buildRelayRequest } from "./gateway-request";
import {
  buildCurlRequest,
  defaultDemoRequest,
  validateDemoRequest,
} from "./request-contract";
it("builds Responses payloads and exports the same endpoint", () => {
  const request = {
    ...defaultDemoRequest("fixture"),
    protocol: "Responses" as const,
  };
  expect(validateDemoRequest(request)).toBe(true);
  const call = buildRelayRequest(request);
  expect(call.endpoint).toBe("/v1/responses");
  const body = JSON.parse(call.init.body);
  expect(body.input).toEqual(request.messages);
  expect(body.max_output_tokens).toBe(request.max_tokens);
  expect(body.messages).toBeUndefined();
  expect(buildCurlRequest(request)).toContain("/v1/responses");
});
it("reads message text and refusals without exposing reasoning", () => {
  expect(
    readResponsesGatewayResponse({
      status: "completed",
      output: [
        {
          type: "reasoning",
          content: [{ type: "output_text", text: "hidden" }],
        },
        {
          type: "message",
          content: [
            { type: "output_text", text: "Hello" },
            { type: "refusal", refusal: "No" },
          ],
        },
      ],
    }),
  ).toMatchObject({ status: "success", content: "HelloNo" });
});
it("keeps failed, incomplete and invalid responses distinct from success", () => {
  expect(
    readResponsesGatewayResponse({
      status: "failed",
      error: { code: "upstream", message: "Failed" },
    }),
  ).toMatchObject({
    status: "failed",
    errorCode: "upstream",
    errorMessage: "Failed",
  });
  expect(
    readResponsesGatewayResponse({
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
    }),
  ).toMatchObject({ status: "failed", errorCode: "max_output_tokens" });
  expect(readResponsesGatewayResponse({})).toMatchObject({ status: "failed" });
});
