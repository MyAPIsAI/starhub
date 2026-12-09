package taskpricing

import (
	"errors"
	"fmt"
	"math/big"
	"slices"
	"sort"
	"strconv"
	"strings"
)

const MatrixEngine = "task-matrix-v2"
const MaxMatrixText = 16384

var Resolutions = []string{"480p", "720p", "1080p", "4k"}
var VideoInputs = []string{"none", "video"}
var ErrUnsupportedSpec = errors.New("video combination is unpriced or unsupported")

type Matrix struct {
	Resolutions []string    `json:"resolutions"`
	VideoInputs []string    `json:"video_inputs"`
	TokenSource string      `json:"token_source"`
	Rows        []MatrixRow `json:"rows"`
}

type MatrixRow struct {
	Resolution string            `json:"resolution"`
	VideoInput string            `json:"video_input"`
	Label      string            `json:"label"`
	Status     string            `json:"status"`
	UnitPrices map[string]string `json:"unit_prices"`
	BaseUSD    string            `json:"base_usd"`
}

type ChargeItem struct {
	Field    string `json:"field"`
	Quantity string `json:"quantity"`
	Unit     string `json:"unit"`
	UnitUSD  string `json:"unit_usd"`
	USD      string `json:"usd"`
}

type MatrixTrace struct {
	Label string       `json:"label"`
	Items []ChargeItem `json:"items"`
}

func (m Matrix) Validate() error {
	if m.TokenSource != "completion_tokens" || len(m.Resolutions) < 1 || len(m.Resolutions) > 4 || len(m.VideoInputs) < 1 || len(m.VideoInputs) > 2 || len(m.Rows) != len(m.Resolutions)*len(m.VideoInputs) {
		return errors.New("matrix needs supported dimensions, every combination and an explicit completion_tokens source")
	}
	for _, dimension := range []struct{ values, allowed []string }{{m.Resolutions, Resolutions}, {m.VideoInputs, VideoInputs}} {
		seen := map[string]bool{}
		for _, value := range dimension.values {
			if seen[value] || !slices.Contains(dimension.allowed, value) {
				return errors.New("invalid or duplicate matrix dimension")
			}
			seen[value] = true
		}
	}
	seen, labels := map[string]bool{}, map[string]bool{}
	for _, row := range m.Rows {
		key := row.Resolution + "/" + row.VideoInput
		if seen[key] || !slices.Contains(m.Resolutions, row.Resolution) || !slices.Contains(m.VideoInputs, row.VideoInput) || strings.TrimSpace(row.Label) != row.Label || row.Label == "" || len(row.Label) > 96 || strings.ContainsAny(row.Label, "\x00\r\n\t") || labels[row.Label] {
			return errors.New("invalid, missing or duplicate matrix combination or label")
		}
		seen[key], labels[row.Label] = true, true
		if !slices.Contains([]string{"priced", "free", "disabled", "unpriced"}, row.Status) {
			return errors.New("invalid matrix row status")
		}
		positive := false
		for field, raw := range row.UnitPrices {
			if field != "tokens" && field != "input_images" {
				return fmt.Errorf("unsupported video charge field %s", field)
			}
			if raw == "" && (row.Status == "unpriced" || row.Status == "disabled") {
				continue
			}
			value, err := Amount(raw)
			if err != nil {
				return err
			}
			positive = positive || value.Sign() > 0
		}
		if row.BaseUSD != "" || row.Status == "priced" || row.Status == "free" {
			value, err := Amount(row.BaseUSD)
			if err != nil {
				return err
			}
			positive = positive || value.Sign() > 0
		}
		if row.Status == "free" && positive {
			return errors.New("a confirmed free row cannot contain positive prices")
		}
		if row.Status == "priced" && !positive {
			return errors.New("zero-priced rows must explicitly be confirmed free or remain unpriced")
		}
	}
	return nil
}

func (m Matrix) Select(facts map[string]string) (*MatrixRow, error) {
	resolution, hasResolution := facts["resolution"]
	input, hasInput := facts["video_input"]
	if !hasResolution || !hasInput {
		return nil, fmt.Errorf("%w: resolution and video_input", ErrMissingUsage)
	}
	for _, row := range m.Rows {
		if row.Resolution == resolution && row.VideoInput == input {
			if row.Status != "priced" && row.Status != "free" {
				return nil, fmt.Errorf("%w: %s (%s)", ErrUnsupportedSpec, row.Label, row.Status)
			}
			return &row, nil
		}
	}
	return nil, ErrUnsupportedSpec
}

func (m Matrix) Required(facts map[string]string) ([]string, error) {
	rows := m.Rows
	if facts != nil {
		row, err := m.Select(facts)
		if err != nil {
			return nil, err
		}
		rows = []MatrixRow{*row}
	}
	names := map[string]bool{"resolution": true, "video_input": true}
	for _, row := range rows {
		if row.Status != "priced" {
			continue
		}
		for field, raw := range row.UnitPrices {
			if !nonzeroRate(raw) {
				continue
			}
			if field == "tokens" {
				field = m.TokenSource
			}
			names[field] = true
		}
	}
	result := make([]string, 0, len(names))
	for name := range names {
		result = append(result, name)
	}
	sort.Strings(result)
	return result, nil
}

func (m Matrix) Charge(facts map[string]string) (*big.Rat, *MatrixTrace, error) {
	row, err := m.Select(facts)
	if err != nil {
		return nil, nil, err
	}
	trace := &MatrixTrace{Label: row.Label, Items: []ChargeItem{}}
	result := new(big.Rat)
	if row.Status == "free" {
		return result, trace, nil
	}
	base, _ := Amount(row.BaseUSD)
	result.Set(base)
	if base.Sign() > 0 {
		trace.Items = append(trace.Items, ChargeItem{Field: "base", Quantity: "1", Unit: "task", UnitUSD: row.BaseUSD, USD: exactMatrixUSD(base)})
	}
	for _, field := range []string{"tokens", "input_images"} {
		rate := row.UnitPrices[field]
		if !nonzeroRate(rate) {
			continue
		}
		name, unit, divisor := field, "image", int64(1)
		if field == "tokens" {
			name, unit, divisor = m.TokenSource, "million_tokens", 1000000
		}
		raw, exists := facts[name]
		if !exists {
			return nil, nil, fmt.Errorf("%w: %s", ErrMissingUsage, name)
		}
		quantity, parseErr := strconv.ParseInt(raw, 10, 64)
		limit := int64(1<<53 - 1)
		if field == "input_images" {
			limit = 64
		}
		if parseErr != nil || quantity < 0 || quantity > limit || strconv.FormatInt(quantity, 10) != raw {
			return nil, nil, fmt.Errorf("%w: %s", ErrInvalidUsage, name)
		}
		price, _ := Amount(rate)
		amount := new(big.Rat).Mul(price, big.NewRat(quantity, divisor))
		result.Add(result, amount)
		trace.Items = append(trace.Items, ChargeItem{Field: name, Quantity: raw, Unit: unit, UnitUSD: rate, USD: exactMatrixUSD(amount)})
	}
	return result, trace, nil
}

func exactMatrixUSD(amount *big.Rat) string {
	return strings.TrimSuffix(strings.TrimRight(amount.FloatString(15), "0"), ".")
}

func (m Matrix) Expression() string {
	var branches []string
	for _, row := range m.Rows {
		condition := fmt.Sprintf("u(\"resolution\") == %s && u(\"video_input\") == %s", strconv.Quote(row.Resolution), strconv.Quote(row.VideoInput))
		var call string
		switch row.Status {
		case "free":
			call = "free(" + strconv.Quote(row.Label) + ")"
		case "disabled", "unpriced":
			call = "deny(" + strconv.Quote(row.Label) + ", " + strconv.Quote(row.Status) + ")"
		default:
			var terms []string
			for _, field := range []string{"tokens", "input_images"} {
				if raw := row.UnitPrices[field]; nonzeroRate(raw) {
					term := "u(" + strconv.Quote(field) + ") * " + raw
					if field == "tokens" {
						term += " / 1000000"
					}
					terms = append(terms, term)
				}
			}
			if nonzeroRate(row.BaseUSD) {
				terms = append(terms, row.BaseUSD)
			}
			call = "tier(" + strconv.Quote(row.Label) + ", " + strings.Join(terms, " + ") + ")"
		}
		branches = append(branches, condition+" ? "+call)
	}
	return strings.Join(branches, " : ") + " : reject()"
}
