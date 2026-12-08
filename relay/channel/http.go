package channel

import "net/http"

// HTTPClientConfigurer optionally restricts a provider's request transport.
type HTTPClientConfigurer interface {
	ConfigureHTTPClient(*http.Client) *http.Client
}

func HTTPClient(adaptor any, client *http.Client) *http.Client {
	if configurer, ok := adaptor.(HTTPClientConfigurer); ok {
		return configurer.ConfigureHTTPClient(client)
	}
	return client
}
