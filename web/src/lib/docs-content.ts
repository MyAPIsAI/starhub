import { Children, isValidElement, type ReactNode } from "react";
import { placeholders } from "../config/placeholders";

export interface DocsExample {
  id: string;
  label: string;
  code: string;
}

export function quickstartExamples(model: string): DocsExample[] {
  const payload = JSON.stringify(
    { model, messages: [{ role: "user", content: "Hello" }], max_tokens: 256 },
    null,
    2,
  );
  return [
    {
      id: "curl",
      label: "cURL",
      code: `curl ${placeholders.apiBase}/chat/completions \\
  -H "Authorization: Bearer $MYAPIS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${payload.replaceAll("'", "'\\''")}'`,
    },
    {
      id: "python",
      label: "Python",
      code: `import os
from openai import OpenAI

client = OpenAI(
    base_url="${placeholders.apiBase}",
    api_key=os.environ["MYAPIS_API_KEY"],
)

response = client.chat.completions.create(
    model=${JSON.stringify(model)},
    messages=[{"role": "user", "content": "Hello"}],
    max_tokens=256,
)
print(response.choices[0].message.content)`,
    },
    {
      id: "node",
      label: "Node.js",
      code: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${placeholders.apiBase}",
  apiKey: process.env.MYAPIS_API_KEY,
});

const response = await client.chat.completions.create({
  model: ${JSON.stringify(model)},
  messages: [{ role: "user", content: "Hello" }],
  max_tokens: 256,
});
console.log(response.choices[0].message.content);`,
    },
  ];
}

// Read the same article tree that is rendered. Components are not executed;
// code block props supply all language samples without mounting hidden pages.
export function docsContentText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(docsContentText).join(" ");
  if (
    !isValidElement<{
      children?: ReactNode;
      title?: string;
      code?: string;
      examples?: DocsExample[];
    }>(node)
  )
    return "";
  const p = node.props;
  return [
    Children.toArray(p.children).map(docsContentText).join(" "),
    p.title ?? "",
    p.code ?? "",
    ...(p.examples ?? []).map((e) => `${e.label} ${e.code}`),
  ].join(" ");
}

export function matchesDocsSearch(
  query: string,
  title: string,
  body: string,
  keywords: readonly string[],
) {
  const normalize = (s: string) =>
    s.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
  const q = normalize(query);
  return (
    !q ||
    [title, body, ...keywords].some((value) => normalize(value).includes(q))
  );
}
