package cli

import (
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/output"
	"homelab/console/cli/internal/service"
)

func (a *App) newServiceCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "service",
		Short: "Inspect and update services defined on a host",
	}
	cmd.AddCommand(
		a.newServiceListCmd(),
		a.newServiceSetImageCmd(),
	)
	return cmd
}

func (a *App) newServiceListCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "list <host>",
		Short: "List services configured on a host",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			hostID := args[0]
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			snap, meta, err := client.GetConfig(ctx)
			if err != nil {
				return err
			}
			hosts, err := service.InspectSnapshot(snap)
			if err != nil {
				return err
			}
			host, ok := hosts[hostID]
			if !ok {
				return output.UsageError("hostNotFound", fmt.Sprintf("host %q not found", hostID), "", nil)
			}
			type item struct {
				Name     string `json:"name"`
				Source   string `json:"source"`
				Target   string `json:"target"`
				Database bool   `json:"database"`
			}
			names := slices.Sorted(maps.Keys(host.Services))
			items := make([]item, 0, len(names))
			rows := make([][]string, 0, len(names))
			for _, name := range names {
				svc := host.Services[name]
				items = append(items, item{
					Name:     name,
					Source:   svc.Image.Source,
					Target:   svc.Image.Target,
					Database: svc.Database,
				})
				rows = append(rows, []string{name, svc.Image.Target, svc.Image.Source, fmt.Sprint(svc.Database)})
			}
			return a.Printer.Result(
				map[string]any{"host": hostID, "revision": snap.Revision, "services": items},
				&output.Meta{Project: rt.Project, Revision: snap.Revision, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"SERVICE", "TARGET", "SOURCE", "DATABASE"}, Rows: rows, Empty: "No services configured on this host."},
				"",
			)
		},
	}
}

func (a *App) newServiceSetImageCmd() *cobra.Command {
	var (
		source   string
		target   string
		resolve  bool
		wait     bool
		title    string
		revision string
		dryRun   bool
	)
	cmd := &cobra.Command{
		Use:         "set-image <host> <service>",
		Short:       "Pin a service image source/target (optionally resolving :latest) and open a PR or --dry-run",
		Args:        cobra.ExactArgs(2),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			hostID, serviceName := args[0], args[1]
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			snap, meta, err := client.GetConfig(ctx)
			if err != nil {
				return err
			}
			patched, resolvedSource, err := service.SetServiceImage(ctx, client, snap, hostID, serviceName, source, target, resolve, wait)
			if err != nil {
				return err
			}
			if dryRun {
				return a.Printer.Result(
					map[string]any{
						"host":           hostID,
						"service":        serviceName,
						"resolvedSource": resolvedSource,
						"revision":       snap.Revision,
						"dryRun":         true,
						"changed":        patched.Changed,
						"diff":           patched.Diff,
					},
					&output.Meta{Project: rt.Project, Revision: snap.Revision, RequestID: meta.RequestID},
					nil,
					patched.Diff,
				)
			}
			if strings.TrimSpace(title) == "" {
				title = fmt.Sprintf("chore(%s): update %s image", hostID, serviceName)
			}
			proposal, createMeta, err := service.ProposeChange(ctx, client, hostID, title, patched.Source, revision, false)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{
					"host":           hostID,
					"service":        serviceName,
					"resolvedSource": resolvedSource,
					"proposal":       proposal,
				},
				&output.Meta{Project: rt.Project, Revision: proposal.Revision, RequestID: createMeta.RequestID},
				nil,
				fmt.Sprintf("Opened change #%d for %s/%s.\n%s", proposal.Number, hostID, serviceName, proposal.Diff),
				output.NextAction{Command: fmt.Sprintf("homelab change merge %d --wait", proposal.Number), Description: "Queue and deploy after validation passes"},
			)
		},
	}
	cmd.Flags().StringVar(&source, "source", "", "Pinned image source (@sha256:... or :sha-..., or :latest with --resolve)")
	cmd.Flags().StringVar(&target, "target", "", "Unique local target image tag (must not end in :latest)")
	cmd.Flags().BoolVar(&resolve, "resolve", true, "Resolve :latest image tags to immutable digests via Homelab Console")
	cmd.Flags().BoolVar(&wait, "wait", true, "Wait if private GHCR resolution runs in GitHub Actions")
	cmd.Flags().StringVar(&title, "title", "", "Pull request title (defaults to chore(<host>): update <service> image)")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA for optimistic locking")
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "Validate and show diff without creating a PR")
	return cmd
}
