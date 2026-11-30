package model

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"testing"
	"time"

	"starhub/setting"
)

func TestPricingAdmissionReplica(t *testing.T) {
	if path := os.Getenv("STARHUB_PRICING_REPLICA_FIXTURE"); path != "" {
		if err := InitDB(path); err != nil {
			t.Fatal(err)
		}
		defer CloseDB()
		if err := LoadOptionsToSettings(); err != nil {
			t.Fatal(err)
		}
		old := setting.CurrentPricingVersion()
		fmt.Println("replica-ready")
		if _, err := io.ReadAll(os.Stdin); err != nil {
			t.Fatal(err)
		}
		if err := ReservePricedQuota(0, 0, true, 0, []PricingRequirement{{Model: "replica-new", Version: old}}); !errors.Is(err, ErrPricingNotReady) {
			t.Fatalf("stale replica admitted: %v", err)
		}
		if err := EnsureModelPricing(context.Background(), []string{"replica-new"}); err != nil {
			t.Fatal(err)
		}
		if setting.ModelRatioValue("replica-new") != 2 {
			t.Fatal("replica loaded wrong price")
		}
		if err := ReservePricedQuota(0, 0, true, 0, []PricingRequirement{{Model: "replica-new", Version: setting.CurrentPricingVersion()}}); err != nil {
			t.Fatal(err)
		}
		return
	}
	groupConfigurationDB(t)
	if err := UpsertModelMeta(&ModelMeta{Model: "typo"}); err != nil {
		t.Fatal(err)
	}
	if _, err := SaveOption(setting.OptionKeyModelRatio, `{"typo":2}`, 1); err != nil {
		t.Fatal(err)
	}
	if err := LoadOptionsToSettings(); err != nil {
		t.Fatal(err)
	}
	var files []struct{ Name, File string }
	if err := DB.Raw("PRAGMA database_list").Scan(&files).Error; err != nil {
		t.Fatal(err)
	}
	path := ""
	for _, file := range files {
		if file.Name == "main" {
			path = file.File
		}
	}
	if path == "" {
		t.Fatal("fixture database unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	command := exec.CommandContext(ctx, binary, "-test.run=^TestPricingAdmissionReplica$")
	command.Env = append(os.Environ(), "STARHUB_PRICING_REPLICA_FIXTURE="+path)
	input, err := command.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	command.Stderr = os.Stderr
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	defer command.Process.Kill()
	reader := bufio.NewReader(output)
	ready := make(chan string, 1)
	go func() { line, _ := reader.ReadString('\n'); ready <- line }()
	select {
	case line := <-ready:
		if line != "replica-ready\n" {
			rest, _ := io.ReadAll(reader)
			_ = command.Wait()
			t.Fatalf("unexpected replica startup: %s%s", line, rest)
		}
	case <-ctx.Done():
		t.Fatal("replica startup timed out")
	}
	plan, err := PreviewModelIdentifier(context.Background(), "typo", "replica-new")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := CorrectModelIdentifier(context.Background(), "typo", "replica-new", plan.Digest, 1); err != nil {
		t.Fatal(err)
	}
	if err := input.Close(); err != nil {
		t.Fatal(err)
	}
	rest, _ := io.ReadAll(reader)
	if err := command.Wait(); err != nil {
		t.Fatalf("replica failed: %v %s", err, rest)
	}
}
