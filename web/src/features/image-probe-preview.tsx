import { useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import { copyText } from "./code-example";
import { useSettingsText } from "./settings-text";
import "./image-probe-preview.css";

export function imagePreviewURL(raw?: string): string | undefined {
  if (!raw || raw.length > 8192) return;
  try {
    const url = new URL(raw);
    if (
      ["https:", "http:"].includes(url.protocol) &&
      url.hostname &&
      !url.username &&
      !url.password
    )
      return raw;
  } catch {
    /* Invalid preview links must not become navigation targets. */
  }
}

export function ImageProbePreview({
  url,
  inlineData,
  previewStatus,
}: {
  url?: string;
  inlineData?: string;
  previewStatus?: string;
}) {
  const { text } = useSettingsText();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [requested, setRequested] = useState(false);
  const [inlineURL, setInlineURL] = useState<string>();
  useEffect(() => {
    if (
      !inlineData ||
      inlineData.length > 2800000 ||
      !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(inlineData)
    )
      return;
    let objectURL: string | undefined;
    try {
      const [header, encoded] = inlineData.split(",");
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      objectURL = URL.createObjectURL(
        new Blob([bytes], { type: header.slice(5).split(";")[0] }),
      );
      setInlineURL(objectURL);
    } catch {
      setInlineURL(undefined);
    }
    return () => {
      if (objectURL) URL.revokeObjectURL(objectURL);
      setInlineURL(undefined);
    };
  }, [inlineData]);
  const safeURL = inlineURL || imagePreviewURL(url);
  if (!safeURL)
    return (
      <p className="image-probe-note" role="status">
        {text(
          previewStatus === "too_large"
            ? "图片已生成，但超过预览大小或像素上限，本次不展示。请在上游查看结果，不会自动重新生成。"
            : "图片已生成，图片正文未保存或格式不支持预览。刷新后仅恢复测试状态。",
          previewStatus === "too_large"
            ? "The image was generated but exceeds the preview size or pixel limit. View it upstream; no generation will be retried."
            : "The image was generated. Image data was not saved or cannot be previewed. Reload restores the test status only.",
          previewStatus === "too_large"
            ? "تم توليد الصورة لكنها تتجاوز حد حجم المعاينة. اعرضها لدى المزود؛ لن يُعاد التوليد."
            : "تم توليد الصورة. لم تُحفظ بياناتها أو لا تدعم المعاينة. يعيد التحديث حالة الاختبار فقط.",
        )}
      </p>
    );
  return (
    <div className="image-probe-preview">
      {!requested && !inlineURL ? (
        <Button size="small" onClick={() => setRequested(true)}>
          {text(
            "加载预览（可能下载大图）",
            "Load preview (may download a large image)",
            "تحميل المعاينة (قد تكون الصورة كبيرة)",
          )}
        </Button>
      ) : failed ? (
        <div role="alert" className="image-probe-note">
          <p>
            {text(
              "图片已生成，但预览加载失败，链接可能已失效。",
              "The image was generated, but the preview could not load. The link may have expired.",
              "تم توليد الصورة لكن تعذر تحميل المعاينة. ربما انتهت صلاحية الرابط.",
            )}
          </p>
          <Button
            size="small"
            onClick={() => {
              setFailed(false);
              setAttempt((value) => value + 1);
            }}
          >
            {text("重新加载预览", "Reload preview", "إعادة تحميل المعاينة")}
          </Button>
        </div>
      ) : (
        <img
          key={attempt}
          src={safeURL}
          alt={text(
            "测试生成的图片",
            "Generated test image",
            "صورة الاختبار المولدة",
          )}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      )}
      <div className="image-probe-links">
        <Button size="small" asChild>
          <a href={safeURL} target="_blank" rel="noopener noreferrer">
            {text("打开原图", "Open original", "فتح الصورة الأصلية")}
          </a>
        </Button>
        <Button
          size="small"
          onClick={() =>
            void copyText(
              safeURL,
              text("图片链接已复制", "Image link copied", "تم نسخ رابط الصورة"),
              text(
                "复制失败，请打开原图后复制地址。",
                "Copy failed. Open the original and copy its address.",
                "فشل النسخ. افتح الصورة الأصلية وانسخ عنوانها.",
              ),
            )
          }
        >
          {text("复制链接", "Copy link", "نسخ الرابط")}
        </Button>
      </div>
      <p className="image-probe-note">
        {text(
          "链接有时效，请及时保存图片。重新查看或加载预览不会再次生成图片。",
          "The link is temporary; save the image promptly. Viewing or reloading the preview does not generate another image.",
          "الرابط مؤقت؛ احفظ الصورة سريعًا. عرض المعاينة أو إعادة تحميلها لا يولد صورة أخرى.",
        )}
      </p>
    </div>
  );
}
