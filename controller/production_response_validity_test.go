package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
	"starhub/metric"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
)

func TestInvalidNonstreamResponseNeverSucceedsOrRetries(t *testing.T) {
	newTestDB(t)
	metric.Reset()
	t.Cleanup(metric.Reset)
	now := time.Now().Truncate(time.Minute)
	metric.StartProduction(now.Add(-time.Minute))
	user := newUser(t, "invalid-response", common.RoleUser, 10000000)
	token := mustToken(t, user.ID, 1000000)
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{}`)
	}))
	defer upstream.Close()
	for i := 0; i < 2; i++ {
		ch := &model.Channel{Name: fmt.Sprint("invalid-", i), Models: "gpt-4o", Group: "default", Status: 1, Type: 1, BaseURL: upstream.URL, Key: "fixture"}
		if err := model.InsertChannel(ch); err != nil {
			t.Fatal(err)
		}
	}
	r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}],"max_tokens":10}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+token.PlaintextKey())
	w := httptest.NewRecorder()
	middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat)))).ServeHTTP(w, r)
	if w.Code < 400 || calls.Load() != 1 {
		t.Fatalf("invalid response succeeded or retried: status=%d calls=%d", w.Code, calls.Load())
	}
	batch := metric.ClosedProductionMinutes(now.Add(time.Minute))
	b := batch[len(batch)-1]
	if len(b.Entries) != 1 || b.Entries[0].Counts != (metric.ProductionCounts{N: 1, F: 1}) || b.Entries[0].Health.HTTP5xx != 0 || len(b.Attempts) != 1 || b.Attempts[0].Status != 200 {
		t.Fatalf("invalid protocol result misclassified: %+v", b)
	}
	after, err := model.GetUserByID(user.ID)
	if err != nil || after.Quota != user.Quota || after.UsedQuota != 0 {
		t.Fatalf("invalid response charged user: %+v %v", after, err)
	}
}
