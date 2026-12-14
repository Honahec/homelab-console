package cli

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/skill"
)

func (a *App) newAgentCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "agent",
		Short: "Export or install the Homelab CLI Agent Skill (SKILL.md)",
	}
	cmd.AddCommand(
		&cobra.Command{
			Use:   "guide",
			Short: "Print the embedded SKILL.md guide for AI coding agents",
			RunE: func(_ *cobra.Command, _ []string) error {
				if a.Printer.IsStructured() {
					return a.Printer.Result(map[string]any{"name": "homelab-cli", "markdown": skill.Markdown}, nil, nil, skill.Markdown)
				}
				_, err := fmt.Fprint(a.Out, skill.Markdown)
				return err
			},
		},
		a.newAgentInstallSkillCmd(),
	)
	return cmd
}

func (a *App) newAgentInstallSkillCmd() *cobra.Command {
	var targetDir string
	cmd := &cobra.Command{
		Use:         "install-skill",
		Short:       "Install the homelab-cli SKILL.md into an agent skills directory (default: ~/.agents/skills/homelab-cli)",
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(_ *cobra.Command, _ []string) error {
			dir := targetDir
			if dir == "" {
				home, err := os.UserHomeDir()
				if err != nil {
					return err
				}
				dir = filepath.Join(home, ".agents", "skills", "homelab-cli")
			}
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return err
			}
			dest := filepath.Join(dir, "SKILL.md")
			if err := os.WriteFile(dest, []byte(skill.Markdown), 0o644); err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"path": dest, "installed": true},
				nil,
				nil,
				fmt.Sprintf("Installed homelab-cli skill to %s.", dest),
			)
		},
	}
	cmd.Flags().StringVar(&targetDir, "dir", "", "Target skill directory (default: ~/.agents/skills/homelab-cli)")
	return cmd
}
