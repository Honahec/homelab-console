package cli

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/output"
	"homelab/console/cli/internal/service"
)

func (a *App) newDeployCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "deploy",
		Short: "Dispatch, inspect, watch, diagnose, or cancel deployments",
	}
	cmd.AddCommand(
		a.newDeployListCmd(),
		a.newDeployGetCmd(),
		a.newDeployLogsCmd(),
		a.newDeployRunCmd(),
		a.newDeployWatchCmd(),
		a.newDeployCancelCmd(),
		a.newDeployRollbackCmd(),
	)
	return cmd
}

func (a *App) newDeployListCmd() *cobra.Command {
	var (
		page   int
		limit  int
		host   string
		status string
	)
	cmd := &cobra.Command{
		Use:   "list",
		Short: "List recent deployment runs",
		RunE: func(cmd *cobra.Command, _ []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			list, meta, err := client.ListDeployments(ctx, page)
			if err != nil {
				return err
			}
			filtered := list.Runs[:0]
			wantHost := strings.ToLower(strings.TrimSpace(host))
			wantStatus := strings.ToLower(strings.TrimSpace(status))
			for _, run := range list.Runs {
				if wantHost != "" {
					matchedHost := (run.Source.Host != nil && strings.EqualFold(*run.Source.Host, wantHost)) ||
						strings.Contains(strings.ToLower(run.Source.Title), wantHost)
					if !matchedHost {
						continue
					}
				}
				if wantStatus != "" {
					conclusion := ""
					if run.Conclusion != nil {
						conclusion = *run.Conclusion
					}
					if !strings.EqualFold(run.Status, wantStatus) &&
						!strings.EqualFold(conclusion, wantStatus) &&
						!strings.EqualFold(run.Outcome, wantStatus) {
						continue
					}
				}
				filtered = append(filtered, run)
				if limit > 0 && len(filtered) >= limit {
					break
				}
			}
			list.Runs = filtered
			rows := make([][]string, 0, len(list.Runs))
			for _, run := range list.Runs {
				outcome := run.Outcome
				if outcome == "" && run.Conclusion != nil {
					outcome = *run.Conclusion
				}
				if outcome == "" {
					outcome = run.Status
				}
				rev := run.Revision
				if len(rev) > 7 {
					rev = rev[:7]
				}
				rows = append(rows, []string{fmt.Sprint(run.ID), outcome, rev, run.CreatedAt, run.Source.Title})
			}
			return a.Printer.Result(
				list,
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"RUN", "OUTCOME", "REVISION", "CREATED", "SOURCE"}, Rows: rows, Empty: "No deployment runs found."},
				"",
			)
		},
	}
	cmd.Flags().IntVar(&page, "page", 1, "History page number (1-indexed)")
	cmd.Flags().IntVar(&limit, "limit", 0, "Maximum number of runs to return (0 = all on page)")
	cmd.Flags().StringVar(&host, "host", "", "Filter runs by target host ID or title")
	cmd.Flags().StringVar(&status, "status", "", "Filter runs by status, conclusion, or outcome (e.g. verified, failure, in_progress)")
	return cmd
}

func (a *App) newDeployGetCmd() *cobra.Command {
	var fullLog bool
	cmd := &cobra.Command{
		Use:   "get <run-id>",
		Short: "Inspect a deployment run's host results, jobs, and structured failure diagnosis",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			runID, err := strconv.ParseInt(args[0], 10, 64)
			if err != nil || runID < 1 {
				return output.UsageError("invalidRunId", fmt.Sprintf("invalid run ID %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			detail, meta, err := client.GetDeployment(ctx, runID)
			if err != nil {
				return err
			}
			// Keep context window lean by omitting large preview log text unless --full-log is set.
			if !fullLog && detail.Preview != nil {
				detail.Preview.Log = ""
			}
			conclusion := ""
			if detail.Conclusion != nil {
				conclusion = *detail.Conclusion
			}
			rows := [][]string{
				{"Run ID", fmt.Sprint(runID)},
				{"Status", detail.Status},
				{"Conclusion", conclusion},
				{"Outcome", detail.Outcome},
				{"Revision", detail.Revision},
				{"Attempt", fmt.Sprint(detail.Attempt)},
			}
			if detail.BatchPhase != "" {
				rows = append(rows, []string{"Batch Phase", detail.BatchPhase})
			}
			if detail.Preview != nil && detail.Preview.Reason != "" {
				rows = append(rows, []string{"Diagnosis", detail.Preview.Reason})
				if detail.Preview.Evidence != "" {
					rows = append(rows, []string{"Evidence", detail.Preview.Evidence})
				}
			}
			var next []output.NextAction
			if detail.Preview != nil && detail.Preview.Job > 0 {
				next = append(next, output.NextAction{
					Command:     fmt.Sprintf("homelab deploy logs %d --job %d --step-only", runID, detail.Preview.Job),
					Description: "Read the failed step log",
				})
			}
			return a.Printer.Result(
				detail,
				&output.Meta{Project: rt.Project, Revision: detail.Revision, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"FIELD", "VALUE"}, Rows: rows},
				"",
				next...,
			)
		},
	}
	cmd.Flags().BoolVar(&fullLog, "full-log", false, "Include full preview log text in structured output")
	return cmd
}

func (a *App) newDeployLogsCmd() *cobra.Command {
	var (
		jobID    int64
		stepOnly bool
	)
	cmd := &cobra.Command{
		Use:   "logs <run-id>",
		Short: "Fetch logs and structured failure diagnosis for a deployment job",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			runID, err := strconv.ParseInt(args[0], 10, 64)
			if err != nil || runID < 1 {
				return output.UsageError("invalidRunId", fmt.Sprintf("invalid run ID %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			if jobID == 0 {
				detail, _, err := client.GetDeployment(ctx, runID)
				if err != nil {
					return err
				}
				for _, job := range detail.Jobs {
					if job.Conclusion != nil && (*job.Conclusion == "failure" || *job.Conclusion == "timed_out") {
						jobID = job.ID
						break
					}
				}
				if jobID == 0 && len(detail.Jobs) > 0 {
					jobID = detail.Jobs[0].ID
				}
				if jobID == 0 {
					return output.UsageError("noJobsFound", fmt.Sprintf("deployment run #%d has no jobs yet", runID), "", nil)
				}
			}
			logOut, meta, err := client.GetDeploymentJobLog(ctx, runID, jobID, stepOnly)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"runId": runID, "jobId": jobID, "output": logOut},
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				nil,
				logOut.Log,
			)
		},
	}
	cmd.Flags().Int64Var(&jobID, "job", 0, "Target job ID (defaults to first failed job, or first job)")
	cmd.Flags().BoolVar(&stepOnly, "step-only", true, "Prefer only the failed step log excerpt to minimize output")
	return cmd
}

func (a *App) newDeployRunCmd() *cobra.Command {
	var (
		revision string
		wait     bool
		stream   bool
	)
	cmd := &cobra.Command{
		Use:         "run <host>",
		Short:       "Dispatch a deployment of the current main revision to a host",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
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
			runID, meta, err := client.DispatchDeployment(ctx, host, revision)
			if err != nil {
				return err
			}
			if !wait {
				return a.Printer.Result(
					map[string]any{"host": host, "revision": revision, "runId": runID, "status": "queued"},
					&output.Meta{Project: rt.Project, Revision: revision, RequestID: meta.RequestID},
					nil,
					fmt.Sprintf("Dispatched deployment for %s at %s (run #%d).", host, revision[:min(7, len(revision))], runID),
					output.NextAction{Command: fmt.Sprintf("homelab deploy watch %d", runID), Description: "Watch deployment progress"},
				)
			}
			var onEvent func(service.WatchEvent)
			if stream {
				onEvent = func(ev service.WatchEvent) { _ = a.Printer.StreamEvent(ev) }
			} else {
				onEvent = func(ev service.WatchEvent) {
					a.Printer.Log("run #%d: status=%s outcome=%s", ev.RunID, ev.Status, ev.Outcome)
				}
			}
			detail, watchMeta, err := service.WatchDeployment(ctx, client, runID, 4*time.Second, onEvent)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"host": host, "runId": runID, "deployment": detail},
				&output.Meta{Project: rt.Project, Revision: detail.Revision, RequestID: watchMeta.RequestID},
				nil,
				fmt.Sprintf("Deployment run #%d finished (outcome: %s).", runID, detail.Outcome),
			)
		},
	}
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA (defaults to current main)")
	cmd.Flags().BoolVar(&wait, "wait", false, "Wait until the deployment completes")
	cmd.Flags().BoolVar(&stream, "stream", false, "Emit NDJSON progress events while waiting")
	return cmd
}

func (a *App) newDeployWatchCmd() *cobra.Command {
	var (
		interval time.Duration
		stream   bool
	)
	cmd := &cobra.Command{
		Use:   "watch <run-id>",
		Short: "Wait for an existing deployment run to finish and report its outcome and diagnosis",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			runID, err := strconv.ParseInt(args[0], 10, 64)
			if err != nil || runID < 1 {
				return output.UsageError("invalidRunId", fmt.Sprintf("invalid run ID %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			var onEvent func(service.WatchEvent)
			if stream {
				onEvent = func(ev service.WatchEvent) { _ = a.Printer.StreamEvent(ev) }
			} else {
				onEvent = func(ev service.WatchEvent) {
					a.Printer.Log("run #%d: status=%s phase=%s outcome=%s", ev.RunID, ev.Status, ev.BatchPhase, ev.Outcome)
				}
			}
			detail, meta, err := service.WatchDeployment(ctx, client, runID, interval, onEvent)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				detail,
				&output.Meta{Project: rt.Project, Revision: detail.Revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Deployment run #%d finished (outcome: %s).", runID, detail.Outcome),
			)
		},
	}
	cmd.Flags().DurationVar(&interval, "interval", 4*time.Second, "Polling interval")
	cmd.Flags().BoolVar(&stream, "stream", false, "Emit NDJSON progress events as status changes")
	return cmd
}

func (a *App) newDeployCancelCmd() *cobra.Command {
	var (
		attempt int
		yes     bool
	)
	cmd := &cobra.Command{
		Use:         "cancel <run-id>",
		Short:       "Cancel an in-progress deployment run",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true", "destructive": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := a.requireYes(yes, "Cancelling a deployment"); err != nil {
				return err
			}
			runID, err := strconv.ParseInt(args[0], 10, 64)
			if err != nil || runID < 1 {
				return output.UsageError("invalidRunId", fmt.Sprintf("invalid run ID %q", args[0]), "", nil)
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			if attempt <= 0 {
				detail, _, err := client.GetDeployment(ctx, runID)
				if err != nil {
					return err
				}
				attempt = detail.Attempt
			}
			meta, err := client.CancelDeployment(ctx, runID, attempt)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"runId": runID, "attempt": attempt, "cancellationRequested": true},
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Requested cancellation for deployment run #%d (attempt %d).", runID, attempt),
			)
		},
	}
	cmd.Flags().IntVar(&attempt, "attempt", 0, "Deployment attempt number (auto-detected if omitted)")
	cmd.Flags().BoolVar(&yes, "yes", false, "Confirm cancelling the deployment")
	return cmd
}

func (a *App) newDeployRollbackCmd() *cobra.Command {
	var (
		toRevision string
		title      string
		dryRun     bool
	)
	cmd := &cobra.Command{
		Use:         "rollback <host>",
		Short:       "Open a rollback pull request restoring config/<host>.cue from a previous verified revision",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			proposal, meta, err := service.RollbackHost(ctx, client, host, toRevision, title, dryRun)
			if err != nil {
				return err
			}
			if dryRun {
				return a.Printer.Result(
					proposal,
					&output.Meta{Project: rt.Project, Revision: proposal.Revision, RequestID: meta.RequestID},
					nil,
					fmt.Sprintf("Dry run passed: rolling back %s to %s.\n\n%s", host, proposal.TargetRevision, proposal.Diff),
				)
			}
			return a.Printer.Result(
				proposal,
				&output.Meta{Project: rt.Project, Revision: proposal.Revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Opened rollback pull request #%d for %s (restoring %s).", proposal.Number, host, proposal.TargetRevision),
				output.NextAction{Command: fmt.Sprintf("homelab change get %d", proposal.Number), Description: "Inspect rollback pull request checks"},
				output.NextAction{Command: fmt.Sprintf("homelab change merge %d --wait", proposal.Number), Description: "Merge and deploy rollback"},
			)
		},
	}
	cmd.Flags().StringVar(&toRevision, "to", "", "40-character target commit SHA (defaults to the host's last previous verified revision)")
	cmd.Flags().StringVar(&title, "title", "", "Custom pull request title (defaults to revert(<host>): roll back to <sha>)")
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "Validate and print the rollback diff without opening a pull request")
	return cmd
}
