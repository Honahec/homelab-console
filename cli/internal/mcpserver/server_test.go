package mcpserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/crypto"
)

const testHostCUE = `package homelab

hosts: demo: {
	metadata: name: "Example server"
	restart: "unless-stopped"
	networks: {edge: {}, backend: {}}
	caddy: {email: "ops@example.com", sites: {}}
	hostEnv: {}
	services: {
		"web": {
			image: {source: "ghcr.io/example/web:sha-abcdef1", target: "example/web:v1"}
			compose: {networks: ["edge"]}
		}
	}
}
`

func starterSnapshotFiles(t *testing.T) map[string]string {
	t.Helper()
	files := map[string]string{"config/demo.cue": testHostCUE}
	for _, name := range []string{"cue.mod/module.cue", "config/00-package.cue", "homelab-schema.cue", "homelab-outputs.cue"} {
		data, err := os.ReadFile("../../../starter/" + name)
		if err != nil {
			t.Fatal(err)
		}
		files[name] = string(data)
	}
	return files
}

func TestMCPServerToolsOverInMemoryTransport(t *testing.T) {
	files := starterSnapshotFiles(t)
	rev := strings.Repeat("a", 40)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "GET" && r.URL.Path == "/api/config":
			_ = json.NewEncoder(w).Encode(api.ConfigSnapshot{Revision: rev, Files: files})
		case r.Method == "POST" && r.URL.Path == "/api/hosts/demo/environment/read":
			var req struct {
				Recipient string              `json:"recipient"`
				Files     map[string][]string `json:"files"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			val := "top-secret-value"
			armored, err := crypto.SealAgeJSON(req.Recipient, map[string]map[string]*string{
				"web": {"API_KEY": &val},
			})
			if err != nil {
				http.Error(w, err.Error(), 500)
				return
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write([]byte(armored))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client := api.NewClient(srv.URL, "test-token", "tester/lab", "test")
	mcpSrv := New(client, "test")

	t1, t2 := mcp.NewInMemoryTransports()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	go func() {
		_ = mcpSrv.Run(ctx, t1)
	}()

	mcpClient := mcp.NewClient(&mcp.Implementation{Name: "test-client", Version: "1.0.0"}, nil)
	session, err := mcpClient.Connect(ctx, t2, nil)
	if err != nil {
		t.Fatalf("MCP connect failed: %v", err)
	}
	defer session.Close()

	tools, err := session.ListTools(ctx, &mcp.ListToolsParams{})
	if err != nil {
		t.Fatalf("ListTools failed: %v", err)
	}
	if len(tools.Tools) < 15 {
		t.Fatalf("expected >= 15 MCP tools, got %d", len(tools.Tools))
	}

	// 1. Call homelab_host_list
	res, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "homelab_host_list"})
	if err != nil || res.IsError {
		t.Fatalf("homelab_host_list failed: %+v, err=%v", res, err)
	}
	text := res.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(text, `"id":"demo"`) {
		t.Fatalf("expected demo host in MCP output, got %s", text)
	}

	// 2. Call homelab_config_patch with dryRun=true
	patchRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name: "homelab_config_patch",
		Arguments: map[string]any{
			"host":   "demo",
			"path":   []string{"hosts", "demo", "metadata"},
			"values": map[string]any{"imageDelivery": "direct"},
			"dryRun": true,
		},
	})
	if err != nil || patchRes.IsError {
		t.Fatalf("homelab_config_patch failed: %+v, err=%v", patchRes, err)
	}
	patchText := patchRes.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(patchText, `imageDelivery`) || !strings.Contains(patchText, `"dryRun":true`) {
		t.Fatalf("unexpected patch output: %s", patchText)
	}

	// 3. Call homelab_env_read (redacted by default, VPC direct decryption)
	envRes, err := session.CallTool(ctx, &mcp.CallToolParams{
		Name: "homelab_env_read",
		Arguments: map[string]any{
			"host":  "demo",
			"files": map[string][]string{"web": {"API_KEY"}},
		},
	})
	if err != nil || envRes.IsError {
		t.Fatalf("homelab_env_read failed: %+v, err=%v", envRes, err)
	}
	envText := envRes.Content[0].(*mcp.TextContent).Text
	if strings.Contains(envText, "top-secret-value") {
		t.Fatalf("plaintext secret leaked in default redacted MCP output: %s", envText)
	}
	if !strings.Contains(envText, `"transport":"vpc"`) || !strings.Contains(envText, `"set":true`) {
		t.Fatalf("unexpected redacted env output: %s", envText)
	}
}
