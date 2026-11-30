import type { RoutingTrace } from "../lib/routing-trace";
export function RoutingDiagnostics({
  trace,
  text,
}: {
  trace: RoutingTrace;
  text: (zh: string, en: string, ar: string) => string;
}) {
  return (
    <div>
      <dt>
        {text(
          "冻结选路与上游尝试",
          "Frozen routing and upstream attempts",
          "التوجيه المثبت ومحاولات المزوّد",
        )}
      </dt>
      <dd>
        {trace.attempts.map((attempt) => (
          <article
            key={attempt.attempt_id}
            style={{
              paddingBlock: 12,
              borderBottom: "1px solid var(--border)",
              overflowWrap: "anywhere",
            }}
          >
            <p>
              <strong>{attempt.outcome ?? "—"}</strong> · HTTP{" "}
              {attempt.status ?? "—"} ·{" "}
              {text(
                attempt.sent ? "已发送" : "未发送",
                attempt.sent ? "Sent" : "Unsent",
                attempt.sent ? "أرسل" : "لم يرسل",
              )}
            </p>
            <p>
              {text("尝试编号", "Attempt ID", "معرف المحاولة")}:{" "}
              <bdi>{attempt.attempt_id}</bdi>
            </p>
            <p>
              {text("接收进程 / 渠道", "Process / channel", "العملية / القناة")}
              :{" "}
              <bdi>
                {attempt.node} / {attempt.channel_id}
              </bdi>
            </p>
            <p>
              {text("阶段 / 分组", "Stage / group", "المرحلة / المجموعة")}:{" "}
              <bdi>
                {attempt.stage} / {attempt.group}
              </bdi>
            </p>
            {attempt.resource_id && (
              <p>
                {text(
                  "选路实例",
                  "Selected routing instance",
                  "مثيل التوجيه المختار",
                )}
                : <bdi>{attempt.resource_id}</bdi>
              </p>
            )}
            {attempt.snapshot_version && (
              <p>
                {text(
                  "选路快照版本",
                  "Routing snapshot version",
                  "إصدار لقطة التوجيه",
                )}
                : <bdi>{attempt.snapshot_version}</bdi>
                <br />
                <bdi>{attempt.snapshot_checksum}</bdi>
              </p>
            )}
            {attempt.publication_id && (
              <p>
                {text("发布回执", "Publication receipt", "إيصال النشر")}: #
                {attempt.publication_id}
              </p>
            )}
            {!!attempt.source_count && (
              <>
                <p>
                  {text(
                    "发布候选来源（不等同于唯一命中实例）",
                    "Publication sources (not proof of a unique instance hit)",
                    "مصادر النشر (لا تثبت اختيار مثيل فريد)",
                  )}
                  : {attempt.source_count}
                </p>
                {attempt.sources?.map((source) => (
                  <p key={source.resource_id}>
                    <bdi>{source.resource_id}</bdi>
                    <br />
                    {text("来源快照", "Source snapshot", "لقطة المصدر")}:{" "}
                    <bdi>
                      {source.snapshot_id} · {source.sequence}
                    </bdi>
                  </p>
                ))}
                {attempt.source_count > (attempt.sources?.length ?? 0) && (
                  <p>
                    {text(
                      "仅展示部分来源，完整清单见发布回执。",
                      "Partial sources shown; the publication receipt contains the full list.",
                      "تعرض مصادر جزئية؛ يتضمن إيصال النشر القائمة الكاملة.",
                    )}
                  </p>
                )}
              </>
            )}
          </article>
        ))}
      </dd>
    </div>
  );
}
