package common

import (
	"net/http"
	"net/url"
	"strconv"
)

var RelayRouteHeaderNames = []string{"X-Actual-Model", "X-Model-Vendor", "X-Fallback", "X-MyAPIs-Actual-Model", "X-MyAPIs-Provider", "X-MyAPIs-Fallback", "X-Veyra-Actual-Model", "X-Veyra-Provider", "X-Veyra-Fallback"}

func SetRelayRouteHeaders(header http.Header, model, vendor string, fallback bool) {
	if vendor == "" {
		vendor = "unknown"
	}
	// Encode UTF-8 metadata so header consumers do not decode it as Latin-1.
	// Existing ASCII identifiers remain unchanged; JSON keeps the original value.
	vendor = url.PathEscape(vendor)
	values := []string{model, vendor, strconv.FormatBool(fallback)}
	for i, name := range RelayRouteHeaderNames {
		header.Set(name, values[i%3])
	}
}

func ClearRelayRouteHeaders(header http.Header) {
	for _, name := range RelayRouteHeaderNames {
		header.Del(name)
	}
}
