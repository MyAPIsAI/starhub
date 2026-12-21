import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Copy } from "lucide-react";
import * as Tabs from "@radix-ui/react-tabs";
import { copyText } from "./code-example";
import { cancelCopyOwner, type CopyOwner } from "../lib/clipboard";
import type { DocsExample } from "../lib/docs-content";

function highlighted(code: string) {
  return code
    .split(
      /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|--[\w-]+|\b(?:import|from|const|await|for|true|false|True|False|new|print)\b|\b\d+(?:\.\d+)?\b)/g,
    )
    .map((part, i) => (
      <span
        key={i}
        className={
          /^["']/.test(part)
            ? "code-string"
            : /^(--|import\b|from\b|const\b|await\b|for\b|true\b|false\b|True\b|False\b|new\b|print\b)/.test(
                  part,
                )
              ? "code-key"
              : /^\d/.test(part)
                ? "code-number"
                : undefined
        }
      >
        {part}
      </span>
    ));
}

export function DocsCodeBlock({
  title,
  code,
  examples,
}: {
  title: string;
  code?: string;
  examples?: DocsExample[];
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const owner = useRef<CopyOwner>({ active: true });
  const selection = useRef(examples?.[0]?.id ?? "code");
  useEffect(() => {
    owner.current = { active: true };
    return () => cancelCopyOwner(owner.current);
  }, []);
  const copy = (value: string, selected: string) =>
    void copyText(value, t("copied"), t("copyFailed"), {
      owner: owner.current,
      isCurrent: () => selection.current === selected,
    });
  if (!examples?.length)
    return (
      <div className="docs-code">
        <div className="docs-code-toolbar">
          <span>{title}</span>
          <button
            type="button"
            className="docs-code-copy"
            aria-label={`${t("copy")} ${title}`}
            title={t("copy")}
            onClick={() => copy(code ?? "", "code")}
          >
            <Copy size={14} aria-hidden="true" />
          </button>
        </div>
        <pre dir="ltr" tabIndex={0} aria-label={title}>
          <code>{highlighted(code ?? "")}</code>
        </pre>
      </div>
    );
  return (
    <Tabs.Root
      className="docs-code"
      defaultValue={examples[0].id}
      dir={i18n.language === "ar" ? "rtl" : "ltr"}
      onValueChange={(value) => {
        selection.current = value;
      }}
    >
      <div className="docs-code-toolbar">
        <Tabs.List className="docs-code-tabs" aria-label={title}>
          {examples.map((e) => (
            <Tabs.Trigger key={e.id} value={e.id} id={`${id}-${e.id}-tab`}>
              {e.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <button
          type="button"
          className="docs-code-copy"
          aria-label={`${t("copy")} ${title}`}
          title={t("copy")}
          onClick={() => {
            const e =
              examples.find((e) => e.id === selection.current) ?? examples[0];
            copy(e.code, e.id);
          }}
        >
          <Copy size={14} aria-hidden="true" />
        </button>
      </div>
      {examples.map((e) => (
        <Tabs.Content key={e.id} value={e.id}>
          <pre dir="ltr" tabIndex={0} aria-label={`${title} · ${e.label}`}>
            <code>{highlighted(e.code)}</code>
          </pre>
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
