package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"starhub/common"
	"starhub/internal/channelguard"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/channel"
	"starhub/relay/dto"
)

func channelTrafficRequest(t *testing.T, key string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest("POST", "/v1/chat/completions", strings.NewReader(`{"model":"gpt-4o","messages":[{"role":"user","content":"hello"}],"max_tokens":20}`))
	r.Header.Set("Authorization", "Bearer "+key)
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	middleware.RequestLog(middleware.TokenAuth(middleware.Distribute(dto.InboundOpenAI)(http.HandlerFunc(RelayChat)))).ServeHTTP(w, r)
	return w
}

func TestChannelTrafficGateRoutesAroundSaturatedAndCoolingChannels(t *testing.T) {
	for _, mode := range []string{"capacity", "slow"} {
		t.Run(mode, func(t *testing.T) {
			newTestDB(t)
			var first, second atomic.Int64
			primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				first.Add(1)
				if mode == "slow" {
					time.Sleep(100 * time.Millisecond)
				}
				io.WriteString(w, channelPolicyTestWire(false, false, "output"))
			}))
			defer primary.Close()
			secondary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				second.Add(1)
				io.WriteString(w, channelPolicyTestWire(false, false, "output"))
			}))
			defer secondary.Close()
			ch := responsesTestChannel(t, primary.URL, channel.ChannelTypeOpenAI)
			ch.Priority = 10
			if mode == "capacity" {
				ch.TrafficPolicy.MaxConcurrency = 1
			} else {
				ch.TrafficPolicy = common.ChannelTrafficPolicy{SlowResponseThresholdMS: 20, SlowResponseConsecutive: 2, CooldownSeconds: 30}
			}
			if err := model.UpdateChannel(ch); err != nil {
				t.Fatal(err)
			}
			responsesTestChannel(t, secondary.URL, channel.ChannelTypeOpenAI)
			u := newUser(t, "channel-traffic", common.RoleUser, 10000000)
			token := mustToken(t, u.ID, 1000000)
			if mode == "capacity" {
				lease, err := channelguard.Default.Acquire(ch.ID, model.UpstreamEndpointGeneration(ch), ch.TrafficPolicy)
				if err != nil {
					t.Fatal(err)
				}
				defer lease.Release()
			} else {
				for range 2 {
					if w := channelTrafficRequest(t, token.PlaintextKey()); w.Code != 200 {
						t.Fatal(w.Code, w.Body)
					}
				}
			}
			w := channelTrafficRequest(t, token.PlaintextKey())
			wantFirst := int64(0)
			if mode == "slow" {
				wantFirst = 2
			}
			if w.Code != 200 || first.Load() != wantFirst || second.Load() != 1 {
				t.Fatalf("configured gate bypassed: code=%d calls=%d/%d body=%s", w.Code, first.Load(), second.Load(), w.Body)
			}
			var account model.MoneyAccount
			if err := model.DB.First(&account, "user_id = ?", u.ID).Error; err != nil || account.ReservedNano != "0" {
				t.Fatal("routing leaked a reservation", account, err)
			}
		})
	}
}

func TestChannelFirstByteTimeoutRefundsUnsettledReservation(t *testing.T) {
	newTestDB(t)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(200)
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer up.Close()
	ch := responsesTestChannel(t, up.URL, channel.ChannelTypeOpenAI)
	ch.TrafficPolicy = common.ChannelTrafficPolicy{MaxConcurrency: 1, FirstByteTimeoutMS: 80}
	if err := model.UpdateChannel(ch); err != nil {
		t.Fatal(err)
	}
	u := newUser(t, "channel-deadline", common.RoleUser, 10000000)
	token := mustToken(t, u.ID, 1000000)
	w := channelTrafficRequest(t, token.PlaintextKey())
	if w.Code == 200 {
		t.Fatal("first-byte deadline ignored", w.Body)
	}
	var account model.MoneyAccount
	if err := model.DB.First(&account, "user_id = ?", u.ID).Error; err != nil || account.ReservedNano != "0" || account.SpentNano != "0" {
		t.Fatal("deadline changed unconfirmed billing", fmt.Sprint(account), err)
	}
	if !channelguard.Default.Available(ch.ID, model.UpstreamEndpointGeneration(ch), ch.TrafficPolicy) {
		t.Fatal("timed out attempt retained its concurrency lease")
	}
}
