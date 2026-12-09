package relay

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"slices"
	"strconv"
	"strings"

	"starhub/common"
	"starhub/model"
	"starhub/pkg/taskpricing"
	"starhub/relay/dto"
)

type VideoPolicyEvidence struct {
	MatchedTier  string                   `json:"matched_tier,omitempty"`
	Items        []taskpricing.ChargeItem `json:"items,omitempty"`
	Sources      map[string]string        `json:"sources,omitempty"`
	Facts        map[string]string        `json:"facts"`
	Status       string                   `json:"status"`
	RefundReason string                   `json:"refund_reason,omitempty"`
	CappedUSD    string                   `json:"capped_usd,omitempty"`
}

func ValidateVideoPolicyRequest(pd *PriceData, request *dto.TaskRequest) error {
	if pd.TaskPolicy == nil {
		return nil
	}
	policy := pd.TaskPolicy
	if err := policy.Validate(); err != nil {
		return err
	}
	if request.N != 1 || request.N > policy.MaxOutputs || request.Seconds < 1 || request.Seconds > policy.MaxSeconds {
		return errors.New("video request exceeds this contract's duration or single-output limits")
	}
	if policy.Schema == 2 {
		facts, err := VideoSpecFacts(request)
		if err != nil {
			return err
		}
		normalized, err := policy.Normalized()
		if err != nil {
			return err
		}
		_, err = normalized.Matrix.Select(facts)
		return err
	}
	names, err := policy.RequiredFacts()
	if err != nil {
		return err
	}
	for _, name := range names {
		if name == "height" && VideoRequestFacts(pd, request)[name] == "" {
			return errors.New("this pricing rule requires an explicit width x height size")
		}
	}
	return nil
}

func VideoRequestFacts(pd *PriceData, request *dto.TaskRequest) map[string]string {
	facts := map[string]string{"n": strconv.Itoa(request.N), "task_status": "1"}
	if pd.TaskPolicy.Schema == 2 {
		if spec, err := VideoSpecFacts(request); err == nil {
			for name, value := range spec {
				facts[name] = value
			}
		}
	}
	if pd.TaskPolicy.DurationSource == "request" {
		facts["seconds"] = strconv.Itoa(request.Seconds)
		facts["total_output_seconds"] = strconv.Itoa(request.Seconds * request.N)
	}
	parts := strings.Split(request.Size, "x")
	if len(parts) == 2 {
		if height, err := strconv.Atoi(parts[1]); err == nil && height > 0 && height <= 16384 {
			facts["height"] = strconv.Itoa(height)
		}
	}
	return facts
}

// VideoReservation covers the final contract cap, not a provider output hint.
func VideoReservation(pd *PriceData) (int64, error) {
	if pd.TaskPolicy == nil {
		return 0, errors.New("video contract is missing")
	}
	policy := pd.TaskPolicy
	if err := policy.Validate(); err != nil {
		return 0, err
	}
	if policy.Mode == "per_request" {
		value, _, err := VideoPolicyCharge(pd, map[string]string{}, "succeeded", "")
		return value, err
	}
	amount, err := common.ParseUSDNano(policy.MaxChargeUSD)
	if err != nil || !amount.IsInt64() || amount.Int64() > common.MaxNanoPerRequest {
		return 0, errors.New("invalid video reservation cap")
	}
	return amount.Int64(), nil
}

func VideoReservationForFacts(pd *PriceData, facts map[string]string) (int64, error) {
	if pd.TaskPolicy != nil && pd.TaskPolicy.Schema == 2 {
		if err := pd.TaskPolicy.Validate(); err != nil {
			return 0, err
		}
		if pd.AmountUnit != common.MoneyUnitNano {
			return 0, errors.New("matrix reservation requires nano-USD")
		}
		normalized, err := pd.TaskPolicy.Normalized()
		if err != nil {
			return 0, err
		}
		row, err := normalized.Matrix.Select(facts)
		if err != nil {
			return 0, err
		}
		if row.Status == "free" {
			return 0, nil
		}
	}
	return VideoReservation(pd)
}

func VideoPolicyCharge(pd *PriceData, facts map[string]string, status, refund string) (int64, *VideoPolicyEvidence, error) {
	if pd.TaskPolicy == nil || pd.AmountUnit != common.MoneyUnitNano {
		return 0, nil, errors.New("unsupported video monetary contract")
	}
	policy := pd.TaskPolicy
	if err := policy.Validate(); err != nil {
		return 0, nil, err
	}
	if status != "succeeded" && status != "failed" && status != "cancelled" {
		return 0, nil, errors.New("video settlement requires a terminal generation status")
	}
	evidence := &VideoPolicyEvidence{Facts: facts, Status: status, RefundReason: refund}
	if policy.Schema == 2 {
		normalized, _ := policy.Normalized()
		if row, err := normalized.Matrix.Select(facts); err == nil {
			evidence.MatchedTier = row.Label
		}
	}
	if evidence.RefundReason == "" && status == "failed" && policy.OnFailure == "refund" {
		evidence.RefundReason = "video_failed_refund"
	}
	if evidence.RefundReason == "" && status == "cancelled" && policy.OnCancel == "refund" {
		evidence.RefundReason = "video_cancelled_refund"
	}
	evidence.Sources = map[string]string{}
	for name := range facts {
		source := "upstream"
		switch name {
		case "n", "height", "resolution", "video_input", "input_images":
			source = "request"
		case "task_status", "output_count":
			source = "observed_outcome"
		case "seconds", "total_output_seconds":
			source = policy.DurationSource
		}
		evidence.Sources[name] = source
	}
	if refund != "" || (status == "failed" && policy.OnFailure == "refund") || (status == "cancelled" && policy.OnCancel == "refund") {
		return 0, evidence, nil
	}
	var usd *big.Rat
	var err error
	if policy.Schema == 2 {
		var trace *taskpricing.MatrixTrace
		usd, trace, err = policy.MatrixCharge(facts)
		if err == nil {
			evidence.MatchedTier, evidence.Items = trace.Label, trace.Items
		}
	} else {
		usd, err = policy.BaseUSD(facts)
	}
	if err != nil {
		return 0, nil, err
	}
	usd.Mul(usd, nanoEffectiveRatio(pd))
	if policy.MaxChargeUSD != "" {
		cap, _ := new(big.Rat).SetString(policy.MaxChargeUSD)
		if usd.Cmp(cap) > 0 {
			evidence.CappedUSD = new(big.Rat).Sub(usd, cap).FloatString(9)
			usd = cap
		}
	}
	nano := new(big.Rat).Mul(usd, big.NewRat(common.NanoPerUSD, 1))
	if nano.Cmp(big.NewRat(common.MaxNanoPerRequest, 1)) > 0 {
		return 0, nil, errors.New("video fee exceeds the request monetary limit")
	}
	return roundNanoPrice(nano), evidence, nil
}

func VideoTaskPrice(task *model.Task) (*PriceData, error) {
	var snapshot struct {
		Version   int       `json:"version"`
		PriceData PriceData `json:"price_data"`
	}
	if json.Unmarshal([]byte(task.PricingMeta), &snapshot) != nil || snapshot.PriceData.TaskPolicy == nil || (snapshot.Version != 4 && snapshot.Version != 5) || (snapshot.Version == 5) != (snapshot.PriceData.TaskPolicy.Schema == 2) || snapshot.PriceData.AmountUnit != common.MoneyUnitNano || !common.IsNanoReservationID(task.QuotaReservationID) {
		return nil, errors.New("invalid frozen video pricing snapshot")
	}
	if err := snapshot.PriceData.TaskPolicy.Validate(); err != nil {
		return nil, err
	}
	return &snapshot.PriceData, nil
}

func EncodeVideoBillingEvidence(price *PriceData, video *VideoPolicyEvidence) (string, error) {
	entry := &model.Log{}
	if err := setBillingEvidence(entry, BillingEvidence{Version: 1, Kind: "video_policy", Price: *price, Video: video}); err != nil {
		return "", err
	}
	return entry.BillingEvidence, nil
}

func VideoResultFacts(pd *PriceData, request *dto.TaskRequest, result *dto.TaskResult) (map[string]string, error) {
	facts := VideoRequestFacts(pd, request)
	needed, err := pd.TaskPolicy.RequiredFactsFor(facts)
	if err != nil {
		return facts, err
	}
	for name, value := range result.BillingFacts {
		token := name == "prompt_tokens" || name == "completion_tokens" || name == "total_tokens"
		duration := name == "seconds" || name == "total_output_seconds"
		if (token && (slices.Contains(needed, name) || slices.Contains(needed, "total_tokens"))) ||
			(duration && pd.TaskPolicy.DurationSource == "upstream" && (slices.Contains(needed, "seconds") || slices.Contains(needed, "total_output_seconds"))) {
			facts[name] = value
		}
	}
	// Request prices use frozen request facts even if a provider reports another duration.
	if pd.TaskPolicy.DurationSource == "request" {
		facts["seconds"] = strconv.Itoa(request.Seconds)
		facts["total_output_seconds"] = strconv.Itoa(request.Seconds * request.N)
	} else if result.Seconds > 0 {
		facts["seconds"] = strconv.Itoa(result.Seconds)
		facts["total_output_seconds"] = strconv.Itoa(result.Seconds)
	}
	if result.Status == "succeeded" {
		if len(result.Outputs) != 1 {
			return facts, fmt.Errorf("%w: video contract requires exactly one delivered output", taskpricing.ErrInvalidUsage)
		}
		facts["output_count"] = "1"
	} else {
		facts["output_count"] = "0"
	}
	facts["n"] = strconv.Itoa(request.N)
	facts["task_status"] = "0"
	if result.Status == "succeeded" {
		facts["task_status"] = "1"
	} else if result.Status == "cancelled" {
		facts["task_status"] = "0.5"
	}
	if input, ok := facts["prompt_tokens"]; ok {
		if output, ok := facts["completion_tokens"]; ok {
			i, e1 := strconv.ParseInt(input, 10, 64)
			o, e2 := strconv.ParseInt(output, 10, 64)
			if e1 != nil || e2 != nil || i < 0 || o < 0 || i > 1<<53-1-o {
				return facts, fmt.Errorf("%w: invalid video token facts", taskpricing.ErrInvalidUsage)
			}
			facts["total_tokens"] = strconv.FormatInt(i+o, 10)
		}
	}
	return facts, nil
}
