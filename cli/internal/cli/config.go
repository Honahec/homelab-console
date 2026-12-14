package cli

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/output"
	"homelab/console/cli/internal/service"
	"homelab/console/editor/cueeditor"
)

func (a *App) newConfigCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "config",
		Short: "Read, validate, format, diff, patch, and inspect CUE host configurations",
	}
	cmd.AddCommand(
		a.newConfigGetCmd(),
		a.newConfigPullCmd(),
		a.newConfigValidateCmd(),
		a.newConfigFmtCmd(),
		a.newConfigDiffCmd(),
		a.newConfigPatchCmd(),
		a.newConfigSchemaCmd(),
	)
	return cmd
}

func (a *App) newConfigGetCmd() *cobra.Command {
	var raw bool
	cmd := &cobra.Command{
		Use:   "get [host]",
		Short: "Read configuration snapshot or a specific host CUE file and evaluated state",
		Args:  cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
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
			if len(args) == 0 {
				summaries := service.SummarizeHosts(hosts)
				rows := make([][]string, 0, len(summaries))
				for _, h := range summaries {
					rows = append(rows, []string{h.ID, h.Name, h.Lifecycle, h.ImageDelivery, fmt.Sprint(h.ServiceCount)})
				}
				return a.Printer.Result(
					map[string]any{"revision": snap.Revision, "hosts": summaries, "files": slices.Sorted(maps.Keys(snap.Files))},
					&output.Meta{Project: rt.Project, Revision: snap.Revision, RequestID: meta.RequestID},
					&output.TableData{Headers: []string{"HOST", "NAME", "LIFECYCLE", "IMAGES", "SERVICES"}, Rows: rows, Empty: "No hosts configured."},
					snap.Revision,
				)
			}
			hostID := args[0]
			source, ok := snap.Files["config/"+hostID+".cue"]
			if !ok {
				return output.UsageError("hostNotFound", fmt.Sprintf("host %q not found", hostID), "Run `homelab host list` to see available hosts.", nil)
			}
			if raw {
				_, err := fmt.Fprint(a.Out, source)
				return err
			}
			return a.Printer.Result(
				map[string]any{
					"host":      hostID,
					"revision":  snap.Revision,
					"source":    source,
					"evaluated": hosts[hostID],
				},
				&output.Meta{Project: rt.Project, Revision: snap.Revision, RequestID: meta.RequestID},
				nil,
				source,
			)
		},
	}
	cmd.Flags().BoolVar(&raw, "raw", false, "Print raw config/<host>.cue source directly to stdout")
	return cmd
}

func (a *App) newConfigPullCmd() *cobra.Command {
	var outDir string
	cmd := &cobra.Command{
		Use:         "pull",
		Short:       "Download the current CUE configuration snapshot to a local directory",
		Annotations: map[string]string{"mutating": "true"},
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
			written := make([]string, 0, len(snap.Files))
			for _, rel := range slices.Sorted(maps.Keys(snap.Files)) {
				dest := filepath.Join(outDir, filepath.FromSlash(rel))
				if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
					return err
				}
				if err := os.WriteFile(dest, []byte(snap.Files[rel]), 0o644); err != nil {
					return err
				}
				written = append(written, rel)
			}
			return a.Printer.Result(
				map[string]any{"dir": outDir, "revision": snap.Revision, "files": written},
				&output.Meta{Project: rt.Project, Revision: snap.Revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Wrote %d files at revision %s into %s.", len(written), snap.Revision[:7], outDir),
			)
		},
	}
	cmd.Flags().StringVar(&outDir, "dir", ".", "Target directory to write CUE files")
	return cmd
}

func (a *App) newConfigValidateCmd() *cobra.Command {
	var localDir string
	var host string
	var filePath string
	cmd := &cobra.Command{
		Use:   "validate",
		Short: "Validate CUE configuration against the closed schema using the embedded CUE engine",
		RunE: func(cmd *cobra.Command, _ []string) error {
			var files map[string]string
			var revision string
			var project string
			var reqID string

			if localDir != "" {
				var err error
				files, err = service.LoadLocalCUEFiles(localDir)
				if err != nil {
					return err
				}
			} else {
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
				files = maps.Clone(snap.Files)
				revision = snap.Revision
				project = rt.Project
				reqID = meta.RequestID
			}

			if filePath != "" {
				if host == "" {
					host = strings.TrimSuffix(filepath.Base(filePath), ".cue")
				}
				data, err := os.ReadFile(filePath)
				if err != nil {
					return output.UsageError("fileReadFailed", err.Error(), "", nil)
				}
				files["config/"+host+".cue"] = string(data)
			}

			diags := service.ValidateFiles(files)
			if len(diags) > 0 {
				return output.UsageError(
					"cueValidationFailed",
					fmt.Sprintf("%d CUE validation error(s): %s", len(diags), diags[0].Message),
					"Fix the reported CUE diagnostics and re-run `homelab config validate`.",
					diags,
				)
			}
			return a.Printer.Result(
				map[string]any{"valid": true, "diagnostics": []cueeditor.FileDiagnostic{}},
				&output.Meta{Project: project, Revision: revision, RequestID: reqID},
				nil,
				"Configuration is valid.",
			)
		},
	}
	cmd.Flags().StringVar(&localDir, "local", "", "Validate a local repository directory instead of fetching from Homelab Console")
	cmd.Flags().StringVar(&host, "host", "", "Host ID for --file overlay")
	cmd.Flags().StringVar(&filePath, "file", "", "Overlay a local config/<host>.cue file onto the project schema before validating")
	return cmd
}

func (a *App) newConfigFmtCmd() *cobra.Command {
	var write bool
	cmd := &cobra.Command{
		Use:   "fmt <file>",
		Short: "Format a CUE file using the embedded CUE formatter",
		Args:  cobra.ExactArgs(1),
		RunE: func(_ *cobra.Command, args []string) error {
			data, err := os.ReadFile(args[0])
			if err != nil {
				return output.UsageError("fileReadFailed", err.Error(), "", nil)
			}
			formatted, err := cueeditor.Format(string(data))
			if err != nil {
				return output.UsageError("cueSyntaxError", err.Error(), "", nil)
			}
			changed := formatted != string(data)
			if write && changed {
				if err := os.WriteFile(args[0], []byte(formatted), 0o644); err != nil {
					return err
				}
			}
			if !write && !a.Printer.IsStructured() {
				_, err := fmt.Fprint(a.Out, formatted)
				return err
			}
			return a.Printer.Result(
				map[string]any{"file": args[0], "changed": changed, "written": write && changed, "source": formatted},
				nil,
				nil,
				formatted,
			)
		},
	}
	cmd.Flags().BoolVarP(&write, "write", "w", false, "Write formatted output back to the file")
	return cmd
}

func (a *App) newConfigDiffCmd() *cobra.Command {
	var filePath string
	cmd := &cobra.Command{
		Use:   "diff <host>",
		Short: "Show unified diff between a local CUE file and main on Homelab Console",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
			if filePath == "" {
				return output.UsageError("fileRequired", "--file is required", "Pass --file path/to/<host>.cue", nil)
			}
			localData, err := os.ReadFile(filePath)
			if err != nil {
				return output.UsageError("fileReadFailed", err.Error(), "", nil)
			}
			formatted, err := cueeditor.Format(string(localData))
			if err != nil {
				return output.UsageError("cueSyntaxError", err.Error(), "", nil)
			}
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
			original := snap.Files["config/"+host+".cue"]
			diff, err := service.UnifiedDiff(host, original, formatted)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"host": host, "revision": snap.Revision, "changed": original != formatted, "diff": diff},
				&output.Meta{Project: rt.Project, Revision: snap.Revision, RequestID: meta.RequestID},
				nil,
				diff,
			)
		},
	}
	cmd.Flags().StringVarP(&filePath, "file", "f", "", "Local CUE file to compare against main")
	_ = cmd.MarkFlagRequired("file")
	return cmd
}

func (a *App) newConfigPatchCmd() *cobra.Command {
	var (
		pathRaw  string
		sets     []string
		unsets   []string
		title    string
		revision string
		dryRun   bool
	)
	cmd := &cobra.Command{
		Use:         "patch <host>",
		Short:       "Apply a structured CUE AST patch, validate locally, and submit a PR (or --dry-run)",
		Example:     `homelab config patch demo --path hosts.demo.metadata --set imageDelivery='"direct"' --title "chore(demo): use direct pulls" --dry-run`,
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
			if strings.TrimSpace(pathRaw) == "" {
				return output.UsageError("pathRequired", "--path is required", "Example: --path hosts.demo.metadata", nil)
			}
			segments := strings.Split(pathRaw, ".")
			values := map[string]json.RawMessage{}
			for _, item := range sets {
				k, v, ok := strings.Cut(item, "=")
				if !ok || strings.TrimSpace(k) == "" {
					return output.UsageError("invalidSet", fmt.Sprintf("invalid --set %q (expected key=jsonValue)", item), "", nil)
				}
				raw := json.RawMessage(strings.TrimSpace(v))
				if !json.Valid(raw) {
					// Treat bare non-JSON strings as JSON string literals for convenience.
					encoded, _ := json.Marshal(strings.TrimSpace(v))
					raw = encoded
				}
				values[strings.TrimSpace(k)] = raw
			}
			if len(values) == 0 && len(unsets) == 0 {
				return output.UsageError("noPatchOps", "provide at least one --set or --unset flag", "", nil)
			}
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
			patched, err := service.PatchHost(snap, host, segments, values, unsets)
			if err != nil {
				return err
			}
			if dryRun {
				return a.Printer.Result(
					patched,
					&output.Meta{Project: rt.Project, Revision: snap.Revision, RequestID: meta.RequestID},
					nil,
					patched.Diff,
				)
			}
			if strings.TrimSpace(title) == "" {
				return output.UsageError("titleRequired", "--title is required when not using --dry-run", "", nil)
			}
			proposal, createMeta, err := service.ProposeChange(ctx, client, host, title, patched.Source, revision, false)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				proposal,
				&output.Meta{Project: rt.Project, Revision: proposal.Revision, RequestID: createMeta.RequestID},
				nil,
				fmt.Sprintf("Opened change #%d for %s.\n%s", proposal.Number, host, proposal.Diff),
				output.NextAction{Command: fmt.Sprintf("homelab change get %d", proposal.Number), Description: "Inspect validation checks and reviews"},
			)
		},
	}
	cmd.Flags().StringVar(&pathRaw, "path", "", "Dot-separated path inside the CUE file (e.g. hosts.demo.metadata)")
	cmd.Flags().StringArrayVar(&sets, "set", nil, "Field assignment key=jsonValue (repeatable)")
	cmd.Flags().StringArrayVar(&unsets, "unset", nil, "Field name to remove at path (repeatable)")
	cmd.Flags().StringVar(&title, "title", "", "Pull request title (required without --dry-run)")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA for optimistic locking")
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "Validate and display unified diff without opening a PR")
	return cmd
}

func (a *App) newConfigSchemaCmd() *cobra.Command {
	var localDir string
	cmd := &cobra.Command{
		Use:   "schema",
		Short: "Export the live JSON Schema for #Host from the project's CUE schema",
		RunE: func(cmd *cobra.Command, _ []string) error {
			var files map[string]string
			var revision, project, reqID string
			if localDir != "" {
				var err error
				files, err = service.LoadLocalCUEFiles(localDir)
				if err != nil {
					return err
				}
			} else {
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
				files = snap.Files
				revision = snap.Revision
				project = rt.Project
				reqID = meta.RequestID
			}
			raw, err := cueeditor.HostSchema(files)
			if err != nil {
				return output.UsageError("schemaUnavailable", err.Error(), "", nil)
			}
			var parsed any
			if err := json.Unmarshal(raw, &parsed); err != nil {
				return err
			}
			return a.Printer.Result(
				parsed,
				&output.Meta{Project: project, Revision: revision, RequestID: reqID},
				nil,
				string(raw),
			)
		},
	}
	cmd.Flags().StringVar(&localDir, "local", "", "Read schema from a local private repository directory")
	return cmd
}
