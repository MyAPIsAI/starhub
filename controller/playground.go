package controller

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"starhub/common"
	"starhub/middleware"
	"starhub/model"
	"starhub/relay/dto"
	"starhub/service"
	"starhub/setting"
)

// OpenAI compatibility alone does not distinguish chat from asynchronous video.
type videoRouteMap map[responsesRouteKey]bool

func videoTaskRoutes(candidates []model.ResponsesRoute) videoRouteMap {
	routes := make(videoRouteMap)
	for _, candidate := range candidates {
		key := responsesRouteKey{candidate.Model, candidate.Group}
		ch := *candidate.Channel
		ch.RuntimeModel = candidate.Policy.UpstreamModel
		// A mixed group can still provide a chat route for the same public ID.
		video := candidate.VideoOnlyPublication() || service.IsChannelVideoModel(&ch, candidate.Model)
		if previous, seen := routes[key]; !seen || previous {
			routes[key] = video
		}
	}
	return routes
}

func (routes videoRouteMap) isVideo(key responsesRouteKey, meta *model.ModelMeta) bool {
	if setting.TaskPricingPolicy(key.model) != nil || meta != nil && (meta.ModelType == "video" || containsString(meta.TagList(), "video")) {
		return true
	}
	if video, known := routes[key]; known {
		return video
	}
	return service.IsChannelVideoModel(&model.Channel{}, key.model)
}

// PlaygroundText runs after distribution resolves the model and validates key access.
func PlaygroundText(inbound dto.InboundFormat, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key := responsesRouteKey{
			model: ctxValueString(r.Context(), common.CtxRequestModel),
			group: ctxValueString(r.Context(), common.CtxUsingGroup),
		}
		candidates, err := model.ListPlaygroundRoutes(r.Context(), key.model, key.group)
		if err != nil {
			dto.WriteRelayError(w, 503, inbound, "server_error", "model_lookup_failed", "model routes unavailable")
			return
		}
		var meta *model.ModelMeta
		if len(candidates) > 0 {
			meta = &model.ModelMeta{ModelType: candidates[0].ModelType, Tags: candidates[0].Tags}
		} else {
			meta, _, err = model.GetModelMeta(key.model)
			if err != nil {
				dto.WriteRelayError(w, 503, inbound, "server_error", "model_lookup_failed", "model metadata unavailable")
				return
			}
		}
		if videoTaskRoutes(candidates).isVideo(key, meta) {
			dto.WriteRelayError(w, 400, inbound, "invalid_request_error", "video_task_required", "This model requires a video task. Use POST /v1/video/generations with video pricing configured.")
			return
		}
		next(w, r)
	}
}

// Bind grants to configuration revisions so disabling and re-enabling a key
// cannot revive its old authorization. Usage settlement does not change this revision.
func playgroundTokenFingerprint(token *model.Token) string {
	return common.HashKey(strconv.FormatInt(token.Revision, 10) + "|" + token.KeyHash + "|" + token.Key)
}

func playgroundIdentity(w http.ResponseWriter, r *http.Request) (*model.User, *model.Token, bool) {
	w.Header().Set("Cache-Control", "private, no-store")
	id, ok := pathID(w, r, "id")
	if !ok {
		return nil, nil, false
	}
	user, err := model.GetUserByID(requestUserID(r))
	if err != nil || user.Status != common.StatusEnabled {
		playgroundError(w, http.StatusUnauthorized, "user_unavailable", "user unavailable")
		return nil, nil, false
	}
	token, err := model.GetTokenByID(id)
	if errors.Is(err, model.ErrTokenNotFound) || err == nil && token.UserID != user.ID {
		playgroundError(w, http.StatusNotFound, "token_not_found", "token not found")
		return nil, nil, false
	}
	if err != nil {
		playgroundError(w, http.StatusServiceUnavailable, "token_lookup_failed", "API key could not be checked")
		return nil, nil, false
	}
	if observation := middleware.RequestObservation(r.Context()); observation != nil {
		observation.Entry.TokenID, observation.Entry.TokenName = token.ID, token.Name
	}
	if !tokenReadable(token, time.Now()) {
		playgroundError(w, http.StatusForbidden, "key_unavailable", "account or key unavailable")
		return nil, nil, false
	}
	return user, token, true
}

func PlaygroundTokenStatus(w http.ResponseWriter, r *http.Request) {
	user, token, ok := playgroundIdentity(w, r)
	if !ok {
		return
	}
	unlocked := middleware.Sessions.PlaygroundTokenUnlocked(middleware.SessionToken(r), user, token.ID, playgroundTokenFingerprint(token), time.Now())
	common.ApiSuccess(w, map[string]any{"user_id": user.ID, "token_id": token.ID, "unlocked": unlocked})
}

// PlaygroundRelay admits a session-owned grant before entering the complete
// API-key relay chain. Client credentials cannot select a different key.
func PlaygroundRelay(next http.Handler, relayPath string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, token, ok := playgroundIdentity(w, r)
		if !ok {
			return
		}
		if !middleware.Sessions.PlaygroundTokenUnlocked(middleware.SessionToken(r), user, token.ID, playgroundTokenFingerprint(token), time.Now()) {
			playgroundError(w, http.StatusForbidden, "playground_unlock_required", "playground_unlock_required")
			return
		}
		secret, err := common.Decrypt(token.Key)
		if err != nil || secret == "" {
			playgroundError(w, http.StatusInternalServerError, "key_decryption_failed", "key could not be decrypted")
			return
		}
		forward := r.Clone(r.Context())
		forward.Header.Del("Authorization")
		forward.Header.Del("X-Api-Key")
		forward.Header.Del("X-Goog-Api-Key")
		forward.Header.Set("Authorization", "Bearer "+secret)
		forward.URL.Path = relayPath
		if relayPath == "/v1beta/models/" {
			forward.URL.Path += r.PathValue("method")
		}
		forward.URL.RawPath = ""
		forward.RequestURI = forward.URL.RequestURI()
		next.ServeHTTP(w, forward)
	})
}

func playgroundError(w http.ResponseWriter, status int, code, message string) {
	common.ObserveGatewayFailure(w, status, code)
	common.ApiError(w, status, message)
}
