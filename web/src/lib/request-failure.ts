const messages: Record<string, [string, string, string, string]> = {
  insufficient_balance: [
    "账户可用余额不足以预留本次请求预算。可降低最大输出词元或补充余额。",
    "The available balance cannot cover the estimated reservation. Reduce max output tokens or add funds.",
    "الرصيد المتاح لا يغطي الحجز المتوقع. قلل حد الإخراج أو أضف رصيداً.",
    "가용 잔액이 예상 예약액보다 적습니다. 최대 출력 토큰을 줄이거나 잔액을 충전하세요.",
  ],
  token_quota_exhausted: [
    "密钥剩余额度不足以预留本次请求预算。请检查总额度、周期额度及已预留金额。",
    "The key budget cannot cover this reservation. Check lifetime and period limits and existing holds.",
    "ميزانية المفتاح لا تغطي الحجز. راجع الحدود الإجمالية والدورية والمبالغ المحجوزة.",
    "키 잔여 한도가 예약액보다 적습니다. 총 한도, 주기 한도, 기존 예약액을 확인하세요.",
  ],
  insufficient_quota: [
    "记录显示额度不足，请核对账户余额、密钥额度和预扣预算。",
    "The record reports insufficient quota. Check account funds, key limits and the reservation budget.",
    "يشير السجل إلى رصيد غير كافٍ. راجع رصيد الحساب وحدود المفتاح والحجز.",
    "기록상 한도가 부족합니다. 계정 잔액, 키 한도, 예약 예산을 확인하세요.",
  ],
  invalid_json: [
    "请求正文不是有效的 JSON（数据格式）。请修正结构后重试。",
    "The request body is not valid JSON. Correct its structure before retrying.",
    "متن الطلب ليس بصيغة JSON صالحة. صحح البنية قبل المحاولة.",
    "요청 본문이 유효한 JSON 형식이 아닙니다. 구조를 수정하세요.",
  ],
  invalid_request_body: [
    "请求字段或参数不符合接口要求。请检查消息、输出上限等参数。",
    "The request fields do not meet the API requirements. Check messages and output limits.",
    "حقول الطلب لا تطابق متطلبات الواجهة. راجع الرسائل وحدود الإخراج.",
    "요청 필드가 API 요구사항에 맞지 않습니다. 메시지와 출력 한도를 확인하세요.",
  ],
  model_required: [
    "请求缺少模型标识，请明确指定有权调用的模型。",
    "The model ID is missing. Specify an authorized model.",
    "معرّف النموذج مفقود. حدد نموذجاً مصرحاً.",
    "모델 ID가 없습니다. 사용 권한이 있는 모델을 지정하세요.",
  ],
  model_not_allowed: [
    "该模型不在本密钥的授权范围。请选择已授权模型或明确调整白名单。",
    "This model is outside the key's allowlist. Select an authorized model or explicitly update the allowlist.",
    "النموذج خارج قائمة المفتاح المسموحة. اختر نموذجاً مصرحاً أو عدّل القائمة صراحةً.",
    "이 모델은 키 허용 목록에 없습니다. 허용된 모델을 선택하거나 목록을 수정하세요.",
  ],
  model_pricing_not_configured: [
    "该模型尚未配置价格，暂不可调用。请选择已定价模型或联系管理员确认价格。",
    "This model has no configured price and cannot be called yet. Select a priced model or contact an administrator.",
    "لم يُضبط سعر النموذج ولا يمكن استدعاؤه بعد. اختر نموذجاً مسعراً أو تواصل مع المسؤول.",
    "이 모델의 가격이 설정되지 않아 호출할 수 없습니다. 가격이 설정된 모델을 선택하거나 관리자에게 문의하세요.",
  ],
  invalid_api_key: [
    "密钥缺失或无效。请检查接口地址与认证请求头。",
    "The API key is missing or invalid. Check the endpoint and authentication headers.",
    "مفتاح الواجهة مفقود أو غير صالح. راجع العنوان وترويسات المصادقة.",
    "API 키가 없거나 유효하지 않습니다. 주소와 인증 헤더를 확인하세요.",
  ],
  token_disabled: [
    "密钥已停用，请启用密钥或选择另一把已授权密钥。",
    "The key is disabled. Enable it or select another authorized key.",
    "المفتاح معطل. فعّله أو اختر مفتاحاً مصرحاً آخر.",
    "키가 비활성화되어 있습니다. 활성화하거나 다른 허용된 키를 선택하세요.",
  ],
  token_expired: [
    "密钥已过期，请更新有效期或选择另一把已授权密钥。",
    "The key has expired. Update its validity or select another authorized key.",
    "انتهت صلاحية المفتاح. حدّث الصلاحية أو اختر مفتاحاً مصرحاً آخر.",
    "키가 만료되었습니다. 유효기간을 수정하거나 다른 허용된 키를 선택하세요.",
  ],
  ip_not_allowed: [
    "来源 IP（网络地址）不在密钥允许范围内，请核对地址白名单。",
    "The source IP is outside the key's allowlist. Check the allowed addresses.",
    "عنوان المصدر خارج قائمة المفتاح المسموحة. راجع العناوين المسموحة.",
    "접속 IP가 키 허용 목록에 없습니다. 허용 주소를 확인하세요.",
  ],
  token_not_found: [
    "该密钥对当前账户不可用，请选择自己拥有的有效密钥。",
    "This key is unavailable to the current account. Select a valid key you own.",
    "المفتاح غير متاح للحساب الحالي. اختر مفتاحاً صالحاً تملكه.",
    "현재 계정에서 이 키를 사용할 수 없습니다. 소유한 유효한 키를 선택하세요.",
  ],
  playground_unlock_required: [
    "当前调试会话尚未获得该密钥的使用授权，请先完成解锁。",
    "This Playground session is not authorized to use the key. Unlock it first.",
    "جلسة التجربة غير مصرح لها باستخدام المفتاح. افتحه أولاً.",
    "현재 테스트 세션에 키 사용 권한이 없습니다. 먼저 잠금을 해제하세요.",
  ],
  token_lookup_failed: [
    "暂时无法核验密钥状态，请稍后重试；这不表示密钥不存在。",
    "The key could not be checked temporarily. Retry later; this does not mean it is missing.",
    "تعذر التحقق من المفتاح مؤقتاً. حاول لاحقاً؛ لا يعني ذلك أنه مفقود.",
    "일시적으로 키를 확인할 수 없습니다. 키가 없다는 뜻은 아니므로 나중에 다시 시도하세요.",
  ],
  unsupported_stream_format: [
    "Gemini 原生流式调用需要在查询参数中指定 alt=sse。",
    "Native Gemini streaming requires alt=sse in the query parameters.",
    "يتطلب بث Gemini الأصلي تحديد alt=sse في الاستعلام.",
    "Gemini 기본 스트리밍에는 쿼리 매개변수 alt=sse가 필요합니다.",
  ],
  settlement_failed: [
    "本地结算发生异常，请先核对账务恢复状态。恢复处理原账单，不会重新调用模型。",
    "Local settlement failed. Check billing recovery before taking further action. Recovery applies the original bill without another model call.",
    "فشلت التسوية المحلية. تحقق من استرداد الفوترة قبل أي إجراء. يعالج الاسترداد الفاتورة الأصلية دون استدعاء النموذج مجدداً.",
    "로컬 정산에 실패했습니다. 추가 작업 전에 복구 상태를 확인하세요. 복구는 모델 재호출 없이 원래 청구를 처리합니다.",
  ],
};

export function requestFailureReason(
  code: string | null | undefined,
  language: string,
  recovery?: string | null,
  stage?: string | null,
): string | undefined {
  const index = language.startsWith("zh")
    ? 0
    : language.startsWith("ar")
      ? 2
      : language.startsWith("ko")
        ? 3
        : 1;
  if (code === "token_quota_exhausted" && stage === "authentication")
    return [
      "密钥可用额度已耗尽，本次请求预算尚未计算。请核对总额度或周期额度。",
      "The key quota is exhausted. This request's reservation budget was not calculated. Check lifetime or period limits.",
      "نفدت حصة المفتاح ولم تُحسب ميزانية هذا الطلب. راجع الحدود الإجمالية أو الدورية.",
      "키 가용 한도가 소진되어 이번 요청의 예약 예산을 계산하지 않았습니다. 총 한도 또는 주기 한도를 확인하세요.",
    ][index];
  if (code === "settlement_failed" && recovery === "recovered")
    return [
      "原请求记录为结算失败，账务现已恢复。账务恢复不代表当时的响应成功。",
      "The original request records a settlement failure; billing has now recovered. Recovery does not change the original response outcome.",
      "يسجل الطلب الأصلي فشل التسوية وقد استُردت الفوترة الآن. لا يغير ذلك نتيجة الاستجابة الأصلية.",
      "원래 요청에는 정산 실패가 기록되어 있으며 청구는 복구되었습니다. 원래 응답 결과가 변경되는 것은 아닙니다.",
    ][index];
  return messages[code ?? ""]?.[index];
}
