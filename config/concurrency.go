package config

import "strconv"

func IsConcurrencyOption(key string) bool {
	return key == OptionAccountConcurrencyLimit || key == OptionGlobalConcurrencyLimit
}

// ApplyConcurrencyOptions publishes both limits together without resetting work.
func ApplyConcurrencyOptions(values map[string]string) error {
	validated := map[string]int64{}
	for _, key := range []string{OptionAccountConcurrencyLimit, OptionGlobalConcurrencyLimit} {
		if value, ok := values[key]; ok {
			normalized, err := NormalizeOption(key, value)
			if err != nil {
				return err
			}
			validated[key], _ = strconv.ParseInt(normalized, 10, 64)
		}
	}
	if len(validated) == 0 {
		return nil
	}
	mu.Lock()
	next := current
	if value, ok := validated[OptionAccountConcurrencyLimit]; ok {
		next.AccountConcurrencyLimit = value
	}
	if value, ok := validated[OptionGlobalConcurrencyLimit]; ok {
		next.GlobalConcurrencyLimit = value
	}
	if next == current {
		mu.Unlock()
		return nil
	}
	current = next
	close(changed)
	changed = make(chan struct{})
	callbacks := append([]func(Runtime){}, listeners...)
	mu.Unlock()
	for _, callback := range callbacks {
		callback(Current())
	}
	return nil
}
