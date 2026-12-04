package common

import (
	"regexp"
	"runtime/debug"
)

var BuildRevision = "unknown"
var BuildTime = "unknown"
var buildRevisionPattern = regexp.MustCompile(`^[a-fA-F0-9]{40,64}$`)

func BuildIdentity() map[string]any {
	revision, builtAt, dirty := BuildRevision, BuildTime, "unknown"
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, item := range info.Settings {
			switch item.Key {
			case "vcs.revision":
				if revision == "unknown" {
					revision = item.Value
				}
			case "vcs.time":
				if builtAt == "unknown" {
					builtAt = item.Value
				}
			case "vcs.modified":
				dirty = item.Value
			}
		}
	}
	if !buildRevisionPattern.MatchString(revision) {
		revision = "unknown"
	}
	return map[string]any{"revision": revision, "built_at": builtAt, "modified": dirty}
}
