package middleware

import (
	"errors"
	"net/http"
	"starhub/model"
	"time"
)

func RegionSessionPolicy(r *http.Request) (time.Duration, http.SameSite, bool, error) {
	p, err := model.ActiveRegionRuntime()
	if err != nil {
		return 0, 0, false, err
	}
	secure := SecureSessionCookie(r)
	if p.CookieSecureOnly && !secure {
		return 0, 0, false, errors.New("region requires HTTPS session cookies")
	}
	site := http.SameSiteLaxMode
	if p.CookieSameSite == "strict" {
		site = http.SameSiteStrictMode
	}
	return time.Duration(p.SessionTTLSeconds) * time.Second, site, secure, nil
}
