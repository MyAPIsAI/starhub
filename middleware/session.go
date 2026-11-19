package middleware

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"starhub/common"
	"starhub/model"
)

type sessionData struct {
	twoFASkipped    bool
	passwordProof   string
	securityVersion int64
	factorSecret    string
	factorPassword  string
	factorRole      int
	userID          int64
	expires         time.Time
	created         time.Time
	lastActive      time.Time
	ip              string
	deviceName      string
	keyUnlocks      map[int64]keyUnlock
	playgroundKeys  map[int64]keyUnlock

	// These fields keep the legacy staff-session endpoints compatible while all
	// new logins use the unified session cookie.
	confirmedCustomer bool
	customerVersion   int64
	staff             bool
	verified          bool
	enrollmentSecret  string
}

type keyUnlock struct {
	password string
	key      string
	expires  time.Time
}

const TokenUnlockWindow = 5 * time.Minute

// Session idle and max-lifetime constants. A session expires if it has been
// idle for 7 days, or if it has been alive for 30 days regardless of activity.
const (
	SessionIdleExpiry  = 7 * 24 * time.Hour
	SessionMaxLifetime = 30 * 24 * time.Hour
)

func activeSession(sd *sessionData, now time.Time) bool {
	if sd == nil || !now.Before(sd.expires) {
		return false
	}
	lastActive := sd.lastActive
	if lastActive.IsZero() {
		lastActive = sd.created
	}
	return now.Sub(sd.created) <= SessionMaxLifetime && now.Sub(lastActive) <= SessionIdleExpiry
}

// SessionInfo is the public representation of a session (no token).
type SessionInfo struct {
	CreatedAt  int64  `json:"created_at"`
	ExpiresAt  int64  `json:"expires_at"`
	IsCurrent  bool   `json:"is_current"`
	LastActive int64  `json:"last_active"`
	IP         string `json:"ip"`
	DeviceName string `json:"device_name"`
}

type SessionStore struct {
	mu   sync.RWMutex
	data map[string]*sessionData
}

var Sessions = &SessionStore{data: map[string]*sessionData{}}

// UnlockPlaygroundToken grants authorization to use a playground token. It
// never authorizes credential reads.
func (s *SessionStore) UnlockPlaygroundToken(session string, user *model.User, tokenID int64, fingerprint string, now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	sd := s.data[session]
	if user == nil || !activeSession(sd, now) || sd.userID != user.ID || sd.securityVersion != user.DeactivationVersion {
		return false
	}
	if sd.playgroundKeys == nil {
		sd.playgroundKeys = map[int64]keyUnlock{}
	}
	sd.playgroundKeys[tokenID] = keyUnlock{password: user.Password, key: fingerprint}
	return true
}

func (s *SessionStore) PlaygroundTokenUnlocked(session string, user *model.User, tokenID int64, fingerprint string, now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	sd := s.data[session]
	if user == nil || !activeSession(sd, now) || sd.userID != user.ID || sd.securityVersion != user.DeactivationVersion {
		return false
	}
	grant, ok := sd.playgroundKeys[tokenID]
	if !ok || grant.password != user.Password || grant.key != fingerprint {
		delete(sd.playgroundKeys, tokenID)
		return false
	}
	return true
}

func (s *SessionStore) UnlockToken(session string, userID, tokenID int64, password, key string, now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	sd := s.data[session]
	if !activeSession(sd, now) || sd.userID != userID {
		return false
	}
	if sd.keyUnlocks == nil {
		sd.keyUnlocks = map[int64]keyUnlock{}
	}
	sd.keyUnlocks[tokenID] = keyUnlock{password: password, key: key, expires: now.Add(TokenUnlockWindow)}
	return true
}

func (s *SessionStore) TokenUnlockExpiry(session string, userID, tokenID int64, password, key string, now time.Time) (time.Time, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sd := s.data[session]
	if !activeSession(sd, now) || sd.userID != userID {
		return time.Time{}, false
	}
	grant, ok := sd.keyUnlocks[tokenID]
	if !ok || !now.Before(grant.expires) || grant.password != password || grant.key != key {
		delete(sd.keyUnlocks, tokenID)
		return time.Time{}, false
	}
	return grant.expires, true
}

// CreateConfirmed performs the final account check and creates the unified
// session. The optional values are client IP, device name, and verified TOTP
// secret respectively.
func (s *SessionStore) CreateConfirmed(user *model.User, ttl time.Duration, metadata ...string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	fresh, err := model.GetUserByID(user.ID)
	if err != nil || fresh.Status != common.StatusEnabled || fresh.Password != user.Password || fresh.Role != user.Role || fresh.DeactivationVersion != user.DeactivationVersion {
		return ""
	}
	ip, deviceName, factorSecret := "", "", ""
	if len(metadata) > 0 {
		ip = metadata[0]
	}
	if len(metadata) > 1 {
		deviceName = metadata[1]
	}
	if len(metadata) > 2 {
		factorSecret = metadata[2]
		factor, factorErr := model.GetTwoFA(user.ID)
		if factorErr != nil || !factor.IsEnabled || factor.Secret != factorSecret {
			return ""
		}
	}
	now := time.Now()
	token := common.GenerateSessionKey()
	s.data[token] = &sessionData{
		confirmedCustomer: true,
		customerVersion:   fresh.DeactivationVersion,
		passwordProof:     fresh.Password,
		securityVersion:   fresh.DeactivationVersion,
		factorSecret:      factorSecret,
		factorPassword:    fresh.Password,
		factorRole:        fresh.Role,
		userID:            fresh.ID,
		expires:           now.Add(ttl),
		created:           now,
		lastActive:        now,
		ip:                ip,
		deviceName:        deviceName,
	}
	return token
}

// RefreshPasswordProof records a verified self-service password change for
// its initiating session. Factor evidence remains bound to the sign-in state.
func (s *SessionStore) RefreshPasswordProof(token string, previous *model.User, passwordHash string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	sd := s.data[token]
	if previous == nil || passwordHash == "" || !activeSession(sd, time.Now()) || sd.userID != previous.ID || sd.securityVersion != previous.DeactivationVersion || sd.factorRole != previous.Role {
		return false
	}
	fresh, err := model.GetUserByID(previous.ID)
	if err != nil || fresh.Status != common.StatusEnabled || fresh.Password != passwordHash || fresh.Role != previous.Role || fresh.DeactivationVersion != previous.DeactivationVersion {
		return false
	}
	sd.passwordProof = passwordHash
	sd.twoFASkipped = false
	return true
}

// StaffVerified requires current password and factor evidence. Enrollment
// alone does not authorize access to staff endpoints.
func (s *SessionStore) StaffVerified(token string, user *model.User) bool {
	if user == nil {
		return false
	}
	s.mu.RLock()
	sd := s.data[token]
	valid := activeSession(sd, time.Now()) && sd.userID == user.ID && sd.securityVersion == user.DeactivationVersion && sd.factorSecret != "" && sd.factorPassword == user.Password && sd.factorRole == user.Role
	secret := ""
	if valid {
		secret = sd.factorSecret
	}
	s.mu.RUnlock()
	if !valid {
		return false
	}
	factor, err := model.GetTwoFA(user.ID)
	return err == nil && factor.IsEnabled && factor.Secret == secret
}

func (s *SessionStore) CurrentGeneration(token string, user *model.User) bool {
	if user == nil {
		return false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	sd := s.data[token]
	return activeSession(sd, time.Now()) && sd.userID == user.ID && sd.securityVersion == user.DeactivationVersion
}

func (s *SessionStore) Create(userID int64, ttl time.Duration) string {
	return s.CreateWithDevice(userID, ttl, "", "")
}

func (s *SessionStore) CreateWithDevice(userID int64, ttl time.Duration, ip, deviceName string) string {
	token := common.GenerateSessionKey()
	now := time.Now()
	s.mu.Lock()
	s.data[token] = &sessionData{userID: userID, expires: now.Add(ttl), created: now, lastActive: now, ip: ip, deviceName: deviceName}
	s.mu.Unlock()
	return token
}

func (s *SessionStore) Get(token string) (int64, bool) {
	if token == "" {
		return 0, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	sd, ok := s.data[token]
	if !ok {
		return 0, false
	}
	now := time.Now()
	if !activeSession(sd, now) {
		delete(s.data, token)
		return 0, false
	}
	sd.lastActive = now
	return sd.userID, true
}

func (s *SessionStore) Remove(token string) {
	s.mu.Lock()
	delete(s.data, token)
	s.mu.Unlock()
}

// ListByUser returns all non-expired sessions for the given user.
func (s *SessionStore) ListByUser(userID int64, currentToken string) []SessionInfo {
	s.mu.RLock()
	defer s.mu.RUnlock()
	now := time.Now()
	var infos []SessionInfo
	for token, sd := range s.data {
		if sd.userID != userID || !activeSession(sd, now) {
			continue
		}
		lastActive := sd.lastActive
		if lastActive.IsZero() {
			lastActive = sd.created
		}
		infos = append(infos, SessionInfo{CreatedAt: sd.created.Unix(), ExpiresAt: sd.expires.Unix(), IsCurrent: token == currentToken, LastActive: lastActive.Unix(), IP: sd.ip, DeviceName: sd.deviceName})
	}
	return infos
}

func (s *SessionStore) RemoveAllExcept(userID int64, currentToken string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	count := 0
	for token, sd := range s.data {
		if sd.userID == userID && token != currentToken {
			delete(s.data, token)
			count++
		}
	}
	return count
}

// The following methods support old staff-session callers during the rollout.
// The unified login path does not issue or read staff_session cookies.
type StaffSessionState struct {
	UserID           int64
	Version          int64
	Verified         bool
	EnrollmentSecret string
}

func (s *SessionStore) CreateStaffConfirmed(user *model.User, verified bool, ttl time.Duration) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	fresh, err := model.GetStaffByID(user.ID)
	if err != nil || fresh.AccountKind != "staff" || !common.IsStaffRole(fresh.Role) || fresh.Status != common.StatusEnabled || fresh.Password != user.Password || fresh.SecurityVersion != user.SecurityVersion {
		return ""
	}
	now := time.Now()
	token := common.GenerateSessionKey()
	s.data[token] = &sessionData{userID: user.ID, expires: now.Add(ttl), created: now, lastActive: now, staff: true, verified: verified, securityVersion: user.SecurityVersion, passwordProof: user.Password, factorPassword: user.Password, factorRole: user.Role}
	return token
}

func (s *SessionStore) StaffState(token string) (StaffSessionState, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	sd, ok := s.data[token]
	if !ok || !sd.staff || !activeSession(sd, time.Now()) {
		return StaffSessionState{}, false
	}
	return StaffSessionState{UserID: sd.userID, Version: sd.securityVersion, Verified: sd.verified, EnrollmentSecret: sd.enrollmentSecret}, true
}

func (s *SessionStore) SetStaffEnrollment(token, secret string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	sd, ok := s.data[token]
	if !ok || !sd.staff || sd.verified || !activeSession(sd, time.Now()) {
		return false
	}
	if sd.enrollmentSecret == "" {
		sd.enrollmentSecret = secret
	}
	return true
}

func StaffSessionToken(r *http.Request) string {
	if c, err := r.Cookie("staff_session"); err == nil && c.Value != "" {
		return c.Value
	}
	return strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
}

type workspaceSessionKey struct{}

func ClearOtherPortalSession(w http.ResponseWriter, r *http.Request, name string) {
	cookie, err := r.Cookie(name)
	if err != nil {
		return
	}
	Sessions.Remove(cookie.Value)
	http.SetCookie(w, &http.Cookie{Name: name, Path: "/", MaxAge: -1, HttpOnly: true, Secure: SecureSessionCookie(r), SameSite: http.SameSiteStrictMode})
}

func SessionToken(r *http.Request) string {
	if token, ok := r.Context().Value(workspaceSessionKey{}).(string); ok {
		return token
	}
	if c, err := r.Cookie("session"); err == nil && c.Value != "" {
		return c.Value
	}
	auth := r.Header.Get("Authorization")
	return strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
}
