package claude

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestToolArgumentContinuation(t *testing.T) {
	body := `data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"lookup","input":{}}}

data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"q\":\"cat\"}"}}

data: {"type":"content_block_stop","index":1}

data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"ignored"}}

data: {"type":"message_stop"}

`
	r, _ := New().StreamChatEvents(&http.Response{Body: io.NopCloser(strings.NewReader(body))})
	defer r.Close()
	var args string
	for {
		ev, err := r.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		for _, call := range ev.ToolCalls {
			if call.Index != 0 {
				t.Fatalf("unstable ordinal: %+v", call)
			}
			args += call.Fragment
		}
	}
	if args != `{"q":"cat"}` {
		t.Fatalf("arguments lost or closed block reused: %q", args)
	}
}
