// Package router wires the management API and the relay endpoints into a
// single http.Handler. It lives outside package main so both the server
// entry point and the end-to-end test suite (e2e/) build the exact same
// route table *and* the same middleware chain.
package router

import (
	"net/http"
	"strings"

	"starhub/controller"
	"starhub/middleware"
	"starhub/relay"
	"starhub/relay/dto"
	"starhub/web"
)

// New returns the full server handler: the embedded console wraps the
// management security and rate-limit middleware, which wrap the route
// table. The console is outermost so static assets and deep links are
// served without consuming rate-limit budget or tripping management
// security.
// Callers running under httptest add their own outer IPRateLimit; that is
// intentional and matches how the tests exercise the chain.
// Relay chain contract: TokenAuth (writes CtxUsingGroup) ->
// UserRateLimit -> TokenRateLimit -> Distribute (parses model/stream and
// caches the body) -> ModelRateLimit -> Relay (selects a channel and
// retries with failover).
func New() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/public/region", controller.ActiveRegionPublicHandler)
	mux.Handle("POST /api/metric/runtime/summary", middleware.ResourcePlatformAuth(http.HandlerFunc(controller.ReceiveRoutingSnapshot)))
	mux.Handle("GET /api/metric/routing/policy-status", middleware.ResourcePlatformAuth(http.HandlerFunc(controller.ResourceRoutingStatus)))
	mux.Handle("GET /api/metric/events/completeness", middleware.ResourcePlatformAuth(http.HandlerFunc(controller.EventCompleteness)))
	mux.Handle("GET /api/resource/routing-status", middleware.AdminAuth(http.HandlerFunc(controller.ResourceRoutingStatus)))
	mux.Handle("GET /api/resource/routing-window", middleware.AdminAuth(http.HandlerFunc(controller.RoutingResourceWindow)))
	mux.Handle("GET /api/resource/routing-fleet", middleware.AdminAuth(http.HandlerFunc(controller.RoutingFleet)))
	mux.Handle("PUT /api/resource/routing-fleet", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.RoutingFleet))))
	mux.Handle("POST /internal/routing/tier-events", middleware.ResourcePlatformAuth(http.HandlerFunc(controller.RecordRoutingTierEvent)))
	mux.Handle("GET /api/resource/routing-tier-events", middleware.AdminAuth(http.HandlerFunc(controller.RoutingTierComparisons)))
	mux.Handle("GET /api/service-group/{group}/routing", middleware.AdminAuth(http.HandlerFunc(controller.ResourceRoutingPolicy)))
	mux.Handle("GET /api/plaza/listings", middleware.AdminAuth(http.HandlerFunc(controller.ModelListings)))
	mux.Handle("PUT /api/plaza/listings", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ModelListings))))
	mux.Handle("PUT /api/service-group/{group}/routing", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ResourceRoutingPolicy))))
	for _, path := range []string{"/api/metric/redis", "/api/metric/mysql", "/api/metric/model/redis", "/api/metric/model/mysql", "/api/metric/attempts"} {
		mux.Handle("GET "+path, middleware.ResourcePlatformAuth(http.HandlerFunc(controller.ResourcePlatformMetrics)))
	}
	for _, path := range []string{"/api/channel/models/details", "/api/channel/models/changes", "/api/channel/catalog/version"} {
		mux.Handle("GET "+path, middleware.ResourcePlatformAuth(http.HandlerFunc(controller.ResourcePlatformCatalog)))
	}
	mux.Handle("PUT /api/resource-platform/credential", middleware.AdminAuth(http.HandlerFunc(controller.RotateResourceCredential)))
	mux.Handle("POST /api/resource-platform/channels/{id}/models", middleware.ResourcePlatformAuth(http.HandlerFunc(controller.ResourcePlatformAppendChannelModel)))
	mux.Handle("POST /api/resource-platform/inventory/snapshots", middleware.ResourcePlatformAuth(http.HandlerFunc(controller.ReceiveResourceDirectory)))
	mux.Handle("GET /api/resource/entry-import", middleware.AdminAuth(http.HandlerFunc(controller.GetResourceEntryImport)))
	mux.Handle("POST /api/resource/entry-import", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.PullResourceEntryImport))))
	mux.Handle("POST /api/resource/entry-import/takeover-preview", middleware.AdminAuth(http.HandlerFunc(controller.PreviewResourceEntryTakeover)))
	mux.Handle("POST /api/resource/entry-import/takeover", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.CommitResourceEntryTakeover))))

	mux.HandleFunc("POST /api/user/login", controller.Login)
	mux.HandleFunc("POST /api/user/register", controller.Register)
	mux.HandleFunc("POST /api/user/login/phone", controller.PhoneLogin)
	mux.HandleFunc("POST /api/user/login/2fa", controller.Verify2FALogin)
	mux.Handle("POST /api/user/2fa/setup", middleware.UserAuth(http.HandlerFunc(controller.Setup2FA)))
	mux.Handle("POST /api/user/2fa/enable", middleware.UserAuth(http.HandlerFunc(controller.Enable2FA)))
	mux.Handle("POST /api/user/2fa/skip", middleware.UserAuth(http.HandlerFunc(controller.Skip2FASetup)))
	mux.Handle("POST /api/user/2fa/disable", middleware.UserAuth(http.HandlerFunc(controller.Disable2FA)))
	mux.Handle("GET /api/user/2fa/status", middleware.UserAuth(http.HandlerFunc(controller.Get2FAStatus)))
	mux.Handle("POST /api/user/2fa/backup-codes", middleware.UserAuth(http.HandlerFunc(controller.RegenerateBackupCodes)))
	mux.HandleFunc("POST /api/user/phone-verification", controller.SendPhoneVerification)
	mux.HandleFunc("POST /api/user/phone-verification/register", controller.SendPhoneRegistrationVerification)
	mux.HandleFunc("POST /api/user/phone-verification/reset", controller.SendPhoneResetVerification)
	mux.HandleFunc("POST /api/user/reset-password", controller.ResetPasswordByPhone)
	mux.Handle("GET /api/user/phone", middleware.UserAuth(http.HandlerFunc(controller.GetPhoneBinding)))
	mux.Handle("POST /api/user/phone-verification/bind", middleware.UserAuth(middleware.PasswordVerificationRateLimit(http.HandlerFunc(controller.SendPhoneBindingVerification))))
	mux.Handle("POST /api/user/bind-phone", middleware.UserAuth(middleware.PasswordVerificationRateLimit(http.HandlerFunc(controller.BindPhone))))
	mux.Handle("POST /api/user/change-phone", middleware.UserAuth(http.HandlerFunc(controller.ChangePhone)))
	mux.Handle("POST /api/user/phone-verification/change", middleware.UserAuth(http.HandlerFunc(controller.SendPhoneChangeVerification)))
	mux.Handle("GET /api/system/sms-config", middleware.AdminAuth(http.HandlerFunc(controller.GetSMSConfiguration)))
	mux.Handle("PUT /api/system/sms-config", middleware.Audit(middleware.AdminAuth(middleware.PasswordVerificationRateLimit(http.HandlerFunc(controller.UpdateSMSConfiguration)))))
	mux.HandleFunc("POST /api/user/email-verification", controller.SendEmailVerificationHandler)
	mux.Handle("POST /api/user/email-verification/verify", middleware.UserAuth(http.HandlerFunc(controller.VerifyEmailHandler)))
	mux.HandleFunc("GET /api/legal/{type}", controller.GetLegalDocumentHandler)
	mux.Handle("PUT /api/legal", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.PublishLegalDocumentHandler))))
	mux.Handle("GET /api/legal", middleware.AdminAuth(http.HandlerFunc(controller.ListLegalDocumentsHandler)))
	mux.Handle("GET /api/region-profile", middleware.AdminAuth(http.HandlerFunc(controller.ListRegionProfilesHandler)))
	mux.Handle("GET /api/region-profile-overview", middleware.AdminAuth(http.HandlerFunc(controller.RegionProfileOverview)))
	mux.Handle("GET /api/region-runtime", middleware.AdminAuth(http.HandlerFunc(controller.RegionRuntime)))
	mux.Handle("PUT /api/region-runtime", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.RegionRuntime))))
	mux.Handle("PUT /api/region-profile/features", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.SaveRegionProfileFeatures))))
	mux.Handle("GET /api/region-profile/{id}", middleware.AdminAuth(http.HandlerFunc(controller.GetRegionProfileHandler)))
	mux.Handle("PUT /api/region-profile", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.SaveRegionProfileHandler))))
	mux.Handle("DELETE /api/region-profile/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.DeleteRegionProfileHandler))))
	mux.Handle("POST /api/incident", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.CreateIncidentHandler))))
	mux.Handle("PUT /api/incident/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.AddIncidentUpdateHandler))))
	mux.Handle("GET /api/incident", middleware.AdminAuth(http.HandlerFunc(controller.ListIncidentsHandler)))
	mux.Handle("GET /api/incident/{id}", middleware.AdminAuth(http.HandlerFunc(controller.GetIncidentHandler)))
	mux.HandleFunc("GET /api/status", controller.PublicStatusHandler)
	mux.HandleFunc("GET /api/status/overview", controller.PublicStatusOverviewHandler)
	mux.Handle("GET /api/status/account-overview", middleware.UserAuth(http.HandlerFunc(controller.AccountStatusOverviewHandler)))
	mux.Handle("GET /api/status/admin-overview", middleware.AdminAuth(http.HandlerFunc(controller.InternalStatusOverviewHandler)))
	mux.HandleFunc("GET /api/health", controller.HealthCheck)
	mux.HandleFunc("GET /api/live", controller.LivenessCheck)
	mux.HandleFunc("GET /api/ready", controller.ReadinessCheck)
	mux.Handle("GET /api/user/notifications", middleware.UserAuth(http.HandlerFunc(controller.GetUserNotificationState)))
	mux.Handle("POST /api/backup", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.BackupDatabase))))
	mux.Handle("POST /api/shadow-billing", middleware.AdminAuth(http.HandlerFunc(controller.ShadowBillingHandler)))
	mux.HandleFunc("GET /api/setup", controller.GetSetupHandler)
	mux.HandleFunc("POST /api/setup", controller.PostSetupHandler)
	mux.HandleFunc("GET /api/status/incidents", controller.PublicIncidentsHandler)
	mux.Handle("GET /api/status/history", middleware.AdminAuth(http.HandlerFunc(controller.StatusHistoryHandler)))
	mux.Handle("GET /api/status/system", middleware.AdminAuth(http.HandlerFunc(controller.SystemStatusHandler)))
	mux.Handle("POST /api/user/logout", middleware.UserAuth(http.HandlerFunc(controller.Logout)))
	mux.Handle("POST /api/user/logout-current", middleware.UserAuth(http.HandlerFunc(controller.LogoutCurrent)))
	mux.Handle("GET /api/user/self", middleware.UserAuth(http.HandlerFunc(controller.GetSelf)))
	mux.Handle("PUT /api/user/self", middleware.UserAuth(http.HandlerFunc(controller.UpdateSelf)))
	mux.Handle("POST /api/user/deactivate", middleware.UserAuth(http.HandlerFunc(controller.DeactivateSelf)))
	mux.Handle("GET /api/user/sessions", middleware.UserAuth(http.HandlerFunc(controller.ListSessions)))
	mux.Handle("GET /api/user/session-state", middleware.UserAuth(http.HandlerFunc(controller.GetSessionState)))
	mux.Handle("GET /api/user/profile-state", middleware.UserAuth(http.HandlerFunc(controller.GetProfileState)))
	mux.Handle("GET /api/user/security-state", middleware.UserAuth(http.HandlerFunc(controller.GetUserSecurityState)))
	mux.Handle("GET /api/user/deactivation-state", middleware.UserAuth(http.HandlerFunc(controller.GetDeactivationState)))
	mux.HandleFunc("POST /api/user/deactivation-receipt", controller.GetDeactivationReceipt)
	mux.Handle("PUT /api/user/profile-state", middleware.UserAuth(middleware.PasswordVerificationRateLimit(http.HandlerFunc(controller.UpdateProfileState))))
	mux.Handle("POST /api/user/sessions/terminate-others", middleware.UserAuth(http.HandlerFunc(controller.TerminateOtherSessions)))
	mux.Handle("GET /api/user/usage", middleware.UserAuth(http.HandlerFunc(controller.UserUsage)))
	mux.Handle("GET /api/user/usage-report", middleware.UserAuth(http.HandlerFunc(controller.UserUsageReport)))
	mux.Handle("GET /api/user/quality-report", middleware.UserAuth(http.HandlerFunc(controller.UserQualityReport)))
	mux.Handle("GET /api/user/quality-contracts", middleware.UserAuth(http.HandlerFunc(controller.UserQualityContracts)))
	mux.Handle("GET /api/quality-contracts", middleware.AdminAuth(http.HandlerFunc(controller.QualityContractPublication)))
	mux.Handle("POST /api/quality-contracts", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.QualityContractPublication))))
	mux.Handle("GET /api/user", middleware.AdminAuth(http.HandlerFunc(controller.ListUsers)))
	mux.Handle("GET /api/user/{id}/activity", middleware.AdminAuth(http.HandlerFunc(controller.AdminAccountActivity)))
	mux.Handle("POST /api/user/{id}/sessions/{session}/terminate", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.TerminateAdminAccountSession))))
	mux.Handle("GET /api/user/", middleware.AdminAuth(http.HandlerFunc(controller.ListUsers)))
	mux.Handle("PUT /api/user", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateUser))))
	mux.Handle("PUT /api/user/{id}/finance-role", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.SetUserFinanceRole))))
	mux.Handle("GET /api/finance/summary", middleware.FinanceAuth(http.HandlerFunc(controller.GetFinanceSummary)))
	mux.Handle("GET /api/finance/history", middleware.FinanceAuth(http.HandlerFunc(controller.GetFinanceHistory)))
	mux.Handle("PUT /api/user/", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateUser))))

	mux.Handle("GET /api/task-plugin", middleware.AdminAuth(http.HandlerFunc(controller.ListTaskPlugins)))
	mux.Handle("POST /api/task-plugin", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UploadTaskPlugin))))
	mux.Handle("PUT /api/task-plugin/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.SetTaskPluginEnabled))))
	mux.Handle("POST /api/task-plugin/{id}/test", middleware.AdminAuth(http.HandlerFunc(controller.TestTaskPlugin)))

	mux.Handle("POST /api/channel", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.CreateChannel))))
	mux.Handle("POST /api/channel/video-test/{id}/task", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.SubmitChannelVideoTest))))
	mux.Handle("GET /api/channel/video-test/{id}/task", middleware.AdminAuth(http.HandlerFunc(controller.GetChannelVideoTest)))
	mux.Handle("GET /api/channel/image-test/{id}/result", middleware.AdminAuth(http.HandlerFunc(controller.GetChannelImageTest)))
	mux.Handle("POST /api/channel/", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.CreateChannel))))
	mux.Handle("POST /api/channel/fetch_models", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.FetchChannelModels))))
	mux.Handle("POST /api/channel/test/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.TestChannel))))
	mux.Handle("GET /api/channel", middleware.AdminAuth(http.HandlerFunc(controller.ListChannels)))
	mux.Handle("GET /api/channel/configuration", middleware.AdminAuth(http.HandlerFunc(controller.ChannelConfiguration)))
	mux.Handle("GET /api/channel/", middleware.AdminAuth(http.HandlerFunc(controller.ListChannels)))
	mux.Handle("GET /api/channel/{id}/instances", middleware.AdminAuth(http.HandlerFunc(controller.ChannelInstances)))
	mux.Handle("PUT /api/channel/{id}/instances", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ChannelInstances))))
	mux.Handle("GET /api/channel/{id}", middleware.AdminAuth(http.HandlerFunc(controller.GetChannel)))
	mux.Handle("PUT /api/channel", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateChannel))))
	mux.Handle("PUT /api/channel/{id}/status", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.SetChannelStatus))))
	mux.Handle("PUT /api/channel/{id}/resource-status", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.SetChannelResourceStatus))))
	mux.Handle("PUT /api/channel/", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateChannel))))
	mux.Handle("DELETE /api/channel/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.DeleteChannel))))
	mux.Handle("GET /api/channel/{id}/upstream-usage", middleware.AdminAuth(http.HandlerFunc(controller.GetChannelUpstreamUsage)))

	mux.Handle("GET /api/resource", middleware.AdminAuth(http.HandlerFunc(controller.ListResources)))
	mux.Handle("GET /api/resource/publication-context", middleware.AdminAuth(http.HandlerFunc(controller.GetResourcePublicationContext)))
	mux.Handle("GET /api/resource/publication-state", middleware.AdminAuth(http.HandlerFunc(controller.GetResourceBindingState)))
	mux.Handle("PUT /api/resource/bindings/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ChangeResourceBinding))))
	mux.Handle("GET /api/resource/binding-changes/{request_id}", middleware.AdminAuth(http.HandlerFunc(controller.GetResourceBindingChange)))
	mux.Handle("POST /api/resource/publication-preview", middleware.AdminAuth(http.HandlerFunc(controller.PreviewResourcePublication)))
	mux.Handle("PUT /api/resource/publication", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.PublishResourceGateway))))
	mux.Handle("GET /api/resource/publication-receipt/{digest}", middleware.AdminAuth(http.HandlerFunc(controller.GetResourcePublicationReceipt)))
	mux.Handle("PUT /api/resource", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateResources))))
	mux.Handle("GET /api/placement", middleware.AdminAuth(http.HandlerFunc(controller.ListResources)))
	mux.Handle("PUT /api/placement/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdatePlacement))))
	mux.Handle("GET /api/region", middleware.AdminAuth(http.HandlerFunc(controller.ListResources)))
	mux.Handle("PUT /api/region/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateResourceRegion))))
	mux.Handle("DELETE /api/region/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.DeleteResourceRegion))))

	mux.Handle("POST /api/token", middleware.UserAuth(http.HandlerFunc(controller.CreateToken)))
	mux.Handle("GET /api/token/owned", middleware.UserAuth(http.HandlerFunc(controller.ListOwnedTokens)))
	mux.Handle("GET /api/token/owned-choices", middleware.UserAuth(http.HandlerFunc(controller.GetOwnedTokenChoices)))
	mux.Handle("POST /api/token/owned-action", middleware.UserAuth(http.HandlerFunc(controller.WriteOwnedToken)))
	mux.Handle("POST /api/token/owned-receipt", middleware.UserAuth(http.HandlerFunc(controller.GetOwnedTokenReceipt)))
	mux.Handle("POST /api/token/", middleware.UserAuth(http.HandlerFunc(controller.CreateToken)))
	mux.Handle("GET /api/token", middleware.UserAuth(http.HandlerFunc(controller.ListTokens)))
	mux.Handle("GET /api/token/", middleware.UserAuth(http.HandlerFunc(controller.ListTokens)))
	mux.Handle("PUT /api/token", middleware.UserAuth(http.HandlerFunc(controller.UpdateToken)))
	mux.Handle("PUT /api/token/", middleware.UserAuth(http.HandlerFunc(controller.UpdateToken)))
	mux.Handle("DELETE /api/token/{id}", middleware.UserAuth(http.HandlerFunc(controller.DeleteToken)))
	mux.Handle("POST /api/token/{id}/regenerate", middleware.UserAuth(http.HandlerFunc(controller.RegenerateToken)))
	mux.Handle("POST /api/token/{id}/verify-password", middleware.UserAuth(middleware.PasswordVerificationRateLimit(http.HandlerFunc(controller.VerifyTokenPassword))))
	mux.Handle("POST /api/token/{id}/unlock", middleware.UserAuth(middleware.PasswordVerificationRateLimit(http.HandlerFunc(controller.UnlockToken))))
	mux.Handle("GET /api/token/quota-regions", middleware.UserAuth(http.HandlerFunc(controller.TokenQuotaRegions)))
	mux.Handle("GET /api/token/{id}/usage", middleware.UserAuth(http.HandlerFunc(controller.OwnedTokenUsage)))
	mux.Handle("POST /api/token/{id}/reveal", middleware.UserAuth(http.HandlerFunc(controller.RevealToken)))
	mux.Handle("GET /api/playground/{id}/status", middleware.UserAuth(http.HandlerFunc(controller.PlaygroundTokenStatus)))
	mux.Handle("POST /api/playground/{id}/unlock", middleware.UserAuth(middleware.PasswordVerificationRateLimit(http.HandlerFunc(controller.UnlockPlaygroundToken))))

	mux.Handle("GET /api/option", middleware.AdminAuth(http.HandlerFunc(controller.ListOptions)))
	mux.Handle("GET /api/option/", middleware.AdminAuth(http.HandlerFunc(controller.ListOptions)))
	mux.Handle("GET /api/option/status", middleware.AdminAuth(http.HandlerFunc(controller.OptionStatus)))
	mux.Handle("GET /api/option/gateway", middleware.AdminAuth(http.HandlerFunc(controller.GetGatewayOptions)))
	mux.Handle("GET /api/production/quarantine", middleware.AdminAuth(http.HandlerFunc(controller.GetProductionQuarantine)))
	mux.Handle("POST /api/production/quarantine/requeue", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.RequeueProductionQuarantine))))
	mux.Handle("GET /api/option/channel-traffic", middleware.AdminAuth(http.HandlerFunc(controller.GetChannelTraffic)))
	mux.Handle("PUT /api/option/channel-traffic", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateChannelTraffic))))
	mux.Handle("PUT /api/option/gateway", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateGatewayOptions))))
	mux.Handle("GET /api/option/upstream", middleware.AdminAuth(http.HandlerFunc(controller.GetUpstreamPolicy)))
	mux.Handle("PUT /api/option/upstream", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateUpstreamPolicy))))
	mux.Handle("GET /api/upstream/health", middleware.AdminAuth(http.HandlerFunc(controller.GetUpstreamHealth)))
	mux.Handle("GET /api/upstream/events", middleware.AdminAuth(http.HandlerFunc(controller.GetUpstreamEvents)))
	mux.Handle("POST /api/upstream/probe", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ProbeUpstream))))
	mux.Handle("POST /api/upstream/reset", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ResetUpstreamProtection))))
	mux.Handle("GET /api/option/routing_affinity_cache", middleware.AdminAuth(http.HandlerFunc(controller.GetRoutingAffinityCacheStats)))
	mux.Handle("PUT /api/option/routing_affinity", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateGlobalAffinityOptions))))
	mux.Handle("DELETE /api/option/routing_affinity_cache", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ClearRoutingAffinityCache))))
	mux.Handle("GET /api/option/pricing", middleware.AdminAuth(http.HandlerFunc(controller.GetPricingOptions)))
	mux.Handle("GET /api/model-pricing/{model}", middleware.AdminAuth(http.HandlerFunc(controller.GetVideoPricing)))
	mux.Handle("PUT /api/model-pricing/{model}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateVideoPricing))))
	mux.Handle("POST /api/model-pricing/{model}/preview", middleware.AdminAuth(http.HandlerFunc(controller.PreviewVideoPricing)))
	mux.Handle("POST /api/model-pricing/{model}/compile", middleware.AdminAuth(http.HandlerFunc(controller.CompileVideoPricing)))
	mux.Handle("POST /api/option/pricing/expression/preview", middleware.AdminAuth(http.HandlerFunc(controller.PreviewPricingExpression)))
	mux.Handle("PUT /api/option/pricing", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdatePricingOptions))))
	mux.Handle("GET /api/option/time-pricing", middleware.AdminAuth(http.HandlerFunc(controller.GetTimePricing)))
	mux.Handle("GET /api/option/time-token-pricing", middleware.AdminAuth(http.HandlerFunc(controller.GetTokenTimePricing)))
	mux.Handle("PUT /api/option/time-token-pricing", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateTokenTimePricing))))
	mux.Handle("PUT /api/option/time-pricing", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateTimePricing))))
	mux.Handle("POST /api/option/reload", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ReloadOptions))))
	mux.Handle("GET /api/option/history", middleware.AdminAuth(http.HandlerFunc(controller.OptionHistory)))
	mux.Handle("POST /api/option/rollback", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.RollbackOption))))
	mux.Handle("PUT /api/option", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateOption))))
	mux.Handle("PUT /api/option/", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateOption))))

	mux.Handle("GET /api/log", middleware.UserAuth(http.HandlerFunc(controller.ListLogs)))
	mux.Handle("GET /api/log/", middleware.UserAuth(http.HandlerFunc(controller.ListLogs)))

	mux.Handle("GET /api/audit", middleware.AdminAuth(http.HandlerFunc(controller.ListAuditLogs)))
	mux.Handle("GET /api/audit/options", middleware.AdminAuth(http.HandlerFunc(controller.AuditFilterOptions)))
	mux.Handle("GET /api/audit/", middleware.AdminAuth(http.HandlerFunc(controller.ListAuditLogs)))

	mux.Handle("GET /api/metrics", middleware.AdminAuth(http.HandlerFunc(controller.GetMetrics)))
	mux.Handle("GET /api/business-report", middleware.AdminAuth(http.HandlerFunc(controller.BusinessReport)))
	mux.Handle("GET /api/business-throughput", middleware.AdminAuth(http.HandlerFunc(controller.BusinessThroughput)))
	mux.Handle("GET /api/metrics/", middleware.AdminAuth(http.HandlerFunc(controller.GetMetrics)))

	// Model plaza: a read-only browse surface over the channel graph, the
	// metadata catalog and the live pricing options. These endpoints are
	// intentionally unauthenticated — they serve the public catalog, and a
	// visitor must be able to compare prices before signing up. When a valid
	// session cookie is present the handlers price the catalog through that
	// user's group, so a signed-in visitor sees their own numbers; an
	// anonymous visitor gets the default group's list price.
	//
	// None of these handlers touch the relay or the ledger.
	mux.HandleFunc("GET /api/plaza/models", controller.PlazaListModels)
	mux.HandleFunc("GET /api/plaza/models/{id...}", controller.PlazaGetModel)
	mux.HandleFunc("GET /api/plaza/filters", controller.PlazaFilters)
	mux.HandleFunc("GET /api/plaza/quality", controller.PlazaQuality)
	mux.HandleFunc("GET /api/plaza/rank", controller.PlazaRank)

	// Metadata administration. Operators fill the catalog in; the plaza
	// degrades gracefully for any model that has none.
	mux.Handle("GET /api/plaza/meta", middleware.AdminAuth(http.HandlerFunc(controller.ListModelMeta)))
	mux.Handle("GET /api/plaza/meta/configuration", middleware.AdminAuth(http.HandlerFunc(controller.GetModelMetadataCatalog)))
	mux.Handle("PUT /api/plaza/meta/enrichment", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ConfigureModelEnrichment))))
	mux.Handle("GET /api/plaza/meta/enrichment/history", middleware.AdminAuth(http.HandlerFunc(controller.GetModelEnrichmentHistory)))
	mux.Handle("POST /api/plaza/meta/official-import", middleware.AdminAuth(http.HandlerFunc(controller.OfficialReferenceImport)))
	mux.Handle("POST /api/plaza/meta/identifier", middleware.AdminAuth(http.HandlerFunc(controller.ModelIdentifierCorrection)))
	mux.Handle("PUT /api/plaza/meta/identifier", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.ModelIdentifierCorrection))))
	mux.Handle("PUT /api/plaza/meta/official-import", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.OfficialReferenceImport))))
	mux.Handle("PUT /api/plaza/meta", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpsertModelMeta))))
	mux.Handle("DELETE /api/plaza/meta/{model...}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.DeleteModelMeta))))

	mux.Handle("POST /api/redemption", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.CreateRedemption))))
	mux.Handle("POST /api/redemption/", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.CreateRedemption))))
	mux.Handle("GET /api/redemption", middleware.AdminAuth(http.HandlerFunc(controller.ListRedemptions)))
	mux.Handle("GET /api/redemption/", middleware.AdminAuth(http.HandlerFunc(controller.ListRedemptions)))
	mux.Handle("DELETE /api/redemption/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.DeleteRedemption))))

	// User self-service: redeem a prepaid code.
	mux.Handle("POST /api/user/redeem", middleware.UserAuth(http.HandlerFunc(controller.RedeemCode)))

	// Wallet & billing: balance, ledger, recharge orders. All require an
	// authenticated user; admins see all records, users see their own.
	mux.Handle("GET /api/wallet", middleware.UserAuth(http.HandlerFunc(controller.GetWallet)))
	mux.Handle("GET /api/wallet/v2", middleware.UserAuth(http.HandlerFunc(controller.MoneyWallet)))
	mux.Handle("GET /api/wallet/v2/overview", middleware.UserAuth(http.HandlerFunc(controller.MoneyBillingOverview)))
	mux.Handle("GET /api/ledger/v2", middleware.UserAuth(http.HandlerFunc(controller.MoneyLedger)))
	mux.Handle("POST /api/wallet/adjustments", middleware.UserAuth(http.HandlerFunc(controller.MoneyAdjust)))
	mux.Handle("GET /api/wallet/reconciliation", middleware.UserAuth(http.HandlerFunc(controller.MoneyReconciliation)))
	mux.Handle("GET /api/ledger", middleware.UserAuth(http.HandlerFunc(controller.ListLedger)))
	mux.Handle("GET /api/ledger/", middleware.UserAuth(http.HandlerFunc(controller.ListLedger)))
	mux.Handle("GET /api/recharge", middleware.UserAuth(http.HandlerFunc(controller.ListRechargeOrders)))
	mux.Handle("GET /api/recharge/", middleware.UserAuth(http.HandlerFunc(controller.ListRechargeOrders)))
	mux.Handle("POST /api/recharge", middleware.UserAuth(http.HandlerFunc(controller.CreateRechargeOrder)))
	mux.Handle("POST /api/recharge/", middleware.UserAuth(http.HandlerFunc(controller.CreateRechargeOrder)))
	mux.Handle("GET /api/recharge/{id}", middleware.UserAuth(http.HandlerFunc(controller.GetRechargeOrder)))
	mux.Handle("POST /api/recharge/{id}/begin", middleware.UserAuth(http.HandlerFunc(controller.BeginRechargePayment)))
	mux.Handle("POST /api/recharge/{id}/resolve", middleware.UserAuth(http.HandlerFunc(controller.ResolveRechargeOrder)))

	// Exports: server-generated CSV files from logs and ledger.
	mux.Handle("GET /api/export", middleware.UserAuth(http.HandlerFunc(controller.ListExports)))
	mux.Handle("GET /api/export/", middleware.UserAuth(http.HandlerFunc(controller.ListExports)))
	mux.Handle("POST /api/export", middleware.UserAuth(http.HandlerFunc(controller.CreateExport)))
	mux.Handle("POST /api/export/", middleware.UserAuth(http.HandlerFunc(controller.CreateExport)))
	mux.Handle("GET /api/export/{id}/download", middleware.UserAuth(http.HandlerFunc(controller.DownloadExport)))

	// Service group management (admin only). The multiplier is synced
	// to the group_ratio option so relay billing picks up changes.
	mux.Handle("GET /api/service-group", middleware.AdminAuth(http.HandlerFunc(controller.ListServiceGroups)))
	mux.Handle("GET /api/service-group/configuration", middleware.AdminAuth(http.HandlerFunc(controller.GetServiceGroupCatalog)))
	mux.Handle("GET /api/service-group/", middleware.AdminAuth(http.HandlerFunc(controller.ListServiceGroups)))
	mux.Handle("PUT /api/service-group", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpsertServiceGroup))))
	mux.Handle("PUT /api/service-group/", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpsertServiceGroup))))
	mux.Handle("PUT /api/service-group/{id}/sla", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.UpdateServiceGroupSLA))))
	mux.Handle("DELETE /api/service-group/{id}", middleware.Audit(middleware.AdminAuth(http.HandlerFunc(controller.DeleteServiceGroup))))

	// Service quality: per-model SLA metrics aggregated from logs.
	mux.Handle("GET /api/service-quality", middleware.UserAuth(http.HandlerFunc(controller.GetServiceQuality)))
	mux.Handle("GET /api/service-quality/", middleware.UserAuth(http.HandlerFunc(controller.GetServiceQuality)))

	// Relay endpoints (P3 multi-protocol family). All of them share the
	// TokenAuth -> UserRateLimit -> TokenRateLimit -> Distribute ->
	// ModelRateLimit -> Relay chain; the chat endpoints differ only in
	// the inbound protocol they parse.
	relayChain := func(inbound dto.InboundFormat, handler http.HandlerFunc) http.Handler {
		return middleware.TokenAuth(
			middleware.ConcurrencyLimit(
				middleware.UserRateLimit(
					middleware.TokenRateLimit(
						middleware.Distribute(inbound)(
							middleware.ModelRateLimitWithOverrides(
								http.HandlerFunc(handler)))))))
	}
	playgroundText := func(inbound dto.InboundFormat, handler http.HandlerFunc, path string) http.Handler {
		chain := relayChain(inbound, controller.PlaygroundText(inbound, handler))
		return middleware.UserAuth(controller.PlaygroundRelay(chain, path))
	}
	mux.Handle("POST /api/playground/{id}/chat/completions", playgroundText(dto.InboundOpenAI, controller.RelayChat, "/v1/chat/completions"))
	mux.Handle("POST /api/playground/{id}/responses", playgroundText(dto.InboundOpenAI, controller.RelayResponses, "/v1/responses"))
	mux.Handle("POST /api/playground/{id}/messages", playgroundText(dto.InboundClaude, controller.RelayClaudeChat, "/v1/messages"))
	mux.Handle("POST /api/playground/{id}/gemini/{method}", playgroundText(dto.InboundGemini, controller.RelayGemini, "/v1beta/models/"))
	mux.Handle("POST /v1/chat/completions", relayChain(dto.InboundOpenAI, controller.RelayChat))
	mux.Handle("POST /v1/responses", relayChain(dto.InboundOpenAI, controller.RelayResponses))
	mux.Handle("POST /v1/responses/compact", relayChain(dto.InboundOpenAI, controller.RelayResponses))
	mux.Handle("POST /v1/conversations", middleware.TokenConversationAuth(middleware.TokenRateLimit(http.HandlerFunc(controller.CreateResponseConversation))))
	mux.Handle("GET /v1/conversations/{id}", middleware.TokenConversationAuth(middleware.TokenRateLimit(http.HandlerFunc(controller.GetResponseConversation))))
	mux.Handle("DELETE /v1/conversations/{id}", middleware.TokenConversationAuth(middleware.TokenRateLimit(http.HandlerFunc(controller.GetResponseConversation))))
	mux.Handle("GET /v1/responses/{id}", middleware.TokenReadOnlyAuth(middleware.UserRateLimit(middleware.TokenRateLimit(http.HandlerFunc(controller.RetrieveResponse)))))
	mux.Handle("POST /v1/responses/{id}/cancel", middleware.TokenResponseControlAuth(middleware.UserRateLimit(middleware.TokenRateLimit(http.HandlerFunc(controller.CancelResponse)))))
	mux.Handle("DELETE /v1/responses/{id}", middleware.TokenResponseControlAuth(middleware.UserRateLimit(middleware.TokenRateLimit(http.HandlerFunc(controller.DeleteResponse)))))
	mux.Handle("POST /v1beta/models/{method}", relayChain(dto.InboundGemini, controller.RelayGemini))
	mux.Handle("POST /v1/messages", relayChain(dto.InboundClaude, controller.RelayClaudeChat))
	mux.Handle("POST /v1/embeddings", relayChain(dto.InboundOpenAI, controller.RelayEmbeddings))
	mux.Handle("POST /v1/rerank", relayChain(dto.InboundOpenAI, controller.RelayRerank))
	mux.Handle("POST /v1/audio/speech", relayChain(dto.InboundOpenAI, controller.RelayTTS))
	mux.Handle("POST /v1/audio/transcriptions", relayChain(dto.InboundOpenAI, controller.RelaySTT))
	mux.Handle("POST /v1/audio/translations", relayChain(dto.InboundOpenAI, controller.RelaySTTTranslations))
	// Image generations tolerates a missing model: the distributor falls
	// back to the legacy default "dall-e" (P3.1); edits reads the model
	// from the multipart form.
	mux.Handle("POST /v1/images/generations", middleware.TokenAuth(
		middleware.ConcurrencyLimit(
			middleware.UserRateLimit(
				middleware.TokenRateLimit(
					middleware.DistributeWithDefaultModel(dto.InboundOpenAI, "dall-e")(
						middleware.ModelRateLimitWithOverrides(
							http.HandlerFunc(controller.RelayImageGenerations))))))))
	mux.Handle("POST /v1/images/edits", relayChain(dto.InboundOpenAI, controller.RelayImageEdits))
	mux.Handle("POST /v1/video/generations", relayChain(dto.InboundOpenAI, controller.RelayTaskSubmitVideo))
	mux.Handle("GET /v1/video/generations/{id}", middleware.TokenAuth(http.HandlerFunc(controller.RelayTaskGetVideo)))

	// Realtime websocket: the model rides the query string, no body to
	// distribute.
	mux.Handle("GET /v1/realtime", middleware.TokenAuth(
		middleware.ConcurrencyLimit(
			middleware.UserRateLimit(
				middleware.TokenRateLimit(http.HandlerFunc(relay.RelayRealtime))))))

	mux.Handle("GET /v1/models", middleware.TokenAuth(http.HandlerFunc(controller.ListModels)))
	mux.Handle("GET /v1beta/models", middleware.TokenReadOnlyAuth(http.HandlerFunc(controller.ListGeminiModels)))
	mux.Handle("GET /v1beta/models/{model}", middleware.TokenReadOnlyAuth(http.HandlerFunc(controller.ListGeminiModels)))

	// Dispatch the compatibility probe path before ServeMux: its wildcard
	// intersects the existing /channel/{id}/upstream-usage management route.
	probe := middleware.ResourcePlatformAuth(http.HandlerFunc(controller.ResourcePlatformProbe))
	dispatch := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/channel/test/") {
			r.SetPathValue("id", strings.TrimPrefix(r.URL.Path, "/api/channel/test/"))
			probe.ServeHTTP(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
	return web.Handler(middleware.RequestID(middleware.RequestLog(middleware.ManagementSecurity(middleware.IPRateLimit(middleware.ResourceStartupGate(dispatch))))))
}
