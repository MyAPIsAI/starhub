import { useRef, useState, useMemo, useEffect } from "react";
import {
  Link,
  Navigate,
  useSearchParams,
  useParams,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  KeyRound,
  Terminal,
  Cpu,
  ShieldCheck,
  Coins,
  Sparkles,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Search,
  ChevronDown,
  X,
} from "lucide-react";
import { PublicHeader } from "../../components/product-shell";
import { Button } from "../../components/ui/button";
import { DocsCodeBlock as CodeBlock } from "../../features/docs-code-block";
import {
  docsContentText,
  matchesDocsSearch,
  quickstartExamples,
} from "../../lib/docs-content";
import "./docs-aligned.css";
import { usePreferences } from "../../lib/preferences";
import { usePlazaModels } from "../../lib/api/plaza";
import { placeholders } from "../../config/placeholders";
import { responsesGuide } from "./responses-guide";
import { geminiNativeGuide } from "./gemini-guide";
import { gatewayPolicyGuide } from "./gateway-policy-guide";
import { claudeCodeGuide } from "./claude-code-guide";

type ArticleId =
  | "codex"
  | "gemini-cli"
  | "quickstart"
  | "auth"
  | "tiers"
  | "claudeCode"
  | "cursor"
  | "errors"
  | "billing"
  | "protocols"
  | "models"
  | "chat-completions"
  | "responses"
  | "anthropic"
  | "gemini"
  | "routing"
  | "limits"
  | "faq";
const cursorSettings = `OpenAI API Key: <YOUR_MYAPIS_API_KEY>
Override OpenAI Base URL: ${placeholders.apiBase}
Custom Model: gpt-4.1`;
const geminiExample = `curl --fail --silent --show-error ${placeholders.apiBase}/chat/completions \\
  -H "Authorization: Bearer $MYAPIS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gemini-2.5-pro",
    "messages": [{"role": "user", "content": "Say hello"}],
    "max_tokens": 64,
    "stream": false
  }'`;
const anthropicExample = `curl --fail --silent --show-error ${placeholders.apiBase}/messages \\
  -H "x-api-key: $MYAPIS_API_KEY" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "claude-sonnet-4-20250514",
    "system": "Reply concisely.",
    "messages": [{"role": "user", "content": "Say hello"}],
    "max_tokens": 64,
    "stream": false
  }'`;
const anthropicResponse = JSON.stringify(
  {
    id: "msg_example",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-20250514",
    content: [{ type: "text", text: "Hello!" }],
    stop_reason: "end_turn",
  },
  null,
  2,
);
const chatExample = `curl --fail --silent --show-error ${placeholders.apiBase}/chat/completions \\
  -H "Authorization: Bearer $MYAPIS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-4.1",
    "messages": [{"role": "user", "content": "Say hello"}],
    "max_tokens": 64,
    "stream": false
  }'`;
const chatResponse = JSON.stringify(
  {
    id: "chatcmpl-example",
    object: "chat.completion",
    created: 0,
    model: "gpt-4.1",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: "Hello!" },
        finish_reason: "stop",
      },
    ],
  },
  null,
  2,
);
const modelsExample = `curl --fail --silent --show-error ${placeholders.apiBase}/models \\
  -H "Authorization: Bearer $MYAPIS_API_KEY"`;
const modelsResponse = JSON.stringify(
  {
    object: "list",
    data: [{ id: "gpt-4.1", object: "model", created: 0, owned_by: "starhub" }],
  },
  null,
  2,
);
export default function DocsPage() {
  const { slug } = useParams();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  if (!slug || params.has("article") || slug === "claudeCode") {
    const article = slug ?? params.get("article") ?? "quickstart";
    params.delete("article");
    return (
      <Navigate
        replace
        state={location.state}
        to={{
          pathname: `/docs/${encodeURIComponent(article === "claudeCode" ? "claude-code" : article)}`,
          search: params.toString(),
          hash: location.hash,
        }}
      />
    );
  }
  return <DocsContent />;
}

function DocsContent() {
  const { t } = useTranslation();
  const lang = usePreferences((s) => s.language);
  const text = (zh: string, en: string, ar: string) =>
    lang === "zh" ? zh : lang === "ar" ? ar : en;
  const [searchParams] = useSearchParams();
  const { slug } = useParams();
  const navigate = useNavigate();
  const { pathname, state, search, hash } = useLocation();
  const article = useRef<HTMLElement>(null);
  const [headings, setHeadings] = useState<{ id: string; label: string }[]>([]);
  const [currentHeading, setCurrentHeading] = useState("");
  useEffect(() => {
    const elements = Array.from(article.current?.querySelectorAll("h2") ?? []);
    setHeadings(
      elements.map((heading, index) => {
        heading.id = "section-" + (index + 1);
        const label = heading.cloneNode(true) as HTMLElement;
        label.querySelector(".docs-step")?.remove();
        return { id: heading.id, label: label.textContent?.trim() ?? "" };
      }),
    );
    const target = elements.find((heading) => "#" + heading.id === hash);
    target?.scrollIntoView({ behavior: "instant" });
    const anchorY = window.scrollY;
    const update = () => {
      // Several headings can share the same scroll position on short pages.
      if (target && Math.abs(window.scrollY - anchorY) < 1) {
        setCurrentHeading(target.id);
        return;
      }
      const atEnd =
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >=
          document.documentElement.scrollHeight - 1;
      const active = atEnd
        ? elements.at(-1)
        : elements
            .filter((heading) => heading.getBoundingClientRect().top <= 108)
            .at(-1);
      setCurrentHeading(active?.id ?? elements[0]?.id ?? "");
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const observer = new ResizeObserver(update);
    if (article.current) observer.observe(article.current);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [slug, lang, hash]);
  const responses = responsesGuide(text);
  const nativeGemini = geminiNativeGuide(text);
  const policy = gatewayPolicyGuide(text);
  const claudeCode = claudeCodeGuide(text);
  const articles: { id: ArticleId; title: string; Icon: typeof Terminal }[] = [
    {
      id: "quickstart",
      title: text("快速开始", "Quickstart", "البدء السريع"),
      Icon: Terminal,
    },
    { id: "auth", title: t("docsAuth"), Icon: KeyRound },
    { id: "tiers", title: t("docsTiers"), Icon: Cpu },
    {
      id: "protocols",
      title: text(
        "协议与模型",
        "Protocols and models",
        "البروتوكولات والنماذج",
      ),
      Icon: ArrowUpRight,
    },
    {
      id: "chat-completions",
      title: text(
        "Chat Completions（聊天补全）",
        "Chat Completions",
        "إكمال المحادثات",
      ),
      Icon: Terminal,
    },
    {
      id: "responses",
      title: text(
        "Responses（响应）",
        "Responses and Codex",
        "Responses وCodex",
      ),
      Icon: Terminal,
    },
    {
      id: "anthropic",
      title: text("Messages（消息）", "Anthropic Messages", "رسائل Anthropic"),
      Icon: Terminal,
    },
    {
      id: "gemini",
      title: text(
        "Gemini（原生接口）",
        "Gemini native and compatible APIs",
        "Gemini الأصلي والمتوافق",
      ),
      Icon: Terminal,
    },
    {
      id: "models",
      title: text("模型列表", "Model list", "قائمة النماذج"),
      Icon: Cpu,
    },
    {
      id: "claudeCode",
      title: text("Claude Code（编程工具）", "Claude Code", "Claude Code"),
      Icon: Sparkles,
    },
    {
      id: "cursor",
      title: text("Cursor（代码编辑器）", "Cursor", "Cursor"),
      Icon: Terminal,
    },
    {
      id: "codex",
      title: text("Codex（编程工具）", "Codex", "Codex"),
      Icon: Terminal,
    },
    {
      id: "gemini-cli",
      title: text("Gemini CLI（命令行工具）", "Gemini CLI", "Gemini CLI"),
      Icon: Terminal,
    },
    {
      id: "errors",
      title: text("错误码", "Error codes", "رموز الأخطاء"),
      Icon: ShieldCheck,
    },
    {
      id: "billing",
      title: text("计费规则", "Billing rules", "قواعد الفوترة"),
      Icon: Coins,
    },
    {
      id: "routing",
      title: text(
        "授权与路由",
        "Authorization and routing",
        "الصلاحيات والتوجيه",
      ),
      Icon: ArrowUpRight,
    },
    {
      id: "limits",
      title: text("额度与限制", "Quotas and limits", "الحصص والحدود"),
      Icon: BookOpen,
    },
    {
      id: "faq",
      title: text("常见问题", "FAQ", "الأسئلة الشائعة"),
      Icon: ChevronRight,
    },
  ];
  const validIds = articles.map((article) => article.id);
  const urlArticle = slug === "claude-code" ? "claudeCode" : slug;
  const activeTab: ArticleId =
    urlArticle && validIds.includes(urlArticle as ArticleId)
      ? (urlArticle as ArticleId)
      : "quickstart";
  const setActiveTab = (article: ArticleId) => {
    if (article === activeTab) return;
    navigate(
      {
        pathname: `/docs/${article === "claudeCode" ? "claude-code" : article}`,
        search: searchParams.toString(),
      },
      { state },
    );
  };
  const searchQuery = searchParams.get("doc_q") ?? "";
  const [navigationOpen, setNavigationOpen] = useState(false);
  const setSearchQuery = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set("doc_q", value.slice(0, 256));
    else next.delete("doc_q");
    navigate(
      { pathname, search: next.toString(), hash },
      { replace: true, state, preventScrollReset: true, flushSync: true },
    );
  };
  const navigationGroups: {
    id: string;
    title: string;
    articles: ArticleId[];
  }[] = [
    {
      id: "access",
      title: text("接入", "Get started", "البدء"),
      articles: ["quickstart", "protocols"],
    },
    {
      id: "api",
      title: text("接口", "APIs", "الواجهات"),
      articles: [
        "chat-completions",
        "responses",
        "anthropic",
        "gemini",
        "models",
      ],
    },
    {
      id: "rules",
      title: text("规则", "Rules", "القواعد"),
      articles: ["routing", "billing", "errors", "limits"],
    },
    {
      id: "tools",
      title: text("工具配置", "Tool configuration", "إعداد الأدوات"),
      articles: ["claudeCode", "codex", "cursor", "gemini-cli"],
    },
    {
      id: "more",
      title: text("更多说明", "More guides", "أدلة أخرى"),
      articles: ["auth", "tiers", "faq"],
    },
  ];
  const currentGroup = navigationGroups.find((group) =>
    group.articles.includes(activeTab),
  )!;
  // Quickstart examples quote a model from the live public catalog so new
  // visitors can copy them and get a callable identifier. The query only
  // runs while the quickstart article is open.
  const quickstartModels = usePlazaModels(
    { page: 1, page_size: 1, available_only: 1, chat_completions_only: 1 },
    activeTab === "quickstart",
  );
  const exampleModel = quickstartModels.isSuccess
    ? quickstartModels.data.items.find(
        (row) => row.is_available && row.supports_chat_completions,
      )
    : undefined;
  const exampleModelId = exampleModel?.id ?? "<MODEL_ID>";
  const quickstartModelNote = exampleModel
    ? text(
        `示例使用目录中支持 Chat Completions 的 ${exampleModelId}。实际调用取决于你的服务分组和密钥授权。`,
        `This example uses ${exampleModelId} from the catalog for Chat Completions. Your service group and API key determine access.`,
        `يستخدم المثال ${exampleModelId} من الدليل لإكمال المحادثة. يعتمد الوصول على مجموعة الخدمة ومفتاح API الخاص بك.`,
      )
    : quickstartModels.isPending
      ? text(
          "正在读取模型目录，示例暂用占位标识 <MODEL_ID>。",
          "Loading the model catalog. The example uses the placeholder <MODEL_ID> for now.",
          "جارٍ تحميل دليل النماذج. يستخدم المثال مؤقتًا العنصر النائب <MODEL_ID>.",
        )
      : quickstartModels.isError
        ? text(
            "模型目录加载失败，示例暂用占位标识 <MODEL_ID>。",
            "The model catalog could not be loaded. The example uses the placeholder <MODEL_ID>.",
            "تعذر تحميل دليل النماذج. يستخدم المثال العنصر النائب <MODEL_ID>.",
          )
        : quickstartModels.data?.has_available_models
          ? text(
              "当前目录暂无支持 Chat Completions 的可用聊天模型。请用实际可调用的聊天模型替换 <MODEL_ID>。",
              "The catalog has no available Chat Completions model. Replace <MODEL_ID> with a chat model you can call.",
              "لا يتوفر نموذج لإكمال المحادثة في الدليل. استبدل <MODEL_ID> بنموذج محادثة يمكنك استدعاؤه.",
            )
          : text(
              "当前目录暂无可用模型。示例中的 <MODEL_ID> 是占位标识。",
              "The catalog has no available models. <MODEL_ID> is a placeholder.",
              "لا توجد نماذج متاحة في الدليل. <MODEL_ID> عنصر نائب.",
            );
  const current = articles.find((article) => article.id === activeTab)!;
  const cursorLead = text(
    "在 Cursor 中使用自己的网关密钥接入兼容 Chat Completions 的聊天模型。请先创建具有目标模型权限的密钥，并确认该模型在所选服务分组中有可用渠道。",
    "Use your gateway key in Cursor with a Chat Completions-compatible chat model. First create a key authorized for the target model and confirm an available channel in the selected service group.",
    "استخدم مفتاح البوابة في Cursor مع نموذج محادثة متوافق مع Chat Completions. أنشئ أولًا مفتاحًا مصرحًا له بالنموذج المطلوب وتأكد من وجود قناة متاحة في مجموعة الخدمة المختارة.",
  );
  const cursorSteps = [
    text(
      "打开 Cursor Settings → Models，在 API Keys 中将自己的网关密钥填入 OpenAI API Key 并保存；下方占位符不能用于认证。",
      "Open Cursor Settings → Models. Under API Keys, enter your gateway key in OpenAI API Key and save it; the placeholder below is not a credential.",
      "افتح Cursor Settings → Models. ضمن API Keys أدخل مفتاح البوابة في OpenAI API Key واحفظه؛ العنصر النائب أدناه ليس مفتاحًا صالحًا.",
    ),
    text(
      `启用 Override OpenAI Base URL，填写 ${placeholders.apiBase}。保留末尾 /v1，不要追加 /chat/completions。若没有该选项，请核对 Cursor 版本、套餐及团队的自带密钥设置。`,
      `Enable Override OpenAI Base URL and enter ${placeholders.apiBase}. Keep the trailing /v1; do not append /chat/completions. If the option is missing, check your Cursor version, plan, and team settings for custom keys.`,
      `فعّل Override OpenAI Base URL وأدخل ${placeholders.apiBase}. احتفظ باللاحقة /v1 ولا تضف /chat/completions. إن غاب الخيار فتحقق من إصدار Cursor والخطة وإعدادات الفريق للمفاتيح الخاصة.`,
    ),
    text(
      "使用 Add Custom Model 添加并启用已授权的准确模型标识（下方 gpt-4.1 仅为示例），然后在聊天模型选择器中选中它，发送一条简短消息。",
      "Use Add Custom Model to add and enable the exact authorized model ID (gpt-4.1 below is an example), then select it in the chat model picker and send a short message.",
      "استخدم Add Custom Model لإضافة معرّف النموذج المصرح به بدقة وتفعيله (gpt-4.1 أدناه مثال)، ثم اختره من قائمة نماذج المحادثة وأرسل رسالة قصيرة.",
    ),
  ];
  const cursorBoundary = text(
    "该指南覆盖兼容聊天配置；网关已有前台 Responses（响应接口），其支持范围见对应指南，Cursor Agent 尚待真实客户端验收。Tab 补全使用 Cursor 自带模型。Cursor 请求经其服务器转发，网关地址须可从公网访问。",
    "This guide covers compatible chat configuration. The gateway also supports foreground Responses; see its guide for supported features. Cursor Agent still requires real-client verification. Tab completion uses Cursor's own models. Cursor routes requests through its servers, so the gateway must be publicly reachable.",
    "يغطي الدليل إعداد المحادثة المتوافقة. تدعم البوابة أيضًا Responses الأمامية؛ راجع دليلها للقدرات المتاحة. لا يزال Cursor Agent بحاجة إلى التحقق بالعميل الفعلي. يستخدم إكمال Tab نماذج Cursor الخاصة. تمر الطلبات عبر خوادم Cursor، ولذلك يجب أن تكون البوابة متاحة عبر الإنترنت.",
  );
  const cursorTroubleshooting = text(
    "连接失败时先用 Chat Completions 指南的 cURL 验证同一密钥、地址和模型：401 检查密钥，403 检查授权或额度，503 检查渠道。cURL 成功但 Cursor 失败时，再核对自带密钥开关、自定义地址和所选模式。",
    "If connection fails, first test the same key, base URL, and model with the Chat Completions guide's cURL: check the key for 401, authorization or quota for 403, and channels for 503. If cURL succeeds but Cursor fails, check the custom-key toggle, base URL override, and selected mode.",
    "إذا فشل الاتصال فاختبر أولًا المفتاح والعنوان والنموذج نفسيهما باستخدام cURL في دليل Chat Completions: تحقق من المفتاح عند 401، والتفويض أو الحصة عند 403، والقنوات عند 503. إذا نجح cURL وفشل Cursor فتحقق من تفعيل المفتاح الخاص وتجاوز العنوان والوضع المختار.",
  );
  const geminiLead = text(
    "调用 Gemini 文本模型时，可使用网关的 POST /v1/chat/completions 兼容入口。示例使用 Bearer 密钥、gemini-2.5-pro 模型和 messages；实际调用仍要求密钥授权及匹配的可用渠道。",
    "Call Gemini text models through the gateway's compatible POST /v1/chat/completions endpoint. The example uses a Bearer key, gemini-2.5-pro, and messages; calls still require key authorization and a matching available channel.",
    "استدعِ نماذج Gemini النصية عبر نقطة POST /v1/chat/completions المتوافقة في البوابة. يستخدم المثال مفتاح Bearer ونموذج gemini-2.5-pro وحقل messages؛ وتظل المكالمات بحاجة إلى تفويض المفتاح وقناة متاحة مطابقة.",
  );
  const geminiBoundary = text(
    "兼容聊天入口继续使用 messages 与 Bearer 密钥；原生 contents 和 x-goog-api-key 用于上方 /v1beta/models 路径。请选择与请求格式匹配的入口。",
    "The compatible chat endpoint uses messages and a Bearer key. Native contents and x-goog-api-key use the /v1beta/models path above. Choose the endpoint that matches your request format.",
    "تستخدم نقطة المحادثة المتوافقة messages ومفتاح Bearer. يستخدم contents الأصلي وx-goog-api-key مسار /v1beta/models أعلاه. اختر النقطة المطابقة لصيغة طلبك.",
  );
  const geminiResponseNote = text(
    "stream: false 按 Chat Completions 的 choices[].message.content 读取文本，而非 Gemini 原生 candidates 结构。设置 stream: true 时同样按 Chat Completions 的 SSE 格式读取增量内容。",
    "With stream: false, read text from Chat Completions choices[].message.content, not the native Gemini candidates structure. With stream: true, read incremental content using the Chat Completions SSE format as well.",
    "مع stream: false اقرأ النص من choices[].message.content في Chat Completions وليس من بنية candidates الأصلية لـ Gemini. ومع stream: true اقرأ المحتوى التدريجي بصيغة SSE الخاصة بـ Chat Completions أيضًا.",
  );
  const anthropicLead = text(
    "POST /v1/messages 使用 Anthropic 消息格式。示例提供 model、messages、max_tokens 和 stream: false；system 放在顶层，用户消息放在 messages 数组中。请选择密钥已授权且支持该协议的模型。",
    "POST /v1/messages uses the Anthropic message format. The example provides model, messages, max_tokens, and stream: false, with a top-level system field and user messages in the messages array. Choose an authorized model that supports this protocol.",
    "يستخدم POST /v1/messages صيغة رسائل Anthropic. يوفر المثال model وmessages وmax_tokens وstream: false، مع حقل system في المستوى الأعلى ورسائل المستخدم في مصفوفة messages. اختر نموذجًا مصرحًا به يدعم هذا البروتوكول.",
  );
  const anthropicAuth = text(
    "示例使用 x-api-key，并携带 anthropic-version。网关也接受 Authorization: Bearer 认证，选择一种认证方式即可；密钥的模型范围、分组及额度限制仍然生效。",
    "The example uses x-api-key and includes anthropic-version. The gateway also accepts Authorization: Bearer; use one authentication style. Key model scope, service group, and quota limits still apply.",
    "يستخدم المثال x-api-key ويتضمن anthropic-version. تقبل البوابة أيضًا Authorization: Bearer؛ استخدم طريقة مصادقة واحدة. تظل قيود النماذج ومجموعة الخدمة والحصة سارية.",
  );
  const anthropicResponseNote = text(
    "非流式响应的文本位于 content 数组中 type 为 text 的块的 text 字段，stop_reason 表示结束原因。下方仅为格式示例；这不是 Chat Completions 的 choices 结构。",
    "In a non-streaming response, read text from the text field of content blocks whose type is text. stop_reason describes why generation ended. The example below illustrates the format; it is not the Chat Completions choices structure.",
    "في الاستجابة غير المتدفقة اقرأ النص من حقل text في كتل content التي يكون نوعها text. يوضح stop_reason سبب انتهاء التوليد. المثال أدناه يوضح الصيغة؛ وهي تختلف عن بنية choices في Chat Completions.",
  );
  const anthropicStreaming = text(
    "设置 stream: true 后按 SSE 事件处理：在 content_block_delta 中读取 delta.text，以 message_stop 结束。不要按 Chat Completions 的 choices[].delta.content 或 [DONE] 标记解析该协议。",
    "With stream: true, handle SSE events: read delta.text from content_block_delta and finish at message_stop. Do not parse this protocol using Chat Completions choices[].delta.content or the [DONE] marker.",
    "مع stream: true عالج أحداث SSE: اقرأ delta.text من content_block_delta وانتهِ عند message_stop. لا تستخدم choices[].delta.content أو علامة [DONE] الخاصة بـ Chat Completions لتحليل هذا البروتوكول.",
  );
  const chatLead = text(
    "POST /v1/chat/completions 接收 model 与 messages。下方使用已授权的文本模型、用户消息和 max_tokens 输出上限，发送一个非流式请求。",
    "POST /v1/chat/completions accepts model and messages. The example sends a non-streaming request using an authorized text model, a user message, and a max_tokens output limit.",
    "يستقبل POST /v1/chat/completions حقلي model وmessages. يرسل المثال طلبًا غير متدفق باستخدام نموذج نصي مصرح به ورسالة مستخدم وحد إخراج max_tokens.",
  );
  const chatResponseNote = text(
    "stream: false 返回完整 JSON，文本结果位于 choices[].message.content，finish_reason 表示结束原因。下方仅为响应格式示例，实际内容由模型生成。",
    "stream: false returns a complete JSON response. Read text from choices[].message.content and the completion reason from finish_reason. The response below is illustrative; actual content is generated by the model.",
    "تعيد stream: false استجابة JSON كاملة. اقرأ النص من choices[].message.content وسبب الانتهاء من finish_reason. الاستجابة أدناه توضيحية؛ يولد النموذج المحتوى الفعلي.",
  );
  const chatStreaming = text(
    "需要流式输出时设置 stream: true，按 text/event-stream 的 data: 事件读取增量内容 choices[].delta.content，遇到 data: [DONE] 结束。不要将整段事件流作为单个 JSON 解析；模型协议、能力及密钥授权仍须匹配。",
    "For streaming, set stream: true and read incremental content from choices[].delta.content in text/event-stream data: events until data: [DONE]. Do not parse the entire event stream as one JSON value. The model protocol, capabilities, and key authorization must still match.",
    "للبث اضبط stream: true واقرأ المحتوى التدريجي من choices[].delta.content في أحداث data: من نوع text/event-stream حتى data: [DONE]. لا تحلل تدفق الأحداث كله كقيمة JSON واحدة. يجب أن يتوافق بروتوكول النموذج وقدراته وتفويض المفتاح.",
  );
  const modelsLead = text(
    "GET /v1/models 返回当前密钥所用服务分组中已启用的模型标识。调用模型时，将选定的 data[].id 填入请求的 model 字段。",
    "GET /v1/models lists enabled model IDs in the service group used by the current key. Set the request's model field to the selected data[].id.",
    "يعرض GET /v1/models معرّفات النماذج المفعّلة في مجموعة الخدمة التي يستخدمها المفتاح الحالي. ضع قيمة data[].id المختارة في حقل model للطلب.",
  );
  const modelsScope = text(
    "列表按服务分组生成，不会按密钥的模型白名单逐项过滤。出现在列表中不表示该密钥获准调用，也不保证请求时有可用渠道；实际请求仍须通过授权与运行状态检查。",
    "The list is scoped to the service group, without filtering each entry against the key's model allowlist. A listed model does not guarantee key authorization or channel availability; requests still undergo authorization and runtime checks.",
    "تقتصر القائمة على مجموعة الخدمة ولا تُصفّى حسب قائمة النماذج المسموح بها للمفتاح. ظهور نموذج لا يضمن تفويض المفتاح أو توفر قناة؛ تظل الطلبات خاضعة لفحوص التفويض وحالة التشغيل.",
  );
  const modelsResponseNote = text(
    "下方 JSON 仅为格式示例，实际 data 可能为空。owned_by 是网关标记，created: 0 不是模型发布日期。",
    "The JSON below illustrates the response format; data may be empty. owned_by is a gateway label, and created: 0 is not the model's release date.",
    "يوضح JSON أدناه صيغة الاستجابة فقط وقد تكون data فارغة. الحقل owned_by هو تسمية للبوابة، وcreated: 0 ليس تاريخ إصدار النموذج.",
  );

  // Article search: full-text match against title, keywords, and article body.
  const articleKeywords: Record<ArticleId, string[]> = {
    codex: ["codex", "config.toml", "model_provider", "编程工具"],
    "gemini-cli": [
      "gemini cli",
      "gemini_api_key",
      "google_gemini_base_url",
      "powershell",
      "命令行工具",
    ],
    quickstart: [
      "curl",
      "python",
      "node",
      "api key",
      "base url",
      "getting started",
      "快速开始",
      "入门",
      "创建密钥",
    ],
    auth: [
      "authentication",
      "authorization",
      "bearer",
      "token",
      "api key",
      "认证",
      "授权",
      "密钥",
      "bearer",
    ],
    tiers: [
      "service tier",
      "group",
      "ultra",
      "pro",
      "standard",
      "lite",
      "分组",
      "等级",
      "服务",
    ],
    claudeCode: [
      "claude",
      "anthropic",
      "codex",
      "cursor",
      "gemini",
      "工具集成",
      "claude code",
      "编程工具",
    ],
    cursor: ["cursor setup", "Cursor 接入指南", "إعداد Cursor"],
    errors: [
      "error",
      "400",
      "401",
      "403",
      "429",
      "502",
      "503",
      "错误",
      "错误码",
      "故障排除",
    ],
    billing: [
      "billing",
      "quota",
      "cost",
      "charge",
      "balance",
      "top-up",
      "计费",
      "费用",
      "余额",
      "充值",
    ],
    protocols: [
      "protocol",
      "endpoint",
      "api",
      "curl",
      "url",
      "path",
      "协议",
      "端点",
      "路径",
      "接口",
    ],
    models: ["model list", "/v1/models", "模型列表", "قائمة النماذج"],
    "chat-completions": [
      "chat completions",
      "/v1/chat/completions",
      "聊天补全",
      "إكمال المحادثات",
    ],
    responses: ["responses", "codex", "/v1/responses", "响应接口"],
    anthropic: [
      "anthropic messages",
      "/v1/messages",
      "消息协议",
      "رسائل Anthropic",
    ],
    gemini: [
      "gemini compatibility",
      "Gemini 兼容接入",
      "الوصول المتوافق إلى Gemini",
    ],
    routing: [
      "routing",
      "authorization",
      "group",
      "model",
      "allowlist",
      "auto",
      "路由",
      "授权",
      "分组",
      "白名单",
    ],
    limits: [
      "limit",
      "rate",
      "quota",
      "concurrency",
      "throttle",
      "配额",
      "限流",
      "并发",
      "额度",
    ],
    faq: ["faq", "question", "answer", "常见问题", "问题", "解答"],
  };
  const renderArticle = (articleId: ArticleId) => (
    <>
      {articleId === "quickstart" && (
        <>
          <p className="docs-lead">
            {text(
              "创建密钥、选择模型、验证调用。从第一次接入开始，让配置与结果都可检查。",
              "Create a key, choose a model, and verify your first request with inspectable configuration and results.",
              "أنشئ مفتاحًا واختر نموذجًا وتحقق من طلبك الأول بإعداد ونتائج قابلة للفحص.",
            )}
          </p>
          <h2>
            {text(
              "1. 创建接入密钥",
              "1. Create an API key",
              "1. إنشاء مفتاح وصول",
            )}
          </h2>
          <p>
            {text("前往 ", "Open ", "افتح ")}
            <Link to="/console/keys">
              {text("API 密钥管理", "API key management", "إدارة مفاتيح API")}
            </Link>
            {text(
              " 选择服务分组和授权模型，按用途设置名称、消费额度、有效期与来源 IP 白名单。创建完成后请立即复制密钥并保存在环境变量中。",
              " to choose a service group and authorized models. Set a name, budget, expiry, and source IP allowlist. Save the key immediately and load it through an environment variable.",
              " لاختيار مجموعة الخدمة والنماذج المصرح بها. حدد الاسم والميزانية والصلاحية وعناوين IP المسموحة. احفظ المفتاح فورًا واستخدم متغير بيئة.",
            )}
          </p>
          <Button asChild variant="primary" className="docs-create-key">
            <Link to="/console/keys?create=1">
              <KeyRound size={15} aria-hidden="true" />
              {text("创建密钥", "Create key", "إنشاء مفتاح")}
            </Link>
          </Button>
          <h2>
            {text(
              "2. 替换基础地址与密钥",
              "2. Set the base URL and key",
              "2. تعيين العنوان والمفتاح",
            )}
          </h2>
          <p>
            {text(
              "将 OpenAI 兼容客户端或 SDK 的基础地址指向实际网关（示例 ",
              "Point your OpenAI-compatible client or SDK at your actual gateway (example: ",
              "وجّه عميل OpenAI المتوافق أو SDK إلى بوابتك الفعلية (مثال: ",
            )}
            <code dir="ltr">{placeholders.apiBase}</code>
            {text(
              "），通过环境变量 ",
              "), and supply the key with ",
              ") ومرر المفتاح عبر ",
            )}
            <code dir="ltr">MYAPIS_API_KEY</code>
            {text(
              " 传入密钥。模型字段填写密钥已授权的实际模型标识。",
              ". Use an actual model ID authorized for the key.",
              ". استخدم معرّف نموذج فعليًا مصرحًا به للمفتاح.",
            )}
          </p>
          <CodeBlock
            key={exampleModelId}
            title={text("调用示例", "Request example", "مثال الطلب")}
            examples={quickstartExamples(exampleModelId)}
          />
          <h2>
            {text(
              "3. 准备余额并验证调用",
              "3. Fund and verify a request",
              "3. تجهيز الرصيد والتحقق من الطلب",
            )}
          </h2>
          <p>
            {text(
              "示例域名须替换为你的实际网关。请核对账号余额、密钥分组与模型授权，再发送一条简短请求；真实调用会产生费用。",
              "Replace the example domain with your gateway. Check funds, the key group, and model permissions before sending a short request; actual requests incur usage charges.",
              "استبدل نطاق المثال ببوابتك. تحقق من الرصيد ومجموعة المفتاح وصلاحيات النموذج قبل إرسال طلب قصير؛ الطلبات الفعلية تُحتسب عليها رسوم.",
            )}
          </p>
          <p
            className="docs-model-note"
            role={quickstartModels.isError ? "alert" : "status"}
          >
            {quickstartModelNote}
          </p>
          {quickstartModels.isError && (
            <Button
              size="small"
              disabled={quickstartModels.isFetching}
              onClick={() => void quickstartModels.refetch()}
            >
              {text(
                "重试加载目录",
                "Retry loading the catalog",
                "إعادة تحميل الدليل",
              )}
            </Button>
          )}
          <p>
            <Link to="/console/billing">
              {text("查看余额与充值", "Balance and top-up", "الرصيد والشحن")}
            </Link>
            {" · "}
            <Link
              to={`/console/playground?${new URLSearchParams(exampleModel ? { model: exampleModelId } : {})}`}
            >
              {text("前往调试台", "Open playground", "فتح ساحة التجربة")}
            </Link>
          </p>
          <h2>
            {text(
              "4. 查看用量与费用",
              "4. Check usage and charges",
              "4. مراجعة الاستخدام والرسوم",
            )}
          </h2>
          <p>
            {text(
              "调用后核对返回结果、用量与计费记录。请求失败时，根据错误码检查密钥、授权、余额及模型可用性。",
              "After a request, inspect its output, usage, and billing record. On failure, use the error code to check the key, permissions, funds, and model availability.",
              "بعد الطلب راجع النتيجة والاستخدام وسجل الفوترة. عند الفشل استخدم رمز الخطأ لفحص المفتاح والصلاحيات والرصيد وتوفر النموذج.",
            )}
          </p>
          <p>
            <Link to="/console/usage/logs?scope=mine">
              {text(
                "查看我的调用明细",
                "View my request details",
                "تفاصيل طلباتي",
              )}
            </Link>
            {" · "}
            <Link state={state} to="/docs/errors">
              {text("错误码说明", "Error codes", "رموز الأخطاء")}
            </Link>
          </p>
        </>
      )}
      {articleId === "cursor" && (
        <>
          <p className="docs-lead">{cursorLead}</p>
          <ol className="docs-steps">
            {cursorSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <CodeBlock title="Cursor Settings → Models" code={cursorSettings} />
          <div className="docs-callout">
            <p>{cursorBoundary}</p>
          </div>
          <p>{cursorTroubleshooting}</p>
          <p>
            <Link state={state} to="/docs?article=chat-completions">
              {text(
                "查看 Chat Completions 请求示例",
                "Read the Chat Completions request example",
                "اقرأ مثال طلب Chat Completions",
              )}
            </Link>
          </p>
          <p>
            <a
              href="https://cursor.com/help/models-and-usage/api-keys"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "Cursor 官方密钥说明",
                "Cursor API key documentation",
                "وثائق مفاتيح Cursor",
              )}
            </a>
            {" · "}
            <a
              href="https://developers.cloudflare.com/ai-gateway/integrations/coding-agents/cursor/"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "自定义地址与模式兼容说明",
                "Custom base URL and mode compatibility",
                "توافق العنوان المخصص والأوضاع",
              )}
            </a>
          </p>
        </>
      )}
      {articleId === "gemini" && (
        <>
          <p className="docs-lead">{nativeGemini.lead}</p>
          <CodeBlock title="Gemini REST" code={nativeGemini.example} />
          <p>{nativeGemini.response}</p>
          <div className="docs-callout">
            <p>{nativeGemini.streaming}</p>
          </div>
          <div className="docs-callout">
            <p>{nativeGemini.boundary}</p>
          </div>
          <p>
            <a
              href="https://ai.google.dev/api/generate-content"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "Gemini 官方接口参考",
                "Official Gemini API reference",
                "مرجع Gemini الرسمي",
              )}
            </a>
          </p>
          <h2>
            {text(
              "兼容聊天接入",
              "Compatible chat API",
              "واجهة المحادثة المتوافقة",
            )}
          </h2>
          <p className="docs-lead">{geminiLead}</p>
          <CodeBlock title="POST /v1/chat/completions" code={geminiExample} />
          <div className="docs-callout">
            <p>{geminiBoundary}</p>
          </div>
          <p>{geminiResponseNote}</p>
          <Link state={state} to="/docs?article=chat-completions">
            {text(
              "查看 Chat Completions 格式",
              "Read the Chat Completions format",
              "اقرأ صيغة Chat Completions",
            )}
          </Link>
        </>
      )}
      {articleId === "responses" && (
        <>
          <p className="docs-lead">{responses.lead}</p>
          <CodeBlock title="POST /v1/responses" code={responses.request} />
          <p>{responses.response}</p>
          <div className="docs-callout">
            <p>{responses.streaming}</p>
          </div>
          <p>{responses.retrieval}</p>
          <CodeBlock title="GET /v1/responses/{id}" code={responses.retrieve} />
          <p>{responses.indexStatus}</p>
          <div className="docs-callout">
            <p>{responses.boundary}</p>
          </div>
          <h2>Codex</h2>
          <p>{responses.codex}</p>
          <CodeBlock title="config.toml" code={responses.config} />
          <p>
            <a
              href="https://developers.openai.com/api/docs/guides/streaming-responses"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "Responses 官方事件说明",
                "Official Responses event guide",
                "دليل أحداث Responses الرسمي",
              )}
            </a>
            {" · "}
            <a
              href="https://developers.openai.com/api/docs/guides/conversation-state"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "官方响应存储说明",
                "Official response storage guide",
                "دليل تخزين الاستجابات الرسمي",
              )}
            </a>
            {" · "}
            <a
              href="https://learn.chatgpt.com/docs/config-file/config-advanced"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "Codex 官方配置说明",
                "Official Codex configuration",
                "إعداد Codex الرسمي",
              )}
            </a>
          </p>
        </>
      )}
      {articleId === "anthropic" && (
        <>
          <p className="docs-lead">{anthropicLead}</p>
          <CodeBlock title="POST /v1/messages" code={anthropicExample} />
          <div className="docs-callout">
            <p>{anthropicAuth}</p>
          </div>
          <p>{anthropicResponseNote}</p>
          <CodeBlock
            title={text(
              "响应格式示例",
              "Example response",
              "مثال على الاستجابة",
            )}
            code={anthropicResponse}
          />
          <div className="docs-callout">
            <p>{anthropicStreaming}</p>
          </div>
        </>
      )}
      {articleId === "chat-completions" && (
        <>
          <p className="docs-lead">{chatLead}</p>
          <CodeBlock title="POST /v1/chat/completions" code={chatExample} />
          <p>{chatResponseNote}</p>
          <CodeBlock
            title={text(
              "响应格式示例",
              "Example response",
              "مثال على الاستجابة",
            )}
            code={chatResponse}
          />
          <div className="docs-callout">
            <p>{chatStreaming}</p>
          </div>
        </>
      )}
      {articleId === "models" && (
        <>
          <p className="docs-lead">{modelsLead}</p>
          <CodeBlock title="GET /v1/models" code={modelsExample} />
          <div className="docs-callout">
            <p>{modelsScope}</p>
          </div>
          <p>{modelsResponseNote}</p>
          <CodeBlock
            title={text(
              "响应格式示例",
              "Example response",
              "مثال على الاستجابة",
            )}
            code={modelsResponse}
          />
        </>
      )}
      {articleId === "auth" && (
        <>
          <p className="docs-lead">
            {text(
              "在一个地方管理密钥、访问范围与用量配额。",
              "Manage keys, access boundaries, and usage quotas in one place.",
              "أدر المفاتيح وحدود الوصول وحصص الاستخدام في مكان واحد.",
            )}
          </p>
          <div className="docs-info-grid">
            {[
              [
                text(
                  "妥善保存密钥",
                  "Store keys securely",
                  "احفظ المفاتيح بأمان",
                ),
                text(
                  "密钥创建后请及时保存，并通过环境变量加载。不要将密钥提交到代码仓库。",
                  "Save your key after creation and load it through environment variables. Keep it out of source control.",
                  "احفظ المفتاح واستخدم متغيرات البيئة. لا تضفه إلى مستودع الشفرة.",
                ),
              ],
              [
                text(
                  "按项目设置配额",
                  "Set project quotas",
                  "حدد حصص المشاريع",
                ),
                policy.quota,
              ],
              [
                text("限制访问来源", "Restrict access", "تقييد الوصول"),
                text(
                  "通过来源地址白名单限制密钥的访问范围，并定期检查调用记录。",
                  "Use an address allowlist to restrict key access and review request logs regularly.",
                  "استخدم قائمة العناوين المسموح بها وراجع سجلات الطلبات.",
                ),
              ],
            ].map(([title, description]) => (
              <section key={title}>
                <ShieldCheck size={20} />
                <h2>{title}</h2>
                <p>{description}</p>
              </section>
            ))}
          </div>
        </>
      )}
      {articleId === "claudeCode" && (
        <>
          <p className="docs-lead">{claudeCode.lead}</p>
          <div className="docs-callout">
            <BookOpen size={18} />
            <span>{claudeCode.endpoint}</span>
          </div>
          <h2>{text("环境变量", "Environment variables", "متغيرات البيئة")}</h2>
          <CodeBlock
            title={text("终端配置", "Terminal configuration", "إعداد الطرفية")}
            code={claudeCode.bash}
          />
          <CodeBlock title="PowerShell" code={claudeCode.powershell} />
          <CodeBlock
            title="POST /v1/messages · cURL"
            code={claudeCode.request}
          />
          <div className="docs-callout">
            <p>{claudeCode.boundary}</p>
          </div>
          <p>
            <a
              href="https://code.claude.com/docs/en/llm-gateway-connect"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "Claude Code 官方网关配置",
                "Official Claude Code gateway setup",
                "إعداد بوابة Claude Code الرسمي",
              )}
            </a>
            {" · "}
            <a
              href="https://code.claude.com/docs/en/llm-gateway-protocol"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "官方协议与能力要求",
                "Official protocol and capability requirements",
                "متطلبات البروتوكول والقدرات الرسمية",
              )}
            </a>
          </p>
          <Link className="docs-next-link" to="/console/keys">
            {t("createKeyWithModel")}
            <ArrowUpRight size={15} />
          </Link>
        </>
      )}
      {articleId === "tiers" && (
        <>
          <p className="docs-lead">
            {text(
              "按场景选择服务等级，平衡价格与服务目标。以下为演示配置，并非实测结果。",
              "Choose a service level for your workload. The following demo configuration describes targets, not measured results.",
              "اختر مستوى الخدمة المناسب. القيم التالية أهداف تجريبية وليست نتائج مقاسة.",
            )}
          </p>
          <div className="docs-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("tier")}</th>
                  <th>{text("价格系数", "Price multiplier", "معامل السعر")}</th>
                  <th>{t("target")}</th>
                  <th>{t("latency")}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["Ultra", "1.00×", "99.5%", "800 ms"],
                  ["Pro", "0.80×", "99.0%", "1500 ms"],
                  ["Standard", "0.60×", "97.5%", "3000 ms"],
                  ["Lite", "0.40×", "97.5%", "3000 ms"],
                ].map((row) => (
                  <tr key={row[0]}>
                    {row.map((value, i) => (
                      <td key={i}>{value}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Link className="docs-next-link" state={state} to="/models">
            {t("navModels")}
            <ArrowUpRight size={15} />
          </Link>
        </>
      )}
      {articleId === "errors" && (
        <>
          <p className="docs-lead">
            {text(
              "根据返回状态定位问题，再选择合适的恢复方式。",
              "Use the response status to identify issues and choose a recovery path.",
              "استخدم حالة الاستجابة لتحديد المشكلة وطريقة حلها.",
            )}
          </p>
          <div className="docs-errors">
            {[
              [
                "401",
                "missing_api_key",
                text(
                  "请求未携带 API 密钥。请在 Authorization 请求头中使用 Bearer token，或在 x-api-key 中传入密钥。",
                  "The request carried no API key. Send it as the Authorization Bearer token or via the x-api-key header.",
                  "لم يحمل الطلب مفتاح API. أرسله كرمز Bearer في ترويسة Authorization أو عبر ترويسة x-api-key.",
                ),
              ],
              [
                "401",
                "invalid_api_key",
                text(
                  "API 密钥无效或不存在。检查 Authorization 请求头中的 Bearer token 是否正确。",
                  "The API key is invalid or not found. Check the Bearer token in the Authorization header.",
                  "مفتاح API غير صالح أو غير موجود. تحقق من رمز Bearer في ترويسة Authorization.",
                ),
              ],
              [
                "401",
                "token_disabled",
                text(
                  "API 密钥已被禁用。在控制台的密钥管理中启用该密钥，或创建新密钥。",
                  "The API key has been disabled. Enable it in key management, or create a new key.",
                  "تم تعطيل مفتاح API. فعّله في إدارة المفاتيح أو أنشئ مفتاحًا جديدًا.",
                ),
              ],
              [
                "401",
                "token_expired",
                text(
                  "API 密钥已过期。创建新密钥或延长原密钥的有效期。",
                  "The API key has expired. Create a new key or extend its validity.",
                  "انتهت صلاحية مفتاح API. أنشئ مفتاحًا جديدًا أو مدّد صلاحيته.",
                ),
              ],
              [
                "402",
                "insufficient_balance",
                text(
                  "账户可用余额不足以完成预扣。请核对 API 可用余额与本次预算；发送上游之前被拒绝的请求不产生模型费用。",
                  "The account's available balance cannot cover the reservation. Check API funds and the request budget. A request rejected before an upstream call incurs no model usage charge.",
                  "رصيد الحساب المتاح لا يغطي الحجز. تحقق من رصيد API وميزانية الطلب. لا تُحتسب تكلفة نموذج لطلب رُفض قبل إرساله إلى المنبع.",
                ),
              ],
              [
                "403",
                "token_quota_exhausted",
                text(
                  "密钥额度不足。检查剩余额度、已配置的周期限额及 unlimited_quota；无限额密钥仍受账户余额、授权范围和限流约束。",
                  "The key quota is insufficient. Check remaining quota, configured period limits and unlimited_quota. Unlimited keys still require account funds, authorization and rate-limit eligibility.",
                  "حصة المفتاح غير كافية. تحقق من الحصة المتبقية وحدود الفترة المضبوطة وunlimited_quota. تظل المفاتيح غير المحدودة خاضعة لرصيد الحساب والصلاحيات وحدود المعدل.",
                ),
              ],
              [
                "403",
                "auto_group_empty",
                text(
                  "密钥使用 auto 分组，但 auto_groups 候选列表为空。配置实际可用的候选分组标识。",
                  "The key uses auto, but auto_groups is empty. Configure candidate group identifiers.",
                  "يستخدم المفتاح auto لكن قائمة auto_groups فارغة. اضبط معرّفات المجموعات المرشحة.",
                ),
              ],
              [
                "403",
                "group_not_available",
                text(
                  "当前服务分组没有已配置的计费倍率。请管理员检查分组与倍率配置。",
                  "The current service group has no configured billing ratio. Ask an administrator to check the group and ratio configuration.",
                  "لا يوجد مضاعف فوترة مضبوط لمجموعة الخدمة الحالية. اطلب من المسؤول التحقق من إعدادات المجموعة والمضاعف.",
                ),
              ],
              [
                "400",
                "invalid_request_body",
                text(
                  "请求体格式错误。检查 JSON / multipart 格式是否正确，以及必填字段是否缺失。",
                  "The request body is invalid. Check the JSON or multipart format and required fields.",
                  "نص الطلب غير صالح. تحقق من تنسيق JSON أو multipart والحقول المطلوبة.",
                ),
              ],
              [
                "400",
                "invalid_json",
                text(
                  "JSON 解析失败。确保请求体是有效的 JSON 文本。",
                  "JSON parsing failed. Ensure the body is valid JSON.",
                  "فشل تحليل JSON. تأكد من أن النص JSON صالح.",
                ),
              ],
              [
                "400",
                "invalid_multipart",
                text(
                  "multipart 表单解析失败。检查文件上传的表单格式。",
                  "Multipart form parsing failed. Check the file upload form format.",
                  "فشل تحليل نموذج multipart. تحقق من تنسيق نموذج رفع الملفات.",
                ),
              ],
              [
                "400",
                "model_required",
                text(
                  "缺少 model 字段。在请求中指定要调用的模型标识。",
                  "The model field is missing. Specify the model to call in the request.",
                  "حقل model مفقود. حدد النموذج المطلوب في الطلب.",
                ),
              ],
              [
                "429",
                "rate_limit_exceeded",
                text(
                  "请求频率超出限制。降低并发或等待窗口重置后重试。",
                  "Rate limit exceeded. Reduce concurrency or wait for the window to reset.",
                  "تم تجاوز حد المعدل. قلل التزامن أو انتظر إعادة تعيين النافذة.",
                ),
              ],
              [
                "408 / 502 / 503 / 504",
                "upstream_unavailable",
                text(
                  "上游服务不可用。只有协议允许且结果可安全重试时才尝试其他渠道；已执行的用量可能结算，最终费用请查看调用日志。",
                  "The upstream is unavailable. Other channels are tried only when the protocol and result permit safe retry. Incurred usage may be billed; check request logs for the final charge.",
                  "المنبع غير متاح. تُجرب قنوات أخرى فقط عندما يسمح البروتوكول والنتيجة بمحاولة آمنة. قد تُحاسب الاستخدامات المتحققة؛ راجع سجلات الطلبات.",
                ),
              ],
              [
                "4xx / 502",
                "upstream_credential_rejected / upstream_quota_exhausted / upstream_model_unavailable / upstream_rate_limited / upstream_request_rejected",
                text(
                  "分别表示上游凭据、额度、模型权限、频率或请求被拒绝。上游 401、403 转为 502；其他状态按响应保留。Retry-After 存在时应遵守，勿将供应商额度错误当作网关账户余额不足。",
                  "The provider rejected credentials, quota, model access, rate, or the request. Provider 401 and 403 become 502; other statuses are retained. Respect Retry-After when present. Provider quota errors do not mean the gateway account balance is insufficient.",
                  "رفض المزود بيانات الاعتماد أو الحصة أو الوصول للنموذج أو المعدل أو الطلب. تتحول 401 و403 إلى 502 وتبقى الحالات الأخرى. احترم Retry-After عند وجوده؛ حصة المزود ليست رصيد حساب البوابة.",
                ),
              ],
              [
                "502",
                "retry_budget_exhausted",
                text(
                  "重试预算已耗尽，不再尝试其他渠道。未使用的预扣按结算结果退还，请核对调用日志与 API 配额。",
                  "The retry budget is exhausted; no further channels are tried. Unused reservations are refunded according to settlement. Check request logs and API quota.",
                  "استُنفدت ميزانية المحاولة ولن تُجرب قنوات أخرى. يُرد الحجز غير المستخدم وفق التسوية؛ تحقق من سجلات الطلبات وحصة الواجهة.",
                ),
              ],
              [
                "502",
                "upstream_result_uncertain",
                text(
                  "上游结果不确定（请求可能已执行但结果未知）。为避免重复生成，不自动重试。请检查调用明细确认实际状态。",
                  "The upstream result is uncertain (the request may have executed but the result is unknown). No auto-retry to avoid duplicate generation. Check the request log for actual status.",
                  "نتيجة المنبع غير مؤكدة (قد يكون الطلب نُفذ دون معرفة النتيجة). لا إعادة محاولة تلقائية لتفادي التكرار. راجع سجل الطلبات للتأكد.",
                ),
              ],
              [
                "200 (SSE)",
                "upstream_response_incomplete / api_error / UNAVAILABLE",
                text(
                  "流式响应已开始后中断，HTTP 状态无法改写。OpenAI 返回错误数据帧，Claude 返回 error 事件，Gemini 返回原生错误对象；不补成功结束标记、不自动重放。已发生用量仍按最终账本结算。",
                  "After a stream starts, interruption cannot change its HTTP status. OpenAI receives an error data frame, Claude an error event, and Gemini a native error object. No successful terminal marker or automatic replay is added. Incurred usage settles through the final ledger.",
                  "بعد بدء البث لا يمكن تغيير حالة HTTP. يعيد OpenAI إطار خطأ وClaude حدث error وGemini كائن خطأ أصلياً، دون علامة نجاح أو إعادة تشغيل تلقائية. يُسوّى الاستخدام المتحقق في السجل النهائي.",
                ),
              ],
              [
                "503",
                "no_available_channel",
                text(
                  "当前没有可用渠道为该模型提供服务。可能是渠道被禁用或无匹配分组。请检查渠道和服务分组配置。",
                  "No available channel serves this model. The channel may be disabled or no group matches. Check channel and service group configuration.",
                  "لا توجد قناة متاحة لهذا النموذج. قد تكون معطلة أو لا تطابق المجموعة. تحقق من إعدادات القناة والمجموعة.",
                ),
              ],
              [
                "500",
                "pre_consume_failed",
                text(
                  "预扣额度时发生内部错误。请求未执行，不会产生费用。请稍后重试。",
                  "An internal error occurred during the quota pre-charge. The request was not executed and no charges apply. Retry later.",
                  "حدث خطأ داخلي أثناء حجز الحصة. لم يُنفذ الطلب ولا رسوم. أعد المحاولة لاحقًا.",
                ),
              ],
              [
                "500",
                "channel_selection_failed",
                text(
                  "渠道选择时发生内部错误。请稍后重试或联系管理员。",
                  "An internal error occurred during channel selection. Retry later or contact the administrator.",
                  "حدث خطأ داخلي أثناء اختيار القناة. أعد المحاولة لاحقًا أو اتصل بالمسؤول.",
                ),
              ],
            ].map(([status, code, description]) => (
              <section key={code}>
                <span>{status}</span>
                <div>
                  <code>{code}</code>
                  <p>{description}</p>
                </div>
              </section>
            ))}
          </div>
        </>
      )}
      {articleId === "billing" && (
        <>
          <div className="docs-callout">
            <p>{policy.wallet}</p>
          </div>
          <p className="docs-lead">
            {text(
              "账户余额、报表与调用明细使用不同的显示精度，便于阅读和核对。",
              "Balances, reports, and request details use different display precision for clarity and reconciliation.",
              "تستخدم الأرصدة والتقارير وتفاصيل الطلبات درجات مختلفة من الدقة.",
            )}
          </p>
          <div className="docs-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{text("位置", "View", "العرض")}</th>
                  <th>{text("显示精度", "Precision", "الدقة")}</th>
                  <th>{text("示例", "Example", "مثال")}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  [
                    text(
                      "API 可用余额",
                      "Available API balance",
                      "رصيد API المتاح",
                    ),
                    "4",
                    "$128.4000",
                  ],
                  [
                    text(
                      "精确金额与账本",
                      "Exact amounts and ledger",
                      "المبالغ الدقيقة ودفتر الحسابات",
                    ),
                    "9",
                    "$128.400000296",
                  ],
                  [
                    text(
                      "模拟充值金额",
                      "Simulated top-up amount",
                      "مبلغ الشحن التجريبي",
                    ),
                    "2",
                    "$100.00",
                  ],
                  [
                    text("用量报表", "Usage totals", "إجمالي الاستخدام"),
                    "4",
                    "$14.2850",
                  ],
                  [
                    text("单次调用", "Request logs", "سجلات الطلبات"),
                    "6",
                    "$0.001850",
                  ],
                  [
                    text("导出明细", "Export details", "تفاصيل التصدير"),
                    "9",
                    "$0.000000296",
                  ],
                ].map((row) => (
                  <tr key={row[0]}>
                    {row.map((value, i) => (
                      <td key={i}>{value}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {articleId === "protocols" && (
        <>
          <p className="docs-lead">
            {text(
              "平台支持多种 API 协议，下方表格列出各协议的端点地址与调用路径。",
              "The platform supports multiple API protocols. The table below lists each protocol's base URL and endpoint path.",
              "تدعم المنصة عدة بروتوكولات API. يسرد الجدول أدناه عنوان الأساس ومسار كل بروتوكول.",
            )}
          </p>
          <div className="docs-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{text("协议", "Protocol", "البروتوكول")}</th>
                  <th>Base URL</th>
                  <th>{text("路径", "Path", "المسار")}</th>
                  <th>{text("认证方式", "Auth", "المصادقة")}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  [
                    text(
                      "Chat Completions（OpenAI 兼容）",
                      "Chat Completions (OpenAI)",
                      "Chat Completions (OpenAI)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/chat/completions",
                    "Bearer token",
                  ],
                  [
                    "Responses",
                    placeholders.apiBase,
                    "/responses",
                    "Bearer token",
                  ],
                  [
                    "Gemini",
                    placeholders.apiBase.replace(/\/v1\/?$/, ""),
                    "/v1beta/models/{model}:generateContent",
                    "x-goog-api-key / Bearer",
                  ],
                  [
                    text(
                      "Messages（Anthropic 兼容）",
                      "Messages (Anthropic)",
                      "Messages (Anthropic)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/messages",
                    "Bearer token",
                  ],
                  [
                    text(
                      "Embeddings（OpenAI 兼容）",
                      "Embeddings (OpenAI)",
                      "Embeddings (OpenAI)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/embeddings",
                    "Bearer token",
                  ],
                  [
                    text(
                      "Images（OpenAI 兼容）",
                      "Images (OpenAI)",
                      "Images (OpenAI)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/images/generations",
                    "Bearer token",
                  ],
                  [
                    text(
                      "Audio TTS（OpenAI 兼容）",
                      "Audio TTS (OpenAI)",
                      "Audio TTS (OpenAI)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/audio/speech",
                    "Bearer token",
                  ],
                  [
                    text(
                      "Audio STT（OpenAI 兼容）",
                      "Audio STT (OpenAI)",
                      "Audio STT (OpenAI)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/audio/transcriptions",
                    "Bearer token",
                  ],
                  [
                    text(
                      "Video（任务提交+轮询）",
                      "Video (submit+poll)",
                      "Video (submit+poll)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/video/generations",
                    "Bearer token",
                  ],
                  [
                    text(
                      "Realtime（WebSocket）",
                      "Realtime (WebSocket)",
                      "Realtime (WebSocket)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/realtime",
                    "Bearer token",
                  ],
                  [
                    text(
                      "Models（模型列表）",
                      "Models (list)",
                      "Models (list)",
                    ),
                    "https://api.myapis.ai/v1",
                    "/models",
                    "Bearer token",
                  ],
                ].map(([protocol, baseUrl, path, auth], i) => (
                  <tr key={i}>
                    <td>{protocol}</td>
                    <td>
                      <code className="mono">{baseUrl}</code>
                    </td>
                    <td>
                      <code className="mono">{path}</code>
                    </td>
                    <td>{auth}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="docs-callout">
            <p>
              {text(
                "所有协议使用统一的 Bearer token 认证（API 密钥）。密钥在控制台的密钥管理中创建，具有授权模型范围限制。",
                "All protocols use unified Bearer token authentication (API key). Keys are created in the console's key management with authorized model scope limits.",
                "تستخدم جميع البروتوكولات مصادقة Bearer token الموحدة (مفتاح API). تُنشأ المفاتيح في إدارة المفاتيح بالوحدة التحكم مع حدود النماذج المصروح بها.",
              )}
            </p>
          </div>
        </>
      )}
      {articleId === "routing" && (
        <>
          <p className="docs-lead">
            {text(
              "模型授权和路由选择在密钥创建时配置。每个密钥绑定服务分组和模型范围。",
              "Model authorization and routing are configured at key creation. Each key binds to a service group and model scope.",
              "يتم تكوين تفويض النموذج والتوجيه عند إنشاء المفتاح. يرتبط كل مفتاح بمجموعة خدمة ونطاق نموذج.",
            )}
          </p>
          <div className="docs-callout">
            <p>
              {text(
                "路由流程：密钥认证 → 用户额度检查 → 密钥额度检查 → 渠道选择（按分组+模型匹配）→ 预扣额度 → 上游调用 → 结算或退款。",
                "Routing flow: key auth → user quota check → key quota check → channel selection (group + model match) → pre-charge → upstream call → settle or refund.",
                "تدفق التوجيه: مصادقة المفتاح → فحص حصة المستخدم → فحص حصة المفتاح → اختيار القناة (مطابقة المجموعة + النموذج) → الخصم المسبق → استدعاء المنبع → التسوية أو الاسترداد.",
              )}
            </p>
          </div>
          <h2>
            {text(
              "密钥授权范围",
              "Key authorization scope",
              "نطاق تفويض المفتاح",
            )}
          </h2>
          <div
            className="docs-table-wrap"
            role="region"
            tabIndex={0}
            aria-label={text(
              "密钥授权字段",
              "Key authorization fields",
              "حقول تفويض المفتاح",
            )}
          >
            <table>
              <thead>
                <tr>
                  <th>{text("字段", "Field", "الحقل")}</th>
                  <th>{text("说明", "Description", "الوصف")}</th>
                </tr>
              </thead>
              <tbody>
                {policy.tokenFields.map(([field, description]) => (
                  <tr key={field}>
                    <td>
                      <code>{field}</code>
                    </td>
                    <td>{description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {articleId === "limits" && (
        <>
          <div className="docs-callout">
            <p>{policy.defaults}</p>
          </div>
          <p className="docs-lead">
            {text(
              "平台对账户和密钥设有配额与速率限制，防止滥用并保障公平使用。",
              "The platform enforces quota and rate limits on accounts and keys to prevent abuse and ensure fair usage.",
              "تفرض المنصة حدود الحصة والمعدل على الحسابات والمفاتيح لمنع الإساءة وضمان الاستخدام العادل.",
            )}
          </p>
          <div
            className="docs-table-wrap"
            role="region"
            tabIndex={0}
            aria-label={text(
              "限流默认值",
              "Rate limit defaults",
              "حدود المعدل الافتراضية",
            )}
          >
            <table>
              <thead>
                <tr>
                  <th>{text("限制类型", "Limit type", "نوع الحد")}</th>
                  <th>{text("默认值", "Default", "الافتراضي")}</th>
                  <th>{text("说明", "Description", "الوصف")}</th>
                </tr>
              </thead>
              <tbody>
                {policy.rateRows.map(([label, value, description]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td className="mono">{value}</td>
                    <td>{description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="docs-callout">
            <div style={{ display: "grid", gap: 12, minWidth: 0 }}>
              <p>{policy.rateHelp}</p>
              <p>{policy.quota}</p>
            </div>
          </div>
        </>
      )}
      {articleId === "faq" && (
        <>
          <p className="docs-lead">
            {text(
              "关于平台使用的常见问题与解答。",
              "Frequently asked questions about the platform.",
              "الأسئلة الشائعة حول استخدام المنصة.",
            )}
          </p>
          {[
            {
              q: text(
                "密钥明文能在哪里看到？",
                "Where can I see the plaintext API key?",
                "أين يمكنني رؤية مفتاح API الصريح؟",
              ),
              a: text(
                "默认显示掩码（sk-****）。创建或重置后可查看明文，也可在密钥管理中验证当前账户密码后再次查看。请妥善保存。",
                "Keys are masked by default (sk-****). View the plaintext after creation or regeneration, or verify your current account password in key management to view it again. Store it securely.",
                "تظهر المفاتيح مقنّعة افتراضيًا (sk-****). يمكنك رؤية المفتاح الصريح بعد الإنشاء أو إعادة التعيين، أو التحقق من كلمة مرور الحساب الحالية في إدارة المفاتيح لعرضه مجددًا. احفظه بأمان.",
              ),
            },
            {
              q: text(
                "失败请求会扣费吗？",
                "Are failed requests charged?",
                "هل تُحاسب الطلبات الفاشلة؟",
              ),
              a: text(
                "请求在准入前被拒绝不扣费。已开始执行的请求可能按已产生的用量结算，包括 Responses 失败、取消或流中断；未使用的预扣差额会退还。请以调用日志为准。",
                "Requests rejected before admission are not charged. Requests that started execution may settle incurred usage, including failed, cancelled, or interrupted Responses. Unused reservations are refunded. Check request logs for the final bill.",
                "لا تُحاسب الطلبات المرفوضة قبل القبول. قد تُحاسب الطلبات التي بدأ تنفيذها حسب الاستخدام، بما فيها Responses الفاشلة أو الملغاة أو المنقطعة. تُسترد الحصة المحجوزة غير المستخدمة. راجع سجلات الطلبات للفاتورة النهائية.",
              ),
            },
            {
              q: text(
                "如何切换模型？",
                "How do I switch models?",
                "كيف أبدل النماذج؟",
              ),
              a: text(
                "OpenAI/Anthropic 请求修改正文的 model；Gemini 原生请求修改路径中的模型标识。模型须已获密钥授权，并有匹配协议与能力的可用渠道。",
                "For OpenAI/Anthropic, change the body model field. For native Gemini, change the model ID in the path. The key must authorize it and a channel must support the protocol and capabilities.",
                "غيّر model في جسم طلبات OpenAI/Anthropic، ومعرّف النموذج في مسار Gemini الأصلي. يجب أن يصرّح المفتاح بالنموذج وأن تتوفر قناة تدعم البروتوكول والقدرات.",
              ),
            },
            {
              q: text(
                "充值后多久到账？",
                "How long does top-up take?",
                "كم يستغرق الشحن؟",
              ),
              a: policy.wallet,
            },
          ].map(({ q, a }, i) => (
            <details key={i} className="docs-callout">
              <summary
                style={{
                  cursor: "pointer",
                  fontWeight: 600,
                  fontSize: "var(--text-sm)",
                }}
              >
                {q}
              </summary>
              <p
                style={{
                  marginTop: 8,
                  fontSize: "var(--text-sm)",
                  color: "var(--secondary)",
                }}
              >
                {a}
              </p>
            </details>
          ))}
        </>
      )}

      {articleId === "codex" && (
        <>
          <p className="docs-lead">
            {text(
              "使用已有 Responses 配置指南连接代码客户端。以下配置和兼容边界与 Responses 指南保持一致。",
              "Connect a coding client using the existing Responses configuration and compatibility boundaries.",
              "اربط عميل البرمجة باستخدام إعداد Responses وحدود التوافق الحالية.",
            )}
          </p>
          <h2>{text("配置客户端", "Client configuration", "إعداد العميل")}</h2>
          <p>{responses.codex}</p>
          <CodeBlock title="config.toml" code={responses.config} />
          <h2>
            {text("接口与兼容范围", "API compatibility", "توافق الواجهة")}
          </h2>
          <p>{responses.boundary}</p>
          <p>
            <Link state={state} to="/docs/responses">
              {text(
                "查看 Responses 接口说明",
                "Read the Responses guide",
                "دليل Responses",
              )}
            </Link>
          </p>
        </>
      )}
      {articleId === "gemini-cli" && (
        <>
          <p className="docs-lead">
            {text(
              "通过 Gemini 原生接口配置命令行客户端；先准备已获准使用 Gemini 模型的网关密钥。",
              "Configure the CLI for the native Gemini API using a gateway key authorized for your model.",
              "اضبط عميل سطر الأوامر لواجهة Gemini الأصلية بمفتاح بوابة مصرح به لنموذجك.",
            )}
          </p>
          <h2>
            {text("设置环境变量", "Environment variables", "متغيرات البيئة")}
          </h2>
          <CodeBlock
            title="Gemini CLI"
            examples={[
              {
                id: "bash",
                label: "Bash",
                code: `export GEMINI_API_KEY="$MYAPIS_API_KEY"\nexport GOOGLE_GEMINI_BASE_URL="${placeholders.apiBase.replace(/\/v1\/?$/, "")}"\nexport GOOGLE_GENAI_API_VERSION="v1beta"\nexport GEMINI_MODEL="YOUR_AUTHORIZED_GEMINI_MODEL"\ngemini`,
              },
              {
                id: "powershell",
                label: "PowerShell",
                code: `$env:GEMINI_API_KEY = $env:MYAPIS_API_KEY\n$env:GOOGLE_GEMINI_BASE_URL = "${placeholders.apiBase.replace(/\/v1\/?$/, "")}"\n$env:GOOGLE_GENAI_API_VERSION = "v1beta"\n$env:GEMINI_MODEL = "YOUR_AUTHORIZED_GEMINI_MODEL"\ngemini`,
              },
            ]}
          />
          <p>
            {text(
              "替换示例域名和模型标识，先在环境中设置自己的 MYAPIS_API_KEY。启动后选择 Use Gemini API key（使用 Gemini API 密钥）。",
              "Replace the example host/model and set MYAPIS_API_KEY first. Select Use Gemini API key when prompted.",
              "استبدل المضيف والنموذج واضبط MYAPIS_API_KEY أولًا. اختر Use Gemini API key عند الطلب.",
            )}
          </p>
          <h2>
            {text("验证兼容范围", "Verify compatibility", "التحقق من التوافق")}
          </h2>
          <p>
            {text(
              "请先通过 Gemini 原生接口验证同一地址、密钥和模型。配置示例不代表 CLI 的工具、多模态与完整会话已验收。",
              "Verify the same host, key, and model through the native Gemini API first. Configuration does not certify CLI tools, multimodal features, or complete sessions.",
              "تحقق من المضيف والمفتاح والنموذج عبر واجهة Gemini الأصلية أولًا. الإعداد لا يثبت اعتماد الأدوات أو الوسائط المتعددة أو الجلسات الكاملة.",
            )}
          </p>
          <p>
            <Link state={state} to="/docs/gemini">
              {text(
                "Gemini 原生接口",
                "Native Gemini API",
                "واجهة Gemini الأصلية",
              )}
            </Link>
            {" · "}
            <a
              href="https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md"
              target="_blank"
              rel="noreferrer"
            >
              {text("官方配置参考", "Official configuration", "الإعداد الرسمي")}
            </a>
            {" · "}
            <a
              href="https://github.com/google-gemini/gemini-cli/blob/main/docs/get-started/authentication.mdx"
              target="_blank"
              rel="noreferrer"
            >
              {text(
                "官方认证说明",
                "Official authentication",
                "المصادقة الرسمية",
              )}
            </a>
          </p>
        </>
      )}
    </>
  );
  const searchableArticles = useMemo(
    () =>
      new Map(
        articles.map((item) => [
          item.id,
          docsContentText(renderArticle(item.id)),
        ]),
      ),
    [lang, exampleModelId, quickstartModelNote],
  );
  const filteredArticles = articles.filter((item) =>
    matchesDocsSearch(
      searchQuery,
      item.title,
      searchableArticles.get(item.id) ?? "",
      articleKeywords[item.id],
    ),
  );
  if (!urlArticle || !validIds.includes(urlArticle as ArticleId))
    return <Navigate replace state={state} to="/docs/quickstart" />;
  return (
    <div className="brand-home public-refined docs-refined">
      <PublicHeader />
      <div className="docs-layout" data-has-outline={headings.length > 0}>
        <button
          type="button"
          className="docs-mobile-navigation"
          aria-expanded={navigationOpen}
          aria-controls="docs-navigation"
          onClick={() => setNavigationOpen(!navigationOpen)}
        >
          <span>
            {text("文档导航", "Documentation navigation", "تصفح الوثائق")}
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <aside
          className="docs-sidebar"
          id="docs-navigation"
          data-open={navigationOpen}
        >
          <form
            role="search"
            className="docs-search-box"
            onSubmit={(event) => {
              event.preventDefault();
              if (searchQuery.trim() && filteredArticles[0]) {
                setActiveTab(filteredArticles[0].id);
                setNavigationOpen(false);
              }
            }}
          >
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              maxLength={256}
              aria-label={text(
                "搜索文档正文、标题或错误码",
                "Search documentation text, titles, or error codes",
                "ابحث في النص والعناوين ورموز الأخطاء",
              )}
              placeholder={text(
                "搜索正文、标题或错误码",
                "Search text, title or error code",
                "ابحث في النص أو العنوان أو رمز الخطأ",
              )}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setSearchQuery("");
                } else if (event.key === "ArrowDown") {
                  event.preventDefault();
                  document
                    .querySelector<HTMLAnchorElement>("#docs-navigation nav a")
                    ?.focus();
                }
              }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={text(
                  "清空文档搜索",
                  "Clear documentation search",
                  "مسح البحث",
                )}
                onClick={() => setSearchQuery("")}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </form>
          {searchQuery && (
            <p className="docs-search-results" role="status">
              {filteredArticles.length
                ? text(
                    `找到 ${filteredArticles.length} 篇文档`,
                    `${filteredArticles.length} matching articles`,
                    `${filteredArticles.length} مستندًا مطابقًا`,
                  )
                : text(
                    "未找到匹配的文档",
                    "No matching docs",
                    "لا مستندات مطابقة",
                  )}
            </p>
          )}
          <nav aria-label={t("navDocs")}>
            {navigationGroups.map((group) => {
              const items = group.articles
                .map((id) =>
                  filteredArticles.find((article) => article.id === id),
                )
                .filter((item) => !!item);
              return (
                items.length > 0 && (
                  <section className="docs-nav-group" key={group.id}>
                    <h2>{group.title}</h2>
                    {items.map((item) => (
                      <Link
                        key={item.id}
                        data-doc-article={item.id}
                        to={{
                          pathname: `/docs/${item.id === "claudeCode" ? "claude-code" : item.id}`,
                          search,
                        }}
                        state={state}
                        aria-current={
                          activeTab === item.id ? "page" : undefined
                        }
                        onClick={() => setNavigationOpen(false)}
                      >
                        {item.title}
                      </Link>
                    ))}
                  </section>
                )
              );
            })}
          </nav>
        </aside>
        <main ref={article} className="docs-article">
          <div className="docs-breadcrumb">{currentGroup.title}</div>
          <h1>{current.title}</h1>
          {headings.length > 0 && (
            <details className="docs-mobile-outline">
              <summary>
                {text("本页内容", "On this page", "في هذه الصفحة")}
              </summary>
              <nav
                aria-label={text("本页内容", "On this page", "في هذه الصفحة")}
              >
                {headings.map((heading) => (
                  <Link
                    key={heading.id}
                    to={{ search, hash: "#" + heading.id }}
                    state={state}
                    aria-current={
                      currentHeading === heading.id ? "location" : undefined
                    }
                    onClick={(event) =>
                      event.currentTarget
                        .closest("details")
                        ?.removeAttribute("open")
                    }
                  >
                    {heading.label}
                  </Link>
                ))}
              </nav>
            </details>
          )}
          <div className="docs-body" key={activeTab}>
            {renderArticle(activeTab)}
          </div>
          <footer className="docs-article-footer">
            {text(
              "MyAPIs开发者文档 · 产品演示",
              "MyAPIs developer documentation · Product preview",
              "وثائق مطوري MyAPIs · معاينة المنتج",
            )}
          </footer>
        </main>
        {headings.length > 0 && (
          <nav className="docs-outline" aria-labelledby="docs-outline-title">
            <strong id="docs-outline-title">
              {lang === "ko"
                ? "이 페이지에서"
                : text("本页内容", "On this page", "في هذه الصفحة")}
            </strong>
            {headings.map(({ id, label }) => (
              <Link
                key={id}
                to={{ search, hash: "#" + id }}
                state={state}
                aria-current={currentHeading === id ? "location" : undefined}
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}
