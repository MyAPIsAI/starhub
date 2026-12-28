const messages: Record<string, [string, string, string, string]> = {
  upstream_credential_rejected: [
    "上游渠道凭据被拒绝，请联系管理员核对该渠道的 API Key（访问密钥）与访问权限。",
    "The upstream rejected the channel credentials. Contact an administrator to check the channel API key and access permissions.",
    "رفضت الخدمة العليا بيانات اعتماد القناة. تواصل مع المسؤول للتحقق من مفتاح القناة وصلاحيات الوصول.",
    "상위 서비스가 채널 인증 정보를 거부했습니다. 관리자에게 채널 API 키와 접근 권한 확인을 요청하세요.",
  ],
  upstream_quota_exhausted: [
    "上游渠道额度已耗尽，请联系管理员核对上游余额或服务额度。",
    "The upstream channel quota is exhausted. Contact an administrator to check the provider balance or service quota.",
    "نفدت حصة القناة لدى الخدمة العليا. تواصل مع المسؤول للتحقق من رصيد المزوّد أو حصة الخدمة.",
    "상위 채널 한도가 소진되었습니다. 관리자에게 제공업체 잔액 또는 서비스 한도 확인을 요청하세요.",
  ],
  upstream_model_unavailable: [
    "上游渠道无法提供所选模型，请联系管理员核对模型名称、映射与上游授权。",
    "The upstream channel cannot serve the selected model. Contact an administrator to check its model name, mapping and provider access.",
    "لا تستطيع القناة العليا توفير النموذج المختار. تواصل مع المسؤول للتحقق من اسم النموذج وتعيينه وإذن المزوّد.",
    "상위 채널이 선택한 모델을 제공할 수 없습니다. 관리자에게 모델 이름, 매핑 및 제공업체 권한 확인을 요청하세요.",
  ],
  upstream_rate_limited: [
    "上游渠道请求受限，请稍后再试；若持续失败，请联系管理员核对上游速率限制。",
    "The upstream channel is rate limited. Retry later; if it persists, contact an administrator to check the provider rate limits.",
    "تجاوزت القناة العليا حد الطلبات. حاول لاحقاً؛ وإذا استمر الفشل فتواصل مع المسؤول للتحقق من حدود المزوّد.",
    "상위 채널의 요청 속도가 제한되었습니다. 나중에 다시 시도하고 문제가 계속되면 관리자에게 제공업체 속도 제한을 확인해 달라고 요청하세요.",
  ],
  upstream_request_rejected: [
    "上游渠道拒绝了请求，请核对请求参数；若持续失败，请联系管理员检查该模型的上游协议与配置。",
    "The upstream channel rejected the request. Review its parameters; if it persists, contact an administrator to check the model's provider protocol and configuration.",
    "رفضت القناة العليا الطلب. راجع المعلمات؛ وإذا استمر الفشل فتواصل مع المسؤول للتحقق من بروتوكول النموذج وإعداداته لدى المزوّد.",
    "상위 채널이 요청을 거부했습니다. 요청 매개변수를 확인하고 문제가 계속되면 관리자에게 모델의 제공업체 프로토콜과 설정 확인을 요청하세요.",
  ],
  upstream_unavailable: [
    "上游渠道暂时不可用，请稍后再试或联系管理员检查渠道状态。",
    "The upstream channel is temporarily unavailable. Retry later or contact an administrator to check channel health.",
    "القناة العليا غير متاحة مؤقتاً. حاول لاحقاً أو تواصل مع المسؤول للتحقق من حالة القناة.",
    "상위 채널을 일시적으로 사용할 수 없습니다. 나중에 다시 시도하거나 관리자에게 채널 상태 확인을 요청하세요.",
  ],
  key_unavailable: [
    "当前账户或密钥不可用，请核对密钥状态与有效期。",
    "The account or key is unavailable. Check the key status and expiry.",
    "الحساب أو المفتاح غير متاح. تحقق من حالة المفتاح وصلاحيته.",
    "계정 또는 키를 사용할 수 없습니다. 키 상태와 유효기간을 확인하세요.",
  ],
  user_unavailable: [
    "当前账户不可用，请确认账户状态或联系管理员。",
    "The account is unavailable. Check its status or contact an administrator.",
    "الحساب غير متاح. تحقق من حالته أو تواصل مع المسؤول.",
    "계정을 사용할 수 없습니다. 상태를 확인하거나 관리자에게 문의하세요.",
  ],
  key_decryption_failed: [
    "暂时无法准备调用密钥，请联系管理员核对服务端密钥配置。",
    "The key could not be prepared. Contact an administrator to check server credential configuration.",
    "تعذر تجهيز المفتاح. تواصل مع المسؤول للتحقق من إعدادات بيانات الاعتماد في الخادم.",
    "키를 준비할 수 없습니다. 관리자에게 서버 인증 정보 설정 확인을 요청하세요.",
  ],
  login_required: [
    "当前没有有效登录会话，请重新登录。",
    "A valid signed-in session is required. Sign in again.",
    "يلزم وجود جلسة دخول صالحة. سجّل الدخول مجدداً.",
    "유효한 로그인 세션이 필요합니다. 다시 로그인하세요.",
  ],
  session_security_changed: [
    "账户安全状态已变化，当前会话已失效，请重新登录。",
    "The account security state changed and this session expired. Sign in again.",
    "تغيرت حالة أمان الحساب وانتهت الجلسة. سجّل الدخول مجدداً.",
    "계정 보안 상태가 변경되어 세션이 만료되었습니다. 다시 로그인하세요.",
  ],
  user_lookup_failed: [
    "暂时无法核验账户状态，请稍后重试或联系管理员。",
    "The account could not be checked temporarily. Retry later or contact an administrator.",
    "تعذر التحقق من الحساب مؤقتاً. حاول لاحقاً أو تواصل مع المسؤول.",
    "일시적으로 계정을 확인할 수 없습니다. 나중에 다시 시도하거나 관리자에게 문의하세요.",
  ],
  expected_account_invalid: [
    "请求中的预期账户标识无效，请刷新页面并确认当前登录账户。",
    "The expected account identifier is invalid. Refresh and confirm the signed-in account.",
    "معرّف الحساب المتوقع غير صالح. حدّث الصفحة وتحقق من الحساب المسجل.",
    "예상 계정 식별자가 올바르지 않습니다. 새로고침한 후 로그인 계정을 확인하세요.",
  ],
  session_account_mismatch: [
    "当前账户与此前确认的账户不同，请重新确认账户后操作。",
    "The current account differs from the confirmed account. Confirm the account before continuing.",
    "يختلف الحساب الحالي عن الحساب المؤكد. أكد الحساب قبل المتابعة.",
    "현재 계정이 확인한 계정과 다릅니다. 계속하기 전에 계정을 확인하세요.",
  ],
  staff_security_required: [
    "当前员工账户尚未完成所需安全设置，请先完成账户安全验证。",
    "The staff account must complete its required security setup before continuing.",
    "يجب أن يكمل حساب الموظف إعدادات الأمان المطلوبة قبل المتابعة.",
    "계속하기 전에 직원 계정의 필수 보안 설정을 완료하세요.",
  ],
  billing_recovery_unavailable: [
    "账务恢复存储暂不可用，本次未发送至模型。请稍后重试或联系管理员。",
    "Billing recovery storage is unavailable. No model request was sent. Retry later or contact an administrator.",
    "تخزين استرداد الفوترة غير متاح. لم يُرسل طلب للنموذج. حاول لاحقاً أو تواصل مع المسؤول.",
    "청구 복구 저장소를 사용할 수 없어 모델 요청을 보내지 않았습니다. 나중에 다시 시도하거나 관리자에게 문의하세요.",
  ],
  billing_execution_unavailable: [
    "无法保存账务执行记录，本次未发送至模型。请稍后重试或联系管理员。",
    "The billing execution receipt could not be saved. No model request was sent. Retry later or contact an administrator.",
    "تعذر حفظ سجل تنفيذ الفوترة. لم يُرسل طلب للنموذج. حاول لاحقاً أو تواصل مع المسؤول.",
    "청구 실행 기록을 저장할 수 없어 모델 요청을 보내지 않았습니다. 나중에 다시 시도하거나 관리자에게 문의하세요.",
  ],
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
  missing_api_key: [
    "请求未携带密钥。请在认证请求头中传入 API 密钥后再试。",
    "The request carried no API key. Send it in an authentication header and retry.",
    "لم يحمل الطلب مفتاحًا. أرسل مفتاح API في ترويسة المصادقة ثم أعد المحاولة.",
    "요청에 API 키가 없습니다. 인증 헤더에 키를 담아 다시 시도하세요.",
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
  if (code === "settlement_failed" && recovery !== "pending")
    return [
      "本次结算发生异常，尚未确认账务恢复。请联系管理员核对，不要将再次调用模型当作账务恢复。",
      "Settlement failed and billing recovery is unconfirmed. Contact an administrator for review; another model call does not recover this bill.",
      "فشلت التسوية ولم يُؤكد استرداد الفوترة. تواصل مع المسؤول للمراجعة؛ استدعاء النموذج مجدداً لا يسترد هذه الفاتورة.",
      "정산에 실패했으며 청구 복구 여부가 확인되지 않았습니다. 관리자에게 검토를 요청하세요. 모델 재호출로 이 청구가 복구되지는 않습니다.",
    ][index];
  return messages[code ?? ""]?.[index];
}

export function requestFailureDestination(
  code?: string | null,
):
  | "session"
  | "security"
  | "support"
  | "upstream"
  | "models"
  | "billing"
  | "keys" {
  if (
    [
      "upstream_credential_rejected",
      "upstream_quota_exhausted",
      "upstream_model_unavailable",
      "upstream_rate_limited",
      "upstream_request_rejected",
      "upstream_unavailable",
    ].includes(code ?? "")
  )
    return "upstream";
  if (
    [
      "login_required",
      "session_security_changed",
      "session_account_mismatch",
      "expected_account_invalid",
    ].includes(code ?? "")
  )
    return "session";
  if (code === "staff_security_required") return "security";
  if (
    [
      "key_decryption_failed",
      "user_lookup_failed",
      "token_lookup_failed",
      "user_unavailable",
      "billing_recovery_unavailable",
      "billing_execution_unavailable",
    ].includes(code ?? "")
  )
    return "support";
  if (code === "model_pricing_not_configured") return "models";
  if (code === "settlement_failed") return "billing";
  return "keys";
}
