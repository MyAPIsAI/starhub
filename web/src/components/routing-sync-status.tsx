import { useTranslation } from "react-i18next";
import { useRoutingSyncStatus } from "../lib/api/routing-sync";
import { Button } from "./ui/button";
import { ConsoleTime } from "./console-time";

export function RoutingSyncStatus() {
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const query = useRoutingSyncStatus();
  const data = query.error ? undefined : query.data?.synchronization;
  const process = data?.serving_process;
  return (
    <section className="configuration-sync" data-routing-sync>
      <header>
        <div>
          <h2>
            {text(
              "路由与资源目录同步",
              "Routing and resource inventory sync",
              "مزامنة التوجيه ودليل الموارد",
            )}
          </h2>
          <p>
            {text(
              "数据库接收、进程加载和资源目录分别核对；近期心跳不能证明所有实例均已同步。",
              "Database receipts, process loads and inventory are checked separately. Recent heartbeats do not confirm every instance is synchronized.",
              "يتم التحقق من الاستلام والتحميل والدليل بشكل منفصل. النبضات الحديثة لا تثبت مزامنة كل العمليات.",
            )}
          </p>
        </div>
        <Button
          variant="secondary"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {text("刷新状态", "Refresh status", "تحديث الحالة")}
        </Button>
      </header>
      {query.isLoading && (
        <p role="status">
          {text(
            "正在读取同步状态…",
            "Loading synchronization status…",
            "جارٍ تحميل حالة المزامنة…",
          )}
        </p>
      )}
      {query.error && (
        <p role="alert">
          {text(
            "无法读取路由同步状态，请重试。",
            "Routing synchronization status is unavailable. Retry.",
            "حالة مزامنة التوجيه غير متاحة. حاول مجددًا.",
          )}
        </p>
      )}
      {data && (
        <>
          <dl className="configuration-sync-versions">
            <div>
              <dt>
                {text(
                  "数据库已接收路由版本",
                  "Routing version received in database",
                  "إصدار التوجيه المستلم",
                )}
              </dt>
              <dd>
                <code>{data.received?.snapshot_version || "—"}</code>
              </dd>
              <small>
                {data.received?.received_at ? (
                  <ConsoleTime value={data.received.received_at} />
                ) : (
                  text("尚未收到", "Not received", "لم يتم الاستلام")
                )}
              </small>
              <small>
                <code>{data.received?.checksum}</code>
              </small>
            </div>
            <div>
              <dt>
                {text(
                  "当前进程已加载版本",
                  "Serving process loaded version",
                  "الإصدار المحمل للعملية الحالية",
                )}
              </dt>
              <dd>
                <code>{process?.snapshot_version || "—"}</code>
              </dd>
              <small>
                <code>{process?.instance_id}</code>
              </small>
              <small>
                <ConsoleTime value={process?.loaded_at} />
              </small>
              <small>
                <code>{process?.checksum}</code>
              </small>
              <small>
                {process?.stale
                  ? text(
                      "未加载或快照已过期",
                      "Not loaded or snapshot stale",
                      "لم يتم التحميل أو اللقطة قديمة",
                    )
                  : text(
                      "快照在有效期内",
                      "Snapshot within its lifetime",
                      "اللقطة ضمن مدة الصلاحية",
                    )}
              </small>
            </div>
            <div>
              <dt>
                {text(
                  "独立资源目录",
                  "Separate resource inventory",
                  "دليل الموارد المستقل",
                )}
              </dt>
              <dd>
                <code>{data.inventory?.id || "—"}</code>
              </dd>
              <small>
                {data.inventory
                  ? `${data.inventory.source} · #${data.inventory.sequence} · r${data.inventory.revision}`
                  : text(
                      "尚未导入；评分快照不会生成目录",
                      "Not imported; scoring snapshots do not create inventory",
                      "لم يتم الاستيراد؛ لقطات التقييم لا تنشئ الدليل",
                    )}
              </small>
            </div>
          </dl>
          {data.directory_receipt && (
            <p>
              {text(
                "最近自动目录回执（仅接收，未自动发布）",
                "Last automatic inventory receipt (received, not automatically published)",
                "آخر إيصال تلقائي للدليل (مستلم دون نشر تلقائي)",
              )}
              : <code>{data.directory_receipt.snapshot_id}</code> · #
              {data.directory_receipt.sequence} · r
              {data.directory_receipt.resource_revision} ·{" "}
              <ConsoleTime value={data.directory_receipt.received_at} />
            </p>
          )}
          {process?.last_error && <p role="alert">{process.last_error}</p>}
          {process?.last_rejected_error && (
            <p role="status">
              {text("最近拒绝", "Last rejection", "آخر رفض")}:{" "}
              {process.last_rejected_version} · {process.last_rejected_error}
            </p>
          )}
          <div
            className="configuration-sync-table"
            tabIndex={0}
            role="region"
            aria-label={text(
              "路由加载心跳",
              "Routing load heartbeats",
              "نبضات تحميل التوجيه",
            )}
          >
            <table>
              <thead>
                <tr>
                  <th>{text("进程标识", "Process ID", "معرف العملية")}</th>
                  <th>
                    {text("加载版本", "Loaded version", "الإصدار المحمل")}
                  </th>
                  <th>{text("最后心跳", "Last heartbeat", "آخر نبضة")}</th>
                  <th>{text("加载错误", "Load error", "خطأ التحميل")}</th>
                </tr>
              </thead>
              <tbody>
                {data.instances.map((instance) => (
                  <tr key={instance.instance_id}>
                    <td>
                      <code>{instance.instance_id}</code>
                    </td>
                    <td>
                      <code>{instance.snapshot_version || "—"}</code>
                      <small>{instance.checksum}</small>
                    </td>
                    <td>
                      <ConsoleTime value={instance.last_seen} />
                    </td>
                    <td>{instance.last_error || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.instances.length === 0 && (
            <p>
              {text(
                "暂无近期路由心跳；其他进程状态未知。",
                "No recent routing heartbeats; other processes are unknown.",
                "لا توجد نبضات حديثة؛ حالة العمليات الأخرى غير معروفة.",
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
