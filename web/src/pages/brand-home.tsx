import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  KeyRound,
  Terminal,
  BarChart3,
  Copy,
  Check,
} from "lucide-react";
import { PublicHeader } from "../components/product-shell";
import { HomePortal } from "../components/home-portal";
import { BrandMark } from "../components/brand";
import { Button } from "../components/ui/button";
import { CatalogPriceSummary } from "../components/catalog-price-summary";
import { usePreferences } from "../lib/preferences";
import { usePlazaModels, plazaToDirectoryModel } from "../lib/api/plaza";
import { localizedVendorName } from "../lib/vendor-labels";
import { useModelPricing } from "../lib/model-pricing";
import { copyToClipboard } from "../lib/clipboard";
import AuthDialog from "./auth/auth-dialog";
import "../components/home-redesign.css";
import "../components/reference-home.css";

export default function BrandHome() {
  const language = usePreferences((s) => s.language);
  const text = (zh: string, en: string, ar: string, ko: string) =>
    language === "zh"
      ? zh
      : language === "ar"
        ? ar
        : language === "ko"
          ? ko
          : en;
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [codeTab, setCodeTab] = useState("curl");
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const catalog = usePlazaModels({ page_size: 4, available_only: 1 });
  const config = useModelPricing((s) => s.config);
  const steps = [
    {
      icon: KeyRound,
      title: text("创建密钥", "Create a key", "أنشئ مفتاحاً", "키 만들기"),
      body: text(
        "从明确的授权开始",
        "Start with clear access",
        "ابدأ بصلاحيات واضحة",
        "명확한 권한으로 시작",
      ),
      to: "/console/keys",
      fields: [
        text(
          "授权模型",
          "Authorized models",
          "النماذج المصرح بها",
          "허용된 모델",
        ),
        text("消费额度", "Spending limit", "حد الإنفاق", "지출 한도"),
        text(
          "有效期与来源限制",
          "Expiry and IP restrictions",
          "الصلاحية وعناوين المصدر",
          "유효기간 및 IP 제한",
        ),
      ],
    },
    {
      icon: Terminal,
      title: text("调试模型", "Test a model", "اختبر النموذج", "모델 테스트"),
      body: text(
        "让第一条请求跑起来",
        "Make your first request",
        "أرسل طلبك الأول",
        "첫 요청 보내기",
      ),
      to: "/console/playground",
      fields: [
        text(
          "选择密钥与协议",
          "Select a key and protocol",
          "اختر المفتاح والبروتوكول",
          "키 및 프로토콜 선택",
        ),
        text(
          "显式选择模型",
          "Choose the model explicitly",
          "حدد النموذج بوضوح",
          "모델 직접 선택",
        ),
        text(
          "查看响应详情",
          "Inspect the response",
          "افحص الاستجابة",
          "응답 확인",
        ),
      ],
    },
    {
      icon: BarChart3,
      title: text("追踪用量", "Track usage", "تابع الاستخدام", "사용량 추적"),
      body: text(
        "每一笔消耗都有依据",
        "Understand each charge",
        "افهم كل تكلفة",
        "각 비용 확인",
      ),
      to: "/console/usage",
      fields: [
        text("用量报表", "Usage reports", "تقارير الاستخدام", "사용량 보고서"),
        text("逐条调用明细", "Request details", "تفاصيل الطلبات", "요청 상세"),
        text(
          "历史计费依据",
          "Historical billing evidence",
          "أدلة الفوترة التاريخية",
          "과거 청구 근거",
        ),
      ],
    },
  ];
  const current = steps[step];
  const model = catalog.data?.items[0]?.id ?? "YOUR_AUTHORIZED_MODEL";
  const base = window.location.origin + "/v1";
  const codes: Record<string, string> = {
    curl: String.raw`curl "${base}/chat/completions" \
  -H "Authorization: Bearer $MYAPIS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '${JSON.stringify({ model, messages: [{ role: "user", content: "Hello" }] }, null, 2)}'`,
    python: `import os
from openai import OpenAI

client = OpenAI(
    base_url="${base}",
    api_key=os.environ["MYAPIS_API_KEY"],
)
response = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "Hello"}],
)
print(response.choices[0].message.content)`,
    node: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${base}",
  apiKey: process.env.MYAPIS_API_KEY,
});
const response = await client.chat.completions.create({
  model: "${model}",
  messages: [{role: "user", content: "Hello"}],
});
console.log(response.choices[0].message.content);`,
  };
  return (
    <div className="xy-home xy-home-portal">
      <PublicHeader />
      <main>
        <HomePortal language={language} onDemo={() => navigate("/models")}>
          <section className="reference-section" id="why">
            <span className="reference-eyebrow">
              01 ·{" "}
              {text(
                "从一个想法，到一条请求",
                "From an idea to a request",
                "من فكرة إلى طلب",
                "아이디어에서 요청까지",
              )}
            </span>
            <h2>
              {text(
                "每一步，都清楚。",
                "Clarity at every step.",
                "وضوح في كل خطوة.",
                "모든 단계를 명확하게.",
              )}
            </h2>
            <p>
              {text(
                "接入、调试与用量，放在同一个工作流里。",
                "Connect, test and observe in one workflow.",
                "اتصل واختبر وراقب ضمن مسار واحد.",
                "연결, 테스트, 사용량을 하나의 흐름으로.",
              )}
            </p>
            <div
              className="reference-steps"
              role="group"
              aria-label={text("工作流程", "Workflow", "سير العمل", "워크플로")}
            >
              {steps.map((item, index) => (
                <button
                  key={item.to}
                  aria-pressed={step === index}
                  onClick={() => setStep(index)}
                >
                  <item.icon size={22} />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.body}</small>
                  </span>
                  <b>0{index + 1}</b>
                </button>
              ))}
            </div>
            <div className="reference-preview">
              <div className="reference-preview-heading">
                <BrandMark />
                <strong>MyAPIs</strong>
                <span>
                  {text(
                    "界面示意",
                    "Interface preview",
                    "معاينة الواجهة",
                    "인터페이스 예시",
                  )}
                </span>
              </div>
              <div className="reference-preview-content" key={step}>
                <div>
                  <span className="reference-eyebrow">0{step + 1}</span>
                  <h3>{current.title}</h3>
                  <p>{current.body}</p>
                  <Button asChild variant="primary">
                    <Link to={current.to}>
                      {text(
                        "亲自试一下",
                        "Try it",
                        "جرّب الآن",
                        "직접 사용해 보기",
                      )}
                      <ArrowUpRight size={15} />
                    </Link>
                  </Button>
                </div>
                <div className="reference-checklist">
                  {current.fields.map((field, i) => (
                    <div key={field}>
                      <span>0{i + 1}</span>
                      <strong>{field}</strong>
                      <Check size={18} />
                    </div>
                  ))}
                </div>
              </div>
              <small className="reference-preview-note">
                {text(
                  "此处展示操作步骤。实际账号、授权与费用请进入工作台查看。",
                  "These are workflow illustrations. View your actual account, permissions and charges in the workspace.",
                  "هذه خطوات توضيحية. اعرض حسابك وصلاحياتك وتكاليفك الفعلية في مساحة العمل.",
                  "작업 단계 예시입니다. 실제 계정, 권한 및 비용은 작업 공간에서 확인하세요.",
                )}
              </small>
            </div>
          </section>
          <section className="reference-section reference-integration">
            <div>
              <span className="reference-eyebrow">02 · API</span>
              <h2>
                {text(
                  "熟悉的代码。更轻松的连接。",
                  "Familiar code. Easier connections.",
                  "كود مألوف. اتصال أسهل.",
                  "익숙한 코드. 더 쉬운 연결.",
                )}
              </h2>
              <p>
                {text(
                  "明确指定的模型始终由你决定。接口兼容范围与授权要求请查看接入文档。",
                  "You choose the model. Check the documentation for protocol compatibility and authorization.",
                  "أنت تختار النموذج. راجع التوثيق للتوافق والصلاحيات.",
                  "모델은 직접 선택합니다. 호환성과 권한은 문서를 확인하세요.",
                )}
              </p>
              <Link to="/docs">
                {text(
                  "阅读接入指南",
                  "Read the guide",
                  "اقرأ الدليل",
                  "가이드 읽기",
                )}{" "}
                ↗
              </Link>
            </div>
            <div className="reference-code">
              <div role="group" aria-label="Code language">
                {["curl", "python", "node"].map((tab) => (
                  <button
                    key={tab}
                    aria-pressed={codeTab === tab}
                    onClick={() => {
                      setCodeTab(tab);
                      setCopied(false);
                      setCopyError(false);
                    }}
                  >
                    {tab === "curl"
                      ? "cURL"
                      : tab === "node"
                        ? "Node.js"
                        : "Python"}
                  </button>
                ))}
                <Button
                  size="icon"
                  aria-label={text(
                    "复制代码",
                    "Copy code",
                    "نسخ الكود",
                    "코드 복사",
                  )}
                  onClick={async () => {
                    try {
                      await copyToClipboard(codes[codeTab]);
                      setCopied(true);
                      setCopyError(false);
                    } catch {
                      setCopyError(true);
                    }
                  }}
                >
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                </Button>
              </div>
              <pre dir="ltr">
                <code>{codes[codeTab]}</code>
              </pre>
              <small role="status">
                {copyError
                  ? text(
                      "复制失败，请选中代码手动复制。",
                      "Select the code and copy it manually.",
                      "حدد الكود وانسخه يدوياً.",
                      "코드를 선택하여 직접 복사하세요.",
                    )
                  : text(
                      "请使用自己的密钥及已授权的模型；示例不会自动发送请求。",
                      "Use your own key and an authorized model. Examples do not send requests automatically.",
                      "استخدم مفتاحك ونموذجاً مصرحاً. لا ترسل الأمثلة طلبات تلقائياً.",
                      "본인의 키와 허용된 모델을 사용하세요. 예시는 자동으로 요청을 보내지 않습니다.",
                    )}
              </small>
            </div>
          </section>
          <section className="reference-section">
            <span className="reference-eyebrow">
              03 ·{" "}
              {text("模型目录", "Model directory", "دليل النماذج", "모델 목록")}
            </span>
            <h2>
              {text(
                "为想法，找到合适的模型。",
                "Find the model for your idea.",
                "اعثر على النموذج المناسب لفكرتك.",
                "아이디어에 맞는 모델 찾기.",
              )}
            </h2>
            <Link to="/models">
              {text(
                "浏览全部模型",
                "Browse all models",
                "تصفح جميع النماذج",
                "모든 모델 보기",
              )}{" "}
              ↗
            </Link>
            {catalog.isPending ? (
              <p role="status">
                {text(
                  "正在读取模型目录…",
                  "Loading models…",
                  "جارٍ تحميل النماذج…",
                  "모델 로딩 중…",
                )}
              </p>
            ) : catalog.isError ? (
              <div role="alert">
                <p>
                  {text(
                    "模型目录暂时无法读取，请重试。",
                    "Model directory unavailable. Please retry.",
                    "دليل النماذج غير متاح. حاول مجدداً.",
                    "모델 목록을 불러올 수 없습니다. 다시 시도하세요.",
                  )}
                </p>
                <Button onClick={() => void catalog.refetch()}>
                  {text("重试", "Retry", "إعادة المحاولة", "다시 시도")}
                </Button>
              </div>
            ) : (
              <div className="reference-model-grid">
                {catalog.data.items.map((row) => {
                  const item = plazaToDirectoryModel(row);
                  return (
                    <article key={row.id}>
                      <small>
                        {localizedVendorName(
                          row.vendor,
                          row.vendor_display,
                          language,
                        )}
                      </small>
                      <h3>
                        <Link to={`/models/${encodeURIComponent(row.id)}`}>
                          {row.name || row.id}
                        </Link>
                      </h3>
                      <code>{row.id}</code>
                      <p>{row.description}</p>
                      <CatalogPriceSummary
                        model={item}
                        config={config}
                        plazaQuote={{ model: item, group: catalog.data.group }}
                      />
                      <Link to={`/models/${encodeURIComponent(row.id)}`}>
                        {text(
                          "查看详情",
                          "View details",
                          "عرض التفاصيل",
                          "상세 보기",
                        )}{" "}
                        ↗
                      </Link>
                    </article>
                  );
                })}
                {!catalog.data.items.length && (
                  <p>
                    {text(
                      "暂无可用模型。",
                      "No models available.",
                      "لا توجد نماذج متاحة.",
                      "사용 가능한 모델이 없습니다.",
                    )}
                  </p>
                )}
              </div>
            )}
          </section>
          <section className="reference-section reference-final">
            <h2>
              {text(
                "把想法，变成下一条请求。",
                "Turn your idea into the next request.",
                "حوّل فكرتك إلى الطلب التالي.",
                "아이디어를 다음 요청으로.",
              )}
            </h2>
            <Button asChild variant="primary">
              <Link to="/console">
                {text(
                  "进入工作台",
                  "Open workspace",
                  "افتح مساحة العمل",
                  "작업 공간 열기",
                )}
                <ArrowUpRight size={16} />
              </Link>
            </Button>
          </section>
        </HomePortal>
      </main>
      <AuthDialog />
    </div>
  );
}
