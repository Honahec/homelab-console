package cli

import (
	"fmt"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/output"
)

func (a *App) newConsoleCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "console",
		Short: "Inspect the deployed Homelab Console Worker version and update status",
	}
	cmd.AddCommand(&cobra.Command{
		Use:   "update-status",
		Short: "Check the deployed Homelab Console version against published releases",
		RunE: func(cmd *cobra.Command, _ []string) error {
			client, _, err := a.resolveClient(false, false)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			status, meta, err := client.GetConsoleUpdate(ctx)
			if err != nil {
				return err
			}
			rows := [][]string{
				{"Current", status.Current},
				{"Latest", status.Latest},
				{"Breaking", fmt.Sprint(status.Breaking)},
				{"Deployment Files Changed", fmt.Sprint(status.DeploymentFiles)},
				{"Can Update", fmt.Sprint(status.CanUpdate)},
			}
			return a.Printer.Result(
				status,
				&output.Meta{RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"FIELD", "VALUE"}, Rows: rows},
				status.Current,
			)
		},
	})
	return cmd
}
