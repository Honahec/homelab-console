package describe

import (
	"slices"
	"strings"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"
	"homelab/console/cli/internal/output"
)

type FlagSpec struct {
	Name      string `json:"name"`
	Shorthand string `json:"shorthand,omitempty"`
	Type      string `json:"type"`
	Default   string `json:"default,omitempty"`
	Usage     string `json:"usage"`
	Required  bool   `json:"required,omitempty"`
}

type CommandSpec struct {
	Path        string        `json:"path"`
	Use         string        `json:"use"`
	Short       string        `json:"short"`
	Long        string        `json:"long,omitempty"`
	Example     string        `json:"example,omitempty"`
	Mutating    bool          `json:"mutating"`
	Destructive bool          `json:"destructive,omitempty"`
	SupportsDry bool          `json:"supportsDryRun,omitempty"`
	SupportsWait bool         `json:"supportsWait,omitempty"`
	Flags       []FlagSpec    `json:"flags,omitempty"`
	Subcommands []CommandSpec `json:"subcommands,omitempty"`
}

type ExitCodeSpec struct {
	Code        int    `json:"code"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

type CLISpec struct {
	Name        string            `json:"name"`
	Version     string            `json:"version"`
	GlobalFlags []FlagSpec        `json:"globalFlags"`
	EnvVars     map[string]string `json:"envVars"`
	ExitCodes   []ExitCodeSpec    `json:"exitCodes"`
	Command     CommandSpec       `json:"command"`
}

// Build inspects a Cobra command (root or specific subcommand) and produces a machine-readable specification.
func Build(root, target *cobra.Command, version string) CLISpec {
	return CLISpec{
		Name:        root.Name(),
		Version:     version,
		GlobalFlags: collectFlags(root.PersistentFlags()),
		EnvVars: map[string]string{
			"HOMELAB_CONSOLE_URL": "Base URL of your deployed Homelab Console Worker",
			"HOMELAB_PROJECT":     "Target private repository (owner/repo or numeric ID)",
			"HOMELAB_TOKEN":       "CLI Bearer token (overrides stored credentials)",
			"HOMELAB_PROFILE":     "Named configuration profile (default: default)",
			"HOMELAB_OUTPUT":      "Output format: auto, json, yaml, table, plain",
			"HOMELAB_CONFIG_DIR":  "Override configuration and credentials directory",
		},
		ExitCodes: []ExitCodeSpec{
			{Code: output.ExitOK, Name: "ok", Description: "Success"},
			{Code: output.ExitGeneral, Name: "error", Description: "General or unexpected error"},
			{Code: output.ExitUsage, Name: "usage", Description: "Invalid arguments, missing non-TTY confirmation, or local CUE validation error"},
			{Code: output.ExitAuth, Name: "auth", Description: "Authentication missing or expired"},
			{Code: output.ExitConflict, Name: "conflict", Description: "Optimistic locking conflict (stale revision/head or pending host PR)"},
			{Code: output.ExitPermission, Name: "permission", Description: "Insufficient GitHub App or repository permissions"},
			{Code: output.ExitRemote, Name: "remote", Description: "Remote deployment, workflow, or GitHub operation failed"},
			{Code: output.ExitTimeout, Name: "timeout", Description: "Wait/watch deadline exceeded"},
		},
		Command: buildCommand(target),
	}
}

func buildCommand(cmd *cobra.Command) CommandSpec {
	spec := CommandSpec{
		Path:         cmd.CommandPath(),
		Use:          cmd.Use,
		Short:        cmd.Short,
		Long:         strings.TrimSpace(cmd.Long),
		Example:      strings.TrimSpace(cmd.Example),
		Mutating:     cmd.Annotations["mutating"] == "true",
		Destructive:  cmd.Annotations["destructive"] == "true",
		SupportsDry:  cmd.Flags().Lookup("dry-run") != nil,
		SupportsWait: cmd.Flags().Lookup("wait") != nil,
		Flags:        collectFlags(cmd.NonInheritedFlags()),
	}
	subs := cmd.Commands()
	slices.SortFunc(subs, func(a, b *cobra.Command) int {
		return strings.Compare(a.Name(), b.Name())
	})
	for _, sub := range subs {
		if sub.Hidden || sub.Name() == "help" || sub.Name() == "completion" {
			continue
		}
		spec.Subcommands = append(spec.Subcommands, buildCommand(sub))
	}
	return spec
}

func collectFlags(fs *pflag.FlagSet) []FlagSpec {
	if fs == nil {
		return nil
	}
	var out []FlagSpec
	fs.VisitAll(func(f *pflag.Flag) {
		if f.Hidden || f.Name == "help" {
			return
		}
		required := false
		if vals, ok := f.Annotations[cobra.BashCompOneRequiredFlag]; ok && len(vals) > 0 {
			required = true
		}
		out = append(out, FlagSpec{
			Name:      f.Name,
			Shorthand: f.Shorthand,
			Type:      f.Value.Type(),
			Default:   f.DefValue,
			Usage:     f.Usage,
			Required:  required,
		})
	})
	return out
}
