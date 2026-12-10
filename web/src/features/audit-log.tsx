import { useEffect, useState } from "react";
import { useConsoleTime } from "../components/console-time";
import { ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/primitives";
import { useAdminAudit, useAuditOptions } from "../lib/api/audit";
import { isAdmin, useSessionQueryIdentity } from "../lib/system-access";
import { useSettingsText } from "./settings-text";
import "./audit-log.css";

export function AuditLog() {
  const identity = useSessionQueryIdentity();
  return <AuditLogView key={JSON.stringify(identity)} />;
}
function AuditLogView() {
  const time = useConsoleTime();
  const { text } = useSettingsText();
  const identity = useSessionQueryIdentity();
  const [search, setSearch] = useState(""),
    [term, setTerm] = useState("");
  const [method, setMethod] = useState(""),
    [actor, setActor] = useState(""),
    [days, setDays] = useState("all"),
    [page, setPage] = useState(1);
  useEffect(() => {
    if (search.trim() === term) return;
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, term]);
  const query = useAdminAudit(page, 20, { search: term, method, actor, days });
  const options = useAuditOptions();
  const data = query.error || term !== search.trim() ? undefined : query.data;
  const choices = options.error ? undefined : options.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 20));
  useEffect(() => {
    if (data && page > pages) setPage(pages);
  }, [data, page, pages]);
  if (!isAdmin(identity[3]) || identity[1] === null) return null;
  const loading = query.isPending || term !== search.trim();
  const range =
    data?.total && data.items.length
      ? `${(page - 1) * 20 + 1}–${(page - 1) * 20 + data.items.length}`
      : "0";
  const result = (status: number) =>
    status === 0
      ? text("结果未记录", "Result not recorded", "لم تُسجل النتيجة")
      : status < 200
        ? text("信息响应", "Informational response", "استجابة معلوماتية")
        : status < 300
          ? text("请求成功", "Request succeeded", "نجح الطلب")
          : status < 400
            ? text("重定向响应", "Redirect response", "استجابة إعادة توجيه")
            : text("请求未成功", "Request failed", "فشل الطلب");
  return (
    <section className="audit-log">
      <div className="audit-context">
        <span>
          {text(
            "系统 · 审计记录",
            "System · Audit records",
            "النظام · سجلات التدقيق",
          )}
        </span>
        <span>
          {text(
            "管理员会话 · 服务端记录",
            "Administrator session · Server records",
            "جلسة مسؤول · سجلات الخادم",
          )}
        </span>
      </div>
      <p className="audit-scope">
        {text(
          "管理范围：服务端已留存的敏感操作",
          "Scope: retained sensitive operations",
          "النطاق: العمليات الحساسة المحفوظة",
        )}
      </p>
      <header className="audit-heading">
        <div>
          <h1>{text("审计日志", "Audit logs", "سجلات التدقيق")}</h1>
          <p>
            {text(
              "查看操作时角色、请求结果及已确认的脱敏字段差异。地区、事件与服务分组的版本化更新已接入差异记录；旧记录和未确认的差异保持未知。",
              "Review recorded roles, outcomes and confirmed safe field differences. Versioned region, incident and service-group updates record differences; older or unconfirmed details remain unknown.",
              "راجع الأدوار والنتائج وفروق الحقول الآمنة المؤكدة. تسجل تحديثات المنطقة والحوادث ومجموعات الخدمة ذات الإصدارات الفروق؛ وتبقى التفاصيل السابقة أو غير المؤكدة مجهولة.",
            )}
          </p>
        </div>
        <Button
          variant="ghost"
          disabled={query.isFetching || options.isFetching}
          onClick={() => {
            void query.refetch();
            void options.refetch();
          }}
        >
          <RefreshCw size={14} />
          {text("刷新", "Refresh", "تحديث")}
        </Button>
      </header>
      <div className="audit-filters">
        <div className="audit-search">
          <Search size={14} aria-hidden="true" />
          <Input
            aria-label={text(
              "搜索审计记录",
              "Search audit records",
              "بحث في سجلات التدقيق",
            )}
            maxLength={128}
            placeholder={text(
              "搜索对象、操作或内容",
              "Search objects, actions or content",
              "بحث عن كائن أو إجراء أو محتوى",
            )}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <select
          aria-label={text("操作筛选", "Action filter", "تصفية الإجراء")}
          value={method}
          onChange={(event) => {
            setMethod(event.target.value);
            setPage(1);
          }}
        >
          <option value="">
            {text("全部操作", "All actions", "كل الإجراءات")}
          </option>
          {[
            ...new Set([
              ...(choices?.methods ?? []),
              ...(method ? [method] : []),
            ]),
          ].map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <select
          aria-label={text("操作人筛选", "Actor filter", "تصفية المنفذ")}
          value={actor}
          onChange={(event) => {
            setActor(event.target.value);
            setPage(1);
          }}
        >
          <option value="">
            {text("全部操作人", "All actors", "كل المنفذين")}
          </option>
          {[
            ...new Set([...(choices?.actors ?? []), ...(actor ? [actor] : [])]),
          ].map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <select
          aria-label={text("时间筛选", "Time filter", "تصفية الوقت")}
          value={days}
          onChange={(event) => {
            setDays(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">
            {text("全部时间", "All time", "كل الأوقات")}
          </option>
          <option value="1">
            {text("近 24 小时", "Last 24 hours", "آخر 24 ساعة")}
          </option>
          <option value="7">
            {text("近 7 天", "Last 7 days", "آخر 7 أيام")}
          </option>
          <option value="30">
            {text("近 30 天", "Last 30 days", "آخر 30 يومًا")}
          </option>
        </select>
      </div>
      {options.error && (
        <p className="audit-filter-note" role="status">
          {text(
            "筛选选项读取失败；可继续搜索，或刷新重试。",
            "Filter options unavailable. Search still works; refresh to retry.",
            "تعذرت قراءة خيارات التصفية. يمكن البحث أو التحديث للمحاولة مجددًا.",
          )}
        </p>
      )}
      {choices?.actors_limited && (
        <p className="audit-filter-note">
          {text(
            "操作人选项仅列最近 200 个记录姓名，其他姓名可通过搜索查询。",
            "Actor choices show the 200 most recently recorded names; use search for other names.",
            "تعرض الخيارات آخر 200 اسم مسجل؛ ابحث عن الأسماء الأخرى.",
          )}
        </p>
      )}
      <div className="audit-card" aria-busy={query.isFetching || loading}>
        <div
          className="audit-scroll"
          tabIndex={0}
          role="region"
          aria-label={text(
            "审计记录表格，可横向滚动",
            "Audit records, horizontally scrollable",
            "سجلات التدقيق، قابلة للتمرير أفقيًا",
          )}
        >
          <table>
            <thead>
              <tr>
                {[
                  text("时间", "Time", "الوقت"),
                  text("操作人", "Actor", "المنفذ"),
                  text("动作", "Action", "الإجراء"),
                  text("对象", "Object", "الكائن"),
                  text("变更摘要", "Summary", "الملخص"),
                  text("IP（地址）", "IP address", "عنوان IP"),
                ].map((label) => (
                  <th scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data?.items.map((row) => {
                const timestamp =
                  row.created_at > 0
                    ? new Date(row.created_at * 1000).toISOString()
                    : undefined;
                return (
                  <tr key={row.id} data-audit-id={row.id}>
                    <td className="audit-time">
                      <time dateTime={timestamp} dir="ltr">
                        {timestamp ? time.seconds(row.created_at) : "—"}
                      </time>
                    </td>
                    <td>
                      {row.username ||
                        (row.user_id
                          ? `#${row.user_id}`
                          : text("未识别", "Unidentified", "غير معروف"))}
                      <small className="audit-role">
                        {text(
                          "操作时角色",
                          "Role at request",
                          "الدور عند الطلب",
                        )}
                        :{" "}
                        {row.actor_role === 100
                          ? text(
                              "超级管理员",
                              "Root administrator",
                              "المسؤول الرئيسي",
                            )
                          : row.actor_role === 10
                            ? text("管理员", "Administrator", "المسؤول")
                            : row.actor_role === 5
                              ? text("财务", "Finance", "المالية")
                              : row.actor_role === 1
                                ? text("用户", "User", "المستخدم")
                                : (row.actor_role ??
                                  text("未记录", "Not recorded", "غير مسجل"))}
                      </small>
                    </td>
                    <td className="audit-action">
                      <span dir="ltr">{row.method || "—"}</span>
                    </td>
                    <td className="audit-path">
                      <bdi>{row.path || "—"}</bdi>
                    </td>
                    <td className="audit-summary">
                      {!!row.changes?.length && (
                        <details className="audit-diff">
                          <summary>
                            {text(
                              "字段差异",
                              "Field differences",
                              "فروق الحقول",
                            )}{" "}
                            ({row.changes.length})
                          </summary>
                          <dl>
                            {row.changes.map((change) => (
                              <div key={change.field}>
                                <dt>
                                  <bdi>{change.field}</bdi>
                                </dt>
                                <dd>
                                  <bdi>{change.before ?? "∅"}</bdi> →{" "}
                                  <bdi>{change.after ?? "∅"}</bdi>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      )}
                      {row.reason && <p>{row.reason}</p>}
                      <span
                        className={`audit-status ${row.status >= 200 && row.status < 300 ? "is-success" : row.status >= 400 ? "is-failure" : ""}`}
                        dir="ltr"
                      >
                        {row.status ? `HTTP ${row.status}` : "—"}
                      </span>
                      <span>{result(row.status)}</span>
                    </td>
                    <td className="audit-ip">
                      <bdi>{row.ip || "—"}</bdi>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {query.error && (
          <div className="audit-feedback">
            <div role="alert">
              {text(
                "读取失败，请重试。",
                "Could not load records. Retry.",
                "تعذر تحميل السجلات. أعد المحاولة.",
              )}{" "}
              <Button onClick={() => void query.refetch()}>
                {text("重试", "Retry", "إعادة المحاولة")}
              </Button>
            </div>
          </div>
        )}
        {loading && !query.error && (
          <div className="audit-feedback" role="status">
            {text(
              "正在读取审计记录…",
              "Loading audit records…",
              "جارٍ تحميل سجلات التدقيق…",
            )}
          </div>
        )}
        {data && data.items.length === 0 && (
          <div className="audit-feedback audit-empty" role="status">
            <p>
              {text(
                "没有匹配的审计记录",
                "No matching audit records",
                "لا توجد سجلات تدقيق مطابقة",
              )}
            </p>
            <small>
              {text(
                "尝试清空搜索、操作人或时间范围。",
                "Try clearing the search, actor or time range.",
                "حاول مسح البحث أو المنفذ أو النطاق الزمني.",
              )}
            </small>
          </div>
        )}
        <footer className="audit-pagination">
          <span>
            {data
              ? text(
                  `第 ${range} 条，共 ${data.total} 条`,
                  `${range} of ${data.total} records`,
                  `${range} من ${data.total} سجل`,
                )
              : "—"}
          </span>
          <nav
            aria-label={text(
              "审计日志分页",
              "Audit pagination",
              "صفحات التدقيق",
            )}
          >
            <Button
              variant="ghost"
              aria-label={text("上一页", "Previous page", "الصفحة السابقة")}
              disabled={page <= 1 || !data || query.isFetching}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={14} />
            </Button>
            <span aria-live="polite" dir="ltr">
              {data ? `${Math.min(page, pages)} / ${pages}` : "— / —"}
            </span>
            <Button
              variant="ghost"
              aria-label={text("下一页", "Next page", "الصفحة التالية")}
              disabled={!data || page >= pages || query.isFetching}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={14} />
            </Button>
          </nav>
        </footer>
      </div>
    </section>
  );
}
