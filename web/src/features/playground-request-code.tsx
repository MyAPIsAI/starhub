import { useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { copyText } from "./code-example";
import {
  buildPlaygroundCode,
  type PlaygroundCodeLanguage,
} from "../lib/playground-code";
import type { DemoRequest } from "../lib/request-contract";
import "./playground-request-code.css";

function HighlightedCode({ code }: { code: string }) {
  if (code.length > 50_000) return <>{code}</>;
  const tokens =
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*|--[\w-]+|\b(?:import|from|const|await|for|if|in|with|as|throw|new|true|false|null|True|False|None)\b|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)/g;
  return (
    <>
      {code.split(tokens).map((part, index) => {
        const kind = part.startsWith("#")
          ? "comment"
          : /^[\"']/.test(part)
            ? "string"
            : /^(true|false|null|True|False|None)$/.test(part)
              ? "literal"
              : /^\d/.test(part)
                ? "number"
                : /^(--|import|from|const|await|for|if|in|with|as|throw|new)/.test(
                      part,
                    )
                  ? "keyword"
                  : undefined;
        return (
          <span
            key={index}
            className={kind ? "request-code-" + kind : undefined}
          >
            {part}
          </span>
        );
      })}
    </>
  );
}

export function PlaygroundRequestCode({
  request,
  baseUrl,
}: {
  request: DemoRequest;
  baseUrl?: string;
}) {
  const { i18n, t } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const [language, setLanguage] = useState<PlaygroundCodeLanguage>("curl");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const code = buildPlaygroundCode(request, language, baseUrl);
  const languages: [PlaygroundCodeLanguage, string][] = [
    ["curl", "cURL"],
    ["python", "Python"],
    ["node", "Node.js"],
    ["json", text("JSON（请求体）", "JSON (body)", "JSON (المحتوى)")],
  ];
  return (
    <Tabs.Root
      className="request-code-panel"
      dir="ltr"
      value={language}
      onValueChange={(value) => {
        setLanguage(value as PlaygroundCodeLanguage);
        setCopiedCode(null);
      }}
    >
      <div className="request-code-toolbar">
        <Tabs.List
          aria-label={text("代码语言", "Code language", "لغة الشيفرة")}
          className="request-code-languages"
        >
          {languages.map(([value, label]) => (
            <Tabs.Trigger key={value} value={value}>
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <button
          type="button"
          data-copy-request
          className="request-code-copy"
          aria-label={text(
            "复制当前代码",
            "Copy current code",
            "نسخ الشيفرة الحالية",
          )}
          title={text(
            "复制当前代码",
            "Copy current code",
            "نسخ الشيفرة الحالية",
          )}
          onClick={async () => {
            if (await copyText(code, t("copied"), t("copyFailed")))
              setCopiedCode(code);
          }}
        >
          {copiedCode === code ? (
            <Check size={15} aria-hidden="true" />
          ) : (
            <Copy size={15} aria-hidden="true" />
          )}
        </button>
      </div>
      {languages.map(([value]) => (
        <Tabs.Content
          key={value}
          value={value}
          className="request-code-content"
        >
          <pre
            dir="ltr"
            tabIndex={0}
            aria-label={text(
              "当前请求代码",
              "Current request code",
              "شيفرة الطلب الحالي",
            )}
          >
            <code>
              <HighlightedCode code={code} />
            </code>
          </pre>
        </Tabs.Content>
      ))}
      <p className="sr-only">
        {text(
          "代码使用当前网关和请求参数。请设置 MYAPIS_API_KEY 环境变量；执行会产生实际调用费用。JSON 页签仅包含请求体。",
          "Code uses the current gateway and request parameters. Set MYAPIS_API_KEY; running it incurs usage charges. The JSON tab contains only the request body.",
          "تستخدم الشيفرة البوابة والمعاملات الحالية. عيّن MYAPIS_API_KEY؛ التنفيذ يُحاسب حسب الاستخدام. يتضمن تبويب JSON محتوى الطلب فقط.",
        )}
      </p>
    </Tabs.Root>
  );
}
