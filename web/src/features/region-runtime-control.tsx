import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "../lib/api/http";
import { assertTokenSession } from "../lib/api/tokens";
import { isAdmin, useSessionQueryIdentity } from "../lib/system-access";
import {
  readRegionRuntime,
  useRegionRuntime,
  type RegionRuntime,
} from "../lib/region-runtime";
import { Modal } from "../components/ui/overlay";
import { Button } from "../components/ui/button";
import { useSettingsText } from "./settings-text";
import "./region-runtime-control.css";
export function RegionRuntimeControl({ writable }: { writable: boolean }) {
  const identity = useSessionQueryIdentity();
  return <RuntimeControl key={JSON.stringify(identity)} writable={writable} />;
}
function RuntimeControl({ writable }: { writable: boolean }) {
  const identity = useSessionQueryIdentity(),
    { text } = useSettingsText(),
    client = useQueryClient();
  const [draft, setDraft] = useState<RegionRuntime | null>(null),
    [confirmed, setConfirmed] = useState(false);
  const query = useQuery({
    queryKey: ["region-runtime-config", identity],
    enabled: isAdmin(identity[3]),
    retry: false,
    queryFn: async ({ signal }) =>
      readRegionRuntime(await apiGet("/api/region-runtime", signal)),
  });
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      assertTokenSession(identity);
      if (!draft) throw Error("Missing runtime policy draft");
      const p = readRegionRuntime(
        await apiPut("/api/region-runtime", {
          ...draft,
          expected_revision: draft.revision,
        }),
      );
      if (
        p.profile_id !== draft.profile_id ||
        p.revision !== draft.revision + 1
      )
        throw Error("Unconfirmed runtime revision");
      return p;
    },
    onSuccess: (p) => {
      useRegionRuntime.getState().apply(p);
      setDraft(null);
      setConfirmed(false);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["region-runtime-config"] });
      void client.invalidateQueries({ queryKey: ["admin-audit"] });
    },
  });
  const conflict =
    !!draft &&
    !!query.data &&
    (draft.profile_id !== query.data.profile_id ||
      draft.revision !== query.data.revision);
  const close = () => {
    if (mutation.isPending) return;
    if (
      draft &&
      !window.confirm(
        text(
          "放弃地区策略草稿？",
          "Discard regional policy draft?",
          "تجاهل مسودة السياسة؟",
        ),
      )
    )
      return;
    setDraft(null);
    setConfirmed(false);
  };
  const strings: [keyof RegionRuntime, string][] = [
    ["brand_name", text("品牌名称", "Brand name", "اسم العلامة")],
    ["brand_byline", text("品牌副标题", "Brand byline", "وصف العلامة")],
    [
      "canonical_origin",
      text(
        "规范域名源（HTTPS，可留空）",
        "Canonical origin (HTTPS, optional)",
        "المصدر الأساسي (HTTPS، اختياري)",
      ),
    ],
  ];
  const numbers: [keyof RegionRuntime, string, number, number][] = [
    [
      "session_ttl_seconds",
      text("会话期限（秒）", "Session lifetime (seconds)", "عمر الجلسة (ثوان)"),
      300,
      2592000,
    ],
    [
      "browser_retention_seconds",
      text(
        "浏览器内容保留上限（秒）",
        "Browser content retention cap (seconds)",
        "حد الاحتفاظ بالمحتوى (ثوان)",
      ),
      60,
      86400,
    ],
  ];
  const flags: [keyof RegionRuntime, string][] = [
    [
      "cookie_secure_only",
      text(
        "仅允许安全 Cookie 登录（部署须已支持 HTTPS）",
        "Require secure cookie sign-in (HTTPS deployment required)",
        "اشتراط تسجيل آمن عبر HTTPS",
      ),
    ],
    [
      "browser_content_allowed",
      text(
        "允许调试台在当前浏览器会话保留草稿与历史",
        "Allow playground drafts and history in browser session storage",
        "السماح بمسودات وسجل التجربة في تخزين الجلسة",
      ),
    ],
    [
      "responses_storage_allowed",
      text(
        "允许 Responses（响应协议）上游存储与续接",
        "Allow upstream Responses storage and continuation",
        "السماح بتخزين واستكمال Responses",
      ),
    ],
    [
      "async_content_allowed",
      text(
        "允许需要持久化请求内容的新异步任务",
        "Allow new asynchronous tasks requiring durable request content",
        "السماح بمهام جديدة تتطلب تخزين المحتوى",
      ),
    ],
  ];
  return (
    <div className="region-runtime-control">
      <Button
        disabled={!writable || !query.isSuccess || query.isFetching}
        onClick={() => {
          if (query.data) {
            setDraft({ ...query.data });
            setConfirmed(false);
            mutation.reset();
          }
        }}
      >
        {text(
          "编辑品牌、Cookie 与内容策略",
          "Edit brand, cookies and content policy",
          "تحرير العلامة وسياسة المحتوى",
        )}
      </Button>
      {query.isError && (
        <p role="alert">
          {text(
            "地区运行策略未确认。",
            "Regional runtime policy unconfirmed.",
            "سياسة المنطقة غير مؤكدة.",
          )}
          <Button onClick={() => void query.refetch()}>
            {text("重试", "Retry", "إعادة المحاولة")}
          </Button>
        </p>
      )}
      <Modal
        open={!!draft}
        onOpenChange={(next) => !next && close()}
        title={text(
          "地区品牌与存储策略",
          "Regional brand and storage policy",
          "علامة المنطقة وسياسة التخزين",
        )}
        description={text(
          "域名用于规范链接与调用示例，DNS、TLS 需另行部署，不自动跨域跳转。Cookie 始终为仅主机、HttpOnly；期限对已配置会话在后续校验中生效。关闭内容保留会清理当前账号的本地副本；上游其他留存由供应商负责。新异步任务可被禁止，已有任务继续完成账务，不删除既有记录。",
          "Origin drives canonical links and call examples; DNS and TLS require deployment and no cross-origin redirect is automatic. Cookies stay host-only and HttpOnly. Configured lifetime is rechecked on sessions. Disabling browser storage clears this account's local copies. Provider retention is external. New async tasks may be blocked; existing tasks complete accounting and historical records remain.",
          "يستخدم المصدر للروابط والأمثلة؛ يتطلب DNS وTLS نشراً مستقلاً. ملفات الجلسة للمضيف فقط وHttpOnly. تعطيل التخزين يمسح النسخ المحلية لهذا الحساب. احتفاظ المزود خارجي؛ تستمر محاسبة المهام الحالية دون حذف السجل.",
        )}
        footer={
          <>
            <Button disabled={mutation.isPending} onClick={close}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            <Button
              form="region-runtime-form"
              type="submit"
              disabled={
                !confirmed ||
                conflict ||
                query.isError ||
                query.isFetching ||
                mutation.isPending
              }
            >
              {text("保存策略", "Save policy", "حفظ السياسة")}
            </Button>
          </>
        }
      >
        {draft && (
          <form
            id="region-runtime-form"
            className="region-runtime-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (
                confirmed &&
                !conflict &&
                !query.isError &&
                !mutation.isPending &&
                writable
              )
                mutation.mutate();
            }}
          >
            {strings.map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  required={key === "brand_name"}
                  maxLength={key === "canonical_origin" ? 256 : 128}
                  value={String(draft[key])}
                  onChange={(e) => {
                    setDraft({ ...draft, [key]: e.target.value });
                    setConfirmed(false);
                  }}
                />
              </label>
            ))}
            {numbers.map(([key, label, min, max]) => (
              <label key={key}>
                {label}
                <input
                  required
                  type="number"
                  min={min}
                  max={max}
                  value={Number(draft[key])}
                  onChange={(e) => {
                    setDraft({ ...draft, [key]: Number(e.target.value) });
                    setConfirmed(false);
                  }}
                />
              </label>
            ))}
            <label>
              SameSite（
              {text(
                "跨站 Cookie 策略",
                "cross-site cookie policy",
                "سياسة الارتباط عبر المواقع",
              )}
              ）
              <select
                value={draft.cookie_same_site}
                onChange={(e) => {
                  setDraft({
                    ...draft,
                    cookie_same_site: e.target.value as "lax" | "strict",
                  });
                  setConfirmed(false);
                }}
              >
                <option value="lax">Lax</option>
                <option value="strict">Strict</option>
              </select>
            </label>
            {flags.map(([key, label]) => (
              <label className="region-runtime-check" key={key}>
                <input
                  type="checkbox"
                  checked={Boolean(draft[key])}
                  onChange={(e) => {
                    setDraft({ ...draft, [key]: e.target.checked });
                    setConfirmed(false);
                  }}
                />
                {label}
              </label>
            ))}
            <label className="region-runtime-check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              {text(
                "已核对部署条件与留存影响，确认保存。",
                "I reviewed deployment prerequisites and retention effects; confirm save.",
                "راجعت متطلبات النشر وآثار الاحتفاظ وأؤكد الحفظ.",
              )}
            </label>
            {(mutation.isError || conflict) && (
              <p role="alert">
                {text(
                  "保存失败或版本冲突；草稿已保留，取消后重新读取。",
                  "Save failed or revision conflict; draft retained. Cancel and reload.",
                  "فشل الحفظ أو تعارض الإصدار؛ المسودة محفوظة.",
                )}
              </p>
            )}
          </form>
        )}
      </Modal>
    </div>
  );
}
