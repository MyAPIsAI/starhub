package middleware

import (
	"net/http"
	"net/http/httptest"
	"starhub/common"
	"starhub/model"
	"starhub/relay/dto"
	"strings"
	"testing"
)

func TestModelUnlistingRejectsExplicitRequestsBeforeDispatch(t *testing.T) {
	setupAutoRoutingDB(t)
	if err := model.UpsertModelMeta(&model.ModelMeta{Model: "listing-fixture", Tags: "text"}); err != nil {
		t.Fatal(err)
	}
	for revision, listed := range []bool{false, true} {
		if _, err := model.SaveModelListing(t.Context(), "listing-fixture", listed, int64(revision)); err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"listing-fixture","messages":[{"role":"user","content":"test"}]}`))
		request.Header.Set("Content-Type", "application/json")
		request = request.WithContext(common.WithValues(request.Context(), common.CtxUsingGroup, "default", common.CtxTokenModelLimits, "listing-fixture"))
		response := httptest.NewRecorder()
		Distribute(dto.InboundOpenAI)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) })).ServeHTTP(response, request)
		want := 403
		if listed {
			want = 204
		}
		if response.Code != want {
			t.Fatalf("listing %t dispatched unexpectedly: %d %s", listed, response.Code, response.Body.String())
		}
	}
}
