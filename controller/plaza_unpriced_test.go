package controller

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
	"starhub/setting"
)

func TestPlazaUnpricedVideoIdentityAndTaskAdmission(t *testing.T) {
	newTestDB(t)
	setting.ResetAllToDefaults()
	t.Cleanup(setting.ResetAllToDefaults)
	ch := &model.Channel{Name: "unpriced", Type: 1, BaseURL: "https://unpriced.test", Key: "fixture", Models: "doubao-seedance-2.0,doubao-seedance-2.5,deepseek-v4.1-flash-1017,custom-video", Group: "default", Status: 1, ModelCapabilities: map[string]string{"custom-video": "VideoGeneration"}}
	if err := model.InsertChannel(ch); err != nil {
		t.Fatal(err)
	}
	rows, err := buildPlazaRows(t.Context(), "default", "default", 0)
	if err != nil || len(rows) != 4 {
		t.Fatalf("catalog rows: %v %v", rows, err)
	}
	filter := parsePlazaFilters(httptest.NewRequest(http.MethodGet, "/?call_types=video", nil))
	for _, row := range rows {
		video := row.ID != "deepseek-v4.1-flash-1017"
		if video && (!containsString(row.Tags, "video") || row.ModelType != "video") {
			t.Fatalf("video model mislabeled: %+v", row)
		}
		if filter.matches(&row) != video || len(row.InputModalities) != 0 || len(row.OutputModalities) != 0 {
			t.Fatalf("unexpected video filtering or unverified modalities: %+v", row)
		}
		if row.Pricing.Mode != "unpriced" || row.Pricing.Explicit || row.Pricing.InputPerM != nil || row.Pricing.OutputPerM != nil || row.IsAvailable || row.UnavailableReason == nil || *row.UnavailableReason != "pricing_not_configured" {
			t.Fatalf("fallback price advertised: %+v", row)
		}
	}
	user := newUser(t, "unpriced-video", common.RoleUser, 1000000)
	token := mustToken(t, user.ID, 1000000)
	previous := upstreamHTTPClient
	t.Cleanup(func() { upstreamHTTPClient = previous })
	upstreamHTTPClient = &http.Client{Transport: geminiTestTransport(func(r *http.Request) (*http.Response, error) {
		t.Error("unpriced video reached the provider")
		return &http.Response{StatusCode: 500, Body: io.NopCloser(strings.NewReader(""))}, nil
	})}
	r := responsesTestRequest(token.PlaintextKey(), `{"model":"doubao-seedance-2.0","prompt":"hello","seconds":4}`)
	r.URL.Path = "/v1/video/generations"
	w := httptest.NewRecorder()
	middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayTaskSubmitVideo))).ServeHTTP(w, r)
	if w.Code != 503 || !strings.Contains(w.Body.String(), "model_pricing_not_configured") {
		t.Fatalf("unpriced video not rejected: %d %s", w.Code, w.Body)
	}
	fresh, _ := model.GetUserByID(user.ID)
	if fresh.Quota != user.Quota || fresh.UsedQuota != 0 {
		t.Fatal("unpriced request changed the balance")
	}
}
