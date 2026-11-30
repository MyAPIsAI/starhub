export function readResponsesGatewayResponse(data: unknown) {
  const body = data as {
    status?: string;
    error?: { code?: string; message?: string };
    incomplete_details?: { reason?: string };
    output?: {
      type?: string;
      content?: { type?: string; text?: string; refusal?: string }[];
    }[];
  } | null;
  const content = (Array.isArray(body?.output) ? body.output : [])
    .filter((item) => item.type === "message")
    .flatMap((item) => (Array.isArray(item.content) ? item.content : []))
    .map((item) =>
      item.type === "output_text"
        ? (item.text ?? "")
        : item.type === "refusal"
          ? (item.refusal ?? "")
          : "",
    )
    .join("");
  const success = body?.status === "completed" && !body.error;
  return {
    content,
    status: success ? ("success" as const) : ("failed" as const),
    errorCode: success
      ? ""
      : (body?.error?.code ??
        body?.incomplete_details?.reason ??
        `responses_${body?.status || "invalid_response"}`),
    errorMessage: body?.error?.message ?? "",
  };
}
