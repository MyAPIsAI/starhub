package metric

import (
	"bytes"
	"encoding/json"
	"fmt"
)

// ProductionRequestModes describes the entire confirmed business population,
// independently of usage, latency eligibility, and input scope. Content counters
// apply only to streams. Missing legacy evidence must remain nil, not zero.
type ProductionRequestModes struct {
	Schema            int   `json:"schema"`
	Stream            int64 `json:"stream"`
	Nonstream         int64 `json:"nonstream"`
	Unknown           int64 `json:"unknown"`
	FirstToken        int64 `json:"first_token"`
	FirstTokenMissing int64 `json:"first_token_missing"`
	TimingUnknown     int64 `json:"timing_unknown"`
	StreamInterrupted int64 `json:"stream_interrupted"`
}

func (m *ProductionRequestModes) UnmarshalJSON(data []byte) error {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return err
	}
	for _, key := range []string{"schema", "stream", "nonstream", "unknown", "first_token", "first_token_missing", "timing_unknown", "stream_interrupted"} {
		if raw, ok := fields[key]; !ok || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
			return fmt.Errorf("missing request mode field %s", key)
		}
	}
	type modes ProductionRequestModes
	var decoded modes
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	*m = ProductionRequestModes(decoded)
	return nil
}

// ValidateRequestModes preserves legacy evidence while rejecting partial or
// inconsistent mode populations before they can assert healthy coverage.
func (h *ProductionHealth) ValidateRequestModes(counts ProductionCounts) error {
	if h == nil || h.RequestModes == nil {
		return nil
	}
	if h.N != counts.N {
		return fmt.Errorf("request mode health population differs from production")
	}
	m := h.RequestModes
	if err := m.Validate(counts.N); err != nil {
		return err
	}
	if m.FirstToken > h.FirstToken || m.FirstTokenMissing > h.FirstTokenMissing || m.TimingUnknown > h.TimingUnknown || m.StreamInterrupted > h.StreamInterrupted {
		return fmt.Errorf("request mode content counts exceed health counts")
	}
	return nil
}

func (m ProductionRequestModes) Validate(n int64) error {
	if m.Schema != 1 || n < 0 {
		return fmt.Errorf("invalid request mode contract")
	}
	for _, value := range []int64{m.Stream, m.Nonstream, m.Unknown, m.FirstToken, m.FirstTokenMissing, m.TimingUnknown, m.StreamInterrupted} {
		if value < 0 || value > n {
			return fmt.Errorf("invalid request mode count")
		}
	}
	if m.Nonstream > n-m.Stream || m.Unknown != n-m.Stream-m.Nonstream || m.FirstToken > m.Stream || m.FirstTokenMissing > m.Stream-m.FirstToken || m.TimingUnknown != m.Stream-m.FirstToken-m.FirstTokenMissing || m.StreamInterrupted > m.FirstToken {
		return fmt.Errorf("inconsistent request mode population")
	}
	return nil
}
