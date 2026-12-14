package cli

import (
	"fmt"
	"strings"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/describe"
	"homelab/console/cli/internal/output"
)

func (a *App) newDescribeCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "describe [command...]",
		Short: "Output machine-readable CLI command tree, flags, exit codes, and environment variables",
		RunE: func(_ *cobra.Command, args []string) error {
			target := a.Root
			if len(args) > 0 {
				found, remaining, err := a.Root.Find(args)
				if err != nil || len(remaining) > 0 || found == nil {
					return output.UsageError(
						"commandNotFound",
						fmt.Sprintf("unknown command path %q", strings.Join(args, " ")),
						"Run `homelab describe` with no arguments to inspect all commands.",
						nil,
					)
				}
				target = found
			}
			spec := describe.Build(a.Root, target, Version)
			return a.Printer.Result(spec, nil, nil, "")
		},
	}
}
