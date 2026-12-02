package middleware

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"starhub/model"
	"testing"
	"time"
)

func TestRegionSessionPolicySetsActualCookieAndLifetime(t *testing.T) {
	setupAutoRoutingDB(t)
	profile := &model.RegionProfile{ID: "default", Name: "Default", Enabled: true}
	if err := model.SaveRegionProfile(profile, -1); err != nil {
		t.Fatal(err)
	}
	p := model.DefaultRegionRuntime("default")
	p.SessionTTLSeconds = 600
	p.CookieSameSite = "strict"
	p.CookieSecureOnly = true
	if _, err := model.SaveRegionRuntime(t.Context(), p, 0); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("POST", "https://example.com/api/user/login", nil)
	r.TLS = &tls.ConnectionState{}
	ttl, site, secure, err := RegionSessionPolicy(r)
	if err != nil || ttl != 600*time.Second || site != http.SameSiteStrictMode || !secure {
		t.Fatalf("cookie policy ignored: %v %v %v %v", ttl, site, secure, err)
	}
	sd := &sessionData{created: time.Now().Add(-601 * time.Second), lastActive: time.Now(), expires: time.Now().Add(time.Hour)}
	if activeSession(sd, time.Now()) {
		t.Fatal("existing session bypassed shorter configured lifetime")
	}
}
