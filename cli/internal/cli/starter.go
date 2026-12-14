package cli

import (
	"fmt"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/output"
)

func (a *App) newStarterCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "starter",
		Short: "Check and sync managed Starter deployment files in your private repository",
	}
	cmd.AddCommand(
		a.newStarterStatusCmd(),
		a.newStarterSyncCmd(),
	)
	return cmd
}

func (a *App) newStarterStatusCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "status",
		Short: "Check whether the private repository's Starter deployment files are up to date",
		RunE: func(cmd *cobra.Command, _ []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			st, meta, err := client.GetStarterUpdate(ctx)
			if err != nil {
				return err
			}
			pull := ""
			if st.Pull != nil {
				pull = *st.Pull
			}
			var next []output.NextAction
			if st.State == "required" {
				next = append(next, output.NextAction{Command: "homelab starter sync", Description: "Open a Starter migration PR"})
			}
			return a.Printer.Result(
				st,
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				&output.TableData{
					Headers: []string{"STATE", "PULL REQUEST"},
					Rows:    [][]string{{st.State, pull}},
				},
				st.State,
				next...,
			)
		},
	}
}

func (a *App) newStarterSyncCmd() *cobra.Command {
	var (
		tag                 string
		acknowledgeBreaking bool
	)
	cmd := &cobra.Command{
		Use:         "sync",
		Short:       "Open a Starter migration pull request in the bound private repository",
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, _ []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			if tag == "" {
				info, _, err := client.GetConsoleUpdate(ctx)
				if err != nil {
					return err
				}
				tag = info.Current
			}
			pull, meta, err := client.SyncStarter(ctx, tag, acknowledgeBreaking)
			if err != nil {
				return err
			}
			plain := "Starter deployment files are already up to date."
			if pull != nil && *pull != "" {
				plain = fmt.Sprintf("Starter migration PR ready: %s", *pull)
			}
			return a.Printer.Result(
				map[string]any{"tag": tag, "pull": pull},
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				nil,
				plain,
			)
		},
	}
	cmd.Flags().StringVar(&tag, "tag", "", "Release tag (defaults to the running console's version)")
	cmd.Flags().BoolVar(&acknowledgeBreaking, "acknowledge-breaking", false, "Acknowledge breaking migration notes when syncing to a newer major release")
	return cmd
}
