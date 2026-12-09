import { useRef, useState } from "react";
import { FileCode2, Puzzle, Upload } from "lucide-react";
import { ExtensionPageHeader } from "../components/extension-page";
import { Button } from "../components/ui/button";
import { Badge, Select } from "../components/ui/primitives";
import { ConfirmDialog, Modal } from "../components/ui/overlay";
import {
  useTaskPlugins,
  useUploadTaskPlugin,
  useToggleTaskPlugin,
  useTestTaskPlugin,
  type TaskPluginVersion,
} from "../lib/api/task-plugin";
import { useSettingsText } from "./settings-text";
import "./task-plugins.css";
import { useSessionQueryIdentity } from "../lib/system-access";
import { ArkVideoIntegration } from "./ark-video-integration";

export function TaskPlugins() {
  const identity = useSessionQueryIdentity();
  return <TaskPluginsView key={JSON.stringify(identity)} />;
}

function TaskPluginsView() {
  const { text } = useSettingsText();
  const versions = useTaskPlugins();
  const upload = useUploadTaskPlugin();
  const toggle = useToggleTaskPlugin();
  const test = useTestTaskPlugin();
  const fileRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<TaskPluginVersion | null>(null);
  const [disabling, setDisabling] = useState<TaskPluginVersion | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [testError, setTestError] = useState("");
  const [notice, setNotice] = useState("");
  const [hook, setHook] = useState("prepareSubmit");
  const [args, setArgs] = useState(
    '[{"model":"sora-2","request":{"model":"sora-2","prompt":"A cat","seconds":4,"n":1}}]',
  );
  const uploading = reading || upload.isPending;
  const startUpload = () => {
    setFile(null);
    setUploadError("");
    upload.reset();
    setUploadOpen(true);
  };
  return (
    <section className="extension-page task-plugins">
      <ExtensionPageHeader
        title={text("任务插件", "Task plugins", "إضافات المهام")}
        description={text(
          "管理视频任务的内置接入与自定义适配插件。",
          "Manage built-in video integrations and custom adapter plugins.",
          "أدر تكاملات الفيديو المدمجة وإضافات التكييف المخصصة.",
        )}
      >
        <Button variant="primary" onClick={startUpload}>
          <Upload size={15} aria-hidden="true" />
          {text("上传插件", "Upload plugin", "رفع إضافة")}
        </Button>
      </ExtensionPageHeader>
      {notice && (
        <p className="extension-feedback" data-tone="success" role="status">
          {notice}
        </p>
      )}
      <ArkVideoIntegration />
      <section
        className="extension-card task-plugin-custom"
        aria-labelledby="custom-plugin-title"
      >
        <header className="extension-card-heading">
          <div>
            <h2 id="custom-plugin-title">
              {text("自定义插件", "Custom plugins", "الإضافات المخصصة")}
            </h2>
            <p className="extension-caption">
              {text(
                "上传可信插件后，在渠道中绑定固定版本。",
                "Upload a trusted plugin, then bind its fixed version to a channel.",
                "ارفع إضافة موثوقة ثم اربط إصدارها الثابت بقناة.",
              )}
            </p>
          </div>
          {!versions.isError && versions.data && (
            <Badge>
              {text(
                `${versions.data.length} 个版本`,
                `${versions.data.length} version(s)`,
                `${versions.data.length} إصدار`,
              )}
            </Badge>
          )}
        </header>
        {toggle.isError && (
          <p className="extension-feedback" data-tone="danger" role="alert">
            {toggle.error.message}
          </p>
        )}
        {versions.isPending && (
          <div className="extension-empty" role="status">
            {text("正在读取插件…", "Loading plugins…", "جارٍ تحميل الإضافات…")}
          </div>
        )}
        {versions.isError && (
          <div className="extension-empty" role="alert">
            <p>
              {text(
                "插件列表读取失败。",
                "Could not load plugins.",
                "تعذر تحميل الإضافات.",
              )}
            </p>
            <Button onClick={() => void versions.refetch()}>
              {text("重试", "Retry", "إعادة المحاولة")}
            </Button>
          </div>
        )}
        {!versions.isError && versions.data?.length === 0 && (
          <div className="extension-empty">
            <Puzzle size={30} aria-hidden="true" />
            <strong>
              {text(
                "尚未上传自定义插件",
                "No custom plugins yet",
                "لا توجد إضافات مخصصة بعد",
              )}
            </strong>
            <p>
              {text(
                "豆包视频可直接使用上方内置接入；其他视频接口可上传适配插件。",
                "Use the built-in integration for Doubao video, or upload an adapter for another video API.",
                "استخدم التكامل المدمج لفيديو Doubao أو ارفع إضافة لواجهة فيديو أخرى.",
              )}
            </p>
            <Button onClick={startUpload}>
              <Upload size={14} aria-hidden="true" />
              {text("上传插件", "Upload plugin", "رفع إضافة")}
            </Button>
          </div>
        )}
        {!versions.isError && (
          <ul className="task-plugin-list">
            {versions.data?.map((version) => (
              <li key={version.id} data-plugin-id={version.id}>
                <div className="task-plugin-identity">
                  <FileCode2 size={20} aria-hidden="true" />
                  <div>
                    <strong>{version.key}</strong>
                    <code dir="ltr">{version.version}</code>
                  </div>
                  <Badge tone={version.enabled ? "success" : "neutral"}>
                    {version.enabled
                      ? text("已启用", "Enabled", "مفعّل")
                      : text("已禁用", "Disabled", "معطّل")}
                  </Badge>
                </div>
                <div className="task-plugin-actions">
                  <Button
                    disabled={toggle.isPending}
                    loading={
                      toggle.isPending && toggle.variables?.id === version.id
                    }
                    onClick={() => {
                      toggle.reset();
                      setNotice("");
                      if (version.enabled) setDisabling(version);
                      else toggle.mutate({ id: version.id, enabled: true });
                    }}
                  >
                    {version.enabled
                      ? text("禁用", "Disable", "تعطيل")
                      : text("启用", "Enable", "تفعيل")}
                  </Button>
                  <Button
                    onClick={() => {
                      test.reset();
                      setTestError("");
                      setSelected(version);
                    }}
                  >
                    {text("解析测试", "Test transforms", "اختبار التحويل")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog
        open={disabling !== null}
        onOpenChange={(open) => {
          if (!open) setDisabling(null);
        }}
        title={text("禁用插件？", "Disable plugin?", "تعطيل الإضافة؟")}
        description={`${disabling?.key ?? ""} ${disabling?.version ?? ""}. ${text("禁用后不再接收新的任务，已有任务仍会继续查询。", "Disabling prevents new tasks; existing tasks continue polling.", "يمنع التعطيل المهام الجديدة وتستمر متابعة المهام الحالية.")}`}
        confirmLabel={text("禁用", "Disable", "تعطيل")}
        onConfirm={() => {
          if (disabling && !toggle.isPending)
            toggle.mutate({ id: disabling.id, enabled: false });
          setDisabling(null);
        }}
      />
      <Modal
        open={uploadOpen}
        preventOutsideClose
        className="extension-dialog"
        onOpenChange={(open) => {
          if (!uploading) setUploadOpen(open);
        }}
        title={text("上传插件", "Upload plugin", "رفع إضافة")}
        description={text(
          "选择可信的JavaScript文件，最大256KB。确认上传后由服务端校验。",
          "Choose a trusted JavaScript file up to 256 KB. The server validates it after confirmation.",
          "اختر ملف JavaScript موثوقًا بحجم أقصى 256 كيلوبايت. يتحقق الخادم منه بعد التأكيد.",
        )}
        footer={
          <>
            <Button disabled={uploading} onClick={() => setUploadOpen(false)}>
              {text("取消", "Cancel", "إلغاء")}
            </Button>
            <Button
              variant="primary"
              loading={uploading}
              disabled={!file}
              onClick={async () => {
                if (!file || uploading) return;
                setUploadError("");
                setReading(true);
                try {
                  await upload.mutateAsync(await file.text());
                  setUploadOpen(false);
                  setFile(null);
                  setNotice(
                    text(
                      "插件已校验并上传，可在渠道中绑定该版本。",
                      "Plugin validated and uploaded. Bind its version to a channel.",
                      "تم التحقق من الإضافة ورفعها. اربط إصدارها بقناة.",
                    ),
                  );
                } catch (error) {
                  setUploadError(
                    error instanceof Error ? error.message : String(error),
                  );
                } finally {
                  setReading(false);
                }
              }}
            >
              {text("确认上传", "Confirm upload", "تأكيد الرفع")}
            </Button>
          </>
        }
      >
        <div className="extension-form task-plugin-upload">
          <input
            ref={fileRef}
            id="task-plugin-file"
            type="file"
            accept=".js,text/javascript,application/javascript"
            hidden
            disabled={uploading}
            onChange={(event) => {
              const next = event.target.files?.[0];
              upload.reset();
              setUploadError("");
              setFile(null);
              if (!next) return;
              if (
                !/\.js$/i.test(next.name) ||
                next.size === 0 ||
                next.size > 262144
              ) {
                setUploadError(
                  text(
                    "请选择非空的.js文件，大小不超过256KB。",
                    "Choose a non-empty .js file up to 256 KB.",
                    "اختر ملف .js غير فارغ بحجم أقصى 256 كيلوبايت.",
                  ),
                );
              } else setFile(next);
              event.target.value = "";
            }}
          />
          <div className="task-plugin-file-choice">
            <FileCode2 size={28} aria-hidden="true" />
            <strong>
              {file
                ? file.name
                : text(
                    "选择插件文件",
                    "Choose a plugin file",
                    "اختر ملف الإضافة",
                  )}
            </strong>
            <p>
              {file
                ? `${Math.ceil(file.size / 1024)} KB`
                : text(
                    "JavaScript · 最大256KB",
                    "JavaScript · Up to 256 KB",
                    "JavaScript · حتى 256 كيلوبايت",
                  )}
            </p>
            <Button
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
            >
              {file
                ? text("重新选择", "Choose another file", "اختيار ملف آخر")
                : text("选择文件", "Choose file", "اختيار ملف")}
            </Button>
          </div>
          {uploading && (
            <p role="status">
              {text(
                "正在校验并上传…",
                "Validating and uploading…",
                "جارٍ التحقق والرفع…",
              )}
            </p>
          )}
          {uploadError && (
            <p className="extension-feedback" data-tone="danger" role="alert">
              {uploadError}
            </p>
          )}
        </div>
      </Modal>
      <Modal
        open={selected !== null}
        className="extension-dialog"
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={text(
          "插件解析测试",
          "Plugin transform test",
          "اختبار تحويل الإضافة",
        )}
        description={text(
          "仅执行数据转换，不发送上游请求，也不扣费。请使用不含密钥的样例数据。",
          "Runs data transforms without upstream requests or charges. Use sample data without credentials.",
          "يختبر التحويل دون طلبات خارجية أو رسوم. استخدم بيانات تجريبية بلا مفاتيح.",
        )}
        footer={
          <Button
            variant="primary"
            loading={test.isPending}
            onClick={() => {
              setTestError("");
              test.reset();
              try {
                const values: unknown = JSON.parse(args);
                if (!Array.isArray(values))
                  throw new Error(
                    text(
                      "参数必须是数组",
                      "Arguments must be an array",
                      "يجب أن تكون المعاملات مصفوفة",
                    ),
                  );
                if (selected)
                  test.mutate({ id: selected.id, hook, args: values });
              } catch (error) {
                setTestError(
                  error instanceof Error ? error.message : String(error),
                );
              }
            }}
          >
            {text("运行测试", "Run test", "تشغيل الاختبار")}
          </Button>
        }
      >
        <div className="extension-form task-plugin-test">
          <div className="field">
            <label htmlFor="task-plugin-hook">
              {text("转换步骤", "Transform", "التحويل")}
            </label>
            <Select
              id="task-plugin-hook"
              label={text("转换步骤", "Transform", "التحويل")}
              value={hook}
              onChange={(next) => {
                setHook(next);
                test.reset();
                setTestError("");
              }}
              options={[
                "prepareSubmit",
                "parseSubmit",
                "buildQuery",
                "parseQuery",
              ].map((name) => ({ value: name, label: name }))}
            />
          </div>
          <label htmlFor="task-plugin-args">
            {text(
              "参数数组（JSON）",
              "Arguments (JSON array)",
              "المعاملات (مصفوفة JSON)",
            )}
          </label>
          <textarea
            id="task-plugin-args"
            rows={8}
            dir="ltr"
            value={args}
            onChange={(event) => {
              setArgs(event.target.value);
              test.reset();
              setTestError("");
            }}
          />
          {(testError || test.error) && (
            <p className="extension-feedback" data-tone="danger" role="alert">
              {testError || test.error?.message}
            </p>
          )}
          {test.isSuccess && (
            <pre
              dir="ltr"
              tabIndex={0}
              aria-label={text("解析结果", "Transform result", "نتيجة التحويل")}
            >
              {JSON.stringify(test.data, null, 2)}
            </pre>
          )}
        </div>
      </Modal>
    </section>
  );
}
