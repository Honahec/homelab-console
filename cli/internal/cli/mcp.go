package cli

import (
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/spf13/cobra"
	"homelab/console/cli/internal/mcpserver"
)

func (a *App) newMCPCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "mcp",
		Short: "Run Homelab CLI as a Model Context Protocol (MCP) server",
	}
	cmd.AddCommand(&cobra.Command{
		Use:   "serve",
		Short: "Start a stdio MCP server exposing Homelab Console tools to AI agents",
		RunE: func(cmd *cobra.Command, _ []string) error {
			client, _, err := a.resolveClient(true, true)
			if err != nil {
				return err
			}
			ctx := cmd.Context()
			server := mcpserver.New(client, Version)
			return server.Run(ctx, &mcp.StdioTransport{})
		},
	})
	return cmd
}
