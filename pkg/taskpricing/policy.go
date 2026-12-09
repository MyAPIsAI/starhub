// Package taskpricing defines immutable, explicit video billing contracts.
package taskpricing

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"regexp"
	"strings"

	"starhub/common"
	"starhub/pkg/billingexpr"
)

const Schema = 2
const Engine = "decimal-v1"

var ErrMissingUsage = errors.New("required billing facts are missing")
var ErrInvalidUsage = errors.New("billing facts are invalid")
var amountPattern = regexp.MustCompile(`^(0|[1-9][0-9]*)(\.[0-9]{1,9})?$`)

type Policy struct {
	Schema           int     `json:"schema"`
	Revision         int64   `json:"revision"`
	Mode             string  `json:"mode"`
	Currency         string  `json:"currency"`
	PerRequestUSD    string  `json:"per_request_usd,omitempty"`
	InputPerM        *string `json:"input_per_m,omitempty"`
	OutputPerM       *string `json:"output_per_m,omitempty"`
	Expression       string  `json:"expression,omitempty"`
	Engine           string  `json:"engine,omitempty"`
	Matrix           *Matrix `json:"matrix,omitempty"`
	MaxChargeUSD     string  `json:"max_charge_usd,omitempty"`
	DurationSource   string  `json:"duration_source"`
	MaxSeconds       int     `json:"max_seconds"`
	MaxOutputs       int     `json:"max_outputs"`
	UsageWaitSeconds int     `json:"usage_wait_seconds"`
	OnFailure        string  `json:"on_failure"`
	OnCancel         string  `json:"on_cancel"`
}

func Variables() []string {
	return []string{"prompt_tokens", "completion_tokens", "total_tokens", "seconds", "n", "task_status", "total_output_seconds", "output_count", "height"}
}

func Amount(raw string) (*big.Rat, error) {
	if len(raw) > 24 || !amountPattern.MatchString(raw) {
		return nil, errors.New("amount must be a nonnegative USD decimal with at most nine places")
	}
	value, ok := new(big.Rat).SetString(raw)
	if !ok || value.Cmp(big.NewRat(1000000000, 1)) > 0 {
		return nil, errors.New("amount is outside safe bounds")
	}
	return value, nil
}

func (p Policy) Validate() error {
	if (p.Schema != 1 && p.Schema != Schema) || p.Revision < 0 || p.Revision > 1<<53-1 || p.Currency != "USD" || p.MaxSeconds < 1 || p.MaxSeconds > 60 || p.MaxOutputs != 1 || p.UsageWaitSeconds < 60 || p.UsageWaitSeconds > 86400 {
		return errors.New("unsupported video policy schema, currency, limits or usage deadline; this schema supports one output per task")
	}
	if p.DurationSource != "request" && p.DurationSource != "upstream" {
		return errors.New("select request or upstream duration")
	}
	for _, rule := range []string{p.OnFailure, p.OnCancel} {
		if rule != "refund" && rule != "usage" {
			return errors.New("invalid terminal charge policy")
		}
	}
	if p.MaxChargeUSD != "" {
		value, err := Amount(p.MaxChargeUSD)
		if err != nil || value.Cmp(big.NewRat(common.MaxNanoPerRequest, common.NanoPerUSD)) > 0 {
			return errors.New("maximum final charge exceeds the request monetary limit")
		}
	}
	if p.Schema == 2 {
		if p.Mode != "expression" || p.Engine != MatrixEngine || p.MaxChargeUSD == "" || p.PerRequestUSD != "" || p.InputPerM != nil || p.OutputPerM != nil {
			return errors.New("schema 2 requires a task matrix, an explicit final cap and no competing rates")
		}
		normalized, err := p.Normalized()
		if err != nil {
			return err
		}
		if p.OnFailure == "usage" || p.OnCancel == "usage" {
			for _, row := range normalized.Matrix.Rows {
				if row.Status == "priced" && !nonzeroRate(row.UnitPrices["tokens"]) {
					return errors.New("terminal matrix usage charges require measured tokens in every priced row")
				}
			}
		}
		return nil
	}
	if p.Matrix != nil {
		return errors.New("schema 1 cannot contain a matrix")
	}
	switch p.Mode {
	case "per_request":
		if _, err := Amount(p.PerRequestUSD); err != nil {
			return err
		}
		if p.InputPerM != nil || p.OutputPerM != nil || p.Expression != "" || p.Engine != "" || p.OnFailure != "refund" || p.OnCancel != "refund" {
			return errors.New("per-request mode must have only a fixed task price and refund failed/cancelled tasks")
		}
	case "per_token":
		if (p.InputPerM == nil && p.OutputPerM == nil) || p.PerRequestUSD != "" || p.Expression != "" || p.Engine != "" || p.MaxChargeUSD == "" {
			return errors.New("token mode needs explicit applicable rates and a maximum final charge")
		}
		for _, rate := range []*string{p.InputPerM, p.OutputPerM} {
			if rate != nil {
				if _, err := Amount(*rate); err != nil {
					return err
				}
			}
		}
	case "expression":
		if p.Engine != Engine || p.Expression == "" || p.InputPerM != nil || p.OutputPerM != nil || p.PerRequestUSD != "" || p.MaxChargeUSD == "" {
			return errors.New("expression mode needs a decimal engine and a maximum final charge")
		}
		if err := billingexpr.ValidateVariables(p.Expression, Variables()...); err != nil {
			return err
		}
		ceilings := map[string]string{"prompt_tokens": "9007199254740991", "completion_tokens": "9007199254740991", "total_tokens": "9007199254740991", "seconds": "60", "n": "1", "task_status": "1", "total_output_seconds": "60", "output_count": "1", "height": "16384"}
		if err := billingexpr.ValidateNonnegative(p.Expression, ceilings); err != nil {
			return err
		}
		if p.OnFailure == "usage" || p.OnCancel == "usage" {
			names, _ := p.RequiredFacts()
			measured := false
			for _, name := range names {
				if name == "prompt_tokens" || name == "completion_tokens" || name == "total_tokens" || name == "output_count" {
					measured = true
				}
				if name == "seconds" || name == "total_output_seconds" {
					if p.DurationSource != "upstream" {
						return errors.New("terminal usage charges require measured upstream duration")
					}
					measured = true
				}
			}
			if !measured {
				return errors.New("terminal usage charges need a measured usage variable")
			}
		}
	default:
		return errors.New("unsupported video billing mode")
	}
	return nil
}

func Decode(raw string) (map[string]Policy, error) {
	if len(raw) > 1<<20 {
		return nil, errors.New("video policy map exceeds one megabyte")
	}
	decoder := json.NewDecoder(strings.NewReader(raw))
	decoder.DisallowUnknownFields()
	var result map[string]Policy
	if err := decoder.Decode(&result); err != nil {
		return nil, err
	}
	if result == nil || len(result) > 1000 {
		return nil, errors.New("video policies must be a bounded model object")
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return nil, errors.New("trailing policy data")
	}
	for name, policy := range result {
		if name == "" || len(name) > 128 || strings.TrimSpace(name) != name || strings.ContainsAny(name, "\x00\r\n\t") {
			return nil, errors.New("invalid video policy model")
		}
		if err := policy.Validate(); err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		policy, err := policy.Normalized()
		if err != nil {
			return nil, err
		}
		result[name] = policy
	}
	return result, nil
}

func (p Policy) RequiredFacts() ([]string, error) {
	return p.RequiredFactsFor(nil)
}

func (p Policy) RequiredFactsFor(facts map[string]string) ([]string, error) {
	if p.Schema == 2 {
		normalized, err := p.Normalized()
		if err != nil {
			return nil, err
		}
		return normalized.Matrix.Required(facts)
	}
	switch p.Mode {
	case "per_token":
		var names []string
		if p.InputPerM != nil && nonzeroRate(*p.InputPerM) {
			names = append(names, "prompt_tokens")
		}
		if p.OutputPerM != nil && nonzeroRate(*p.OutputPerM) {
			names = append(names, "completion_tokens")
		}
		return names, nil
	case "expression":
		return billingexpr.Variables(p.Expression)
	default:
		return nil, nil
	}
}

// BaseUSD never fills a missing fact with zero or imports a legacy tariff.
func (p Policy) BaseUSD(facts map[string]string) (*big.Rat, error) {
	if err := p.Validate(); err != nil {
		return nil, err
	}
	if p.Schema == 2 {
		value, _, err := p.MatrixCharge(facts)
		return value, err
	}
	needed, err := p.RequiredFacts()
	if err != nil {
		return nil, err
	}
	for _, name := range needed {
		if _, exists := facts[name]; !exists {
			return nil, fmt.Errorf("%w: %s", ErrMissingUsage, name)
		}
	}
	for name, raw := range facts {
		value, ok := new(big.Rat).SetString(raw)
		if len(raw) > 64 || !ok || value.Sign() < 0 || value.Cmp(big.NewRat(1<<53-1, 1)) > 0 {
			return nil, fmt.Errorf("%w: %s", ErrInvalidUsage, name)
		}
		if name == "prompt_tokens" || name == "completion_tokens" || name == "total_tokens" || name == "n" || name == "output_count" || name == "height" {
			if !value.IsInt() {
				return nil, fmt.Errorf("%w: %s must be an integer", ErrInvalidUsage, name)
			}
		}
		limit := int64(1<<53 - 1)
		switch name {
		case "seconds", "total_output_seconds":
			limit = 60
		case "n", "output_count":
			limit = 1
		case "height":
			limit = 16384
		case "task_status":
			limit = 1
		}
		if value.Cmp(big.NewRat(limit, 1)) > 0 {
			return nil, fmt.Errorf("%w: %s exceeds its schema bound", ErrInvalidUsage, name)
		}
	}
	if p.Mode == "per_request" {
		return Amount(p.PerRequestUSD)
	}
	if p.Mode == "expression" {
		value, err := billingexpr.EvalDecimal(p.Expression, facts)
		if err != nil {
			return nil, err
		}
		if value.Sign() < 0 {
			return nil, errors.New("expression produced a negative charge")
		}
		return value, nil
	}
	result := new(big.Rat)
	for name, rate := range map[string]*string{"prompt_tokens": p.InputPerM, "completion_tokens": p.OutputPerM} {
		if rate == nil || !nonzeroRate(*rate) {
			continue
		}
		quantity, _ := new(big.Rat).SetString(facts[name])
		price, _ := Amount(*rate)
		result.Add(result, new(big.Rat).Mul(quantity, price))
	}
	return result.Quo(result, big.NewRat(1000000, 1)), nil
}

func nonzeroRate(raw string) bool { value, err := Amount(raw); return err == nil && value.Sign() != 0 }

// Normalized produces the single execution representation for a matrix policy.
func (p Policy) Normalized() (Policy, error) {
	if p.Schema != 2 {
		return p, nil
	}
	if p.Matrix == nil {
		matrix, err := ParseMatrixExpression(p.Expression)
		if err != nil {
			return p, err
		}
		p.Matrix = matrix
	} else {
		if err := p.Matrix.Validate(); err != nil {
			return p, err
		}
		if p.Expression != "" && p.Expression != p.Matrix.Expression() {
			return p, errors.New("matrix and expression disagree; submit one draft representation")
		}
	}
	p.Expression = p.Matrix.Expression()
	if len(p.Expression) > MaxMatrixText {
		return p, errors.New("matrix expression exceeds its text budget")
	}
	return p, nil
}

func (p Policy) MatrixCharge(facts map[string]string) (*big.Rat, *MatrixTrace, error) {
	if err := p.Validate(); err != nil {
		return nil, nil, err
	}
	normalized, err := p.Normalized()
	if err != nil {
		return nil, nil, err
	}
	if normalized.Matrix == nil {
		return nil, nil, errors.New("matrix contract is missing")
	}
	return normalized.Matrix.Charge(facts)
}
