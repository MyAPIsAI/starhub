package service

import (
	"encoding/json"
	"testing"

	"starhub/relay/dto"
)

func TestVideoProbeProtocolsKeepTheirOwnRequestFormats(t *testing.T) {
	req := &dto.TaskRequest{Model: "fixture", Prompt: "fixture", Seconds: 4, N: 1, Size: "1280x720"}
	for _, tc := range []struct {
		name    string
		convert func(*dto.TaskRequest) ([]byte, error)
		seconds string
		hasN    bool
	}{
		{"openai", (openAIVideoProbeAdaptor{}).ConvertSubmitRequest, `"4"`, false},
		{"gateway", (gatewayVideoProbeAdaptor{}).ConvertSubmitRequest, `4`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body, err := tc.convert(req)
			if err != nil {
				t.Fatal(err)
			}
			var fields map[string]json.RawMessage
			_ = json.Unmarshal(body, &fields)
			if string(fields["seconds"]) != tc.seconds || (fields["n"] != nil) != tc.hasN {
				t.Fatalf("wrong protocol body: %s", body)
			}
		})
	}
}

func TestVideoProbeResponsesValidateStatusAndDuration(t *testing.T) {
	for _, tc := range []struct {
		body  string
		valid bool
	}{
		{`{"status":"completed","seconds":"4"}`, true},
		{`{"status":"completed","seconds":4}`, true},
		{`{"status":"queued","seconds":"4"}`, true},
		{`{"status":"completed"}`, true},
		{`{}`, false},
		{`{"status":"unknown"}`, false},
		{`{"status":"completed","seconds":"4.5"}`, false},
		{`{"status":"completed","seconds":-1}`, false},
		{`{"status":"completed","seconds":0}`, false},
		{`{"status":"completed","seconds":1000}`, false},
		{`{"status":"completed","seconds":"invalid"}`, false},
	} {
		t.Run(tc.body, func(t *testing.T) {
			result, err := (openAIVideoProbeAdaptor{}).ParseTaskResult(200, []byte(tc.body))
			if (err == nil) != tc.valid {
				t.Fatalf("unexpected parse outcome: %+v %v", result, err)
			}
		})
	}
	if _, err := (gatewayVideoProbeAdaptor{}).ParseTaskResult(200, []byte(`{"status":"completed"}`)); err == nil {
		t.Fatal("gateway accepted another protocol's status")
	}
}
