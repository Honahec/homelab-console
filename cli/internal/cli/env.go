package cli

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/output"
	"homelab/console/cli/internal/service"
)

func (a *App) newEnvCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "env",
		Short: "Write, read, and list client-side age-encrypted host environment values",
	}
	cmd.AddCommand(
		a.newEnvListCmd(),
		a.newEnvSetCmd(),
		a.newEnvReadCmd(),
	)
	return cmd
}

func (a *App) newEnvListCmd() *cobra.Command {
	var (
		file     string
		revision string
	)
	cmd := &cobra.Command{
		Use:     "list <host>",
		Short:   "List all environment keys on a host or service file (always redacted, supports undeclared keys)",
		Example: `homelab env list aliyun --file pocket-id`,
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			snap, _, err := client.GetConfig(ctx)
			if err != nil {
				return err
			}
			if revision == "" {
				revision = snap.Revision
			}
			files, err := resolveEnvReadFiles(snap, host, file, nil, nil)
			if err != nil {
				return err
			}
			res, meta, err := service.ReadHostEnv(ctx, client, host, revision, files, false)
			if err != nil {
				return err
			}
			rows := make([][]string, 0)
			for _, fName := range slices.Sorted(maps.Keys(res.Redacted)) {
				for _, k := range slices.Sorted(maps.Keys(res.Redacted[fName])) {
					r := res.Redacted[fName][k]
					state := "unset"
					if r.Set {
						state = fmt.Sprintf("set (len=%d sha256=%s)", r.Length, r.SHA256Prefix)
					}
					rows = append(rows, []string{fName, k, state})
				}
			}
			return a.Printer.Result(
				res,
				&output.Meta{Project: rt.Project, Revision: res.Revision, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"FILE", "KEY", "STATE"}, Rows: rows, Empty: "No environment keys found."},
				"",
			)
		},
	}
	cmd.Flags().StringVar(&file, "file", "", "Env file base name (host ID or service name; omit to list all mounted env files)")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA")
	return cmd
}

func (a *App) newEnvSetCmd() *cobra.Command {
	var (
		value     string
		valueFile string
		fromEnv   string
		fromStdin bool
		revision  string
		wait      bool
	)
	cmd := &cobra.Command{
		Use:         "set <host> <file> <key>",
		Short:       "Encrypt a single environment value locally with the host's age public key and write it",
		Example:     `printf '%s' "$API_KEY" | homelab env set demo web API_KEY --value-stdin --wait`,
		Args:        cobra.ExactArgs(3),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			host, file, key := args[0], args[1], args[2]
			secretVal, err := readSecretInput(value, valueFile, fromEnv, fromStdin, a.In, key)
			if err != nil {
				return err
			}
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			res, meta, err := service.WriteHostEnv(ctx, client, host, file, key, secretVal, revision, wait)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				res,
				&output.Meta{Project: rt.Project, Revision: res.Revision, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Dispatched encrypted write for %s/%s.env:%s (run #%d, status: %s).", host, file, key, res.RunID, res.Status),
			)
		},
	}
	cmd.Flags().StringVar(&value, "value", "", "Plaintext value (avoid in shared shell history; prefer --value-stdin, --value-file, or --from-env)")
	cmd.Flags().StringVar(&valueFile, "value-file", "", "Read secret value from a file")
	cmd.Flags().StringVar(&fromEnv, "from-env", "", "Read secret value from a local environment variable")
	cmd.Flags().BoolVar(&fromStdin, "value-stdin", false, "Read secret value from stdin")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA")
	cmd.Flags().BoolVar(&wait, "wait", false, "Wait for the host environment write run to complete")
	return cmd
}

func (a *App) newEnvReadCmd() *cobra.Command {
	var (
		file       string
		keys       []string
		spec       []string
		revision   string
		reveal     bool
		outputFile string
	)
	cmd := &cobra.Command{
		Use:     "read <host>",
		Short:   "Read host environment values via Cloudflare VPC or Actions using ephemeral age encryption (redacted by default; omit --keys to read all keys)",
		Example: `homelab env read demo --file web`,
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			host := args[0]
			client, rt, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()

			var files map[string][]string
			if len(spec) > 0 || (file != "" && len(keys) > 0) {
				files, err = resolveEnvReadFiles(nil, host, file, keys, spec)
				if err != nil {
					return err
				}
			} else {
				snap, _, snapErr := client.GetConfig(ctx)
				if snapErr != nil {
					return snapErr
				}
				if revision == "" {
					revision = snap.Revision
				}
				files, err = resolveEnvReadFiles(snap, host, file, keys, spec)
				if err != nil {
					return err
				}
			}
			// If writing to --output-file, decrypt plaintext locally so we can write mode 0600 without printing plaintext to stdout!
			needPlain := reveal || outputFile != ""
			res, meta, err := service.ReadHostEnv(ctx, client, host, revision, files, needPlain)
			if err != nil {
				return err
			}

			if outputFile != "" {
				encoded, err := json.MarshalIndent(res.Values, "", "  ")
				if err != nil {
					return err
				}
				encoded = append(encoded, '\n')
				if err := os.WriteFile(outputFile, encoded, 0o600); err != nil {
					return err
				}
				if !reveal {
					// Redact before printing to stdout/agent transcript.
					redactedRes, _, _ := redactFromPlain(res)
					return a.Printer.Result(
						map[string]any{
							"host":       host,
							"revision":   res.Revision,
							"transport":  res.Transport,
							"outputFile": outputFile,
							"mode":       "0600",
							"redacted":   redactedRes,
						},
						&output.Meta{Project: rt.Project, Revision: res.Revision, RequestID: meta.RequestID},
						nil,
						fmt.Sprintf("Wrote decrypted values to %s (mode 0600, transport: %s).", outputFile, res.Transport),
					)
				}
			}

			var rows [][]string
			if reveal {
				for _, fName := range slices.Sorted(maps.Keys(res.Values)) {
					for _, k := range slices.Sorted(maps.Keys(res.Values[fName])) {
						val := "<unset>"
						if res.Values[fName][k] != nil {
							val = *res.Values[fName][k]
						}
						rows = append(rows, []string{fName, k, val})
					}
				}
				return a.Printer.Result(
					res,
					&output.Meta{Project: rt.Project, Revision: res.Revision, RequestID: meta.RequestID},
					&output.TableData{Headers: []string{"FILE", "KEY", "VALUE"}, Rows: rows},
					"",
				)
			}
			for _, fName := range slices.Sorted(maps.Keys(res.Redacted)) {
				for _, k := range slices.Sorted(maps.Keys(res.Redacted[fName])) {
					r := res.Redacted[fName][k]
					state := "unset"
					if r.Set {
						state = fmt.Sprintf("set (len=%d sha256=%s)", r.Length, r.SHA256Prefix)
					}
					rows = append(rows, []string{fName, k, state})
				}
			}
			return a.Printer.Result(
				res,
				&output.Meta{Project: rt.Project, Revision: res.Revision, RequestID: meta.RequestID},
				&output.TableData{Headers: []string{"FILE", "KEY", "STATE"}, Rows: rows},
				"",
			)
		},
	}
	cmd.Flags().StringVar(&file, "file", "", "Env file base name (host ID or service name)")
	cmd.Flags().StringSliceVar(&keys, "keys", nil, "Comma-separated uppercase variable names")
	cmd.Flags().StringArrayVar(&spec, "spec", nil, "Multi-file specification file:KEY1,KEY2 (repeatable)")
	cmd.Flags().StringVar(&revision, "revision", "", "Expected main revision SHA")
	cmd.Flags().BoolVar(&reveal, "reveal", false, "Print plaintext secret values to stdout (default: redacted)")
	cmd.Flags().StringVar(&outputFile, "output-file", "", "Write decrypted JSON to a mode-0600 file instead of exposing plaintext on stdout")
	return cmd
}

func redactFromPlain(res *service.EnvReadResult) (map[string]map[string]map[string]any, int, error) {
	out := map[string]map[string]map[string]any{}
	count := 0
	for fName, entries := range res.Values {
		group := map[string]map[string]any{}
		for k, v := range entries {
			count++
			if v == nil {
				group[k] = map[string]any{"set": false}
			} else {
				group[k] = map[string]any{"set": true, "length": len(*v)}
			}
		}
		out[fName] = group
	}
	return out, count, nil
}

func resolveEnvReadFiles(snap *api.ConfigSnapshot, host, file string, keys, spec []string) (map[string][]string, error) {
	files := map[string][]string{}
	if file != "" {
		if len(keys) > 0 {
			files[file] = append(files[file], keys...)
		} else {
			files[file] = []string{"*"}
		}
	}
	for _, item := range spec {
		fName, rawKeys, ok := strings.Cut(item, ":")
		if !ok || strings.TrimSpace(fName) == "" {
			return nil, output.UsageError("invalidEnvSpec", fmt.Sprintf("invalid --spec %q (expected file:KEY1,KEY2 or file:*)", item), "", nil)
		}
		if strings.TrimSpace(rawKeys) == "" {
			files[strings.TrimSpace(fName)] = []string{"*"}
			continue
		}
		for _, k := range strings.Split(rawKeys, ",") {
			if trimmed := strings.TrimSpace(k); trimmed != "" {
				files[strings.TrimSpace(fName)] = append(files[strings.TrimSpace(fName)], trimmed)
			}
		}
	}
	if len(files) > 0 {
		return files, nil
	}
	if snap == nil {
		return nil, output.UsageError("envKeysRequired", "specify --file <name> or run against a host with configured env files", "", nil)
	}
	hosts, err := service.InspectSnapshot(snap)
	if err != nil {
		return nil, err
	}
	h, ok := hosts[host]
	if !ok {
		return nil, output.UsageError("hostNotFound", fmt.Sprintf("host %q not found", host), "", nil)
	}
	if len(h.HostEnv) > 0 {
		files[host] = []string{"*"}
	}
	for svcName, svc := range h.Services {
		if svcName == host {
			continue
		}
		expected := "/srv/homelab/env/" + svcName + ".env"
		if rawList, ok := svc.Compose["env_file"].([]any); ok {
			for _, entry := range rawList {
				if obj, ok := entry.(map[string]any); ok && obj["path"] == expected {
					files[svcName] = []string{"*"}
					break
				}
			}
		}
	}
	if len(files) == 0 {
		return nil, output.UsageError("noEnvFiles", fmt.Sprintf("host %q has no mounted environment files", host), "", nil)
	}
	return files, nil
}
