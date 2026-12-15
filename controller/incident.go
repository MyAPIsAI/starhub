package controller

import (
	"errors"
	"net/http"

	"starhub/common"
	"starhub/model"
)

type createIncidentRequest struct {
	Titles       model.LocalizedText `json:"titles"`
	Descriptions model.LocalizedText `json:"descriptions"`
	Title        string              `json:"title"`
	Description  string              `json:"description"`
	Severity     string              `json:"severity"`
	Component    string              `json:"component"`
}

type addIncidentUpdateRequest struct {
	Messages         model.LocalizedText `json:"messages"`
	Severity         string              `json:"severity"`
	Status           string              `json:"status"`
	Message          string              `json:"message"`
	ExpectedRevision *int64              `json:"expected_revision"`
	Public           bool                `json:"public"`
}

// CreateIncidentHandler handles POST /api/incident (AdminAuth + Audit).
func CreateIncidentHandler(w http.ResponseWriter, r *http.Request) {
	var req createIncidentRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	incident := &model.ServiceIncident{
		Titles:       req.Titles,
		Descriptions: req.Descriptions,
		Title:        req.Title,
		Description:  req.Description,
		Severity:     req.Severity,
		Component:    req.Component,
		CreatedBy:    requestUserID(r),
	}
	if err := model.CreateIncident(incident); err != nil {
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	common.ApiSuccess(w, incident)
}

// AddIncidentUpdateHandler handles PUT /api/incident/{id} (AdminAuth + Audit).
func AddIncidentUpdateHandler(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	var req addIncidentUpdateRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	if req.ExpectedRevision == nil || *req.ExpectedRevision < 0 {
		common.ApiError(w, 400, "expected_revision is required and must be nonnegative")
		return
	}
	update := &model.ServiceIncidentUpdate{
		Messages:   req.Messages,
		Severity:   req.Severity,
		IncidentID: id,
		Status:     req.Status,
		Message:    req.Message,
		Public:     req.Public,
		CreatedBy:  requestUserID(r),
	}
	if err := model.AddIncidentUpdateIfRevision(update, *req.ExpectedRevision); err != nil {
		if errors.Is(err, model.ErrIncidentConflict) {
			common.ApiError(w, 409, err.Error())
			return
		}
		common.ApiError(w, http.StatusBadRequest, err.Error())
		return
	}
	common.ApiSuccess(w, update)
}

// ListIncidentsHandler handles GET /api/incident (AdminAuth).
func ListIncidentsHandler(w http.ResponseWriter, r *http.Request) {
	incidents, err := model.ListIncidentSummaries(20)
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, "incident list unavailable")
		return
	}
	common.ApiSuccess(w, incidents)
}

// GetIncidentHandler handles GET /api/incident/{id} (AdminAuth).
func GetIncidentHandler(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r, "id")
	if !ok {
		return
	}
	incident, updates, err := model.GetIncident(id)
	if err != nil {
		if errors.Is(err, model.ErrIncidentNotFound) {
			common.ApiError(w, http.StatusNotFound, "incident not found")
		} else {
			common.ApiError(w, http.StatusInternalServerError, "incident history unavailable")
		}
		return
	}
	common.ApiSuccess(w, map[string]any{
		"incident": incident,
		"updates":  updates,
	})
}

// PublicIncidentsHandler handles GET /api/status/incidents (public, no auth).
func PublicIncidentsHandler(w http.ResponseWriter, r *http.Request) {
	incidents, err := model.ListPublicIncidentSummaries()
	if err != nil {
		common.ApiError(w, http.StatusInternalServerError, "incident list unavailable")
		return
	}
	common.ApiSuccess(w, incidents)
}
