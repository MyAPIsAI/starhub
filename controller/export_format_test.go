package controller

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"math/big"
	"starhub/common"
	"starhub/model"
	"starhub/relay"
	"strings"
	"testing"
)

func TestRequestExportEncodingPrecisionAndLocalizedContract(t *testing.T) {
	newTestDB(t)
	u := newUser(t, "export-contract", common.RoleUser, 0)
	entry := &model.Log{UserID: u.ID, TokenName: " \t=1+1", Model: "fixture", RequestedModel: "fixture", Status: 2, RequestID: "gateway-request", HTTPStatus: 402, QuotaRemainderNano: 1, PriceVersion: 7}
	if err := model.InsertLog(entry); err != nil {
		t.Fatal(err)
	}
	for _, language := range []string{"en", "zh", "ar", "ko"} {
		w := call(CreateExport, testRequest{method: "POST", target: "/api/export", userID: u.ID, role: u.Role, body: fmt.Sprintf(`{"type":"requests","range_days":7,"language":%q}`, language)})
		expectStatus(t, w, 200)
		var record model.ExportRecord
		decodeData(t, w, &record)
		stored, err := model.GetExport(record.ID)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(string(stored.Content), "\uFEFF") {
			t.Fatal("missing BOM")
		}
		rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(stored.Content), "\uFEFF"))).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		if rows[1][12] != "0.000000001" || rows[1][10] != "1" || rows[1][13] != "failed" || rows[1][14] != entry.RequestID || rows[1][15] != fmt.Sprintf("log_%d", entry.ID) || rows[1][17] != "7" || rows[1][4] != "' \t=1+1" {
			t.Fatalf("invalid export: %q", rows)
		}
		if language != "en" && rows[0][0] == "ID" {
			t.Fatal("untranslated header")
		}
		w = call(DownloadExport, testRequest{target: fmt.Sprintf("/api/export/%d/download", record.ID), userID: u.ID, role: u.Role, path: map[string]string{"id": fmt.Sprint(record.ID)}})
		if w.Code != 200 || w.Body.String() != string(stored.Content) {
			t.Fatal("download changed the frozen export")
		}
	}
	if exportUSD(big.NewInt(-1)) != "-0.000000001" {
		t.Fatal("signed precision lost")
	}
}

func TestRequestExportPreservesExpressionFailureEvidence(t *testing.T) {
	newTestDB(t)
	u := newUser(t, "export-expression-failure", common.RoleUser, 0)
	price := &relay.PriceData{ModelName: "failed-model", PriceExpr: "prompt_tokens < 1000 ? 0.01 : 1 / 0", PriceVersion: 7, AmountUnit: common.MoneyUnitNano, GroupRatio: 1, OtherRatio: 1}
	evidence, err := relay.EncodeTokenBillingEvidence(price, &relay.Usage{PromptTokens: 2000})
	if err != nil {
		t.Fatal(err)
	}
	evidence, err = relay.MarkBillingEvidenceFailure(evidence)
	if err != nil {
		t.Fatal(err)
	}
	entry := &model.Log{UserID: u.ID, Model: "failed-model", AmountUnit: common.MoneyUnitNano, Status: 2, PriceVersion: 7, PromptTokens: 2000, ErrorCode: "pricing_expression_failed", BillingEvidence: evidence}
	if err := model.InsertLog(entry); err != nil {
		t.Fatal(err)
	}
	w := call(CreateExport, testRequest{method: "POST", target: "/api/export", userID: u.ID, role: u.Role, body: `{"type":"requests","range_days":7,"language":"en"}`})
	expectStatus(t, w, 200)
	var record model.ExportRecord
	decodeData(t, w, &record)
	stored, err := model.GetExport(record.ID)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(stored.Content), "\ufeff"))).ReadAll()
	if err != nil || len(rows) != 2 || rows[1][12] != "0.000000000" || rows[1][13] != "failed" {
		t.Fatalf("invalid failed export: %q %v", rows, err)
	}
	var details relay.BillingDisplay
	if json.Unmarshal([]byte(rows[1][21]), &details) != nil || details.Error != "pricing_expression_failed" || details.Expression != price.PriceExpr || details.ChargedNano != "0" {
		t.Fatalf("failed export lost pricing context: %q", rows[1][21])
	}
}

func TestExportFormulaProtectionIncludesBillingGroupAndOrder(t *testing.T) {
	content := []byte("Service Group,Order ID,Amount (USD)\n=1+1,@SUM(A1:A2),-0.000000001\n")
	formatted, err := formatExportCSV(content, "en")
	if err != nil {
		t.Fatal(err)
	}
	rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(formatted), "\ufeff"))).ReadAll()
	if err != nil || rows[1][0] != "'=1+1" || rows[1][1] != "'@SUM(A1:A2)" || rows[1][2] != "-0.000000001" {
		t.Fatalf("unsafe text or altered negative money: %q %v", rows, err)
	}
}
