import { useParams, Link } from "react-router-dom";
import { ArrowLeft, FileText, ShieldCheck, Scale } from "lucide-react";
import { PublicHeader } from "../../components/product-shell";
import { usePreferences } from "../../lib/preferences";
import { useEffect, useState } from "react";
import {
  getPublicRegionPolicy,
  type PublicRegionPolicy,
} from "../../lib/locale-policy";
import RegionalLegalDocument from "../../features/regional-legal-document";

type LegalDoc = "privacy" | "terms";

const docs: Record<
  LegalDoc,
  { title: [string, string, string]; updated: string }
> = {
  privacy: {
    title: ["隐私政策", "Privacy Policy", "سياسة الخصوصية"],
    updated: "2026-12-23",
  },
  terms: {
    title: ["服务条款", "Terms of Service", "شروط الخدمة"],
    updated: "2026-12-23",
  },
};

export default function LegalPage() {
  const [region, setRegion] = useState<PublicRegionPolicy | null>(null);
  const [regionError, setRegionError] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    getPublicRegionPolicy(abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setRegion(value);
      })
      .catch(() => {
        if (!abort.signal.aborted) setRegionError(true);
      });
    return () => abort.abort();
  }, []);
  const { doc } = useParams<{ doc: string }>();
  const lang = usePreferences((s) => s.language);
  const t = (zh: string, en: string, ar: string) =>
    lang === "zh" ? zh : lang === "ar" ? ar : en;
  const key = (doc && doc in docs ? doc : "privacy") as LegalDoc;
  const info = docs[key];

  return (
    <div
      className="brand-home public-refined"
      style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}
    >
      <PublicHeader />
      <main
        className="public-page-container"
        style={{
          maxWidth: 780,
          padding: "var(--space-8) var(--space-6)",
          flex: 1,
        }}
      >
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm"
          style={{ color: "var(--muted)" }}
        >
          <ArrowLeft size={15} />
          {t("返回首页", "Back to home", "العودة")}
        </Link>

        <nav
          style={{
            display: "flex",
            gap: "var(--space-2)",
            marginTop: "var(--space-6)",
            marginBottom: "var(--space-6)",
          }}
        >
          {(Object.keys(docs) as LegalDoc[]).map((id) => (
            <Link
              key={id}
              to={`/legal/${id}`}
              className="legal-nav-link"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 14px",
                borderRadius: "var(--radius-md)",
                fontSize: "var(--text-sm)",
                fontWeight: key === id ? 600 : 400,
                background: key === id ? "var(--brand)" : "var(--subtle)",
                color: key === id ? "#fff" : "var(--secondary)",
                textDecoration: "none",
                transition: "all .15s",
              }}
            >
              {id === "privacy" ? (
                <ShieldCheck size={14} />
              ) : (
                <Scale size={14} />
              )}
              {docs[id].title[lang === "zh" ? 0 : lang === "ar" ? 2 : 1]}
            </Link>
          ))}
        </nav>

        <article className="legal-article" style={{ lineHeight: 1.75 }}>
          {regionError ? (
            <p role="alert">
              {t(
                "无法加载法律文本，请刷新重试。",
                "Unable to load legal settings. Refresh to retry.",
                "تعذر تحميل الإعدادات القانونية. حدّث الصفحة للمحاولة مجددًا.",
              )}
            </p>
          ) : !region ? (
            <p role="status">{t("正在加载…", "Loading…", "جارٍ التحميل…")}</p>
          ) : region.legal_version ? (
            <RegionalLegalDocument
              policy={key}
              expectedVersion={region.legal_version}
              headingLevel={1}
            />
          ) : (
            <>
              <h1
                style={{
                  fontSize: "var(--text-2xl)",
                  fontWeight: "var(--weight-bold)",
                  marginBottom: "var(--space-2)",
                }}
              >
                {info.title[lang === "zh" ? 0 : lang === "ar" ? 2 : 1]}
              </h1>
              <p
                style={{
                  fontSize: "var(--text-xs)",
                  color: "var(--muted)",
                  marginBottom: "var(--space-8)",
                }}
              >
                {t("最后更新", "Last updated", "آخر تحديث")}: {info.updated}
              </p>

              {key === "privacy" ? (
                <>
                  <h2>{t("概述", "Overview", "نظرة عامة")}</h2>
                  <p>
                    {t(
                      "当前地区尚未发布正式隐私政策。以下说明介绍平台的数据处理功能，正式政策以运营方发布版本为准。",
                      "A formal privacy policy has not been published for this region. The following describes the platform’s data processing features. The operator’s published policy governs.",
                      "لم تُنشر سياسة خصوصية رسمية لهذه المنطقة بعد. يوضح النص التالي وظائف معالجة البيانات؛ وتُعتمد السياسة التي ينشرها المشغل.",
                    )}
                  </p>
                  <h2>
                    {t(
                      "收集的信息",
                      "Information we collect",
                      "المعلومات التي نجمعها",
                    )}
                  </h2>
                  <ul>
                    <li>
                      {t(
                        "账户信息：用户名、邮箱",
                        "Account information: username, email address",
                        "معلومات الحساب: اسم المستخدم والبريد الإلكتروني",
                      )}
                    </li>
                    <li>
                      {t(
                        "API 密钥（加密存储，并使用哈希进行验证）",
                        "API keys (stored encrypted, with hashes for verification)",
                        "مفاتيح API (تُخزن مشفرة مع استخدام التجزئة للتحقق)",
                      )}
                    </li>
                    <li>
                      {t(
                        "调用日志：模型、Token 数、时长、费用",
                        "Request logs: model, token counts, duration, cost",
                        "سجلات الطلبات: النموذج وعدد الرموز والمدة والتكلفة",
                      )}
                    </li>
                  </ul>
                  <h2>{t("数据存储", "Data storage", "تخزين البيانات")}</h2>
                  <p>
                    {t(
                      "为完成模型服务，请求内容会按所选调用路径发送至上游模型服务商。平台按当前部署的数据处理及保留策略处理账户信息和调用记录。",
                      "To provide model services, request content is sent to upstream providers according to the selected route. Account information and request records are handled under the deployment's data processing and retention policies.",
                      "لتقديم خدمات النماذج، يُرسل محتوى الطلب إلى مزودي النماذج وفق مسار الاستدعاء المحدد. تُعالج معلومات الحساب وسجلات الطلبات وفق سياسات معالجة البيانات والاحتفاظ بها في النشر الحالي.",
                    )}
                  </p>
                  <h2>{t("联系方式", "Contact", "التواصل")}</h2>
                  <p>
                    {t(
                      "如有疑问，请通过项目仓库提交 Issue。",
                      "For questions, please submit an issue via the project repository.",
                      "للاستفسارات، يرجى تقديم مشكلة عبر مستودع المشروع.",
                    )}
                  </p>
                </>
              ) : (
                <>
                  <h2>{t("概述", "Overview", "نظرة عامة")}</h2>
                  <p>
                    {t(
                      "当前地区尚未发布正式服务条款。以下说明介绍平台服务及计费行为，正式条款以运营方发布版本为准。",
                      "Formal terms of service have not been published for this region. The following describes service and billing behavior. The operator’s published terms govern.",
                      "لم تُنشر شروط خدمة رسمية لهذه المنطقة بعد. يوضح النص التالي طريقة عمل الخدمة والفوترة؛ وتُعتمد الشروط التي ينشرها المشغل.",
                    )}
                  </p>
                  <h2>{t("服务范围", "Scope of service", "نطاق الخدمة")}</h2>
                  <p>
                    {t(
                      "本平台提供多模型 API 网关服务，将多个上游模型渠道聚合为统一接口。API 和调试台会实际转发请求，并可能产生费用。",
                      "This platform provides a multi-model API gateway that aggregates upstream model channels into a unified interface. API and playground requests are forwarded to upstream services and may incur charges.",
                      "توفر المنصة بوابة API متعددة النماذج تجمع قنوات النماذج في واجهة موحدة. تُرسل طلبات API ومنصة الاختبار فعليًا إلى الخدمات الخارجية وقد تنتج رسومًا.",
                    )}
                  </p>
                  <h2>{t("计费", "Billing", "الفوترة")}</h2>
                  <p>
                    {t(
                      "平台按实际 Token 用量或计量单位计费。已执行的失败或中断请求可能产生费用，未使用的预扣额度在结算时释放。充值到账以服务端确认的支付及入账记录为准。",
                      "The platform bills by actual token usage or metered units. Failed or interrupted requests that have started execution may incur charges; unused reservations are released at settlement. Top-up credit depends on server-confirmed payment and accounting records.",
                      "تحاسب المنصة حسب الاستخدام الفعلي أو الوحدات المقاسة. قد تُفرض رسوم على الطلبات الفاشلة أو المنقطعة بعد بدء التنفيذ، وتُحرر الحجوزات غير المستخدمة عند التسوية. يعتمد رصيد الشحن على تأكيد الدفع وسجلات المحاسبة في الخادم.",
                    )}
                  </p>
                  <h2>
                    {t("责任限制", "Limitation of liability", "حد المسؤولية")}
                  </h2>
                  <p>
                    {t(
                      "服务等级、赔付及责任条款以运营方发布的正式条款或合同为准。",
                      "Service levels, compensation and liability are governed by the operator’s published terms or contract.",
                      "تخضع مستويات الخدمة والتعويض والمسؤولية للشروط أو العقد الرسمي الذي ينشره المشغل.",
                    )}
                  </p>
                </>
              )}

              <footer
                style={{
                  marginTop: "var(--space-10)",
                  paddingTop: "var(--space-4)",
                  borderTop: "1px solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: "var(--text-xs)",
                  color: "var(--muted)",
                }}
              >
                <FileText size={13} />
                {t(
                  "内置服务说明 · 正式版本待发布",
                  "Built-in service information · Awaiting formal publication",
                  "معلومات الخدمة المضمنة · في انتظار النشر الرسمي",
                )}
              </footer>
            </>
          )}
        </article>
      </main>
    </div>
  );
}
