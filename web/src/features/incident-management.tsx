import { ConsoleTime } from "../components/console-time";
import { LocalizedTextFields } from "../components/localized-text-fields";
import type { LocalizedText } from "../lib/localized-text";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Plus } from "lucide-react";
import { Button } from "../components/ui/button";
import { ConfirmDialog, Modal } from "../components/ui/overlay";
import {
  isAdmin,
  useSessionQueryIdentity,
  useSystemAccess,
} from "../lib/system-access";
import {
  useAddIncidentUpdate,
  useIncidentDetails,
  type ServiceIncident,
} from "../lib/api/incident";
import { useSettingsText } from "./settings-text";
import { ApiError } from "../lib/api/http";
import "./incident-management.css";

type Props = {
  incidents?: ServiceIncident[];
  loading: boolean;
  error: boolean;
  refreshing: boolean;
  onRetry: () => void;
  onCreate: () => void;
};
const statuses = [
  "investigating",
  "identified",
  "monitoring",
  "resolved",
  "published",
] as const;
function useIncidentLabels() {
  const { text } = useSettingsText();
  return {
    investigating: text("调查中", "Investigating", "قيد التحقيق"),
    identified: text("已定位", "Identified", "تم تحديد السبب"),
    monitoring: text("监控中", "Monitoring", "قيد المراقبة"),
    resolved: text("已解决", "Resolved", "تم الحل"),
    published: text("普通公告", "Announcement", "إعلان"),
  };
}
function timestamp(value: number) {
  return <ConsoleTime seconds={value} />;
}

function IncidentCard({
  incident,
  onEdit,
}: {
  incident: ServiceIncident;
  onEdit: () => void;
}) {
  const { text } = useSettingsText();
  const labels = useIncidentLabels();
  const [expanded, setExpanded] = useState(false);
  const details = useIncidentDetails(incident.id, expanded);
  const history = details.error ? undefined : details.data;
  const latest = incident.latest_update;
  const rows = [...(history?.updates ?? [])]
    .filter((row) => row.id !== latest?.id)
    .sort((a, b) => b.id - a.id);
  return (
    <div className="im-item" data-managed-incident={incident.id}>
      <article className="im-card" data-incident-id={incident.id}>
        <header>
          <h3>{incident.title}</h3>
          <span className="im-status" data-incident-status={incident.status}>
            {labels[
              (incident.severity === "info"
                ? "published"
                : incident.status) as keyof typeof labels
            ] ?? text("未知状态", "Unknown status", "حالة غير معروفة")}
          </span>
        </header>
        <div className="im-meta">
          <span>
            {text(
              "影响分组：范围待确认",
              "Affected groups: scope unconfirmed",
              "المجموعات المتأثرة: النطاق غير مؤكد",
            )}
          </span>
          <span>
            {text("受影响供应商", "Impacted vendor", "المزوّد المتأثر")}:{" "}
            <bdi>{incident.component || "—"}</bdi>
          </span>
        </div>
        <p className="im-latest">
          <span dir="ltr">
            {timestamp(latest?.created_at ?? incident.created_at)}
          </span>
          <span className="im-message" dir="auto">
            {latest ? latest.message : incident.description}
          </span>
        </p>
        <details
          className="im-history"
          onToggle={(e) => setExpanded(e.currentTarget.open)}
        >
          <summary>
            {text("查看处理过程", "View handling history", "عرض سجل المعالجة")}
          </summary>
          {expanded && (
            <div className="im-timeline">
              {details.isPending && (
                <p role="status">
                  {text(
                    "正在读取处理记录…",
                    "Loading handling history…",
                    "جارٍ تحميل سجل المعالجة…",
                  )}
                </p>
              )}
              {details.error && (
                <div role="alert">
                  <p>
                    {text(
                      "处理记录读取失败，请重试。",
                      "Handling history unavailable. Retry.",
                      "تعذرت قراءة سجل المعالجة. أعد المحاولة.",
                    )}
                  </p>
                  <Button
                    size="small"
                    onClick={() => void details.refetch()}
                    disabled={details.isFetching}
                  >
                    {text("重试", "Retry", "إعادة المحاولة")}
                  </Button>
                </div>
              )}
              {history && (
                <ol>
                  {rows.map((row) => (
                    <li key={row.id}>
                      <small>
                        {row.public
                          ? text("公开说明", "Public message", "رسالة عامة")
                          : text(
                              "内部备注",
                              "Internal note",
                              "ملاحظة داخلية",
                            )}{" "}
                        ·{" "}
                        {labels[row.status as keyof typeof labels] ??
                          row.status}{" "}
                        · <span dir="ltr">{timestamp(row.created_at)}</span>
                      </small>
                      <p>{row.message}</p>
                    </li>
                  ))}
                  <li>
                    <small>
                      {text("事件创建", "Incident created", "إنشاء الحادث")} ·{" "}
                      <span dir="ltr">
                        {timestamp(history.incident.created_at)}
                      </span>
                    </small>
                    <p>{history.incident.description}</p>
                  </li>
                </ol>
              )}
            </div>
          )}
        </details>
      </article>
      <div className="im-item-actions">
        <Button
          size="small"
          variant="secondary"
          onClick={onEdit}
          disabled={!Number.isSafeInteger(incident.revision)}
        >
          {incident.status === "resolved"
            ? text(
                "补充说明 / 重新打开",
                "Add note / reopen",
                "إضافة توضيح / إعادة فتح",
              )
            : text("更新", "Update", "تحديث")}
        </Button>
      </div>
    </div>
  );
}

function UpdateResultCheck({ id }: { id: number }) {
  const { text } = useSettingsText();
  const labels = useIncidentLabels();
  const query = useIncidentDetails(id, true);
  const data = query.error ? undefined : query.data;
  const latest = [...(data?.updates ?? [])].sort((a, b) => b.id - a.id)[0];
  return (
    <div className="im-result-check">
      <Button
        size="small"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {text(
          "核对最新处理记录",
          "Check latest saved update",
          "التحقق من آخر تحديث محفوظ",
        )}
      </Button>
      {query.isFetching && (
        <p role="status">{text("正在核对…", "Checking…", "جارٍ التحقق…")}</p>
      )}
      {query.error && (
        <p role="alert">
          {text(
            "最新记录读取失败，请重试核对。",
            "Latest records unavailable. Retry the check.",
            "تعذرت قراءة أحدث السجلات. أعد التحقق.",
          )}
        </p>
      )}
      {data && (
        <p>
          <strong>
            {text(
              "服务器最新记录",
              "Latest server record",
              "أحدث سجل في الخادم",
            )}
          </strong>
          <br />
          {labels[
            (latest?.status ?? data.incident.status) as keyof typeof labels
          ] ?? data.incident.status}{" "}
          · {timestamp(latest?.created_at ?? data.incident.created_at)}
          <br />
          {latest ? latest.message : data.incident.description}
        </p>
      )}
    </div>
  );
}

export function IncidentManagement(props: Props) {
  const identity = useSessionQueryIdentity();
  return <IncidentManagementView key={JSON.stringify(identity)} {...props} />;
}

function IncidentManagementView({
  incidents = [],
  loading,
  error,
  refreshing,
  onRetry,
  onCreate,
}: Props) {
  const { text } = useSettingsText();
  const role = useSystemAccess((s) => s.role);
  const labels = useIncidentLabels();
  const mutation = useAddIncidentUpdate();
  const busy = useRef(false);
  const [editing, setEditing] = useState<ServiceIncident | null>(null);
  const [status, setStatus] = useState("investigating");
  const [severity, setSeverity] = useState("warning");
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<LocalizedText>({});
  const [publicMessage, setPublicMessage] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [notice, setNotice] = useState("");
  const current = useIncidentDetails(editing?.id ?? 0, editing !== null);
  const changed =
    (mutation.error instanceof ApiError && mutation.error.status === 409) ||
    Boolean(
      editing &&
      current.data &&
      current.data.incident.revision !== editing.revision,
    );
  if (!isAdmin(role)) return null;
  const open = (incident: ServiceIncident) => {
    mutation.reset();
    setEditing(incident);
    setStatus(incident.severity === "info" ? "published" : incident.status);
    setSeverity(incident.severity);
    setMessage("");
    setMessages({});
    setPublicMessage(false);
    setNotice("");
  };
  const close = () => {
    if (mutation.isPending || busy.current) return;
    if (
      message ||
      Object.values(messages).some((value) => value.trim()) ||
      publicMessage ||
      status !== editing?.status ||
      severity !== editing?.severity
    )
      setDiscard(true);
    else setEditing(null);
  };
  const rows = error ? [] : incidents;
  return (
    <div className="incident-management">
      <div className="im-context">
        <span>
          {text(
            "运维 · 服务器公告",
            "Operations · Service notices",
            "العمليات · إشعارات الخدمة",
          )}
        </span>
        <span>
          {text(
            "管理员会话 · 真实记录",
            "Administrator session · Saved records",
            "جلسة مسؤول · سجلات محفوظة",
          )}
        </span>
      </div>
      <small className="im-scope">
        {text(
          "管理范围：最近 20 条事件公告",
          "Scope: 20 most recent incident notices",
          "النطاق: أحدث 20 إشعار حادث",
        )}
      </small>
      <header className="im-heading">
        <div>
          <h1>{text("事件公告", "Incident notices", "إشعارات الحوادث")}</h1>
          <p>
            {text(
              "发布、更新、结束服务事件；状态页的模型状态由调用统计判定，公告用于补充说明。",
              "Publish, update and resolve service incidents. Model status follows request statistics; notices provide additional context.",
              "نشر حوادث الخدمة وتحديثها وحلها. تتبع حالة النماذج إحصاءات الطلبات؛ وتوفر الإشعارات سياقًا إضافيًا.",
            )}
          </p>
        </div>
        <div className="im-actions">
          <Link to="/status" target="_blank" rel="noopener noreferrer">
            {text("查看状态页", "View status page", "عرض صفحة الحالة")}
            <ExternalLink size={13} />
          </Link>
          <Button variant="primary" onClick={onCreate}>
            <Plus size={15} />
            {text("发布事件", "Publish incident", "نشر حادث")}
          </Button>
        </div>
      </header>
      {notice && (
        <p role="status" className="im-notice">
          {notice}
        </p>
      )}
      {loading ? (
        <p role="status">
          {text("正在读取公告…", "Loading notices…", "جارٍ تحميل الإشعارات…")}
        </p>
      ) : error ? (
        <div className="im-error" role="alert">
          <p>
            {text(
              "公告加载失败，请重试。",
              "Notices could not be loaded. Please retry.",
              "تعذر تحميل الإشعارات. أعد المحاولة.",
            )}
          </p>
          <Button onClick={onRetry} disabled={refreshing}>
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </div>
      ) : (
        ["active", "resolved", "announcements"].map((section) => (
          <section
            key={section}
            className="im-section"
            data-incident-section={section}
          >
            <h2>
              {section === "announcements"
                ? labels.published
                : section === "resolved"
                  ? text("已解决", "Resolved", "تم الحل")
                  : text("进行中", "Ongoing", "جارٍ المعالجة")}
            </h2>
            {rows.some(
              (row) =>
                (row.severity === "info"
                  ? "announcements"
                  : row.status === "resolved"
                    ? "resolved"
                    : "active") === section,
            ) ? (
              rows
                .filter(
                  (row) =>
                    (row.severity === "info"
                      ? "announcements"
                      : row.status === "resolved"
                        ? "resolved"
                        : "active") === section,
                )
                .map((row) => (
                  <IncidentCard
                    key={row.id}
                    incident={row}
                    onEdit={() => open(row)}
                  />
                ))
            ) : (
              <div className="im-empty">
                {section === "announcements"
                  ? text("暂无普通公告", "No announcements", "لا توجد إعلانات")
                  : section === "resolved"
                    ? text(
                        "暂无已解决事件",
                        "No resolved incidents",
                        "لا توجد حوادث محلولة",
                      )
                    : text(
                        "没有进行中的事件",
                        "No ongoing incidents",
                        "لا توجد حوادث جارية",
                      )}
              </div>
            )}
          </section>
        ))
      )}
      <Modal
        open={editing !== null}
        preventOutsideClose
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title={text(
          "更新事件公告",
          "Update incident notice",
          "تحديث إشعار الحادث",
        )}
        description={text(
          "状态会更新到公开状态页。说明默认为内部备注，勾选公开后才会展示给访客；历史说明须审核后重新提交公开。",
          "Status changes are public. Messages are internal unless explicitly published. Review and resubmit historical messages before publishing them.",
          "تغييرات الحالة عامة. الرسائل داخلية ما لم تنشر صراحة. راجع الرسائل السابقة وأعد إرسالها قبل نشرها.",
        )}
        className="im-dialog"
        footer={
          <>
            <Button disabled={mutation.isPending} onClick={close}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="incident-update-form"
              loading={mutation.isPending}
              disabled={
                !message.trim() ||
                changed ||
                !Number.isSafeInteger(editing?.revision) ||
                !statuses.includes(status as (typeof statuses)[number])
              }
            >
              {text("提交更新", "Submit update", "إرسال التحديث")}
            </Button>
          </>
        }
      >
        <form
          id="incident-update-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              !editing ||
              busy.current ||
              mutation.isPending ||
              !message.trim() ||
              changed ||
              !Number.isSafeInteger(editing.revision) ||
              !statuses.includes(status as (typeof statuses)[number])
            )
              return;
            busy.current = true;
            try {
              await mutation.mutateAsync({
                id: editing.id,
                status,
                message: message.trim(),
                messages: publicMessage ? messages : undefined,
                expected_revision: editing.revision!,
                public: publicMessage,
                ...(severity === editing.severity ? {} : { severity }),
              });
              setEditing(null);
              setNotice(
                text(
                  "事件公告已更新。",
                  "Incident notice updated.",
                  "تم تحديث إشعار الحادث.",
                ),
              );
            } catch {
            } finally {
              busy.current = false;
            }
          }}
        >
          <strong>{editing?.title}</strong>
          {changed && (
            <div role="alert">
              <p>
                {text(
                  "事件已被其他管理员更新。请载入最新状态并重新确认，说明草稿会保留。",
                  "Another administrator updated this incident. Load its current state and confirm again; your message is preserved.",
                  "حدث مسؤول آخر هذا الحادث. حمّل الحالة الحالية وأكد مجددًا؛ ستُحفظ مسودتك.",
                )}
              </p>
              <Button
                type="button"
                disabled={
                  !current.data || current.isFetching || current.isError
                }
                onClick={() => {
                  if (!current.data) return;
                  setEditing(current.data.incident);
                  setStatus(current.data.incident.status);
                  setSeverity(current.data.incident.severity);
                  mutation.reset();
                }}
              >
                {text(
                  "载入最新状态",
                  "Load current state",
                  "تحميل الحالة الحالية",
                )}
              </Button>
            </div>
          )}
          {mutation.error && !changed && (
            <p role="alert">
              {text(
                "无法确认更新结果，草稿已保留。请先查看处理记录核对，再决定是否重试。",
                "The update result could not be confirmed; your draft is preserved. Check handling history before retrying.",
                "تعذر تأكيد نتيجة التحديث؛ تم الاحتفاظ بالمسودة. تحقق من سجل المعالجة قبل إعادة المحاولة.",
              )}
            </p>
          )}
          {mutation.error && editing && <UpdateResultCheck id={editing.id} />}
          <label htmlFor="incident-update-severity">
            {text("公告类型", "Notice type", "نوع الإشعار")}
          </label>
          <select
            id="incident-update-severity"
            value={severity}
            disabled={mutation.isPending}
            onChange={(event) => {
              const value = event.target.value;
              setSeverity(value);
              if (value === "info") setStatus("published");
              else if (status === "published") setStatus("investigating");
            }}
          >
            <option value="info">
              {text(
                "普通公告（不影响服务）",
                "Information (no service impact)",
                "معلومات (دون تأثير على الخدمة)",
              )}
            </option>
            <option value="warning">
              {text("服务降级", "Service degradation", "تراجع الخدمة")}
            </option>
            <option value="critical">
              {text("严重故障", "Critical incident", "حادث حرج")}
            </option>
            <option value="maintenance">
              {text("维护", "Maintenance", "صيانة")}
            </option>
          </select>
          <label htmlFor="incident-update-status">
            {text("状态", "Status", "الحالة")}
          </label>
          <select
            id="incident-update-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            disabled={mutation.isPending}
          >
            {statuses
              .filter((value) =>
                severity === "info"
                  ? value === "published"
                  : value !== "published",
              )
              .map((value) => (
                <option key={value} value={value}>
                  {labels[value]}
                </option>
              ))}
          </select>
          <label htmlFor="incident-update-message">
            {text("更新说明", "Update message", "رسالة التحديث")}
          </label>
          <label htmlFor="incident-update-public" className="im-publish-choice">
            <input
              id="incident-update-public"
              type="checkbox"
              checked={publicMessage}
              disabled={mutation.isPending}
              onChange={(event) => setPublicMessage(event.target.checked)}
            />
            {text(
              "公开说明到服务状态页",
              "Publish message on the status page",
              "نشر الرسالة على صفحة الحالة",
            )}
          </label>
          <textarea
            id="incident-update-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            disabled={mutation.isPending}
            rows={4}
            required
          />
          {publicMessage && (
            <details>
              <summary>
                {text(
                  "公开说明译文",
                  "Public message translations",
                  "ترجمات الرسالة العامة",
                )}
              </summary>
              <LocalizedTextFields
                label={text("更新说明", "Update message", "رسالة التحديث")}
                values={messages}
                maxLength={8192}
                multiline
                disabled={mutation.isPending}
                onChange={setMessages}
              />
            </details>
          )}
        </form>
      </Modal>
      <ConfirmDialog
        open={discard}
        onOpenChange={setDiscard}
        title={text(
          "放弃未提交的更新？",
          "Discard unsaved update?",
          "تجاهل التحديث غير المحفوظ؟",
        )}
        description={text(
          "关闭后将清除本次状态和说明草稿。",
          "Closing clears this status and message draft.",
          "سيؤدي الإغلاق إلى مسح مسودة الحالة والرسالة.",
        )}
        confirmLabel={text("放弃草稿", "Discard draft", "تجاهل المسودة")}
        onConfirm={() => {
          setDiscard(false);
          setEditing(null);
        }}
      />
    </div>
  );
}
