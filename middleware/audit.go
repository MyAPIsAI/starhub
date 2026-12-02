package middleware

import (
	"net/http"

	"starhub/model"
)

// Audit logs admin write operations to the audit_logs table. It wraps the
// AdminAuth chain: every POST/PUT/DELETE on /api/ endpoints that reaches an
// admin handler leaves one row regardless of the response status. GET
// requests and relay traffic are not audited (read-only).
func Audit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Resolve the actor before the inner authentication handler replaces
		// the request context or the operation changes the actor's account.
		var actorID int64
		var actorName string
		var actorRole *int
		if uid, ok := Sessions.Get(SessionToken(r)); ok {
			if actor, err := model.GetUserByID(uid); err == nil {
				actorID, actorName = actor.ID, actor.Username
				role := actor.Role
				actorRole = &role
			}
		}
		var capture *auditChangeCapture
		if actorRole != nil && (*actorRole == 10 || *actorRole == 100) {
			capture = captureAuditChanges(r)
		}
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		if shouldAudit(r) {
			entry := &model.AuditLog{
				ActorRole: actorRole,
				UserID:    actorID,
				Username:  actorName,
				Method:    r.Method,
				Path:      r.URL.Path,
				Status:    rec.status,
				IP:        clientIP(r),
				RequestID: CtxRequestIDValue(r.Context()),
			}
			if capture != nil && rec.status >= 200 && rec.status < 300 {
				if after, err := model.ReadAuditSnapshot(r.Context(), capture.kind, capture.key); err == nil {
					entry.Changes = model.DiffAuditSnapshots(capture.before, after, capture.expected)
				}
			}
			// Best-effort: an audit failure must not change the response.
			_ = model.InsertAuditLog(entry)
		}
	})
}

// shouldAudit reports whether the request is an admin write on a management
// API path (relay traffic is excluded).
func shouldAudit(r *http.Request) bool {
	if r.Method == http.MethodGet {
		return false
	}
	path := r.URL.Path
	if len(path) >= 4 && path[:4] == "/api" {
		return true
	}
	return false
}

// statusRecorder captures the response status code for the audit log.
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}
