// Package gemini implements the Google Gemini channel adaptor: the P3.1
// representative of a "different path style" provider (per-model
// /v1beta/models/{model}:generateContent endpoints and the
// x-goog-api-key header).
package gemini

import (
	"fmt"
	"io"
	"net/http"
	"starhub/common"
	"strings"

	"starhub/relay/channel"
	"starhub/relay/dto"
)

const (
	defaultBaseURL   = "https://generativelanguage.googleapis.com"
	maxResponseBytes = 32 << 20
)

type Adaptor struct{}

// New returns the stateless Gemini adaptor.
func New() *Adaptor { return &Adaptor{} }

func (Adaptor) Name() string { return "gemini" }

func (Adaptor) NativeInboundFormat() dto.InboundFormat { return dto.InboundGemini }

func (Adaptor) ChatURL(baseURL, _, model string, stream bool) string {
	method := "generateContent"
	if stream {
		method = "streamGenerateContent?alt=sse"
	}
	return chatBase(baseURL) + "/models/" + model + ":" + method
}

func (Adaptor) ModeURL(_ string, _ channel.RelayMode) (string, error) {
	return "", channel.ErrUnsupportedMode
}

func (Adaptor) RealtimeURL(_, _ string) (string, error) {
	return "", channel.ErrUnsupportedMode
}

func (Adaptor) PrepareRequest(req *http.Request, apiKey string, _ []byte) error {
	if apiKey != "" {
		req.Header.Set("x-goog-api-key", apiKey)
	}
	return nil
}

// PreparePassthroughBody retains native content without chat-only options.
func (Adaptor) PreparePassthroughBody(body []byte, _ bool) ([]byte, error) {
	return body, nil
}

func (Adaptor) ConvertChatRequest(ir *dto.ChatRequest) ([]byte, error) {
	return dto.BuildGeminiChatRequest(ir)
}

// HandlePassthroughResponse retains the native JSON envelope.
func (Adaptor) HandlePassthroughResponse(w http.ResponseWriter, resp *http.Response, _ bool) (*dto.Usage, string, error) {
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(body) > maxResponseBytes {
		return nil, "", dto.ErrInvalidChatResponse
	}
	ir, err := dto.ParseGeminiChatResponse(body)
	if err != nil {
		return nil, "", err
	}
	contentType := resp.Header.Get("Content-Type")
	common.ObserveResponseBilling(w, common.ResponseBillingFacts{Observed: true, Complete: true, HasOutput: strings.TrimSpace(ir.OutputText()) != "", Filtered: common.FilteredFinish(ir.FinishReason)})
	if contentType == "" {
		contentType = "application/json"
	}
	w.Header().Set("Content-Type", contentType)
	w.WriteHeader(http.StatusOK)
	if _, err := w.Write(body); err != nil {
		return ir.Usage, ir.OutputText(), err
	}
	if observer, ok := w.(interface{ RecordResponseComplete() }); ok {
		observer.RecordResponseComplete()
	}
	return ir.Usage, ir.OutputText(), nil
}

// ParseChatResponse reads a non-stream Gemini response into IR.
func (Adaptor) ParseChatResponse(resp *http.Response) (*dto.ChatResponse, error) {
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	if err != nil || len(body) > maxResponseBytes {
		return nil, dto.ErrInvalidChatResponse
	}
	return dto.ParseGeminiChatResponse(body)
}

// StreamChatEvents wraps a streamGenerateContent?alt=sse response into IR
// events.
func (Adaptor) StreamChatEvents(resp *http.Response) (channel.ChatStreamReader, error) {
	return &streamReader{reader: channel.NewSSEReader(resp.Body), closer: resp.Body}, nil
}

type streamReader struct {
	reader     *channel.SSEReader
	closer     io.Closer
	nextTool   int
	usedIDs    map[string]bool
	completion dto.GeminiCompletion
}

func (s *streamReader) Next() (*dto.ChatStreamEvent, error) {
	for {
		line, err := s.reader.Next()
		if err != nil {
			if err == io.EOF && !s.completion.Complete() {
				err = io.ErrUnexpectedEOF
			}
			return nil, err
		}
		if line.Data == "" {
			continue
		}
		ev, perr := s.completion.ParseStreamPayload([]byte(line.Data))
		if perr != nil {
			return nil, perr
		}
		if s.usedIDs == nil {
			s.usedIDs = map[string]bool{}
		}
		for i := range ev.ToolCalls {
			call := &ev.ToolCalls[i]
			call.Index = s.nextTool
			s.nextTool++
			if call.ID == "" {
				for n := call.Index; ; n++ {
					call.ID = fmt.Sprintf("call_starhub_gemini_%d", n)
					if !s.usedIDs[call.ID] {
						break
					}
				}
			}
			if s.usedIDs[call.ID] {
				return nil, fmt.Errorf("duplicate Gemini function call id")
			}
			s.usedIDs[call.ID] = true
		}
		return ev, nil
	}
}

func (s *streamReader) Close() error {
	if s.closer != nil {
		return s.closer.Close()
	}
	return nil
}

func trimBase(baseURL string) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		base = defaultBaseURL
	}
	return base
}
