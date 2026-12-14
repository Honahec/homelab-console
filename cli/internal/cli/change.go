package cli

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/output"
	"homelab/console/cli/internal/service"
)

func (a *App) newChangeCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "change",
		Short: "Create, review, approve, queue, merge, cancel, or roll back configuration PRs",
	}
	cmd.AddCommand(
		a.newChangeListCmd(),
		a.newChangeGetCmd(),
		a.newChangeCreateCmd(),
		a.newChangeApproveCmd(),
		a.newChangeMergeCmd(),
		a.newChangeQueueCmd(),
		a.newChangeCancelCmd(),
		a.newChangeRollbackCmd(),
	)
	return cmd
}

func (a *App) newChangeListCmd() *cobra.Command {
	var (
		limit int
		host  string
		state string
	)
	cmd := &cobra.Command{
		Use:   "list",
		Short: "List console configuration pull requests",
		RunE: func(cmd *cobra.Command, _ []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			changes, meta, err := client.ListChanges(ctx)
			if err != nil {
				return err
			}
			filtered := changes[:0]
			wantHost := strings.ToLower(strings.TrimSpace(host))
			wantState := strings.ToLower(strings.TrimSpace(state))
			for _, ch := range changes {
				effState := ch.State
				if ch.Merged {
					effState = "merged"
				} else if ch.Draft {
					effState = "draft"
				}
				if wantState != "" && wantState != "all" && !strings.EqualFold(effState, wantState) && !strings.EqualFold(ch.State, wantState) {
					continue
				}
				if wantHost != "" && !strings.Contains(strings.ToLower(ch.Title), wantHost) {
					continue
				}
				filtered = append(filtered, ch)
				if limit > 0 && len(filtered) >= limit {
					break
				}
			}
			changes = filtered
			rows := make([][]string, 0, len(changes))
			for _, ch := range changes {
				st := ch.State
				if ch.Merged {
					st = "merged"
				} else if ch.Draft {
					st = "draft"
				}
				shortHead := ch.Head
				if len(shortHead) > 7 {
					shortHead = shortHead[:7]
				}
				rows = append(rows, []string{fmt.Sprintf("#%d", ch.Number), st, shortHead, ch.Title})
			}
			return a.Printer.Result(
				map[string]any{"changes": changes},
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"PR", "STATE", "HEAD", "TITLE"}, Rows: rows, Empty: "No console changes found."},
				"",
			)
		},
	}
	cmd.Flags().IntVar(&limit, "limit", 0, "Maximum number of changes to return (0 = all)")
	cmd.Flags().StringVar(&host, "host", "", "Filter changes by host ID in title")
	cmd.Flags().StringVar(&state, "state", "", "Filter by state: open, closed, merged, draft, all")
	return cmd
}

func (a *App) newChangeGetCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "get <pr-number>",
		Short: "Inspect pull request checks, file patches, and review history",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			num, err := strconv.Atoi(args[0])
			if err != nil || num < 1 {
				return output.UsageError("invalidPullNumber", fmt.Sprintf("invalid pull request number %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			detail, meta, err := client.GetChange(ctx, num)
			if err != nil {
				return err
			}
			check := "pending"
			if detail.Check != nil {
				check = *detail.Check
			}
			rows := [][]string{
				{"Number", fmt.Sprintf("#%d", detail.Number)},
				{"Title", detail.Title},
				{"State", detail.State},
				{"Merged", fmt.Sprint(detail.Merged)},
				{"Head", detail.Head},
				{"Validation", check},
				{"Can Approve", fmt.Sprint(detail.CanApprove)},
				{"Reviews", fmt.Sprint(len(detail.Reviews))},
			}
			if warn := breakingMajorWarning(detail); warn != "" {
				rows = append(rows, []string{"Breaking Major", warn})
			}
			var next []output.NextAction
			if detail.State == "open" && !detail.Merged {
				next = append(next, output.NextAction{
					Command:     fmt.Sprintf("homelab change merge %d --head %s --wait", detail.Number, detail.Head),
					Description: "Queue this change for merge and deployment",
				})
			}
			return a.Printer.Result(
				detail,
				&output.Meta{Project: rt.Project, Revision: detail.Head, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"FIELD", "VALUE"}, Rows: rows},
				detail.Head,
				next...,
			)
		},
	}
}

func (a *App) newChangeCreateCmd() *cobra.Command {
	var (
		filePath string
		title    string
		revision string
		dryRun   bool
	)
	cmd := &cobra.Command{
		Use:         "create <host>",
		Short:       "Validate a local CUE host file and open a pull request (or --dry-run)",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
			if filePath == "" {
				return output.UsageError("fileRequired", "--file is required", "Pass --file path/to/<host>.cue", nil)
			}
			data, err := os.ReadFile(filePath)
			if err != nil {
				return output.UsageError("fileReadFailed", err.Error(), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			proposal, meta, err := service.ProposeChange(ctx, client, host, title, string(data), revision, dryRun)
			if err != nil {
				return err
			}
			var next []output.NextAction
			plain := proposal.Diff
			if !dryRun {
				plain = fmt.Sprintf("Opened change #%d for %s.\n%s", proposal.Number, host, proposal.Diff)
				next = append(next, output.NextAction{
					Command:     fmt.Sprintf("homelab change get %d", proposal.Number),
					Description: "Check PR validation status",
				})
			}
			return a.Printer.Result(
				proposal,
				&output.Meta{Project: rt.Project, Revision: proposal.Revision, RequestID: meta.RequestID},
				nil,
				plain,
				next...,
			)
		},
	}
	cmd.Flags().StringVarP(&filePath, "file", "f", "", "Path to updated config/<host>.cue")
	cmd.Flags().StringVar(&title, "title", "", "Pull request title")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main SHA for optimistic locking")
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "Validate locally and print diff without opening a PR")
	_ = cmd.MarkFlagRequired("file")
	_ = cmd.MarkFlagRequired("title")
	return cmd
}

func (a *App) newChangeApproveCmd() *cobra.Command {
	var head string
	cmd := &cobra.Command{
		Use:         "approve <pr-number>",
		Short:       "Submit an approving review for a pull request",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			num, err := strconv.Atoi(args[0])
			if err != nil || num < 1 {
				return output.UsageError("invalidPullNumber", fmt.Sprintf("invalid pull request number %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			if head == "" {
				detail, _, err := client.GetChange(ctx, num)
				if err != nil {
					return err
				}
				head = detail.Head
			}
			meta, err := client.ApproveChange(ctx, num, head)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"number": num, "head": head, "approved": true},
				&output.Meta{Project: rt.Project, Revision: head, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Approved change #%d (%s).", num, head[:min(7, len(head))]),
			)
		},
	}
	cmd.Flags().StringVar(&head, "head", "", "Expected PR head SHA (auto-fetched if omitted)")
	return cmd
}

func (a *App) newChangeMergeCmd() *cobra.Command {
	var (
		head                string
		wait                bool
		stream              bool
		acknowledgeBreaking bool
	)
	cmd := &cobra.Command{
		Use:         "merge <pr-number>",
		Short:       "Queue a pull request for merge and deployment",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			num, err := strconv.Atoi(args[0])
			if err != nil || num < 1 {
				return output.UsageError("invalidPullNumber", fmt.Sprintf("invalid pull request number %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			detail, _, err := client.GetChange(ctx, num)
			if err != nil {
				return err
			}
			if head == "" {
				head = detail.Head
			}
			if !acknowledgeBreaking {
				if warn := breakingMajorWarning(detail); warn != "" {
					return &output.CLIError{
						ExitCode: output.ExitUsage,
						Detail: output.ErrorDetail{
							Code:    "breakingMajorUpgrade",
							Message: fmt.Sprintf("change #%d includes a breaking major image upgrade: %s", num, warn),
							Hint:    "Inspect the PR release notes and migration steps, then re-run with --acknowledge-breaking.",
							NextActions: []output.NextAction{
								{Command: fmt.Sprintf("homelab change get %d", num), Description: "Review image comparison and migration notes"},
								{Command: fmt.Sprintf("homelab change merge %d --acknowledge-breaking --wait", num), Description: "Acknowledge major upgrade and queue merge"},
							},
						},
					}
				}
			}
			runID, meta, err := client.MergeChange(ctx, num, head)
			if err != nil {
				return err
			}
			if !wait {
				return a.Printer.Result(
					map[string]any{"number": num, "head": head, "runId": runID, "status": "queued"},
					&output.Meta{Project: rt.Project, Revision: head, RequestID: meta.RequestID},
					nil,
					fmt.Sprintf("Queued change #%d for merge and deployment (run #%d).", num, runID),
					output.NextAction{Command: fmt.Sprintf("homelab deploy watch %d", runID), Description: "Watch deployment progress"},
				)
			}
			var onEvent func(service.WatchEvent)
			if stream {
				onEvent = func(ev service.WatchEvent) { _ = a.Printer.StreamEvent(ev) }
			} else {
				onEvent = func(ev service.WatchEvent) {
					a.Printer.Log("run #%d: status=%s phase=%s outcome=%s", ev.RunID, ev.Status, ev.BatchPhase, ev.Outcome)
				}
			}
			deployDetail, watchMeta, err := service.WatchDeployment(ctx, client, runID, 4*time.Second, onEvent)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"number": num, "runId": runID, "deployment": deployDetail},
				&output.Meta{Project: rt.Project, Revision: deployDetail.Revision, RequestID: watchMeta.RequestID},
				nil,
				fmt.Sprintf("Change #%d merged and deployed (run #%d, outcome: %s).", num, runID, deployDetail.Outcome),
			)
		},
	}
	cmd.Flags().StringVar(&head, "head", "", "Expected PR head SHA (auto-fetched if omitted)")
	cmd.Flags().BoolVar(&wait, "wait", false, "Wait for the merge and deployment workflow to finish")
	cmd.Flags().BoolVar(&stream, "stream", false, "Emit NDJSON progress events while waiting")
	cmd.Flags().BoolVar(&acknowledgeBreaking, "acknowledge-breaking", false, "Confirm merging a pull request flagged with a Breaking Major Upgrade warning")
	return cmd
}

func breakingMajorWarning(detail *api.ChangeDetail) string {
	if detail == nil {
		return ""
	}
	for _, review := range detail.Reviews {
		if review.Revision != "" && detail.Head != "" && review.Revision != detail.Head {
			continue
		}
		for _, line := range strings.Split(review.Body, "\n") {
			if strings.Contains(line, "Breaking Major Upgrade") {
				return strings.TrimSpace(strings.TrimLeft(line, "> "))
			}
		}
	}
	return ""
}

func (a *App) newChangeQueueCmd() *cobra.Command {
	var (
		wait   bool
		stream bool
	)
	cmd := &cobra.Command{
		Use:         "queue <pr-number> [pr-number...]",
		Short:       "Queue multiple pull requests to be validated, merged, and deployed as a single batch",
		Args:        cobra.MinimumNArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			queued := make([]api.QueuedChange, 0, len(args))
			for _, raw := range args {
				num, err := strconv.Atoi(raw)
				if err != nil || num < 1 {
					return output.UsageError("invalidPullNumber", fmt.Sprintf("invalid pull request number %q", raw), "", nil)
				}
				detail, _, err := client.GetChange(ctx, num)
				if err != nil {
					return err
				}
				queued = append(queued, api.QueuedChange{Number: num, Head: detail.Head})
			}
			runID, meta, err := client.QueueChanges(ctx, queued)
			if err != nil {
				return err
			}
			if !wait {
				return a.Printer.Result(
					map[string]any{"changes": queued, "runId": runID, "status": "queued"},
					&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
					nil,
					fmt.Sprintf("Queued %d change(s) into batch run #%d.", len(queued), runID),
					output.NextAction{Command: fmt.Sprintf("homelab deploy watch %d", runID), Description: "Watch batch deployment"},
				)
			}
			var onEvent func(service.WatchEvent)
			if stream {
				onEvent = func(ev service.WatchEvent) { _ = a.Printer.StreamEvent(ev) }
			}
			detail, watchMeta, err := service.WatchDeployment(ctx, client, runID, 4*time.Second, onEvent)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"changes": queued, "runId": runID, "deployment": detail},
				&output.Meta{Project: rt.Project, Revision: detail.Revision, RequestID: watchMeta.RequestID},
				nil,
				fmt.Sprintf("Batch run #%d finished (outcome: %s).", runID, detail.Outcome),
			)
		},
	}
	cmd.Flags().BoolVar(&wait, "wait", false, "Wait for batch validation and deployment to finish")
	cmd.Flags().BoolVar(&stream, "stream", false, "Emit NDJSON progress events while waiting")
	return cmd
}

func (a *App) newChangeCancelCmd() *cobra.Command {
	var (
		head string
		yes  bool
	)
	cmd := &cobra.Command{
		Use:         "cancel <pr-number>",
		Short:       "Close an open configuration pull request",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true", "destructive": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := a.requireYes(yes, "Cancelling a pull request"); err != nil {
				return err
			}
			num, err := strconv.Atoi(args[0])
			if err != nil || num < 1 {
				return output.UsageError("invalidPullNumber", fmt.Sprintf("invalid pull request number %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			if head == "" {
				detail, _, err := client.GetChange(ctx, num)
				if err != nil {
					return err
				}
				head = detail.Head
			}
			meta, err := client.CancelChange(ctx, num, head)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"number": num, "closed": true},
				&output.Meta{Project: rt.Project, Revision: head, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Closed change #%d.", num),
			)
		},
	}
	cmd.Flags().StringVar(&head, "head", "", "Expected PR head SHA (auto-fetched if omitted)")
	cmd.Flags().BoolVar(&yes, "yes", false, "Confirm closing the pull request")
	return cmd
}

func (a *App) newChangeRollbackCmd() *cobra.Command {
	var revision string
	cmd := &cobra.Command{
		Use:         "rollback <merged-pr-number>",
		Short:       "Open a revert pull request for a merged console host change",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			num, err := strconv.Atoi(args[0])
			if err != nil || num < 1 {
				return output.UsageError("invalidPullNumber", fmt.Sprintf("invalid pull request number %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			if revision == "" {
				snap, _, err := client.GetConfig(ctx)
				if err != nil {
					return err
				}
				revision = snap.Revision
			}
			revertNum, meta, err := client.RollbackChange(ctx, num, revision)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"revertedPull": num, "number": revertNum, "revision": revision},
				&output.Meta{Project: rt.Project, Revision: revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Opened rollback change #%d for #%d.", revertNum, num),
				output.NextAction{Command: fmt.Sprintf("homelab change merge %d --wait", revertNum), Description: "Queue rollback PR for deployment"},
			)
		},
	}
	cmd.Flags().StringVar(&revision, "revision", "", "Expected current main revision SHA")
	return cmd
}
