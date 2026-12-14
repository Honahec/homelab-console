package cli

import (
	"fmt"
	"strings"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/output"
	"homelab/console/cli/internal/service"
)

func (a *App) newHostCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "host",
		Short: "Inspect hosts and run managed host lifecycle operations",
	}
	cmd.AddCommand(
		a.newHostListCmd(),
		a.newHostGetCmd(),
		a.newHostBootstrapCmd(),
		a.newHostAdoptCmd(),
		a.newHostRetireCmd(),
		a.newHostFinishCmd(),
		a.newHostRemoveUnreachableCmd(),
		a.newHostLegacyEntriesCmd(),
		a.newHostCleanupLegacyCmd(),
	)
	return cmd
}

func (a *App) newHostListCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "list",
		Short: "List hosts defined in the active project",
		RunE: func(cmd *cobra.Command, _ []string) error {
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
			summaries := service.SummarizeHosts(hosts)
			rows := make([][]string, 0, len(summaries))
			for _, h := range summaries {
				rows = append(rows, []string{h.ID, h.Name, h.Lifecycle, h.Credentials, h.ImageDelivery, fmt.Sprint(h.ServiceCount)})
			}
			return a.Printer.Result(
				map[string]any{"revision": snap.Revision, "hosts": summaries},
				&output.Meta{Project: rt.Project, Revision: snap.Revision, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"HOST", "NAME", "LIFECYCLE", "CREDS", "IMAGES", "SERVICES"}, Rows: rows, Empty: "No hosts configured."},
				"",
			)
		},
	}
}

func (a *App) newHostGetCmd() *cobra.Command {
	var (
		progress string
		runID    int64
	)
	cmd := &cobra.Command{
		Use:   "get <host>",
		Short: "Inspect live host readiness, age recipient status, and lifecycle runs",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			status, meta, err := client.GetHostStatus(ctx, host, progress, runID)
			if err != nil {
				return err
			}
			rows := [][]string{
				{"Host", host},
				{"Ready", fmt.Sprint(status.Ready)},
				{"Env Recipient", status.Recipient},
				{"Recent Runs", fmt.Sprint(len(status.Runs))},
			}
			return a.Printer.Result(
				status,
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"FIELD", "VALUE"}, Rows: rows},
				"",
			)
		},
	}
	cmd.Flags().StringVar(&progress, "progress", "", "Optional progress view: ssh or environment")
	cmd.Flags().Int64Var(&runID, "run", 0, "Optional host lifecycle run ID")
	return cmd
}

func (a *App) newHostBootstrapCmd() *cobra.Command {
	var (
		endpoint    string
		port        int
		user        string
		fingerprint string
		keyFile     string
		keyEnv      string
		keyStdin    bool
		revision    string
		wait        bool
		finish      bool
	)
	cmd := &cobra.Command{
		Use:         "bootstrap <host>",
		Short:       "Enroll a new host by sealing SSH credentials locally and running bootstrap",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			bootstrapKey, err := readSecretInput("", keyFile, keyEnv, keyStdin, a.In, "bootstrap SSH private key")
			if err != nil {
				return err
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			res, meta, err := service.BootstrapHost(ctx, client, service.BootstrapOptions{
				Host:            args[0],
				Revision:        revision,
				Endpoint:        endpoint,
				Port:            port,
				User:            user,
				Fingerprint:     fingerprint,
				BootstrapKeyPEM: bootstrapKey,
				Wait:            wait,
				AutoFinish:      finish,
			})
			if err != nil {
				return err
			}
			return a.Printer.Result(
				res,
				&output.Meta{Project: rt.Project, Revision: res.Revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Bootstrap run #%d for %s (status: %s).", res.RunID, res.Host, res.Status),
			)
		},
	}
	cmd.Flags().StringVar(&endpoint, "endpoint", "", "SSH hostname or IP")
	cmd.Flags().IntVar(&port, "port", 22, "SSH port")
	cmd.Flags().StringVar(&user, "user", "root", "Bootstrap SSH user")
	cmd.Flags().StringVar(&fingerprint, "fingerprint", "", "Pinned SSH host key SHA256 fingerprint (SHA256:...)")
	cmd.Flags().StringVar(&keyFile, "key-file", "", "Path to bootstrap SSH private key file")
	cmd.Flags().StringVar(&keyEnv, "key-env", "", "Environment variable holding bootstrap SSH private key")
	cmd.Flags().BoolVar(&keyStdin, "key-stdin", false, "Read bootstrap SSH private key from stdin")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA")
	cmd.Flags().BoolVar(&wait, "wait", false, "Wait for bootstrap workflow completion")
	cmd.Flags().BoolVar(&finish, "finish", false, "Automatically call finish after successful --wait")
	_ = cmd.MarkFlagRequired("endpoint")
	_ = cmd.MarkFlagRequired("fingerprint")
	return cmd
}

func (a *App) newHostAdoptCmd() *cobra.Command {
	var (
		fingerprint string
		revision    string
		wait        bool
		finish      bool
	)
	cmd := &cobra.Command{
		Use:         "adopt <host>",
		Short:       "Migrate a legacy host to managed credentials and age environment encryption",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			res, meta, err := service.AdoptHost(ctx, client, args[0], revision, fingerprint, wait, finish)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				res,
				&output.Meta{Project: rt.Project, Revision: res.Revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Adopt run #%d for %s (status: %s).", res.RunID, res.Host, res.Status),
			)
		},
	}
	cmd.Flags().StringVar(&fingerprint, "fingerprint", "", "Pinned SSH host key SHA256 fingerprint (SHA256:...)")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA")
	cmd.Flags().BoolVar(&wait, "wait", false, "Wait for adopt workflow completion")
	cmd.Flags().BoolVar(&finish, "finish", false, "Automatically call finish after successful --wait")
	_ = cmd.MarkFlagRequired("fingerprint")
	return cmd
}

func (a *App) newHostRetireCmd() *cobra.Command {
	var (
		revision string
		wait     bool
		finish   bool
		yes      bool
	)
	cmd := &cobra.Command{
		Use:         "retire <host>",
		Short:       "Retire a host by stopping services and revoking managed SSH keys",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true", "destructive": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := a.requireYes(yes, fmt.Sprintf("Retiring host %q", args[0])); err != nil {
				return err
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			res, meta, err := service.RetireHost(ctx, client, args[0], revision, wait, finish)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				res,
				&output.Meta{Project: rt.Project, Revision: res.Revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Retire run #%d for %s (status: %s).", res.RunID, res.Host, res.Status),
			)
		},
	}
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA")
	cmd.Flags().BoolVar(&wait, "wait", false, "Wait for retire workflow completion")
	cmd.Flags().BoolVar(&finish, "finish", false, "Automatically finish and open removal PR after successful --wait")
	cmd.Flags().BoolVar(&yes, "yes", false, "Confirm retiring this host")
	return cmd
}

func (a *App) newHostFinishCmd() *cobra.Command {
	var (
		operation string
		runID     int64
		revision  string
	)
	cmd := &cobra.Command{
		Use:         "finish <host>",
		Short:       "Finalize a completed bootstrap, adopt, or retire run",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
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
			pullNum, meta, err := client.FinishHostOperation(ctx, args[0], revision, operation, runID)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"host": args[0], "operation": operation, "runId": runID, "pullNumber": pullNum},
				&output.Meta{Project: rt.Project, Revision: revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Finalized %s for %s.", operation, args[0]),
			)
		},
	}
	cmd.Flags().StringVar(&operation, "operation", "", "Operation to finalize: bootstrap, adopt, or retire")
	cmd.Flags().Int64Var(&runID, "run", 0, "Completed host lifecycle run ID")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA")
	_ = cmd.MarkFlagRequired("operation")
	_ = cmd.MarkFlagRequired("run")
	return cmd
}

func (a *App) newHostRemoveUnreachableCmd() *cobra.Command {
	var (
		runID    int64
		revision string
		confirm  string
		yes      bool
	)
	cmd := &cobra.Command{
		Use:         "remove-unreachable <host>",
		Short:       "Remove credentials and open a removal PR after a failed retirement on an unreachable host",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true", "destructive": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
			if err := a.requireYes(yes, fmt.Sprintf("Removing unreachable host %q", host)); err != nil {
				return err
			}
			if confirm == "" {
				confirm = host
			}
			if confirm != host {
				return output.UsageError("confirmationMismatch", fmt.Sprintf("--confirm %q does not match host %q", confirm, host), "", nil)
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
			num, meta, err := client.RemoveUnreachableHost(ctx, host, revision, confirm, runID)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"host": host, "number": num, "revision": revision},
				&output.Meta{Project: rt.Project, Revision: revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Opened removal PR #%d for unreachable host %s.", num, host),
			)
		},
	}
	cmd.Flags().Int64Var(&runID, "run", 0, "Completed unsuccessful retire run ID")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA")
	cmd.Flags().StringVar(&confirm, "confirm", "", "Repeat the host ID to confirm removal")
	cmd.Flags().BoolVar(&yes, "yes", false, "Confirm removing this unreachable host")
	_ = cmd.MarkFlagRequired("run")
	return cmd
}

func (a *App) newHostLegacyEntriesCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "legacy-entries <host> [host...]",
		Short: "Check remaining repository-level legacy credential variables/secrets for hosts",
		Args:  cobra.MinimumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			counts, meta, err := client.GetLegacyEntries(ctx, args)
			if err != nil {
				return err
			}
			rows := make([][]string, 0, len(args))
			for _, host := range args {
				rows = append(rows, []string{host, fmt.Sprint(counts[host])})
			}
			return a.Printer.Result(
				counts,
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"HOST", "LEGACY ENTRIES"}, Rows: rows},
				"",
			)
		},
	}
}

func (a *App) newHostCleanupLegacyCmd() *cobra.Command {
	var (
		runID int64
		yes   bool
	)
	cmd := &cobra.Command{
		Use:         "cleanup-legacy <host>",
		Short:       "Delete legacy repository-level SSH variables/secret after verified managed deployment",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true", "destructive": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := a.requireYes(yes, fmt.Sprintf("Deleting legacy credentials for %q", args[0])); err != nil {
				return err
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			meta, err := client.CleanupLegacyHost(ctx, args[0], runID)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"host": args[0], "cleaned": true, "verifiedRun": runID},
				&output.Meta{Project: rt.Project, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Removed legacy entries for %s.", strings.TrimSpace(args[0])),
			)
		},
	}
	cmd.Flags().Int64Var(&runID, "run", 0, "Verified managed deployment run ID")
	cmd.Flags().BoolVar(&yes, "yes", false, "Confirm deleting legacy entries")
	_ = cmd.MarkFlagRequired("run")
	return cmd
}
