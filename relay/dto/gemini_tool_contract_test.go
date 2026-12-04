package dto

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestGeminiToolChoiceAndSchemas(t *testing.T) {
	for _, choice := range []struct{ raw, mode string }{{`"none"`, "NONE"}, {`"required"`, "ANY"}, {`"auto"`, "AUTO"}, {`{"type":"function","function":{"name":"foo"}}`, "ANY"}} {
		body, err := BuildGeminiChatRequest(&ChatRequest{Tools: []Tool{{Name: "foo", Parameters: json.RawMessage(`{"type":"object"}`)}}, ToolChoice: json.RawMessage(choice.raw)})
		if err != nil || !strings.Contains(string(body), `"mode":"`+choice.mode+`"`) {
			t.Fatalf("choice lost: %s %v", body, err)
		}
	}
	ir, err := ParseGeminiChatRequest([]byte(`{"contents":[{"parts":[{"text":"x"}]}],"tools":[{"functionDeclarations":[{"name":"foo","parametersJsonSchema":{"type":"object","required":["x"]}},{"name":"bar","parameters":{"type":"OBJECT","properties":{"x":{"type":"STRING"}}}},{"name":"baz"}]}],"toolConfig":{"functionCallingConfig":{"mode":"ANY","allowedFunctionNames":["foo","bar"]}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(ir.Tools) != 2 || string(ir.ToolChoice) != `"required"` || !strings.Contains(string(ir.Tools[0].Parameters), `"required":["x"]`) || !strings.Contains(string(ir.Tools[1].Parameters), `"type":"string"`) {
		t.Fatalf("tool restrictions lost: %+v", ir)
	}
}
