import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/overlay";
import {
  ROLE_ROOT,
  isAdmin,
  useSessionQueryIdentity,
} from "../lib/system-access";
import { useAdminIncidents, useCreateIncident } from "../lib/api/incident";
import { GatewaySettings } from "./gateway-settings";
import { SynchronizationDashboard } from "./synchronization-dashboard";
import { RegionProfileDashboard } from "./region-profile-dashboard";
import { AuditLog } from "./audit-log";
import { IncidentManagement } from "./incident-management";
import { useSettingsText } from "./settings-text";
import "./system-alignment.css";

function OperationsIncidents() {
  const { text } = useSettingsText();
  const query = useAdminIncidents(true);
  const create = useCreateIncident();
  const [open, setOpen] = useState(false);
  const [severity, setSeverity] = useState("info");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  return (
    <>
      <IncidentManagement
        incidents={query.data}
        loading={query.isPending}
        error={query.isError}
        refreshing={query.isFetching}
        onRetry={() => void query.refetch()}
        onCreate={() => {
          create.reset();
          setOpen(true);
        }}
      />
      <Modal
        description={text(
          "公告发布后会显示在公开服务状态页。",
          "Published announcements appear on the public status page.",
          "تظهر الإعلانات المنشورة في صفحة الحالة العامة.",
        )}
        open={open}
        onOpenChange={(value) => {
          if (!create.isPending) setOpen(value);
        }}
        title={text(
          "发布公告或故障",
          "Publish an announcement or incident",
          "نشر إعلان أو حادث",
        )}
        footer={
          <>
            <Button disabled={create.isPending} onClick={() => setOpen(false)}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            <Button
              variant="primary"
              disabled={
                create.isPending || !title.trim() || !description.trim()
              }
              onClick={() =>
                create.mutate(
                  {
                    title: title.trim(),
                    description: description.trim(),
                    component: "",
                    severity,
                  },
                  {
                    onSuccess: () => {
                      setOpen(false);
                      setSeverity("info");
                      setTitle("");
                      setDescription("");
                    },
                  },
                )
              }
            >
              {text("发布", "Publish", "نشر")}
            </Button>
          </>
        }
      >
        <div className="system-ops-form">
          <label>
            {text("公告类型", "Publication type", "نوع النشر")}
            <select
              className="select-trigger"
              disabled={create.isPending}
              value={severity}
              onChange={(event) => setSeverity(event.target.value)}
            >
              <option value="info">
                {text("一般公告", "Announcement", "إعلان")}
              </option>
              <option value="warning">
                {text("服务故障", "Service incident", "حادث خدمة")}
              </option>
              <option value="critical">
                {text("严重故障", "Critical incident", "حادث حرج")}
              </option>
              <option value="maintenance">
                {text("计划维护", "Scheduled maintenance", "صيانة مجدولة")}
              </option>
            </select>
          </label>
          <label>
            {text("标题", "Title", "العنوان")}
            <input
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label>
            {text("内容", "Content", "المحتوى")}
            <textarea
              rows={6}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {create.isError && (
            <p role="alert">
              {text(
                "发布结果未确认，请刷新公告列表核对后再试。",
                "Publication unconfirmed. Refresh and verify the list before retrying.",
                "النشر غير مؤكد. حدّث وتحقق من القائمة قبل الإعادة.",
              )}
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}

export function SystemOperations() {
  const identity = useSessionQueryIdentity();
  return (
    <OperationsView
      key={JSON.stringify(identity)}
      root={identity[3] === ROLE_ROOT}
      allowed={isAdmin(identity[3])}
    />
  );
}

function OperationsView({
  root,
  allowed,
}: {
  root: boolean;
  allowed: boolean;
}) {
  const { text } = useSettingsText();
  const [params, setParams] = useSearchParams();
  const tabs = [
    ...(root
      ? [["gateway", text("网关设置", "Gateway settings", "إعدادات البوابة")]]
      : []),
    ["sync", text("同步与路由", "Sync and routing", "المزامنة والتوجيه")],
    ["region", text("地区档案", "Region profile", "ملف المنطقة")],
    ["incidents", text("事件公告", "Incidents", "الحوادث")],
    ["audit", text("审计日志", "Audit log", "سجل التدقيق")],
  ];
  const requested =
    params.get("ops") ??
    (params.has("resource") ? "sync" : root ? "gateway" : "sync");
  const active = tabs.some(([id]) => id === requested) ? requested : "sync";
  const [visited, setVisited] = useState<string[]>([active]);
  useEffect(() => {
    setVisited((previous) =>
      previous.includes(active) ? previous : [...previous, active],
    );
  }, [active]);
  if (!allowed) return null;
  const content = (id: string) =>
    id === "gateway" ? (
      root ? (
        <GatewaySettings embedded />
      ) : null
    ) : id === "sync" ? (
      <SynchronizationDashboard />
    ) : id === "region" ? (
      <RegionProfileDashboard />
    ) : id === "incidents" ? (
      <OperationsIncidents />
    ) : (
      <AuditLog />
    );
  return (
    <section
      className="system-aligned system-operations"
      data-system-page="ops"
    >
      <header className="system-page-heading">
        <h1>
          {text(
            "运维与系统设置",
            "Operations and settings",
            "التشغيل والإعدادات",
          )}
        </h1>
        <div
          className="system-segments"
          aria-label={text(
            "系统设置分类",
            "System settings sections",
            "أقسام إعدادات النظام",
          )}
        >
          {tabs.map(([id, label]) => (
            <button
              key={id}
              aria-pressed={active === id}
              onClick={() => {
                setVisited((previous) => [...new Set([...previous, id])]);
                setParams((previous) => {
                  const next = new URLSearchParams(previous);
                  next.set("ops", id);
                  return next;
                });
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </header>
      {tabs
        .filter(([id]) => id === active || visited.includes(id))
        .map(([id]) => (
          <div className="system-ops-body" key={id} hidden={active !== id}>
            {content(id)}
          </div>
        ))}
    </section>
  );
}
