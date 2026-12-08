// Package azure implements deployment-based Azure OpenAI chat transport.
package azure

import (
	"net/http"
	"net/url"

	"starhub/relay/channel"
	"starhub/relay/channel/openai"
)

type Adaptor struct {
	openai.Adaptor
	apiVersion string
}

func New(version string) (*Adaptor, error) {
	version, err := NormalizeAPIVersion(version)
	if err != nil {
		return nil, err
	}
	return &Adaptor{apiVersion: version}, nil
}

func (Adaptor) Name() string { return "azure" }

func (a Adaptor) ChatURL(baseURL, _, model string, _ bool) string {
	base, err := NormalizeBaseURL(baseURL)
	if err != nil || ValidateDeployment(model) != nil {
		return ""
	}
	query := url.Values{"api-version": []string{a.apiVersion}}
	return base + "/openai/deployments/" + url.PathEscape(model) + "/chat/completions?" + query.Encode()
}

func (Adaptor) PrepareRequest(req *http.Request, key string, _ []byte) error {
	req.Header.Del("Authorization")
	req.Header.Set("api-key", key)
	return nil
}

func (Adaptor) ModeURL(string, channel.RelayMode) (string, error) {
	return "", channel.ErrUnsupportedMode
}

func (Adaptor) RealtimeURL(string, string) (string, error) {
	return "", channel.ErrUnsupportedMode
}

var _ channel.ChatAdaptor = (*Adaptor)(nil)

// Azure API keys must never follow redirects, including cross-origin redirects.
func (Adaptor) ConfigureHTTPClient(client *http.Client) *http.Client {
	copy := *client
	copy.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &copy
}
