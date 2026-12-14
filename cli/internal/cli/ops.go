package cli

import (
	"fmt"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/output"
)

func (a *App) newOpsCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "ops",
		Short: "Query Cloudflare Observability operation logs and request traces",
	}
	cmd.AddCommand(
		a.newOpsListCmd(),
		a.newOpsTraceCmd(),
	)
	return cmd
}

func (a *App) newOpsListCmd() *cobra.Command {
	var (
		failedOnly bool
		cursor     string
		limit      int
	)
	cmd := &cobra.Command{
		Use:   "list",
		Short: "List recent console operation logs for the active project",
		RunE: func(cmd *cobra.Command, _ []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			list, meta, err := client.ListOperations(ctx, failedOnly, cursor, limit)
			if err != nil {
				return err
			}
			rows := make([][]string, 0, len(list.Entries))
			for _, e := range list.Entries {
				rows = append(rows, []string{
					e.Time,
					fmt.Sprint(e.Status),
					e.Method + " " + e.Route,
					e.Target,
					e.Code,
					e.RequestID,
				})
			}
			return a.Printer.Result(
				list,
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"TIME", "STATUS", "ROUTE", "TARGET", "CODE", "REQUEST ID"}, Rows: rows, Empty: "No operations recorded."},
				"",
			)
		},
	}
	cmd.Flags().BoolVar(&failedOnly, "failed", false, "Return only failed requests")
	cmd.Flags().StringVar(&cursor, "cursor", "", "Pagination cursor from a previous call")
	cmd.Flags().IntVar(&limit, "limit", 25, "Maximum number of entries to return")
	return cmd
}

func (a *App) newOpsTraceCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "trace <request-id>",
		Short: "Inspect the Workers Observability span waterfall for a request ID",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			trace, meta, err := client.GetOperationTrace(ctx, args[0])
			if err != nil {
				return err
			}
			return a.Printer.Result(
				trace,
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Trace %s: %d span(s).", trace.RequestID, len(trace.Spans)),
			)
		},
	}
}
