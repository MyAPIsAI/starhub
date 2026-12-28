import { useRouteError } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "./ui/button";
import "./route-load-error.css";

export function RouteLoadError() {
  const error = useRouteError();
  const { i18n } = useTranslation();
  const text = (zh: string, en: string, ar: string) =>
    i18n.language === "zh" ? zh : i18n.language === "ar" ? ar : en;
  const moduleUnavailable =
    error instanceof Error &&
    /Failed to fetch dynamically imported module|Importing a module script failed|Loading (?:CSS )?chunk|Unable to preload CSS/i.test(
      error.message,
    );
  return (
    <main className="route-load-error" role="alert" dir={i18n.dir()}>
      <section>
        <h1>
          {text("页面加载失败", "Page could not load", "تعذر تحميل الصفحة")}
        </h1>
        <p>
          {moduleUnavailable
            ? text(
                "页面资源可能已更新，或网络暂时不可用。请重新加载当前页面。",
                "Page resources may have changed or the network may be unavailable. Reload this page to retry.",
                "قد تكون موارد الصفحة قد تغيرت أو الشبكة غير متاحة. أعد تحميل الصفحة للمحاولة.",
              )
            : text(
                "暂时无法显示此页面，请重新加载后重试。",
                "This page could not be displayed. Reload to try again.",
                "تعذر عرض هذه الصفحة. أعد تحميلها للمحاولة مجددًا.",
              )}
        </p>
        <div className="route-load-error-actions">
          <Button onClick={() => window.location.reload()} variant="primary">
            {text("重新加载", "Reload page", "إعادة تحميل الصفحة")}
          </Button>
          <Button asChild>
            <a href="/">
              {text("返回首页", "Back to home", "العودة للرئيسية")}
            </a>
          </Button>
        </div>
      </section>
    </main>
  );
}
