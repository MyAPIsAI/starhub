import { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Drawer, Modal, ConfirmDialog } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/primitives";
import type { AdminChannel } from "../lib/api/admin";
import {
  useChannelInstances,
  type ChannelInstance,
} from "../lib/api/channel-instances";
import { useSettingsText } from "./settings-text";
import { useServiceGroupCatalog } from "../lib/api/service-group";
import "./channel-instances.css";

const newInstance = (model = ""): ChannelInstance => ({
  id: "0",
  revision: "0",
  model,
  upstream_model: model,
  protocol: "",
  groups: null,
  priority: null,
  weight: null,
  enabled: true,
});

export function ChannelInstances({
  channel,
  model,
  onClose,
}: {
  channel: AdminChannel;
  model?: string;
  onClose: () => void;
}) {
  const { text } = useSettingsText();
  const { query, save } = useChannelInstances(channel.id);
  const groupQuery = useServiceGroupCatalog(true);
  const groupNames = new Map(
    groupQuery.isError
      ? []
      : groupQuery.data?.groups.map((group) => [group.group_id, group.name]),
  );
  const formID = useId();
  const draftBaseline = useRef("");
  const [draft, setDraft] = useState<ChannelInstance | null>(null);
  const [retire, setRetire] = useState<ChannelInstance | null>(null);
  const [confirmClose, setConfirmClose] = useState<"draft" | "all" | null>(
    null,
  );
  const [notice, setNotice] = useState("");
  const active = useRef(false);
  const catalog = query.isError ? undefined : query.data;
  const busy = save.isPending;
  const writable = !!catalog && !query.isFetching && !busy;
  const dirty = !!draft && JSON.stringify(draft) !== draftBaseline.current;
  const beginDraft = (instance: ChannelInstance) => {
    save.reset();
    draftBaseline.current = JSON.stringify(instance);
    setDraft(instance);
    setNotice("");
  };
  const closeDraft = () => {
    if (active.current) return;
    if (dirty) setConfirmClose("draft");
    else {
      setDraft(null);
      save.reset();
    }
  };
  const conflict =
    !!draft &&
    draft.id !== "0" &&
    catalog?.items.find((row) => row.id === draft.id)?.revision !==
      draft.revision;
  const submit = async (options: {
    initialize?: boolean;
    retire?: boolean;
    instance?: ChannelInstance;
  }) => {
    if (
      !catalog ||
      !writable ||
      active.current ||
      (!options.retire && conflict)
    )
      return;
    active.current = true;
    save.reset();
    setNotice("");
    try {
      await save.mutateAsync({
        ...options,
        configuration_revision: catalog.configuration_revision,
      });
      setDraft(null);
      setRetire(null);
      setNotice(
        text(
          "资源配置已保存",
          "Resource configuration saved",
          "حُفظت إعدادات الموارد",
        ),
      );
    } catch {
      void query.refetch();
    } finally {
      active.current = false;
    }
  };
  const requestClose = () => {
    if (active.current) return;
    if (dirty) setConfirmClose("all");
    else onClose();
  };
  const rows = (catalog?.items ?? []).filter(
    (row) => !model || row.model === model,
  );
  const tableRows = rows.map((row) => (
    <li key={row.id} className="channel-instance-row">
      <div>
        <bdi>{row.model}</bdi> <span aria-hidden="true">→</span>{" "}
        <bdi>{row.upstream_model}</bdi>
        <small>
          <bdi>#{row.id}</bdi> ·{" "}
          {row.protocol ||
            text(
              "继承协议",
              "Inherited protocols",
              "البروتوكولات الموروثة",
            )}{" "}
          ·{" "}
          {row.enabled
            ? text("启用", "Enabled", "مفعّل")
            : text("停用", "Disabled", "معطّل")}
        </small>
        <small>
          {text("分组", "Groups", "المجموعات")} ·{" "}
          <bdi>
            {row.groups?.map((id) => groupNames.get(id) || id).join(" · ") ||
              text("继承", "Inherited", "موروث")}
          </bdi>
        </small>
        <small>
          {text("优先级 / 权重", "Priority / weight", "الأولوية / الوزن")} ·{" "}
          <bdi>
            {row.priority ?? "—"} / {row.weight ?? "—"}
          </bdi>
        </small>
      </div>
      <div>
        <Button
          size="small"
          disabled={!writable}
          onClick={() => beginDraft({ ...row })}
        >
          {text("编辑", "Edit", "تحرير")}
        </Button>
        <Button
          size="small"
          disabled={!writable}
          onClick={() => setRetire(row)}
        >
          {text("移除", "Remove", "إزالة")}
        </Button>
      </div>
    </li>
  ));
  return (
    <>
      {!draft && (
        <Drawer
          open
          onOpenChange={(open) => {
            if (!open) requestClose();
          }}
          preventOutsideClose
          className="channel-instance-drawer"
          title={text("资源实例", "Resource instances", "مثيلات الموارد")}
          description={`#${channel.id} · ${channel.name}${model ? ` · ${model}` : ""}`}
          footer={
            <Button disabled={busy} onClick={requestClose}>
              {text("关闭", "Close", "إغلاق")}
            </Button>
          }
        >
          {query.isPending && (
            <p role="status">
              {text("正在读取实例", "Loading instances", "جارٍ تحميل المثيلات")}
            </p>
          )}
          {query.isError && (
            <p role="alert">
              {text(
                "实例读取失败。",
                "Resource instances are unavailable.",
                "مثيلات الموارد غير متاحة.",
              )}{" "}
              <Button size="small" onClick={() => void query.refetch()}>
                {text("重试", "Retry", "إعادة المحاولة")}
              </Button>
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {save.isError && <p role="alert">{save.error.message}</p>}
          {catalog?.mode === "published" && (
            <p>
              {text(
                "导入实例通过资源目录进行投放和发布。",
                "Imported instances use inventory placement and publication.",
                "تُدار المثيلات المستوردة عبر تخصيص المخزون ونشره.",
              )}{" "}
              <Link to="/console/system/sync?ops=sync">
                {text(
                  "打开同步与路由",
                  "Open sync and routing",
                  "فتح المزامنة والتوجيه",
                )}
              </Link>
            </p>
          )}
          {catalog?.mode === "unsupported" && (
            <p>
              {text(
                "当前渠道适配器或路由模式使用原有实例管理。",
                "This adapter or routing mode uses its existing resource management.",
                "يستخدم هذا المحول أو وضع التوجيه إدارة الموارد الحالية.",
              )}
            </p>
          )}
          {catalog?.mode === "published" && !!catalog.published?.length && (
            <ul className="channel-instance-list">
              {catalog.published
                .filter((row) => !model || row.model === model)
                .map((row) => (
                  <li
                    key={JSON.stringify([
                      row.id,
                      row.model,
                      row.upstream_model,
                    ])}
                    className="channel-instance-row"
                  >
                    <div>
                      <bdi>
                        {row.model} → {row.upstream_model}
                      </bdi>
                      <small>
                        <bdi>{row.id}</bdi>
                      </small>
                      <small>
                        {text(
                          "已发布分组",
                          "Published groups",
                          "المجموعات المنشورة",
                        )}{" "}
                        · <bdi>{row.groups.join(" · ")}</bdi>
                      </small>
                    </div>
                  </li>
                ))}
            </ul>
          )}
          {catalog?.mode === "legacy" && (
            <>
              <p>
                {text(
                  "从当前渠道模型生成默认实例，保留现有分组、优先级及启停状态。",
                  "Generate default instances from existing channel models and retain their groups, priority and enabled state.",
                  "أنشئ المثيلات الافتراضية من نماذج القناة الحالية مع مجموعاتها وأولوياتها وحالة تفعيلها.",
                )}
              </p>
              <Button
                disabled={!writable}
                onClick={() => void submit({ initialize: true })}
              >
                {text(
                  "生成默认实例",
                  "Generate default instances",
                  "إنشاء المثيلات الافتراضية",
                )}
              </Button>
            </>
          )}
          {catalog?.mode === "local" && (
            <>
              <Button
                variant="primary"
                disabled={!writable}
                onClick={() => beginDraft(newInstance(model))}
              >
                {text(
                  "添加资源实例",
                  "Add resource instance",
                  "إضافة مثيل مورد",
                )}
              </Button>
              {tableRows.length ? (
                <ul className="channel-instance-list">{tableRows}</ul>
              ) : (
                <p>
                  {text(
                    "暂无资源实例",
                    "No resource instances",
                    "لا توجد مثيلات موارد",
                  )}
                </p>
              )}
            </>
          )}
        </Drawer>
      )}
      <Modal
        open={!!draft}
        onOpenChange={(open) => {
          if (!open) closeDraft();
        }}
        preventOutsideClose
        className="channel-instance-editor"
        title={
          draft?.id === "0"
            ? text("添加资源实例", "Add resource instance", "إضافة مثيل مورد")
            : text(
                "编辑资源实例",
                "Edit resource instance",
                "تحرير مثيل المورد",
              )
        }
        description={channel.name}
        footer={
          <>
            <Button disabled={busy} onClick={closeDraft}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={formID}
              disabled={
                !writable || conflict || !draft || draft.groups?.length === 0
              }
              loading={busy}
            >
              {text("保存实例", "Save instance", "حفظ المثيل")}
            </Button>
          </>
        }
      >
        {catalog?.mode === "local" && draft && (
          <form
            id={formID}
            className="channel-instance-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit({ instance: draft });
            }}
          >
            <fieldset disabled={busy}>
              <div className="channel-instance-grid">
                <label>
                  {text("上游模型", "Upstream model", "نموذج المنبع")}
                  <Input
                    dir="ltr"
                    required
                    maxLength={128}
                    value={draft.upstream_model}
                    onChange={(event) =>
                      setDraft({ ...draft, upstream_model: event.target.value })
                    }
                  />
                </label>
                <label>
                  {text("标准模型", "Standard model", "النموذج القياسي")}
                  <Input
                    dir="ltr"
                    required
                    maxLength={128}
                    value={draft.model}
                    onChange={(event) =>
                      setDraft({ ...draft, model: event.target.value })
                    }
                  />
                </label>
                <label>
                  {text("客户端协议", "Client protocol", "بروتوكول العميل")}
                  <select
                    className="select-trigger"
                    value={draft.protocol}
                    onChange={(event) =>
                      setDraft({ ...draft, protocol: event.target.value })
                    }
                  >
                    <option value="">
                      {text(
                        "继承渠道协议",
                        "Inherit channel protocols",
                        "وراثة بروتوكولات القناة",
                      )}
                    </option>
                    {["OpenAI", "Responses", "Anthropic", "Gemini"]
                      .filter(
                        (protocol) =>
                          (protocol !== "Responses" ||
                            channel.type === 1 ||
                            channel.type === 3) &&
                          (!channel.supported_protocols?.length ||
                            channel.supported_protocols.includes(protocol)),
                      )
                      .map((protocol) => (
                        <option key={protocol}>{protocol}</option>
                      ))}
                  </select>
                </label>
              </div>
              <details className="channel-instance-routing">
                <summary>
                  {text(
                    "路由优先级与权重",
                    "Routing priority and weight",
                    "أولوية التوجيه والوزن",
                  )}
                </summary>
                <div className="channel-instance-grid">
                  <label>
                    {text(
                      "优先级（留空继承）",
                      "Priority (empty inherits)",
                      "الأولوية (الفراغ يرث القيمة)",
                    )}
                    <Input
                      type="number"
                      min={0}
                      max={1000000}
                      step={1}
                      value={draft.priority ?? ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          priority:
                            e.target.value === ""
                              ? null
                              : e.target.valueAsNumber,
                        })
                      }
                    />
                  </label>
                  <label>
                    {text(
                      "权重（留空继承）",
                      "Weight (empty inherits)",
                      "الوزن (الفراغ يرث القيمة)",
                    )}
                    <Input
                      type="number"
                      min={1}
                      max={1000000}
                      step={1}
                      value={draft.weight ?? ""}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          weight:
                            e.target.value === ""
                              ? null
                              : e.target.valueAsNumber,
                        })
                      }
                    />
                  </label>
                </div>
              </details>
              <fieldset className="channel-instance-groups">
                <legend>
                  {text("服务分组", "Service groups", "مجموعات الخدمة")}
                </legend>
                <div
                  className="channel-instance-group-mode"
                  role="group"
                  aria-label={text(
                    "分组来源",
                    "Group source",
                    "مصدر المجموعات",
                  )}
                >
                  <Button
                    size="small"
                    aria-pressed={draft.groups === null}
                    onClick={() => setDraft({ ...draft, groups: null })}
                  >
                    {text("继承渠道", "Inherit channel", "وراثة القناة")}
                  </Button>
                  <Button
                    size="small"
                    aria-pressed={draft.groups !== null}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        groups: draft.groups ?? [...catalog.channel_groups],
                      })
                    }
                  >
                    {text("自定义", "Custom", "مخصص")}
                  </Button>
                </div>
                {draft.groups !== null && (
                  <fieldset className="channel-instance-group-options">
                    <legend>
                      {text("实例分组", "Instance groups", "مجموعات المثيل")}
                    </legend>
                    {catalog.channel_groups.map((group) => (
                      <label key={group} className="channel-instance-check">
                        <input
                          type="checkbox"
                          checked={draft.groups?.includes(group)}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              groups: event.target.checked
                                ? [...(draft.groups ?? []), group]
                                : (draft.groups ?? []).filter(
                                    (id) => id !== group,
                                  ),
                            })
                          }
                        />
                        <bdi>{groupNames.get(group) || group}</bdi>
                      </label>
                    ))}
                  </fieldset>
                )}

                <p>
                  {text(
                    "渠道默认分组变更时，继承渠道的实例会自动同步。",
                    "Instances that inherit channel groups follow changes to the channel defaults.",
                    "تتبع المثيلات التي ترث مجموعات القناة تغييرات الإعدادات الافتراضية للقناة.",
                  )}
                </p>
              </fieldset>
              <label className="channel-instance-check">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) =>
                    setDraft({ ...draft, enabled: e.target.checked })
                  }
                />
                {text(
                  "允许新请求使用该实例",
                  "Enable for new requests",
                  "السماح بالطلبات الجديدة",
                )}
              </label>
            </fieldset>
            {conflict && (
              <p role="alert">
                {text(
                  "实例已变化，请取消草稿并重新打开。",
                  "This instance changed. Cancel this draft and reopen the instance.",
                  "تغير المثيل. ألغ المسودة وأعد فتح المثيل.",
                )}
              </p>
            )}
            {save.isError && <p role="alert">{save.error.message}</p>}
            {query.isError && (
              <p role="alert">
                {text(
                  "实例读取失败，请关闭并重新打开。",
                  "Instances could not be read. Close and reopen this editor.",
                  "تعذر قراءة المثيلات. أغلق المحرر وأعد فتحه.",
                )}
              </p>
            )}
          </form>
        )}
      </Modal>
      <ConfirmDialog
        open={!!retire}
        onOpenChange={(open) => {
          if (!open) setRetire(null);
        }}
        onConfirm={() => {
          if (retire) void submit({ retire: true, instance: retire });
        }}
        title={text(
          "移除资源实例？",
          "Remove resource instance?",
          "إزالة مثيل المورد؟",
        )}
        confirmLabel={text("移除实例", "Remove instance", "إزالة المثيل")}
        description={
          retire
            ? `#${retire.id} · ${retire.model} → ${retire.upstream_model}`
            : ""
        }
      />
      <ConfirmDialog
        open={!!confirmClose}
        onOpenChange={(open) => {
          if (!open) setConfirmClose(null);
        }}
        onConfirm={() => {
          if (confirmClose === "all") onClose();
          else {
            setDraft(null);
            save.reset();
          }
          setConfirmClose(null);
        }}
        title={text(
          "放弃实例草稿？",
          "Discard instance draft?",
          "تجاهل مسودة المثيل؟",
        )}
        confirmLabel={text("放弃草稿", "Discard draft", "تجاهل المسودة")}
      />
    </>
  );
}
