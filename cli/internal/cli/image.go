package cli

import (
	"fmt"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/output"
	"homelab/console/cli/internal/service"
)

func (a *App) newImageCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "image",
		Short: "Resolve container image references to pinned digests",
	}
	cmd.AddCommand(a.newImageResolveCmd())
	return cmd
}

func (a *App) newImageResolveCmd() *cobra.Command {
	var wait bool
	cmd := &cobra.Command{
		Use:   "resolve <image:latest>",
		Short: "Resolve a Docker Hub or GHCR :latest tag to an immutable @sha256:... digest",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			res, err := service.ResolveImage(ctx, client, args[0], wait)
			if err != nil {
				return err
			}
			plain := ""
			if res.Source != nil {
				plain = *res.Source
			} else if res.ID > 0 {
				plain = fmt.Sprintf("Resolution dispatched as GitHub Actions run #%d.", res.ID)
			}
			return a.Printer.Result(
				res,
				&output.Meta{Project: rt.Project},
				nil,
				plain,
			)
		},
	}
	cmd.Flags().BoolVar(&wait, "wait", true, "Wait when private GHCR lookup runs via GitHub Actions")
	return cmd
}
