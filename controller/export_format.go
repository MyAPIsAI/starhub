package controller

import (
	"encoding/csv"
	"math/big"
	"strings"
	"unicode"
)

func exportUSD(amount *big.Int) string {
	abs := new(big.Int).Abs(amount)
	whole, fraction := new(big.Int), new(big.Int)
	whole.QuoRem(abs, big.NewInt(1_000_000_000), fraction)
	sign := ""
	if amount.Sign() < 0 {
		sign = "-"
	}
	decimal := fraction.String()
	return sign + whole.String() + "." + strings.Repeat("0", 9-len(decimal)) + decimal
}

func safeExportText(value string) string {
	trimmed := strings.TrimLeftFunc(value, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) })
	if (len(trimmed) > 0 && strings.ContainsRune("=+-@", rune(trimmed[0]))) || strings.HasPrefix(value, "\t") || strings.HasPrefix(value, "\r") || strings.HasPrefix(value, "\n") {
		return "'" + value
	}
	return value
}

var exportTitles = map[string][3]string{
	"Recorded Vendor": {"调用时厂商", "المزوّد وقت الطلب", "요청 시 공급자"}, "Call Type": {"调用类型", "نوع الاستدعاء", "호출 유형"}, "Request Mode": {"请求模式", "نمط الطلب", "요청 모드"},
	"Service Group": {"调用时服务分组", "مجموعة الخدمة وقت الطلب", "요청 시 서비스 그룹"}, "Billing Mode": {"计价模式", "نمط الفوترة", "과금 방식"}, "Effective Multiplier": {"合计倍率", "المعامل الإجمالي", "총 배율"}, "Billing Details": {"冻结计价依据", "أساس الفوترة المثبت", "고정 과금 근거"},
	"ID": {"编号", "المعرف", "번호"}, "Time (UTC)": {"时间（UTC）", "الوقت (UTC)", "시간 (UTC)"},
	"User ID": {"用户编号", "معرف المستخدم", "사용자 번호"}, "Token ID": {"密钥编号", "معرف المفتاح", "키 번호"}, "Token Name": {"密钥名称", "اسم المفتاح", "키 이름"},
	"Model": {"实际模型", "النموذج الفعلي", "실제 모델"}, "Requested Model": {"请求模型", "النموذج المطلوب", "요청 모델"},
	"Prompt Tokens": {"输入词元", "رموز الإدخال", "입력 토큰"}, "Completion Tokens": {"输出词元", "رموز الإخراج", "출력 토큰"}, "Quota": {"兼容配额单位", "وحدات الحصة القديمة", "기존 할당 단위"},
	"Amount (nano-USD)": {"费用（纳美元）", "الرسوم (نانو دولار)", "비용 (나노 달러)"}, "Amount (USD)": {"费用（美元）", "الرسوم (دولار)", "비용 (달러)"},
	"Unfunded (nano-USD)": {"未收金额（纳美元）", "المبلغ غير المحصل (نانو دولار)", "미수금 (나노 달러)"},
	"Status":              {"状态", "الحالة", "상태"}, "HTTP Status": {"HTTP状态码", "حالة HTTP", "HTTP 상태"}, "Request ID": {"网关请求编号", "معرف طلب البوابة", "게이트웨이 요청 번호"}, "Trace ID": {"调用记录编号", "معرف سجل الطلب", "호출 기록 번호"}, "Price Version": {"价格版本", "إصدار السعر", "가격 버전"},
	"Date": {"日期", "التاريخ", "날짜"}, "Requests": {"请求数", "عدد الطلبات", "요청 수"},
	"Ledger ID": {"账本流水编号", "معرف قيد الدفتر", "원장 번호"}, "Type": {"类型", "النوع", "유형"}, "Balance After (nano-USD)": {"余额（纳美元）", "الرصيد بعد القيد (نانو دولار)", "잔액 (나노 달러)"},
	"Description": {"说明", "الوصف", "설명"}, "Order ID": {"订单编号", "معرف الطلب", "주문 번호"}, "Funding Source": {"资金来源", "مصدر الأموال", "자금 출처"}, "API Quota Eligible": {"可用于API调用", "مؤهل لطلبات API", "API 사용 가능"},
	"Sequence": {"流水序号", "التسلسل", "순서"}, "Available Delta (nano-USD)": {"可用变动（纳美元）", "تغير المتاح (نانو دولار)", "사용 가능 변동 (나노 달러)"}, "Reserved Delta (nano-USD)": {"预扣变动（纳美元）", "تغير المحجوز (نانو دولار)", "예약 변동 (나노 달러)"}, "Spent Delta (nano-USD)": {"消费变动（纳美元）", "تغير الإنفاق (نانو دولار)", "소비 변동 (나노 달러)"},
	"Available After (nano-USD)": {"变动后可用（纳美元）", "المتاح بعد القيد (نانو دولار)", "변동 후 사용 가능 (나노 달러)"}, "Reserved After (nano-USD)": {"变动后预扣（纳美元）", "المحجوز بعد القيد (نانو دولار)", "변동 후 예약 (나노 달러)"}, "Spent After (nano-USD)": {"累计消费（纳美元）", "الإنفاق بعد القيد (نانو دولار)", "누적 소비 (나노 달러)"},
	"Operation ID": {"操作编号", "معرف العملية", "작업 번호"}, "Reservation ID": {"预扣编号", "معرف الحجز", "예약 번호"}, "Usage Log ID": {"调用日志编号", "معرف سجل الاستخدام", "사용 로그 번호"}, "Actor ID": {"操作人编号", "معرف المشغل", "작업자 번호"}, "Reason": {"原因", "السبب", "사유"},
}

func formatExportCSV(content []byte, language string) ([]byte, error) {
	rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(content), "\uFEFF"))).ReadAll()
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return content, nil
	}
	for i, title := range rows[0] {
		textColumn := title == "Model" || title == "Requested Model" || title == "Token Name" || title == "Service Group" || title == "Description" || title == "Reason" || title == "Operation ID" || title == "Reservation ID" || title == "Trace ID" || title == "Request ID" || title == "Order ID" || title == "Recorded Vendor" || title == "Call Type" || title == "Request Mode"
		if textColumn {
			for _, row := range rows[1:] {
				row[i] = safeExportText(row[i])
			}
		}
		if index := map[string]int{"zh": 0, "ar": 1, "ko": 2}; language != "en" {
			if column, ok := exportTitles[title]; ok {
				if at, exists := index[language]; exists {
					rows[0][i] = column[at]
				}
			}
		}
	}
	var out strings.Builder
	out.WriteString("\uFEFF")
	writer := csv.NewWriter(&out)
	err = writer.WriteAll(rows)
	return []byte(out.String()), err
}
