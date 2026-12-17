package model

import (
	"errors"
	"fmt"
	"strings"

	"starhub/common"

	"gorm.io/gorm"
)

var ErrTokenModelPolicy = errors.New("invalid token model authorization")

func tokenPolicyChanged(fields map[string]any) bool {
	for _, field := range []string{"group", "auto_groups", "model_limits"} {
		if _, ok := fields[field]; ok {
			return true
		}
	}
	return false
}

// Both API families validate against the owner's choices inside the write transaction.
// An omitted grant list on update keeps its exact snapshot, even after publication.
func validateTokenPolicy(tx *gorm.DB, token *Token, fields map[string]any, creating bool, choices *OwnedTokenChoices) error {
	if !creating && !tokenPolicyChanged(fields) {
		return nil
	}
	group, auto, limits := token.Group, token.AutoGroups, token.ModelLimits
	for key, target := range map[string]*string{"group": &group, "auto_groups": &auto, "model_limits": &limits} {
		if value, ok := fields[key]; ok {
			s, ok := value.(string)
			if !ok {
				return ErrTokenModelPolicy
			}
			*target = s
		}
	}
	seen := make(map[string]bool)
	var models []string
	for _, name := range SplitList(limits) {
		if !seen[name] {
			seen[name] = true
			models = append(models, name)
		}
	}
	if len(models) == 0 {
		return fmt.Errorf("%w: select at least one model", ErrTokenModelPolicy)
	}
	normalized := strings.Join(models, ",")
	if len(normalized) > 1024 {
		return fmt.Errorf("%w: model list is too long", ErrTokenModelPolicy)
	}
	if group == "" {
		var owner User
		if err := tx.First(&owner, token.UserID).Error; err != nil {
			return err
		}
		group = owner.Group
		if group == "" {
			group = "default"
		}
	}
	groups := []string{group}
	if group == common.AutoGroup {
		groups = SplitList(auto)
		if len(groups) == 0 {
			return fmt.Errorf("%w: auto group requires groups", ErrTokenModelPolicy)
		}
	}
	if choices == nil {
		var err error
		choices, err = readOwnedTokenChoices(tx, token.UserID)
		if err != nil {
			return err
		}
	}
	type grant struct{ group, model string }
	available := make(map[grant]bool, len(choices.Choices))
	for _, c := range choices.Choices {
		available[grant{c.Group, c.Model}] = true
	}
	for _, g := range groups {
		for _, name := range models {
			if !available[grant{g, name}] {
				return fmt.Errorf("%w: model is unavailable in the selected group", ErrTokenModelPolicy)
			}
		}
	}
	if _, changed := fields["model_limits"]; changed {
		fields["model_limits"] = normalized
	}
	return nil
}
