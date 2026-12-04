package model

import (
	"encoding/json"
	"starhub/relay/channel"
	"testing"
)

func TestVertexStructuredCredentials(t *testing.T) {
	for _, raw := range []string{"{\n  \"project_id\":\"p\",\n  \"private_key\":\"key\\nline\"\n}", `[{"project_id":"a"},{"project_id":"b"}]`} {
		c := &Channel{Type: channel.ChannelTypeVertex, Key: raw}
		for _, key := range c.Keys() {
			if !json.Valid([]byte(key)) {
				t.Fatalf("credential split: %q", key)
			}
		}
		want := 1
		if raw[0] == '[' {
			want = 2
		}
		if len(c.Keys()) != want {
			t.Fatalf("key count: %+v", c.Keys())
		}
	}
	c := &Channel{Type: channel.ChannelTypeOpenAI, Key: "a\nb"}
	if len(c.Keys()) != 2 {
		t.Fatal("ordinary key pool changed")
	}
}
