package controller

import (
	"net/http"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
)

type setup2FARequest struct {
	Password string `json:"password"`
}

type enable2FARequest struct {
	Code string `json:"code"`
}

type disable2FARequest struct {
	Code string `json:"code"`
}

type verify2FALoginRequest struct {
	Username string `json:"username"`
	Code     string `json:"code"`
}

// Setup2FA handles POST /api/user/2fa/setup.
// Verifies the current password, generates a TOTP secret, and returns the
// secret + QR code URI for the authenticator app.
func Setup2FA(w http.ResponseWriter, r *http.Request) {
	var req setup2FARequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	userID := requestUserID(r)
	user, err := model.GetUserByID(userID)
	if err != nil || !common.VerifyPassword(req.Password, user.Password) {
		common.ApiError(w, http.StatusForbidden, "password verification failed")
		return
	}
	key, err := common.GenerateTOTPSecret(user.Username)
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, "failed to generate TOTP secret")
		return
	}
	if err := model.CreateTwoFASetup(userID, key.Secret()); err != nil {
		common.ApiError(w, http.StatusInternalServerError, err.Error())
		return
	}
	common.ApiSuccess(w, map[string]any{
		"secret": key.Secret(),
		"qr_uri": key.URL(),
		"issuer": "StarHub",
	})
}

// Enable2FA handles POST /api/user/2fa/enable.
// Verifies the first TOTP code and activates 2FA. Returns backup codes.
func Enable2FA(w http.ResponseWriter, r *http.Request) {
	var req enable2FARequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	userID := requestUserID(r)
	codes, err := model.EnableTwoFA(userID, req.Code)
	if err != nil {
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	common.ApiSuccess(w, map[string]any{
		"enabled":      true,
		"backup_codes": codes,
	})
}

// Disable2FA handles POST /api/user/2fa/disable.
// Verifies a TOTP code or backup code and deactivates 2FA.
func Disable2FA(w http.ResponseWriter, r *http.Request) {
	var req disable2FARequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	userID := requestUserID(r)
	if err := model.DisableTwoFA(userID, req.Code); err != nil {
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	common.ApiSuccess(w, map[string]any{"disabled": true})
}

// Get2FAStatus handles GET /api/user/2fa/status.
func Get2FAStatus(w http.ResponseWriter, r *http.Request) {
	userID := requestUserID(r)
	user, err := model.GetUserByID(userID)
	if err != nil {
		common.ApiError(w, http.StatusServiceUnavailable, "security settings unavailable")
		return
	}
	twofa, err := model.GetTwoFA(userID)
	if err != nil && err != model.Err2FANotEnabled {
		common.ApiError(w, http.StatusServiceUnavailable, "security settings unavailable")
		return
	}
	common.ApiSuccess(w, map[string]any{"enabled": err == nil && twofa.IsEnabled, "can_skip": middleware.CanSkipStaffTwoFA(user)})
}

// Skip2FASetup defers enrollment for the current session only.
func Skip2FASetup(w http.ResponseWriter, r *http.Request) {
	user, err := model.GetUserByID(requestUserID(r))
	if err != nil || !middleware.CanSkipStaffTwoFA(user) {
		common.ApiError(w, http.StatusForbidden, "two-factor setup cannot be skipped for this account or environment")
		return
	}
	if !middleware.Sessions.SkipStaffTwoFA(middleware.SessionToken(r), user) {
		common.ApiError(w, http.StatusConflict, "session security state changed; reload before trying again")
		return
	}
	GetSelf(w, r)
}

// RegenerateBackupCodes handles POST /api/user/2fa/backup-codes.
func RegenerateBackupCodes(w http.ResponseWriter, r *http.Request) {
	var req enable2FARequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	userID := requestUserID(r)
	codes, err := model.RegenerateBackupCodes(userID, req.Code)
	if err != nil {
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	common.ApiSuccess(w, map[string]any{"backup_codes": codes})
}

// Verify2FALogin handles POST /api/user/login/2fa.
// Completes login after the password step by verifying the TOTP code.
func Verify2FALogin(w http.ResponseWriter, r *http.Request) {
	var req verify2FALoginRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	proof, ok := consumeLoginChallenge(w, r)
	if !ok {
		common.ApiError(w, http.StatusUnauthorized, "password verification required; restart sign-in")
		return
	}
	user, err := model.GetUserByID(proof.UserID)
	if err != nil || user.Username != req.Username || user.Password != proof.Password ||
		user.Role != proof.Role || user.Status != common.StatusEnabled || user.DeactivationVersion != proof.DeactivationVersion {
		common.ApiError(w, http.StatusUnauthorized, "authentication failed")
		return
	}
	factor, err := model.GetTwoFA(user.ID)
	if err != nil || !factor.IsEnabled || factor.Secret != proof.Secret {
		common.ApiError(w, http.StatusUnauthorized, "authentication changed; restart sign-in")
		return
	}
	if err := model.VerifyTwoFA(user.ID, req.Code); err != nil {
		common.ApiError(w, http.StatusUnauthorized, err.Error())
		return
	}
	middleware.RecordLoginSuccess(user.Username)
	sessionTTL, cookieSite, cookieSecure, policyErr := middleware.RegionSessionPolicy(r)
	if policyErr != nil {
		common.ApiError(w, 503, "region session policy unavailable or HTTPS required")
		return
	}
	token := middleware.Sessions.CreateConfirmed(user, sessionTTL, clientIP(r), r.UserAgent(), factor.Secret)
	if token == "" {
		common.ApiError(w, http.StatusConflict, "account changed during login; retry sign-in")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "session",
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   cookieSecure,
		SameSite: cookieSite,
		MaxAge:   int(sessionTTL.Seconds()),
	})
	common.ApiSuccess(w, map[string]any{
		"session": token,
		"user":    sessionUser(user, token),
	})
}
