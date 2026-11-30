package relay

import (
	"bufio"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"starhub/common"
	"strings"
	"testing"
)

func TestWebSocketHandshakeIncludesOnlyPublicRoutingHeaders(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		common.SetRelayRouteHeaders(w.Header(), "actual-model", "fixture-vendor", true)
		w.Header().Set("X-Request-Id", "fixture-request")
		w.Header().Set("Authorization", "private-credential")
		conn, err := WSAccept(w, r)
		if err != nil {
			t.Error(err)
			return
		}
		conn.Close()
	}))
	defer server.Close()
	conn, err := net.Dial("tcp", strings.TrimPrefix(server.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	fmt.Fprintf(conn, "GET / HTTP/1.1\r\nHost: fixture\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n")
	response, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != 101 || response.Header.Get("X-Request-Id") != "fixture-request" || response.Header.Get("X-Actual-Model") != "actual-model" || response.Header.Get("X-Fallback") != "true" || response.Header.Get("Authorization") != "" {
		t.Fatal(response.Header)
	}
}
