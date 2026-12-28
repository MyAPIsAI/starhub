package common

import (
	"net/http"
	"net/url"
	"testing"
)

func TestRelayVendorHeadersPreserveUTF8ThroughASCII(t *testing.T) {
	for _, vendor := range []string{"Z.ai", "bytedance", "字节跳动", "自建 / upstream%"} {
		header := http.Header{}
		SetRelayRouteHeaders(header, "glm-5.2", vendor, false)
		for _, name := range []string{"X-Model-Vendor", "X-MyAPIs-Provider", "X-Veyra-Provider"} {
			encoded := header.Get(name)
			for _, char := range encoded {
				if char > 127 || char < 32 {
					t.Fatalf("non-ASCII header %s=%q", name, encoded)
				}
			}
			decoded, err := url.PathUnescape(encoded)
			if err != nil || decoded != vendor {
				t.Fatalf("vendor lost: %q -> %q: %v", vendor, encoded, err)
			}
		}
		if (vendor == "Z.ai" || vendor == "bytedance") && header.Get("X-Model-Vendor") != vendor {
			t.Fatal("ASCII vendor identifier changed")
		}
	}
}
