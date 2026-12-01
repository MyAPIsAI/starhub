import { AlertTriangle } from "lucide-react";
import { Button } from "../components/ui/button";
import { useDeactivationState } from "../lib/api/deactivation";
import { formatMoney } from "../lib/money";
import { usePreferences } from "../lib/preferences";

export function AccountClosurePreview({
  onDeactivate,
}: {
  onDeactivate: () => void;
}) {
  const query = useDeactivationState();
  const state = query.isError ? undefined : query.data;
  const language = usePreferences((value) => value.language);
  const c = (zh: string, en: string, ar: string) =>
    language === "zh" ? zh : language === "ar" ? ar : en;
  const blockers = state?.blocked_reasons.map((reason) => {
    switch (reason) {
      case "api_funds_require_resolution":
        return c(
          "请先结清 API 可用余额及在途预扣；注销不会放弃这些资金。",
          "Resolve available API funds and pending reservations before closing. Closure does not forfeit these funds.",
          "عالج رصيد الواجهة المتاح والحجوزات المعلقة قبل الإغلاق. لا يتنازل الإغلاق عن هذه الأموال.",
        );
      case "pending_recharges":
        return c(
          "仍有未完成的充值订单，请先处理订单。",
          "Resolve unfinished top-up orders first.",
          "عالج طلبات الشحن غير المكتملة أولاً.",
        );
      case "last_active_root":
        return c(
          "不能注销最后一个有效超级管理员。",
          "The last active Root account cannot be closed.",
          "لا يمكن إغلاق آخر حساب مسؤول أعلى نشط.",
        );
      case "outstanding_balance":
        return c(
          "钱包余额为负，请先结清后再注销。",
          "Settle the negative wallet balance before closing.",
          "سوّ رصيد المحفظة السالب قبل الإغلاق.",
        );
      default:
        return c(
          "钱包余额不低于 $0.01，请先处理余额后再注销。",
          "Resolve the wallet balance of $0.01 or more before closing.",
          "عالج رصيد المحفظة البالغ 0.01 دولار أو أكثر قبل الإغلاق.",
        );
    }
  });
  return (
    <section className="ac-card ac-closure" aria-labelledby="ac-closure-title">
      <div className="ac-closure-heading">
        <AlertTriangle size={20} />
        <div>
          <h2 id="ac-closure-title">
            {c("注销账号", "Close account", "إغلاق الحساب")}
          </h2>
          <p>
            {c(
              "注销后将停用账号及所有密钥，并撤销登录会话。已受理的请求仍按原计费流程结算。",
              "Closing disables the account and all keys and revokes sign-in sessions. Already admitted requests retain their existing settlement flow.",
              "يؤدي الإغلاق إلى تعطيل الحساب والمفاتيح وإلغاء جلسات الدخول. تُسوّى الطلبات المقبولة سابقًا وفق مسارها الحالي.",
            )}
          </p>
        </div>
      </div>
      <div className="ac-closure-body">
        <dl className="ac-closure-balances">
          <div>
            <dt>{c("钱包余额", "Wallet balance", "رصيد المحفظة")}</dt>
            <dd dir="ltr">
              {state ? formatMoney(state.wallet_balance_nano, "detail") : "—"}
            </dd>
          </div>
          {state?.api_available_nano !== undefined && (
            <div>
              <dt>
                {c(
                  "API 可用余额",
                  "Available API funds",
                  "رصيد الواجهة المتاح",
                )}
              </dt>
              <dd dir="ltr">
                {formatMoney(state.api_available_nano, "detail")}
              </dd>
            </div>
          )}
          {state?.api_reserved_nano !== undefined && (
            <div>
              <dt>
                {c(
                  "API 预扣余额",
                  "Reserved API funds",
                  "رصيد الواجهة المحجوز",
                )}
              </dt>
              <dd dir="ltr">
                {formatMoney(state.api_reserved_nano, "detail")}
              </dd>
            </div>
          )}
        </dl>
        {query.isPending ? (
          <p role="status" className="ac-closure-status">
            {c(
              "正在读取注销条件…",
              "Loading closure conditions…",
              "جارٍ تحميل شروط الإغلاق…",
            )}
          </p>
        ) : !state?.guarded_deactivation ? (
          <p role="alert" className="ac-closure-status">
            {c(
              "无法确认注销条件，请重新读取；当前不可申请注销。",
              "Closure conditions could not be confirmed. Reload before continuing.",
              "تعذر تأكيد شروط الإغلاق. أعد التحميل قبل المتابعة.",
            )}
          </p>
        ) : blockers?.length ? (
          <div role="status" className="ac-closure-warning">
            <AlertTriangle size={16} />
            <ul>
              {blockers.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p role="status" className="ac-closure-status">
            {state.requires_dust_acknowledgement
              ? c(
                  "剩余余额低于 $0.01，继续后需单独确认清零；当前尚未提交注销。",
                  "The remaining balance is below $0.01. Continuing requires separate write-off confirmation; closure has not been submitted.",
                  "الرصيد المتبقي أقل من 0.01 دولار. تتطلب المتابعة تأكيدًا منفصلًا لتصفيره؛ لم يُرسل طلب الإغلاق.",
                )
              : c(
                  "当前符合注销条件，继续后仍需确认；查看此页面不会注销账号。",
                  "The current conditions allow closure. Continuing still requires confirmation; viewing this page does not close the account.",
                  "تسمح الشروط الحالية بالإغلاق مع تأكيد لاحق؛ عرض هذه الصفحة لا يغلق الحساب.",
                )}
          </p>
        )}
        <div className="ac-closure-actions">
          <Button
            size="small"
            variant="ghost"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {c(
              "重新读取注销条件",
              "Reload closure conditions",
              "إعادة تحميل شروط الإغلاق",
            )}
          </Button>
          {state?.guarded_deactivation && !blockers?.length && (
            <Button
              size="small"
              variant="danger"
              disabled={query.isFetching}
              onClick={onDeactivate}
            >
              {c(
                "继续注销",
                "Continue to confirmation",
                "المتابعة إلى التأكيد",
              )}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
