package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"starhub/common"
	"starhub/model"
	"strings"
	"sync/atomic"
	"testing"
)

func TestNativeResponseLifecycleActualRouterRetainsOriginalAccount(t *testing.T) {
	env := setupRelayApp(t)
	before, err := model.GetUserByID(env.rootID)
	if err != nil {
		t.Fatal(err)
	}
	tokenBefore, err := model.GetTokenByID(env.tokenID)
	if err != nil {
		t.Fatal(err)
	}
	var selected string
	var create, cancel, get, deleted atomic.Int64
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == "POST" && r.URL.Path == "/v1/responses" {
			selected = r.Header.Get("Authorization")
			create.Add(1)
			fmt.Fprint(w, `{"id":"resp_lifecycle","model":"gpt-4o","status":"queued","store":true}`)
			return
		}
		if r.Header.Get("Authorization") != selected {
			t.Error("lifecycle rotated the original provider account")
		}
		if r.Method == "DELETE" {
			deleted.Add(1)
			fmt.Fprint(w, `{"id":"resp_lifecycle","deleted":true}`)
			return
		}
		if r.Method == "POST" {
			cancel.Add(1)
		} else {
			get.Add(1)
		}
		fmt.Fprint(w, `{"id":"resp_lifecycle","model":"gpt-4o","status":"cancelled","usage":{"input_tokens":10,"output_tokens":5},"output":[]}`)
	}))
	defer up.Close()
	createChannelID(t, env, map[string]any{"name": "lifecycle", "key": "first-account\nsecond-account", "key_mode": "round_robin", "base_url": up.URL, "models": "gpt-4o"})
	call := func(method, path, body string) int {
		t.Helper()
		req, _ := http.NewRequest(method, env.base+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+env.apiKey)
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode >= 500 {
			t.Fatalf("lifecycle: %d %s", res.StatusCode, raw)
		}
		return res.StatusCode
	}
	if got := call("POST", "/v1/responses", `{"model":"gpt-4o","input":"hello","background":true,"store":true}`); got != 200 {
		t.Fatal(got)
	}
	if got := call("POST", "/v1/responses/resp_lifecycle/cancel", ""); got != 200 {
		t.Fatal(got)
	}
	if got := call("GET", "/v1/responses/resp_lifecycle", ""); got != 200 {
		t.Fatal(got)
	}
	if got := call("DELETE", "/v1/responses/resp_lifecycle", ""); got != 200 {
		t.Fatal(got)
	}
	if got := call("GET", "/v1/responses/resp_lifecycle", ""); got != 404 {
		t.Fatal("deleted ID was revived")
	}
	if create.Load() != 1 || cancel.Load() != 1 || get.Load() != 1 || deleted.Load() != 1 {
		t.Fatalf("lifecycle calls repeated: create=%d cancel=%d get=%d delete=%d", create.Load(), cancel.Load(), get.Load(), deleted.Load())
	}
	bill := assertSingleAsyncSettlement(t, env.rootID, "gpt-4o")
	expected := computeNanoQuota("gpt-4o", "default", 10, 5)
	if bill.Status != 3 || bill.PromptTokens != 10 || bill.CompletionTokens != 5 || common.QuotaMoney(bill.Quota, bill.QuotaRemainderNano).Int64() != expected {
		t.Fatalf("cancelled response bill changed: %+v, want %d nano-USD", bill, expected)
	}
	after, err := model.GetUserByID(env.rootID)
	if err != nil || common.QuotaMoney(after.Quota, after.QuotaRemainderNano).Int64() != common.QuotaMoney(before.Quota, before.QuotaRemainderNano).Int64()-expected || common.QuotaMoney(after.UsedQuota, after.UsedQuotaRemainderNano).Int64() != common.QuotaMoney(before.UsedQuota, before.UsedQuotaRemainderNano).Int64()+expected {
		t.Fatalf("response account settlement duplicated: %+v err=%v", after, err)
	}
	token, err := model.GetTokenByID(env.tokenID)
	if err != nil || common.QuotaMoney(token.RemainQuota, token.RemainQuotaRemainderNano).Int64() != common.QuotaMoney(tokenBefore.RemainQuota, tokenBefore.RemainQuotaRemainderNano).Int64()-expected || common.QuotaMoney(token.UsedQuota, token.UsedQuotaRemainderNano).Int64() != common.QuotaMoney(tokenBefore.UsedQuota, tokenBefore.UsedQuotaRemainderNano).Int64()+expected {
		t.Fatalf("response token settlement duplicated: %+v err=%v", token, err)
	}
}
