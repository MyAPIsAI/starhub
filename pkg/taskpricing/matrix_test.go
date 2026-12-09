package taskpricing

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"starhub/pkg/billingexpr"
)

func matrixFixture() Matrix {
	m := Matrix{Resolutions: append([]string{}, Resolutions...), VideoInputs: append([]string{}, VideoInputs...), TokenSource: "completion_tokens"}
	for _, resolution := range m.Resolutions {
		for _, input := range m.VideoInputs {
			rate := "37"
			if input == "video" {
				rate = "22"
			}
			m.Rows = append(m.Rows, MatrixRow{Resolution: resolution, VideoInput: input, Label: resolution + "-" + input, Status: "priced", BaseUSD: "0", UnitPrices: map[string]string{"tokens": rate}})
		}
	}
	return m
}

func TestMatrixEightCombinationsAndExactUnits(t *testing.T) {
	m := matrixFixture()
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, row := range m.Rows {
		amount, trace, err := m.Charge(map[string]string{"resolution": row.Resolution, "video_input": row.VideoInput, "completion_tokens": "20000"})
		want := "0.740000000"
		if row.VideoInput == "video" {
			want = "0.440000000"
		}
		if err != nil || amount.FloatString(9) != want || trace.Label != row.Label || len(trace.Items) != 1 || trace.Items[0].Unit != "million_tokens" {
			t.Fatalf("invalid charge for %s: %v %+v %v", row.Label, amount, trace, err)
		}
	}
	if _, _, err := m.Charge(map[string]string{"resolution": "unknown", "video_input": "none"}); !errors.Is(err, ErrUnsupportedSpec) {
		t.Fatalf("unknown spec was not rejected: %v", err)
	}
	if _, _, err := m.Charge(map[string]string{"resolution": "720p", "video_input": "none"}); !errors.Is(err, ErrMissingUsage) {
		t.Fatalf("missing usage was not retained: %v", err)
	}
	m.Rows[0].UnitPrices = map[string]string{"input_images": "0.000000001"}
	m.Rows[0].BaseUSD = "0.1"
	value, trace, err := m.Charge(map[string]string{"resolution": "480p", "video_input": "none", "input_images": "2"})
	if err != nil || value.FloatString(9) != "0.100000002" || len(trace.Items) != 2 {
		t.Fatalf("mixed image/base charge failed: %v %+v %v", value, trace, err)
	}
}

func TestMatrixImportScreenshotAndCanonicalStatuses(t *testing.T) {
	m := matrixFixture()
	expression := m.Expression()
	if len(expression) <= billingexpr.MaxExprLength {
		t.Fatal("fixture did not exercise the separate text budget")
	}
	if billingexpr.Validate(expression) == nil {
		t.Fatal("legacy engine unexpectedly accepted the new grammar")
	}
	parsed, err := ParseMatrixExpression(expression)
	if err != nil || parsed.Expression() != expression {
		t.Fatalf("canonical matrix did not round-trip: %v", err)
	}
	var branches []string
	for index, row := range m.Rows {
		call := fmt.Sprintf(`tier(%q, u("images_above_1_5k") * 0 + u("images_up_to_1_5k") * 0 + u("input_images") * 0 + u("tokens") * %s / 1000000)`, row.Label, row.UnitPrices["tokens"])
		if index == len(m.Rows)-1 {
			branches = append(branches, call)
		} else {
			branches = append(branches, fmt.Sprintf(`u("resolution") == %q && u("video_input") == %q ? %s`, row.Resolution, row.VideoInput, call))
		}
	}
	parsed, err = ParseMatrixExpression(strings.Join(branches, " : "))
	if err != nil || len(parsed.Rows) != 8 || parsed.Rows[7].Resolution != "4k" || len(parsed.Rows[0].UnitPrices) != 1 {
		t.Fatalf("screenshot import failed: %+v %v", parsed, err)
	}
	m.Rows[0].Status, m.Rows[0].BaseUSD, m.Rows[0].UnitPrices = "free", "0", map[string]string{"tokens": "0"}
	m.Rows[1].Status = "disabled"
	m.Rows[2].Status = "unpriced"
	parsed, err = ParseMatrixExpression(m.Expression())
	if err != nil || parsed.Rows[0].Status != "free" || parsed.Rows[1].Status != "disabled" || parsed.Rows[2].Status != "unpriced" {
		t.Fatalf("row states lost: %+v %v", parsed, err)
	}
	value, _, err := parsed.Charge(map[string]string{"resolution": "480p", "video_input": "none"})
	if err != nil || value.Sign() != 0 {
		t.Fatalf("free row required unrelated usage: %v %v", value, err)
	}
}

func TestMatrixRejectsAmbiguousAndUnsupportedImports(t *testing.T) {
	for _, expression := range []string{
		`u("resolution") == "720p" && u("video_input") == "none" ? tier("a", u("tokens") * 37 / 1000000) : tier("fallback", 0)`,
		`tier("a", u("tokens") * 37)`,
		`tier("a", u("tokens") * 37 / 1000)`,
		`tier("a", u("images_above_1_5k") * 1)`,
		`tier("a", u("unknown") * 0)`,
		`tier("a", -1)`,
		`tier("a", u("tokens") * 37 / 1000000 + u("tokens") * 2 / 1000000)`,
		strings.Repeat(" ", MaxMatrixText+1),
	} {
		if _, err := ParseMatrixExpression(expression); err == nil {
			t.Fatalf("unsafe import accepted: %s", expression)
		}
	}
	zero, err := ParseMatrixExpression(`tier("zero", u("tokens") * 0 / 1000000)`)
	if err != nil || zero.Rows[0].Status != "unpriced" {
		t.Fatalf("zero was automatically confirmed free: %+v %v", zero, err)
	}
	if _, _, err := zero.Charge(map[string]string{"resolution": "480p", "video_input": "none"}); !errors.Is(err, ErrUnsupportedSpec) {
		t.Fatalf("unconfirmed zero was billed as free: %v", err)
	}
	m := matrixFixture()
	m.Rows[1] = m.Rows[0]
	if m.Validate() == nil {
		t.Fatal("duplicate combination accepted")
	}
}
