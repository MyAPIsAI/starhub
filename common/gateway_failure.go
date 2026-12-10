package common

import "net/http"

// ObserveGatewayFailure preserves internal diagnostics before protocol encoding.
// Only gateway-generated codes cross this boundary, never provider response text.
func ObserveGatewayFailure(w http.ResponseWriter, status int, code string) {
	if status < 400 {
		return
	}
	for range 32 {
		if observer, ok := w.(interface{ RecordGatewayFailure(string) }); ok {
			observer.RecordGatewayFailure(code)
			return
		}
		unwrapper, ok := w.(interface{ Unwrap() http.ResponseWriter })
		if !ok {
			return
		}
		w = unwrapper.Unwrap()
	}
}
