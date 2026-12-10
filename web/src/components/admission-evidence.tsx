import { formatMoney } from "../lib/money";
import {
  readAdmissionEvidence,
  type AdmissionEvidence as Evidence,
} from "../lib/admission-evidence";

export function AdmissionEvidence({
  evidence,
  language,
}: {
  evidence?: Evidence;
  language: string;
}) {
  const data = readAdmissionEvidence(evidence);
  if (!data) return null;
  const index = language.startsWith("zh")
    ? 0
    : language.startsWith("ar")
      ? 2
      : language.startsWith("ko")
        ? 3
        : 1;
  const text = (zh: string, en: string, ar: string, ko: string) =>
    [zh, en, ar, ko][index];
  const scope =
    data.scope === "account"
      ? text("账户余额", "Account balance", "رصيد الحساب", "계정 잔액")
      : data.scope === "token_period"
        ? text(
            "密钥周期额度",
            "Key period budget",
            "ميزانية فترة المفتاح",
            "키 주기 한도",
          )
        : text(
            "密钥总额度",
            "Key lifetime budget",
            "ميزانية المفتاح الإجمالية",
            "키 총 한도",
          );
  return (
    <div data-admission-evidence>
      <dt>
        {text(
          "预扣判定",
          "Reservation decision",
          "قرار الحجز",
          "사전 예약 판단",
        )}
      </dt>
      <dd>
        <p>{scope}</p>
        <p>
          {text(
            "本次所需预扣",
            "Required reservation",
            "الحجز المطلوب",
            "필요 예약액",
          )}{" "}
          <bdi>{formatMoney(data.required_nano, "detail")}</bdi>
        </p>
        <p>
          {text(
            "当时可用",
            "Available at decision",
            "المتاح عند القرار",
            "판단 시 가용액",
          )}{" "}
          <bdi>{formatMoney(data.available_nano, "detail")}</bdi>
        </p>
        <p>
          {text(
            "当时已预留",
            "Already reserved",
            "المحجوز سابقاً",
            "판단 시 예약액",
          )}{" "}
          <bdi>{formatMoney(data.reserved_nano, "detail")}</bdi>
        </p>
        <p>
          {text(
            "金额为拒绝当时的记录；可用余额为正也可能不足以预扣。",
            "These amounts were captured at rejection. A positive available balance can still be below the reservation.",
            "سُجلت المبالغ عند الرفض. قد يكون الرصيد موجباً لكنه أقل من الحجز المطلوب.",
            "거절 당시 기록된 금액입니다. 가용 잔액이 양수여도 예약액보다 적을 수 있습니다.",
          )}
        </p>
      </dd>
    </div>
  );
}
