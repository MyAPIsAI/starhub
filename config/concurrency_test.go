package config

import (
	"strconv"
	"sync"
	"testing"
)

func TestConcurrencyOptionsPublishAsOneValidatedPolicy(t *testing.T) {
	previous := Current()
	t.Cleanup(func() {
		_ = ApplyConcurrencyOptions(map[string]string{OptionAccountConcurrencyLimit: strconv.FormatInt(previous.AccountConcurrencyLimit, 10), OptionGlobalConcurrencyLimit: strconv.FormatInt(previous.GlobalConcurrencyLimit, 10)})
	})
	pairs := []map[string]string{
		{OptionAccountConcurrencyLimit: "11", OptionGlobalConcurrencyLimit: "22"},
		{OptionAccountConcurrencyLimit: "33", OptionGlobalConcurrencyLimit: "44"},
	}
	if err := ApplyConcurrencyOptions(pairs[0]); err != nil {
		t.Fatal(err)
	}
	if err := ApplyConcurrencyOptions(map[string]string{OptionAccountConcurrencyLimit: "5", OptionGlobalConcurrencyLimit: "-1"}); err == nil {
		t.Fatal("invalid partial policy accepted")
	}
	if current := Current(); current.AccountConcurrencyLimit != 11 || current.GlobalConcurrencyLimit != 22 {
		t.Fatal("invalid batch partly applied", current)
	}
	var writers sync.WaitGroup
	writers.Go(func() {
		for i := range 1000 {
			if err := ApplyConcurrencyOptions(pairs[i%2]); err != nil {
				t.Error(err)
			}
		}
	})
	for range 2000 {
		policy := Current()
		if !(policy.AccountConcurrencyLimit == 11 && policy.GlobalConcurrencyLimit == 22 || policy.AccountConcurrencyLimit == 33 && policy.GlobalConcurrencyLimit == 44) {
			t.Fatal("torn concurrency policy", policy)
		}
	}
	writers.Wait()
	for _, value := range []string{"-1", "1000001", "1.2", "", "NaN"} {
		if _, err := NormalizeOption(OptionAccountConcurrencyLimit, value); err == nil {
			t.Fatal("invalid limit accepted", value)
		}
	}
}

func TestStartupAcceptsConcurrencyDefaults(t *testing.T) {
	file := writeStartupFile(t, "version: 1\ninitial_options:\n  account_concurrency_limit: 75\n  global_concurrency_limit: 250\n")
	startup, err := LoadStartup([]string{"--config", file}, func(string) string { return "" })
	if err != nil || startup.InitialOptions[OptionAccountConcurrencyLimit] != "75" || startup.InitialOptions[OptionGlobalConcurrencyLimit] != "250" {
		t.Fatal(startup, err)
	}
}
