package controller

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
)

// plazaFilters is the parsed query-string view of a plaza browse request.
// Parsing is split out from the handler so the matching rules are testable
// without an HTTP round trip.
type plazaFilters struct {
	ids              map[string]bool
	callTypes        map[string]bool
	inputModalities  []string
	outputModalities []string
	err              error
	query            string
	vendors          map[string]bool
	tags             []string
	contextMin       int64
	priceMax         float64
	modes            map[string]bool
	availableOnly    bool
	chatOnly         bool
	discountedOnly   bool
}

func parsePlazaFilters(r *http.Request) plazaFilters {
	q := r.URL.Query()
	f := plazaFilters{
		callTypes:        splitSet(q.Get("call_types")),
		inputModalities:  splitCSV(q.Get("input_modalities")),
		outputModalities: splitCSV(q.Get("output_modalities")),
		query:            strings.ToLower(strings.TrimSpace(q.Get("q"))),
		vendors:          splitSet(q.Get("vendors")),
		tags:             splitCSV(q.Get("tags")),
		contextMin:       atoi64(q.Get("context_min")),
		priceMax:         atof(q.Get("price_max")),
		modes:            splitSet(q.Get("modes")),
		availableOnly:    q.Get("available_only") == "1",
		chatOnly:         q.Get("chat_completions_only") == "1",
		discountedOnly:   q.Get("discounted_only") == "1",
	}
	if q.Has("ids") {
		var ids []string
		raw := q.Get("ids")
		if len(raw) > 16384 || json.Unmarshal([]byte(raw), &ids) != nil || ids == nil || len(ids) > 50 {
			f.err = fmt.Errorf("ids must be an array of at most 50 model identifiers")
			return f
		}
		f.ids = map[string]bool{}
		for _, id := range ids {
			if id == "" || len(id) > 128 {
				f.err = fmt.Errorf("invalid model identifier")
				return f
			}
			f.ids[id] = true
		}
	}
	for vendor := range f.vendors {
		canonical := plazaVendorID(vendor)
		if canonical != vendor {
			delete(f.vendors, vendor)
			f.vendors[canonical] = true
		}
	}
	return f
}

func plazaVendorID(vendor string) string {
	switch strings.ToLower(strings.TrimSpace(vendor)) {
	case "bytedance", "byte dance", "字节跳动", "豆包", "doubao":
		return "bytedance"
	default:
		return vendor
	}
}

func (f *plazaFilters) matches(row *plazaRow) bool {
	if f.err != nil || f.ids != nil && !f.ids[row.ID] {
		return false
	}
	modelType := row.ModelType
	if modelType == "" {
		modelType = "unknown"
	}
	if len(f.callTypes) > 0 && !f.callTypes[modelType] {
		return false
	}
	for _, axis := range []struct{ wanted, actual []string }{{f.inputModalities, row.InputModalities}, {f.outputModalities, row.OutputModalities}} {
		for _, want := range axis.wanted {
			if want == "unknown" {
				if len(axis.actual) != 0 {
					return false
				}
			} else if !containsString(axis.actual, want) {
				return false
			}
		}
	}
	if f.query != "" {
		hay := strings.ToLower(row.Name + " " + row.ID + " " + row.Vendor + " " + row.VendorDisplay + " " + row.Description + " " + strings.Join(row.Tags, " ") + " " + row.ModelType + " " + plazaCapabilitySearchText(row))
		for _, vendor := range row.ChannelVendors {
			hay += " " + strings.ToLower(vendor.ID+" "+vendor.Name)
		}
		if row.Vendor == "bytedance" {
			hay += " doubao 豆包 byte dance"
		}
		matches := strings.Contains(hay, f.query)
		for _, description := range row.Descriptions {
			matches = matches || strings.Contains(strings.ToLower(description), f.query)
		}
		if !matches {
			return false
		}
	}
	if len(f.vendors) > 0 && !f.vendors[row.Vendor] {
		matched := false
		for _, vendor := range row.ChannelVendors {
			matched = matched || f.vendors[vendor.ID]
		}
		if !matched {
			return false
		}
	}
	// Tags use AND semantics: selecting "vision" and "function_call" means
	// the model must support both. OR would make the result set grow as the
	// user narrows, which reads as a bug.
	for _, want := range f.tags {
		if !containsString(row.Tags, want) {
			return false
		}
	}
	if f.contextMin > 0 && row.ContextLength < f.contextMin {
		return false
	}
	if len(f.modes) > 0 && !f.modes[row.Pricing.Mode] {
		return false
	}
	if f.availableOnly && !row.IsAvailable {
		return false
	}
	if f.chatOnly && !row.SupportsChatCompletions {
		return false
	}
	if f.discountedOnly && discountRatio(row) <= 0 {
		return false
	}
	if f.priceMax > 0 {
		unit := comparableUnit(row)
		if math.IsInf(unit, 1) || unit > f.priceMax {
			return false
		}
	}
	return true
}

func plazaCapabilitySearchText(row *plazaRow) string {
	labels := map[string]string{
		"text":          "文本 对话 chat نص محادثة 텍스트 대화",
		"image":         "图片 图像 صورة 이미지",
		"video":         "视频 فيديو 비디오",
		"audio":         "音频 صوت 오디오",
		"embedding":     "向量 嵌入 تضمين 임베딩",
		"rerank":        "重排 إعادة الترتيب 재순위",
		"code":          "编程 代码 برمجة 코드",
		"reasoning":     "推理 استدلال 추론",
		"vision":        "视觉 رؤية 비전",
		"function_call": "工具调用 tool calls استدعاء الأدوات 도구",
	}
	values := []string{row.ModelType}
	values = append(values, row.Tags...)
	values = append(values, row.InputModalities...)
	values = append(values, row.OutputModalities...)
	var result []string
	for _, value := range values {
		if label := labels[value]; label != "" {
			result = append(result, label)
		}
	}
	return strings.Join(result, " ")
}

// parsePagination clamps both ends. A caller asking for a million rows gets a
// bounded response instead of exhausting memory building it.
func parsePagination(r *http.Request) (page, pageSize int) {
	q := r.URL.Query()
	page = int(atoi64(q.Get("page")))
	if page < 1 {
		page = 1
	}
	pageSize = int(atoi64(q.Get("page_size")))
	if pageSize < 1 {
		pageSize = 24
	}
	if pageSize > 200 {
		pageSize = 200
	}
	return page, pageSize
}

/* --- query parsing helpers --------------------------------------------- */

func splitCSV(s string) []string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func splitSet(s string) map[string]bool {
	items := splitCSV(s)
	if len(items) == 0 {
		return nil
	}
	set := make(map[string]bool, len(items))
	for _, i := range items {
		set[i] = true
	}
	return set
}

func atoi64(s string) int64 {
	v, err := strconv.ParseInt(strings.TrimSpace(s), 10, 64)
	if err != nil {
		return 0
	}
	return v
}

func atof(s string) float64 {
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}

func isInf(v float64) bool { return math.IsInf(v, 0) || math.IsNaN(v) }
