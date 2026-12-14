package cli

import (
	"fmt"

	"github.com/spf13/cobra"
	"homelab/console/cli/internal/config"
	"homelab/console/cli/internal/output"
)

func (a *App) newProjectCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "project",
		Short: "Select, verify, create, or initialize private homelab repositories",
	}
	cmd.AddCommand(
		a.newProjectUseCmd(),
		a.newProjectResolveCmd(),
		a.newProjectCreateCmd(),
		a.newProjectInitCmd(),
	)
	return cmd
}

func (a *App) newProjectUseCmd() *cobra.Command {
	var verify bool
	cmd := &cobra.Command{
		Use:         "use <owner/repo>",
		Short:       "Verify and save the default private homelab repository for the active profile",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			name := args[0]
			rt, cfg, err := a.runtimeConfig()
			if err != nil {
				return err
			}
			var info any = map[string]any{"name": name, "profile": rt.Profile}
			var reqID string
			if verify {
				client, _, err := a.resolveClient(true, false)
				if err != nil {
					return err
				}
				ctx, cancel := a.commandContext(cmd)
				defer cancel()
				resolved, meta, err := client.ResolveProject(ctx, name)
				if err != nil {
					return err
				}
				name = resolved.Name
				info = resolved
				reqID = meta.RequestID
			}
			profile := cfg.Profiles[rt.Profile]
			profile.Project = name
			if rt.ConsoleURL != "" {
				profile.ConsoleURL = rt.ConsoleURL
			}
			cfg.Profiles[rt.Profile] = profile
			cfg.ActiveProfile = rt.Profile
			if err := config.Save(rt.ConfigDir, cfg); err != nil {
				return err
			}
			return a.Printer.Result(
				info,
				&output.Meta{Project: name, RequestID: reqID},
				nil,
				fmt.Sprintf("Selected project %s (profile: %s).", name, rt.Profile),
				output.NextAction{Command: "homelab host list", Description: "Inspect hosts in this project"},
			)
		},
	}
	cmd.Flags().BoolVar(&verify, "verify", true, "Verify repository access and Starter layout before saving")
	return cmd
}

func (a *App) newProjectResolveCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "resolve <owner/repo>",
		Short: "Verify access and Starter layout for a private repository without modifying local config",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			client, _, err := a.resolveClient(true, false)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			info, meta, err := client.ResolveProject(ctx, args[0])
			if err != nil {
				return err
			}
			return a.Printer.Result(
				info,
				&output.Meta{Project: info.Name, RequestID: meta.RequestID},
				&output.TableData{
					Headers: []string{"ID", "NAME", "BRANCH", "CAN WRITE"},
					Rows:    [][]string{{info.ID, info.Name, info.DefaultBranch, fmt.Sprint(info.CanWrite)}},
				},
				info.Name,
			)
		},
	}
}

func (a *App) newProjectCreateCmd() *cobra.Command {
	return &cobra.Command{
		Use:         "create <repo-name>",
		Short:       "Create a new private homelab repository under your GitHub account",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			client, _, err := a.resolveClient(true, false)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			id, meta, err := client.CreateProject(ctx, args[0])
			if err != nil {
				return err
			}
			return a.Printer.Result(
				map[string]any{"id": id, "name": args[0], "pending": true},
				&output.Meta{RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Created private repository %s (id: %s). Grant the GitHub App access, then run `homelab project init <owner/%s>`.", args[0], id, args[0]),
				output.NextAction{Command: fmt.Sprintf("homelab project init <owner>/%s --id %s", args[0], id), Description: "Seed Starter files and production environment"},
			)
		},
	}
}

func (a *App) newProjectInitCmd() *cobra.Command {
	var id string
	cmd := &cobra.Command{
		Use:         "init <owner/repo>",
		Short:       "Initialize a newly created private repository with Starter files and production environment",
		Args:        cobra.ExactArgs(1),
		Annotations: map[string]string{"mutating": "true"},
		RunE: func(cmd *cobra.Command, args []string) error {
			client, _, err := a.resolveClient(true, false)
			if err != nil {
				return err
			}
			ctx, cancel := a.commandContext(cmd)
			defer cancel()
			info, meta, err := client.InitializeProject(ctx, args[0], id)
			if err != nil {
				return err
			}
			return a.Printer.Result(
				info,
				&output.Meta{Project: info.Name, RequestID: meta.RequestID},
				nil,
				fmt.Sprintf("Initialized %s (id: %s).", info.Name, info.ID),
				output.NextAction{Command: "homelab project use " + info.Name, Description: "Set as active project"},
			)
		},
	}
	cmd.Flags().StringVar(&id, "id", "", "Optional numeric GitHub repository ID to verify")
	return cmd
}
