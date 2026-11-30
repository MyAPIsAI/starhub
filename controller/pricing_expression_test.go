package controller

import (
	"strings"
	"testing"
)

func TestPricingExpressionPreviewExplainsInvalidSyntaxAndVariables(t *testing.T) {
	for _, body := range []string{
		`{"expression":"tier(1)","mode":"text","variables":{}}`,
		`{"expression":"p + c","mode":"text","variables":{}}`,
		`{"expression":"1 / 0","mode":"text","variables":{}}`,
		`{"expression":"-1","mode":"text","variables":{}}`,
		`{"expression":"prompt_tokens","mode":"text","variables":{"p":1}}`,
		`{"expression":"prompt_tokens <= 1000 ? 0.01 : typo_tokens * 0.000002","mode":"text","variables":{"prompt_tokens":1000}}`,
		`{"expression":"true ? 0.01 : seconds","mode":"text","variables":{}}`,
		`{"expression":"true ? 0.01 : count","mode":"video","variables":{}}`,
	} {
		result := call(PreviewPricingExpression, testRequest{method: "POST", target: "/preview", body: body})
		if result.Code != 400 {
			t.Fatalf("invalid expression accepted: %s %d %s", body, result.Code, result.Body)
		}
	}
	result := call(PreviewPricingExpression, testRequest{method: "POST", target: "/preview", body: `{"expression":"prompt_tokens * 0.000002 + completion_tokens * 0.000008","mode":"text","variables":{"prompt_tokens":1000,"completion_tokens":500}}`})
	if result.Code != 200 || !strings.Contains(result.Body.String(), `"base_usd":"0.006"`) {
		t.Fatalf("sample failed: %d %s", result.Code, result.Body)
	}
}
