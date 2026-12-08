package config

import (
	"fmt"
	"strconv"
	"strings"
)

// StaffSecurityEnforced controls enrollment gating, not login authentication.
func StaffSecurityEnforced(getenv func(string) string) (bool, error) {
	value := strings.TrimSpace(getenv("STARHUB_STAFF_SECURITY_ENFORCED"))
	if value == "" {
		return false, nil
	}
	enforced, err := strconv.ParseBool(value)
	if err != nil {
		return true, fmt.Errorf("STARHUB_STAFF_SECURITY_ENFORCED must be a boolean")
	}
	return enforced, nil
}
