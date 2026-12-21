import { buildRelayRequest } from "./gateway-request";
import type { DemoRequest } from "./request-contract";

export type PlaygroundCodeLanguage = "curl" | "python" | "node" | "json";

const shellQuote = (value: string) =>
  "'" + value.replace(/'/g, "'\"'\"'") + "'";

export function buildPlaygroundCode(
  request: DemoRequest,
  language: PlaygroundCodeLanguage,
  baseUrl = "https://api.myapis.example/v1",
) {
  const call = buildRelayRequest(request);
  const endpoint =
    baseUrl.replace(/\/v1\/?$/, "").replace(/\/$/, "") + call.endpoint;
  const payload = JSON.stringify(JSON.parse(call.init.body), null, 2);
  if (language === "json") return payload;
  const authName =
    request.protocol === "Anthropic"
      ? "x-api-key"
      : request.protocol === "Gemini"
        ? "x-goog-api-key"
        : "Authorization";
  const prefix =
    request.protocol === "OpenAI" || request.protocol === "Responses"
      ? "Bearer "
      : "";
  const headers = Object.entries(call.init.headers);
  if (language === "curl") {
    return [
      "curl" +
        (request.stream ? " --no-buffer" : "") +
        " " +
        shellQuote(endpoint),
      ...headers.map(
        ([name, value]) => "  -H " + shellQuote(name + ": " + value),
      ),
      '  -H "' + authName + ": " + prefix + '$MYAPIS_API_KEY"',
      "  --data-binary " + shellQuote(payload),
    ].join(" \\\n");
  }
  if (language === "python") {
    return [
      "import json",
      "import os",
      "from urllib.request import Request, urlopen",
      "",
      'api_key = os.environ["MYAPIS_API_KEY"]',
      "payload = json.loads(" + JSON.stringify(call.init.body) + ")",
      "headers = {",
      ...headers.map(
        ([name, value]) =>
          "    " + JSON.stringify(name) + ": " + JSON.stringify(value) + ",",
      ),
      "    " +
        JSON.stringify(authName) +
        ": " +
        (prefix ? JSON.stringify(prefix) + " + " : "") +
        "api_key,",
      "}",
      "request = Request(",
      "    " + JSON.stringify(endpoint) + ",",
      '    data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),',
      "    headers=headers,",
      '    method="POST",',
      ")",
      "with urlopen(request) as response:",
      ...(request.stream
        ? [
            "    for line in response:",
            '        print(line.decode("utf-8"), end="", flush=True)',
          ]
        : ['    print(response.read().decode("utf-8"))']),
    ].join("\n");
  }
  return [
    "const apiKey = process.env.MYAPIS_API_KEY;",
    'if (!apiKey) throw new Error("Set MYAPIS_API_KEY first.");',
    "",
    "const payload = " + payload + ";",
    "const response = await fetch(" + JSON.stringify(endpoint) + ", {",
    '  method: "POST",',
    "  headers: {",
    ...headers.map(
      ([name, value]) =>
        "    " + JSON.stringify(name) + ": " + JSON.stringify(value) + ",",
    ),
    "    " +
      JSON.stringify(authName) +
      ": " +
      (prefix ? JSON.stringify(prefix) + " + " : "") +
      "apiKey,",
    "  },",
    "  body: JSON.stringify(payload),",
    "});",
    "if (!response.ok) {",
    '  throw new Error("HTTP " + response.status + ": " + await response.text());',
    "}",
    ...(request.stream
      ? [
          "const decoder = new TextDecoder();",
          "for await (const chunk of response.body ?? []) {",
          "  process.stdout.write(decoder.decode(chunk, { stream: true }));",
          "}",
          "process.stdout.write(decoder.decode());",
        ]
      : ["console.log(await response.text());"]),
  ].join("\n");
}
