package model

import "testing"

func TestTokenLastUsedUsesOwnedRequestEvidence(t *testing.T) {
	newTestDB(t)
	tokens := []Token{{ID: 1, UserID: 7}, {ID: 2, UserID: 7}, {ID: 3, UserID: 8}}
	logs := []Log{
		{TokenID: 1, UserID: 7, RequestID: "success", AdmittedAt: 100, CreatedAt: 900, Status: 1},
		{TokenID: 1, UserID: 7, RequestID: "failed", CreatedAt: 200, Status: 2},
		{TokenID: 1, UserID: 7, RequestID: "cancelled", AdmittedAt: 300, CreatedAt: 400, Status: 3},
		{TokenID: 1, UserID: 8, RequestID: "foreign", CreatedAt: 999},
		{TokenID: 2, UserID: 7, CreatedAt: 999},
		{TokenID: 0, UserID: 7, RequestID: "probe", CreatedAt: 999},
		{TokenID: 3, UserID: 8, RequestID: "other", CreatedAt: 600},
	}
	if err := DB.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}
	before := TokenManagementRevision(&tokens[0])
	if err := loadTokenLastUsed(tokens); err != nil {
		t.Fatal(err)
	}
	if tokens[0].LastUsedAt == nil || *tokens[0].LastUsedAt != 300 {
		t.Fatalf("last use: %+v", tokens[0])
	}
	if tokens[1].LastUsedAt != nil {
		t.Fatal("unidentified history must remain unknown")
	}
	if tokens[2].LastUsedAt == nil || *tokens[2].LastUsedAt != 600 {
		t.Fatal("other owner lost")
	}
	if before != TokenManagementRevision(&tokens[0]) {
		t.Fatal("display evidence changed management revision")
	}
	if err := DB.Migrator().DropTable(&Log{}); err != nil {
		t.Fatal(err)
	}
	if err := loadTokenLastUsed(tokens); err == nil {
		t.Fatal("query failure must not appear as unused")
	}
}
