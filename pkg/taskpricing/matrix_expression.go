package taskpricing

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"text/scanner"
)

type matrixParser struct {
	tokens []string
	index  int
	depth  int
}

// ParseMatrixExpression accepts only bounded enum selectors and linear USD terms.
// A legacy last-tier fallback is expanded only when its combination is provable.
func ParseMatrixExpression(expression string) (*Matrix, error) {
	if len(expression) == 0 || len(expression) > MaxMatrixText {
		return nil, errors.New("matrix expression must contain 1 to 16384 bytes")
	}
	var scan scanner.Scanner
	scan.Init(strings.NewReader(expression))
	scan.Mode = scanner.ScanIdents | scanner.ScanInts | scanner.ScanFloats | scanner.ScanStrings
	var scanErr error
	scan.Error = func(_ *scanner.Scanner, message string) { scanErr = errors.New(message) }
	p := matrixParser{}
	for token := scan.Scan(); token != scanner.EOF; token = scan.Scan() {
		p.tokens = append(p.tokens, scan.TokenText())
		if len(p.tokens) > 4096 {
			return nil, errors.New("matrix expression exceeds token budget")
		}
	}
	if scanErr != nil {
		return nil, scanErr
	}
	m := &Matrix{TokenSource: "completion_tokens", Rows: []MatrixRow{}}
	var fallback *MatrixRow
	ended := false
	for p.peek() != "" {
		if len(m.Rows) >= 64 {
			return nil, errors.New("matrix expression exceeds rule budget")
		}
		conditional := p.peek() == "u" || p.peek() == "("
		var selectors map[string]string
		if conditional {
			var err error
			selectors, err = p.condition()
			if err != nil || p.take() != "?" {
				return nil, errors.New("matrix conditions must compare resolution and video_input with equality")
			}
		}
		row, reject, err := p.row()
		if err != nil {
			return nil, err
		}
		if !conditional {
			if reject {
				ended = true
			} else {
				fallback = &row
			}
			if p.peek() != "" {
				return nil, errors.New("matrix fallback must be last")
			}
			break
		}
		if reject || len(selectors) != 2 || selectors["resolution"] == "" || selectors["video_input"] == "" {
			return nil, errors.New("every matrix row needs both selector values and a named outcome")
		}
		row.Resolution, row.VideoInput = selectors["resolution"], selectors["video_input"]
		m.Rows = append(m.Rows, row)
		if p.take() != ":" || p.peek() == "" {
			return nil, errors.New("matrix rules need a final reject() or an unambiguous last tier")
		}
	}
	if fallback != nil {
		m.Resolutions, m.VideoInputs = slices.Clone(Resolutions), slices.Clone(VideoInputs)
		var missing [][2]string
		for _, resolution := range m.Resolutions {
			for _, input := range m.VideoInputs {
				found := false
				for _, row := range m.Rows {
					found = found || (row.Resolution == resolution && row.VideoInput == input)
				}
				if !found {
					missing = append(missing, [2]string{resolution, input})
				}
			}
		}
		if len(m.Rows) != 0 && len(missing) != 1 {
			return nil, errors.New("ambiguous last tier: write explicit selectors and end with reject()")
		}
		for _, combination := range missing {
			row := *fallback
			row.Resolution, row.VideoInput = combination[0], combination[1]
			if len(missing) > 1 {
				row.Label += " (" + combination[0] + "/" + combination[1] + ")"
			}
			m.Rows = append(m.Rows, row)
		}
	} else {
		if !ended {
			return nil, errors.New("matrix expression needs a terminal reject()")
		}
		for _, resolution := range Resolutions {
			for _, row := range m.Rows {
				if row.Resolution == resolution && !slices.Contains(m.Resolutions, resolution) {
					m.Resolutions = append(m.Resolutions, resolution)
				}
			}
		}
		for _, input := range VideoInputs {
			for _, row := range m.Rows {
				if row.VideoInput == input && !slices.Contains(m.VideoInputs, input) {
					m.VideoInputs = append(m.VideoInputs, input)
				}
			}
		}
	}
	if err := m.Validate(); err != nil {
		return nil, err
	}
	return m, nil
}

func (p *matrixParser) peek() string {
	if p.index >= len(p.tokens) {
		return ""
	}
	return p.tokens[p.index]
}
func (p *matrixParser) take() string {
	value := p.peek()
	if value != "" {
		p.index++
	}
	return value
}
func (p *matrixParser) expect(value string) error {
	if p.take() != value {
		return fmt.Errorf("expected %s in matrix expression", value)
	}
	return nil
}
func (p *matrixParser) quoted() (string, error) {
	raw := p.take()
	if len(raw) < 2 || raw[0] != '"' {
		return "", errors.New("matrix labels and enum values must be quoted strings")
	}
	return strconv.Unquote(raw)
}
func (p *matrixParser) usage() (string, error) {
	if p.take() != "u" || p.take() != "(" {
		return "", errors.New("expected u(\"field\")")
	}
	field, err := p.quoted()
	if err != nil || p.take() != ")" {
		return "", errors.New("invalid usage field")
	}
	return field, nil
}
func (p *matrixParser) condition() (map[string]string, error) {
	p.depth++
	defer func() { p.depth-- }()
	if p.depth > 32 {
		return nil, errors.New("matrix selector depth exceeded")
	}
	result := map[string]string{}
	for {
		if p.peek() == "(" {
			p.take()
			inner, err := p.condition()
			if err != nil || p.take() != ")" {
				return nil, errors.New("invalid selector parentheses")
			}
			for key, value := range inner {
				if _, exists := result[key]; exists {
					return nil, errors.New("duplicate matrix selector")
				}
				result[key] = value
			}
		} else {
			field, err := p.usage()
			if err != nil || p.take() != "=" || p.take() != "=" {
				return nil, errors.New("matrix selectors support enum equality only")
			}
			value, err := p.quoted()
			if err != nil || (field != "resolution" && field != "video_input") || result[field] != "" {
				return nil, errors.New("invalid or duplicate matrix selector")
			}
			result[field] = value
		}
		if p.peek() != "&" {
			break
		}
		p.take()
		if err := p.expect("&"); err != nil {
			return nil, err
		}
	}
	return result, nil
}

func (p *matrixParser) row() (MatrixRow, bool, error) {
	row := MatrixRow{Status: "unpriced", BaseUSD: "0", UnitPrices: map[string]string{}}
	function := p.take()
	if err := p.expect("("); err != nil {
		return row, false, err
	}
	if function == "reject" {
		return row, true, p.expect(")")
	}
	var err error
	row.Label, err = p.quoted()
	if err != nil {
		return row, false, err
	}
	switch function {
	case "free":
		row.Status = "free"
	case "deny":
		if err = p.expect(","); err == nil {
			row.Status, err = p.quoted()
		}
		if row.Status != "disabled" && row.Status != "unpriced" {
			err = errors.New("deny() accepts disabled or unpriced status")
		}
	case "tier":
		if err = p.expect(","); err == nil {
			err = p.cost(&row)
		}
	default:
		err = errors.New("unsupported matrix function")
	}
	if err != nil {
		return row, false, err
	}
	return row, false, p.expect(")")
}

func (p *matrixParser) cost(row *MatrixRow) error {
	for terms := 0; ; terms++ {
		if terms >= 8 {
			return errors.New("matrix row exceeds charge-item budget")
		}
		field, rate := "", ""
		if p.peek() == "u" {
			var err error
			field, err = p.usage()
			if err != nil || p.take() != "*" {
				return errors.New("usage charges need u(\"field\") * unit_price")
			}
			rate = p.take()
		} else {
			rate = p.take()
			if p.peek() == "*" {
				p.take()
				var err error
				field, err = p.usage()
				if err != nil {
					return err
				}
			}
		}
		amount, err := Amount(rate)
		if err != nil {
			return err
		}
		divisor := ""
		if p.peek() == "/" {
			p.take()
			divisor = p.take()
		}
		if field == "tokens" {
			if divisor != "1000000" && (amount.Sign() > 0 || divisor != "") {
				return errors.New("token prices must use USD per million tokens divided by 1000000")
			}
		} else if divisor != "" {
			return errors.New("only token charges use a million-unit divisor")
		}
		if field != "" && !slices.Contains([]string{"tokens", "input_images", "images_up_to_1_5k", "images_above_1_5k"}, field) {
			return errors.New("unsupported matrix usage field")
		}
		if amount.Sign() > 0 {
			row.Status = "priced"
			if field == "images_up_to_1_5k" || field == "images_above_1_5k" {
				return errors.New("output-image charges are not supported by the video contract")
			}
			if field == "" {
				if nonzeroRate(row.BaseUSD) {
					return errors.New("duplicate base charge")
				}
				row.BaseUSD = rate
			} else {
				if _, exists := row.UnitPrices[field]; exists {
					return errors.New("duplicate usage charge")
				}
				row.UnitPrices[field] = rate
			}
		}
		if p.peek() != "+" {
			return nil
		}
		p.take()
	}
}
