package cli

import (
	"fmt"
	"runtime"

	"github.com/spf13/cobra"
)

func (a *App) newVersionCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "version",
		Short: "Show CLI version and build metadata",
		RunE: func(_ *cobra.Command, _ []string) error {
			data := map[string]any{
				"version": Version,
				"commit":  Commit,
				"date":    Date,
				"go":      runtime.Version(),
				"os":      runtime.GOOS,
				"arch":    runtime.GOARCH,
			}
			plain := fmt.Sprintf("homelab %s (%s %s/%s)", Version, Commit, runtime.GOOS, runtime.GOARCH)
			return a.Printer.Result(data, nil, nil, plain)
		},
	}
}
