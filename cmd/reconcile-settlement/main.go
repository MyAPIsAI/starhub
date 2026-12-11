package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/user"

	"starhub/internal/operator"
	"starhub/model"
)

func main() {
	database := flag.String("db", "", "Existing SQLite database")
	release := flag.String("release", "", "Uncertain reservation ID to release after review")
	request := flag.String("request", "", "Expected execution request ID")
	stopped := flag.Bool("confirm-worker-stopped", false, "Confirm all workers using this reservation are stopped and upstream was checked")
	reason := flag.String("reason", "", "Required reason for an audited release")
	flag.Parse()
	if err := operator.OpenDatabase(*database); err != nil {
		fail("database verification failed")
	}
	defer model.CloseDB()
	if *release != "" {
		identity, err := user.Current()
		if err != nil {
			fail("operator identity unavailable")
		}
		if err := model.ReleaseUncertainQuotaReservation(*release, *request, *stopped, model.AuditLog{Username: identity.Username, Reason: *reason}); err != nil {
			fail(err.Error())
		}
		return
	}
	rows, err := model.ListUncertainQuotaReservations(context.Background(), 200)
	if err != nil {
		fail("uncertain reservation query failed")
	}
	if err := json.NewEncoder(os.Stdout).Encode(rows); err != nil {
		fail("report encoding failed")
	}
}

func fail(message string) { fmt.Fprintln(os.Stderr, message); os.Exit(1) }
