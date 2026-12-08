package azure

import (
	"fmt"
	"net/url"
	"path"
	"regexp"
	"strings"
	"time"
)

const DefaultAPIVersion = "2025-04-01-preview"

var versionPattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}(-preview)?$`)
var deploymentPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

func NormalizeAPIVersion(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return DefaultAPIVersion, nil
	}
	if len(value) > 32 || !versionPattern.MatchString(value) {
		return "", fmt.Errorf("invalid Azure API version")
	}
	if _, err := time.Parse("2006-01-02", strings.TrimSuffix(value, "-preview")); err != nil {
		return "", fmt.Errorf("invalid Azure API version date")
	}
	return value, nil
}

func ValidateDeployment(value string) error {
	if !deploymentPattern.MatchString(value) || value == "." || value == ".." {
		return fmt.Errorf("invalid Azure deployment name")
	}
	return nil
}

func NormalizeBaseURL(value string) (string, error) {
	if len(value) > 256 {
		return "", fmt.Errorf("Azure resource base URL exceeds 256 bytes")
	}
	u, err := url.Parse(strings.TrimRight(strings.TrimSpace(value), "/"))
	if err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" || u.Opaque != "" {
		return "", fmt.Errorf("invalid Azure resource base URL")
	}
	u.Path = strings.TrimSuffix(u.Path, "/openai")
	if strings.Contains(u.Path, "/openai/") || strings.HasSuffix(u.Path, "/v1") || (u.Path != "" && path.Clean(u.Path) != u.Path) {
		return "", fmt.Errorf("Azure base URL must be a resource root")
	}
	u.Host = strings.ToLower(u.Host)
	return u.String(), nil
}
