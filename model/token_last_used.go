package model

// loadTokenLastUsed uses recorded request evidence, including failed and
// cancelled calls. Admission time takes precedence over completion time.
// Unidentified legacy rows and staff probes do not establish key usage.
func loadTokenLastUsed(tokens []Token) error {
	for start := 0; start < len(tokens); start += MaxTokensPerUser {
		end := min(start+MaxTokensPerUser, len(tokens))
		ids := make([]int64, 0, end-start)
		positions := make(map[int64]int, end-start)
		for i := start; i < end; i++ {
			tokens[i].LastUsedAt = nil
			ids = append(ids, tokens[i].ID)
			positions[tokens[i].ID] = i
		}
		var rows []struct {
			TokenID    int64
			UserID     int64
			LastUsedAt int64
		}
		err := DB.Model(&Log{}).
			Select("token_id, user_id, MAX("+admissionTimeColumn+") AS last_used_at").
			Where("token_id IN ? AND user_id > 0 AND request_id <> ''", ids).
			Group("token_id, user_id").Scan(&rows).Error
		if err != nil {
			return err
		}
		for _, row := range rows {
			i, ok := positions[row.TokenID]
			if ok && tokens[i].UserID == row.UserID && row.LastUsedAt > 0 {
				value := row.LastUsedAt
				tokens[i].LastUsedAt = &value
			}
		}
	}
	return nil
}
