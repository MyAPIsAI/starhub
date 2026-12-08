package config

import "testing"

func TestStaffSecurityPolicy(t *testing.T) {
	for _, tc := range []struct {
		value   string
		want    bool
		invalid bool
	}{{"", false, false}, {"false", false, false}, {"true", true, false}, {"invalid", true, true}} {
		got, err := StaffSecurityEnforced(func(string) string { return tc.value })
		if got != tc.want || (err != nil) != tc.invalid {
			t.Fatalf("value %q: got %v, %v", tc.value, got, err)
		}
	}
}
