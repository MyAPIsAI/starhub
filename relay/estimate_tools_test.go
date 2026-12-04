package relay

import (
	"starhub/relay/dto"
	"strings"
	"testing"
)

func TestToolOnlyOutputFallbackAccounting(t *testing.T) {
	args := `{"data":"` + strings.Repeat("x", 4096) + `"}`
	response := &dto.ChatResponse{ToolCalls: []dto.ToolCall{{Name: "lookup", Arguments: args}}}
	u := EstimateIRUsage(&dto.ChatRequest{}, response.OutputText())
	if u.CompletionTokens < 1024 {
		t.Fatalf("tool output unbilled: %+v", u)
	}
	a := (&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{{Name: "lookup", Fragment: args[:20]}}}).OutputText()
	b := (&dto.ChatStreamEvent{ToolCalls: []dto.ToolCallDelta{{Fragment: args[20:]}}}).OutputText()
	if a+b != response.OutputText() {
		t.Fatal("stream fragments changed fallback output")
	}
}
