package service

import (
	"context"
	"fmt"
	"maps"
	"strings"

	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/output"
	"homelab/console/editor/cueeditor"
)

type ChangeProposal struct {
	Host     string `json:"host"`
	Title    string `json:"title"`
	Revision string `json:"revision"`
	DryRun   bool   `json:"dryRun"`
	Changed  bool   `json:"changed"`
	Number   int    `json:"number,omitempty"`
	Diff     string `json:"diff"`
}

// ProposeChange validates updated host CUE source locally against the project's live schema,
// computes the unified diff, and (unless dryRun is true) opens a pull request via Homelab Console.
func ProposeChange(
	ctx context.Context,
	client *api.Client,
	host, title, source, expectedRevision string,
	dryRun bool,
) (*ChangeProposal, api.ResponseMeta, error) {
	if !hostIDPattern.MatchString(host) || len(host) > 32 {
		return nil, api.ResponseMeta{}, output.UsageError("invalidHostId", fmt.Sprintf("invalid host ID %q", host), "Use lowercase letters, digits, and hyphens.", nil)
	}
	if strings.TrimSpace(title) == "" {
		return nil, api.ResponseMeta{}, output.UsageError("titleRequired", "change title is required", "Pass --title \"<summary>\".", nil)
	}
	snapshot, meta, err := client.GetConfig(ctx)
	if err != nil {
		return nil, meta, err
	}
	if expectedRevision != "" && snapshot.Revision != expectedRevision {
		return nil, meta, &output.CLIError{
			ExitCode: output.ExitConflict,
			Detail: output.ErrorDetail{
				Code:      "staleSubmission",
				Message:   fmt.Sprintf("main moved from %s to %s before submission", expectedRevision, snapshot.Revision),
				Retryable: true,
				Hint:      "Reload config to inspect the latest revision and re-apply your change.",
				RequestID: meta.RequestID,
			},
		}
	}
	formatted, err := cueeditor.Format(source)
	if err != nil {
		return nil, meta, output.UsageError("cueSyntaxError", err.Error(), "Fix CUE syntax errors before submitting.", nil)
	}
	fileKey := "config/" + host + ".cue"
	original := snapshot.Files[fileKey]
	candidate := maps.Clone(snapshot.Files)
	candidate[fileKey] = formatted
	if diags := cueeditor.Validate(candidate); len(diags) > 0 {
		return nil, meta, output.UsageError("cueValidationFailed", diags[0].Message, "Fix CUE schema validation errors before submitting.", diags)
	}
	diff, err := UnifiedDiff(host, original, formatted)
	if err != nil {
		return nil, meta, err
	}
	proposal := &ChangeProposal{
		Host:     host,
		Title:    strings.TrimSpace(title),
		Revision: snapshot.Revision,
		DryRun:   dryRun,
		Changed:  original != formatted,
		Diff:     diff,
	}
	if !proposal.Changed {
		return proposal, meta, output.UsageError("noHostChanges", "The host configuration has no changes.", "Modify the configuration before submitting a change.", nil)
	}
	if dryRun {
		return proposal, meta, nil
	}
	number, createMeta, err := client.CreateChange(ctx, snapshot.Revision, host, proposal.Title, formatted)
	if err != nil {
		return nil, createMeta, err
	}
	proposal.Number = number
	return proposal, createMeta, nil
}
