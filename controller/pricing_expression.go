package controller

import (
	"math"
	"net/http"
	"starhub/common"
	"starhub/pkg/billingexpr"
	"strconv"
)

func PreviewPricingExpression(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	var input struct {
		Expression string             `json:"expression"`
		Mode       string             `json:"mode"`
		Variables  map[string]float64 `json:"variables"`
	}
	if !decodeJSONBody(w, r, &input) {
		return
	}
	allowed := map[string]bool{"prompt_tokens": true, "completion_tokens": true, "total_tokens": true}
	switch input.Mode {
	case "text", "":
	case "image":
		for _, key := range []string{"count", "size", "quality"} {
			allowed[key] = true
		}
	case "video":
		for _, key := range []string{"seconds", "n", "task_status"} {
			allowed[key] = true
		}
	default:
		common.ApiError(w, 400, "unsupported pricing sample mode")
		return
	}
	for key, value := range input.Variables {
		if !allowed[key] || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 1<<53-1 {
			common.ApiError(w, 400, "unsupported sample variable or value: "+key)
			return
		}
	}
	variables := map[string]float64{}
	for key := range allowed {
		variables[key] = 0
	}
	for key, value := range input.Variables {
		variables[key] = value
	}
	variables["total_tokens"] = variables["prompt_tokens"] + variables["completion_tokens"]
	names := make([]string, 0, len(allowed))
	for name := range allowed {
		names = append(names, name)
	}
	if err := billingexpr.ValidateVariables(input.Expression, names...); err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	value, err := billingexpr.Eval(input.Expression, variables)
	if err != nil {
		common.ApiError(w, 400, err.Error())
		return
	}
	if value < 0 || math.IsNaN(value) || math.IsInf(value, 0) {
		common.ApiError(w, 400, "expression must produce a finite nonnegative USD amount")
		return
	}
	common.ApiSuccess(w, map[string]any{"valid": true, "expression": input.Expression, "base_usd": strconv.FormatFloat(value, 'g', -1, 64), "variables": variables})
}
