import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../components/ui/button";
import * as Tabs from "@radix-ui/react-tabs";
import { placeholders } from "../config/placeholders";
import {
  copyToClipboard,
  ManualCopyRequired,
  type CopyOptions,
} from "../lib/clipboard";

export async function copyText(
  value: string,
  success: string,
  failure: string,
  options?: CopyOptions,
) {
  try {
    await copyToClipboard(value, options);
    toast.success(success);
    return true;
  } catch (error) {
    if (error instanceof ManualCopyRequired) {
      const lang = document.documentElement.lang;
      toast.info(
        lang.startsWith("zh")
          ? "请在弹窗中手动复制"
          : lang.startsWith("ar")
            ? "انسخ النص يدويًا من النافذة"
            : "Copy the text manually in the dialog",
      );
    } else toast.error(failure);
    return false;
  }
}
const samples: Record<string, string> = {
  "video-status": `# Set TASK_ID to the gateway task id returned by video submission.
# Use the API key that submitted the task.
curl --fail --silent --show-error --request GET \\
  "${placeholders.apiBase}/video/generations/\${TASK_ID:?Set TASK_ID to the returned task id}" \\
  -H "Authorization: Bearer $VEYRA_API_KEY"

# Check status and progress; outputs/video_url contain available results.
# A failed task can include fail_reason. Query again while it is in progress.`,
  video: `# Use a video model allowed by your API key.
# The returned task id confirms submission, not video completion.
curl --fail --silent --show-error ${placeholders.apiBase}/video/generations \\
  -H "Authorization: Bearer $VEYRA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "sora-2",
    "prompt": "A paper boat floating on a calm lake",
    "seconds": 4,
    "size": "1280x720",
    "n": 1
  }'`,
  transcription: `# Replace speech.mp3 with your audio file.
# Use a transcription model allowed by your API key.
curl --fail --silent --show-error ${placeholders.apiBase}/audio/transcriptions \\
  -H "Authorization: Bearer $VEYRA_API_KEY" \\
  -F 'model=whisper-1' \\
  -F 'file=@speech.mp3' \\
  -F 'response_format=verbose_json'`,
  audio: `# Use a speech model allowed by your API key.
curl --fail --silent --show-error ${placeholders.apiBase}/audio/speech \\
  -H "Authorization: Bearer $VEYRA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "tts-1",
    "input": "Hello from MyAPIs!",
    "voice": "alloy",
    "response_format": "mp3"
  }' \\
  --output speech.mp3`,
  curl: `curl ${placeholders.apiBase}/chat/completions \\\n  -H "Authorization: Bearer $VEYRA_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "gpt-4.1",\n    "messages": [{"role": "user", "content": "Hello"}],\n    "stream": true\n  }'`,
  python: `import os\nfrom openai import OpenAI\n\nclient = OpenAI(\n    base_url="${placeholders.apiBase}",\n    api_key=os.environ["VEYRA_API_KEY"]\n)\n\nfor chunk in client.chat.completions.create(\n    model="gpt-4.1",\n    messages=[{"role": "user", "content": "Hello"}],\n    stream=True,\n):\n    print(chunk.choices[0].delta.content or "", end="")`,
  node: `import OpenAI from "openai";\n\nconst client = new OpenAI({\n  baseURL: "${placeholders.apiBase}",\n  apiKey: process.env.VEYRA_API_KEY,\n});\n\nconst stream = await client.chat.completions.create({\n  model: "gpt-4.1",\n  messages: [{ role: "user", content: "Hello" }],\n  stream: true,\n});\nfor await (const chunk of stream) {\n  process.stdout.write(chunk.choices[0]?.delta.content || "");\n}`,
  "claude-code": `# Claude Code integration\nexport ANTHROPIC_BASE_URL="${placeholders.apiBase}"\nexport ANTHROPIC_AUTH_TOKEN="$VEYRA_API_KEY"\nexport ANTHROPIC_MODEL="claude-sonnet-4-20250514"\n\n# Then run Claude Code in your project directory\nclaude`,
  cursor: `# Cursor configuration\n# Settings → Models → OpenAI API Key\nOpenAI API Key: $VEYRA_API_KEY\nOpenAI Base URL: ${placeholders.apiBase}\n\n# Add authorized model identifiers in the Models tab:\n# gpt-4.1\n# claude-sonnet-4-20250514\n# gemini-2.5-pro`,
  gemini: `# Gemini native API\ncurl "${placeholders.apiBase.replace(/\/v1\/?$/, "")}/v1beta/models/gemini-2.5-pro:generateContent" \\\n  -H "x-goog-api-key: $VEYRA_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "contents": [{"parts": [{"text": "Hello"}]}]\n  }'`,
};
const sampleEndpoints: Record<string, string> = {
  audio: "POST /v1/audio/speech",
  transcription: "POST /v1/audio/transcriptions",
  video: "POST /v1/video/generations",
  "video-status": "GET /v1/video/generations/{id}",
};
function highlight(code: string) {
  const regex =
    /("[^"\n]*"|'[^'\n]*'|\b(?:import|from|const|await|for|in|true|True|new|print)\b|\b\d+\b)/g;
  return code.split(regex).map((part, i) => (
    <span
      key={i}
      className={
        /^["']/.test(part)
          ? "code-string"
          : /^(import|from|const|await|for|in|true|True|new|print)$/.test(part)
            ? "code-key"
            : /^\d+$/.test(part)
              ? "code-number"
              : undefined
      }
    >
      {part}
    </span>
  ));
}
export function CodeExample() {
  const { t, i18n } = useTranslation();
  const [language, setLanguage] = useState("curl");
  const [copied, setCopied] = useState(false);
  const labels: Record<string, string> = {
    curl: t("codeCurl"),
    python: t("codePython"),
    node: t("codeNode"),
    "claude-code": i18n.language === "zh" ? "Claude Code" : "Claude Code",
    cursor: "Cursor",
    gemini: i18n.language === "zh" ? "Gemini" : "Gemini",
    audio: t("codeAudio"),
    transcription: t("codeTranscription"),
    video: t("codeVideo"),
    "video-status": t("codeVideoStatus"),
  };
  return (
    <Tabs.Root
      className="code-panel"
      value={language}
      onValueChange={(value) => {
        setLanguage(value);
        setCopied(false);
      }}
      dir={i18n.language === "ar" ? "rtl" : "ltr"}
    >
      <div className="code-toolbar">
        <Tabs.List className="segmented" aria-label={t("codeSample")}>
          {Object.entries(labels).map(([value, label]) => (
            <Tabs.Trigger key={value} value={value}>
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("copy")}
          onClick={async () => {
            if (await copyText(samples[language], t("copied"), t("copyFailed")))
              setCopied(true);
          }}
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
      {Object.entries(samples).map(([value, sample]) => (
        <Tabs.Content
          key={value}
          value={value}
          forceMount
          hidden={language !== value}
        >
          <pre dir="ltr" tabIndex={0} aria-label={t("codeSample")}>
            <code>{highlight(sample)}</code>
          </pre>
        </Tabs.Content>
      ))}
      <div className="code-caption">
        <span className="status-dot" />
        <span dir="ltr">
          {sampleEndpoints[language] ?? "POST /v1/chat/completions"}
        </span>
      </div>
    </Tabs.Root>
  );
}
