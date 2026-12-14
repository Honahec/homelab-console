package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/service"
	"homelab/console/editor/cueeditor"
)

func boolPtr(v bool) *bool { return &v }

// New creates an MCP server exposing Homelab Console capabilities backed by the shared service layer.
func New(client *api.Client, version string) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{
		Name:    "homelab",
		Version: version,
	}, nil)

	registerReadTools(server, client)
	registerWriteTools(server, client)
	return server
}

type emptyInput struct{}

type hostInput struct {
	Host string `json:"host" jsonschema:"Host ID (e.g. demo)"`
}

type changeNumberInput struct {
	Number int `json:"number" jsonschema:"Pull request number"`
}

type deployGetInput struct {
	RunID int64 `json:"runId" jsonschema:"Deployment workflow run ID"`
}

type deployLogInput struct {
	RunID    int64 `json:"runId" jsonschema:"Deployment workflow run ID"`
	JobID    int64 `json:"jobId" jsonschema:"GitHub Actions job ID"`
	StepOnly bool  `json:"stepOnly,omitempty" jsonschema:"Return only the failed step log excerpt"`
}

type opsListInput struct {
	FailedOnly bool   `json:"failedOnly,omitempty" jsonschema:"Return only failed requests"`
	Cursor     string `json:"cursor,omitempty" jsonschema:"Pagination cursor"`
	Limit      int    `json:"limit,omitempty" jsonschema:"Maximum entries to return"`
}

type opsTraceInput struct {
	RequestID string `json:"requestId" jsonschema:"Request UUID from X-Request-Id"`
}

type imageResolveInput struct {
	Source string `json:"source" jsonschema:"Image reference ending in :latest"`
	Wait   bool   `json:"wait,omitempty" jsonschema:"Wait for GitHub Actions resolution if GHCR private lookup is needed"`
}

type configPatchInput struct {
	Host     string         `json:"host" jsonschema:"Host ID"`
	Path     []string       `json:"path" jsonschema:"Path segments inside the CUE file (e.g. hosts, demo, metadata)"`
	Values   map[string]any `json:"values,omitempty" jsonschema:"Fields to set as JSON values"`
	Remove   []string       `json:"remove,omitempty" jsonschema:"Field names to remove at path"`
	Title    string         `json:"title,omitempty" jsonschema:"PR title (required when dryRun is false)"`
	DryRun   bool           `json:"dryRun,omitempty" jsonschema:"Validate and return diff without opening a PR"`
	Revision string         `json:"revision,omitempty" jsonschema:"Expected main SHA for optimistic locking"`
}

type changeCreateInput struct {
	Host     string `json:"host" jsonschema:"Host ID"`
	Title    string `json:"title" jsonschema:"Pull request title"`
	Source   string `json:"source" jsonschema:"Complete CUE file contents for config/<host>.cue"`
	Revision string `json:"revision,omitempty" jsonschema:"Expected main SHA for optimistic locking"`
	DryRun   bool   `json:"dryRun,omitempty" jsonschema:"Validate locally and return diff without opening a PR"`
}

type changeHeadInput struct {
	Number              int    `json:"number" jsonschema:"Pull request number"`
	Head                string `json:"head,omitempty" jsonschema:"Expected head SHA (fetched automatically if omitted)"`
	Wait                bool   `json:"wait,omitempty" jsonschema:"Wait for the dispatched deployment run to finish (merge only)"`
	AcknowledgeBreaking bool   `json:"acknowledgeBreaking,omitempty" jsonschema:"Confirm merging a PR flagged with a Breaking Major Upgrade warning"`
}

type deployRunInput struct {
	Host     string `json:"host" jsonschema:"Host ID to deploy"`
	Revision string `json:"revision,omitempty" jsonschema:"Expected main SHA (defaults to current main)"`
	Wait     bool   `json:"wait,omitempty" jsonschema:"Wait until the deployment completes"`
}

type deployRollbackInput struct {
	Host   string `json:"host" jsonschema:"Host ID to roll back"`
	To     string `json:"to,omitempty" jsonschema:"40-character target commit SHA (defaults to previous verified revision)"`
	Title  string `json:"title,omitempty" jsonschema:"Optional pull request title"`
	DryRun bool   `json:"dryRun,omitempty" jsonschema:"Validate and return rollback diff without opening a PR"`
}

type envReadInput struct {
	Host     string              `json:"host" jsonschema:"Host ID"`
	Files    map[string][]string `json:"files" jsonschema:"Map of env file base name (e.g. host ID or service name) to list of uppercase variable names (or ['*'] to list all keys)"`
	Revision string              `json:"revision,omitempty" jsonschema:"Expected main SHA"`
	Reveal   bool                `json:"reveal,omitempty" jsonschema:"Return plaintext secret values (defaults to false / redacted)"`
}

type envListInput struct {
	Host     string `json:"host" jsonschema:"Host ID"`
	File     string `json:"file,omitempty" jsonschema:"Optional env file base name (e.g. pocket-id); omit to list all mounted env files"`
	Revision string `json:"revision,omitempty" jsonschema:"Expected main SHA"`
}

func registerReadTools(server *mcp.Server, client *api.Client) {
	readOnly := &mcp.ToolAnnotations{ReadOnlyHint: true, IdempotentHint: true}

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_host_list",
		Description: "List all hosts defined in the active Homelab Console project with metadata, services, and Caddy sites.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, _ emptyInput) (*mcp.CallToolResult, map[string]any, error) {
		snap, _, err := client.GetConfig(ctx)
		if err != nil {
			return nil, nil, err
		}
		hosts, err := service.InspectSnapshot(snap)
		if err != nil {
			return nil, nil, err
		}
		return nil, map[string]any{
			"revision": snap.Revision,
			"hosts":    service.SummarizeHosts(hosts),
		}, nil
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_config_get",
		Description: "Fetch the CUE configuration source and evaluated structure for a host (or full snapshot if host is empty).",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in hostInput) (*mcp.CallToolResult, map[string]any, error) {
		snap, _, err := client.GetConfig(ctx)
		if err != nil {
			return nil, nil, err
		}
		if strings.TrimSpace(in.Host) == "" {
			hosts, err := service.InspectSnapshot(snap)
			if err != nil {
				return nil, nil, err
			}
			return nil, map[string]any{
				"revision": snap.Revision,
				"hosts":    service.SummarizeHosts(hosts),
			}, nil
		}
		fileKey := "config/" + in.Host + ".cue"
		src, ok := snap.Files[fileKey]
		if !ok {
			return nil, nil, fmt.Errorf("host %q not found", in.Host)
		}
		hosts, err := service.InspectSnapshot(snap)
		if err != nil {
			return nil, nil, err
		}
		return nil, map[string]any{
			"revision":  snap.Revision,
			"host":      in.Host,
			"source":    src,
			"evaluated": hosts[in.Host],
		}, nil
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_config_schema",
		Description: "Return the live JSON Schema for #Host from the project's CUE schema.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, _ emptyInput) (*mcp.CallToolResult, map[string]any, error) {
		snap, _, err := client.GetConfig(ctx)
		if err != nil {
			return nil, nil, err
		}
		raw, err := cueeditor.HostSchema(snap.Files)
		if err != nil {
			return nil, nil, err
		}
		var schema map[string]any
		if err := json.Unmarshal(raw, &schema); err != nil {
			return nil, nil, err
		}
		return nil, map[string]any{
			"revision": snap.Revision,
			"schema":   schema,
		}, nil
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_host_status",
		Description: "Get live host readiness, age encryption recipient presence, and recent host lifecycle runs.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in hostInput) (*mcp.CallToolResult, *api.HostStatus, error) {
		status, _, err := client.GetHostStatus(ctx, in.Host, "", 0)
		return nil, status, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_change_list",
		Description: "List Homelab Console pull requests for the active project.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, _ emptyInput) (*mcp.CallToolResult, map[string]any, error) {
		changes, _, err := client.ListChanges(ctx)
		if err != nil {
			return nil, nil, err
		}
		return nil, map[string]any{"changes": changes}, nil
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_change_get",
		Description: "Inspect a pull request's validation status, file patches, and reviews.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in changeNumberInput) (*mcp.CallToolResult, *api.ChangeDetail, error) {
		detail, _, err := client.GetChange(ctx, in.Number)
		return nil, detail, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_deploy_list",
		Description: "List recent deployment runs and their verified/failed outcomes.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, _ emptyInput) (*mcp.CallToolResult, *api.DeploymentList, error) {
		list, _, err := client.ListDeployments(ctx, 1)
		return nil, list, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_deploy_get",
		Description: "Inspect a deployment run's host results, jobs, and structured failure diagnosis.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in deployGetInput) (*mcp.CallToolResult, *api.DeploymentDetail, error) {
		detail, _, err := client.GetDeployment(ctx, in.RunID)
		return nil, detail, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_deploy_logs",
		Description: "Fetch job logs and failure diagnosis for a deployment job.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in deployLogInput) (*mcp.CallToolResult, *api.JobLogOutput, error) {
		out, _, err := client.GetDeploymentJobLog(ctx, in.RunID, in.JobID, in.StepOnly)
		return nil, out, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_image_resolve",
		Description: "Resolve a Docker Hub or GHCR :latest image tag to an immutable @sha256:... digest.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in imageResolveInput) (*mcp.CallToolResult, *api.ImageResolveResult, error) {
		res, err := service.ResolveImage(ctx, client, in.Source, in.Wait)
		return nil, res, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_env_list",
		Description: "List all keys in mounted host/service environment files (always redacted, supports undeclared keys like pocket-id.env).",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in envListInput) (*mcp.CallToolResult, *service.EnvReadResult, error) {
		files := map[string][]string{}
		revision := in.Revision
		if strings.TrimSpace(in.File) != "" {
			files[strings.TrimSpace(in.File)] = []string{"*"}
		} else {
			snap, _, err := client.GetConfig(ctx)
			if err != nil {
				return nil, nil, err
			}
			if revision == "" {
				revision = snap.Revision
			}
			hosts, err := service.InspectSnapshot(snap)
			if err != nil {
				return nil, nil, err
			}
			h, ok := hosts[in.Host]
			if !ok {
				return nil, nil, fmt.Errorf("host %q not found", in.Host)
			}
			if len(h.HostEnv) > 0 {
				files[in.Host] = []string{"*"}
			}
			for svcName, svc := range h.Services {
				if svcName == in.Host {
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
		}
		res, _, err := service.ReadHostEnv(ctx, client, in.Host, revision, files, false)
		return nil, res, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_env_read",
		Description: "Read host environment variables over Cloudflare VPC or GitHub Actions using ephemeral age encryption. Redacted by default.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in envReadInput) (*mcp.CallToolResult, *service.EnvReadResult, error) {
		res, _, err := service.ReadHostEnv(ctx, client, in.Host, in.Revision, in.Files, in.Reveal)
		return nil, res, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_ops_list",
		Description: "Query recent console operation logs from Cloudflare Observability.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in opsListInput) (*mcp.CallToolResult, *api.OperationList, error) {
		list, _, err := client.ListOperations(ctx, in.FailedOnly, in.Cursor, in.Limit)
		return nil, list, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_ops_trace",
		Description: "Fetch the span waterfall trace for a console request ID.",
		Annotations: readOnly,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in opsTraceInput) (*mcp.CallToolResult, *api.OperationTrace, error) {
		trace, _, err := client.GetOperationTrace(ctx, in.RequestID)
		return nil, trace, err
	})
}

func registerWriteTools(server *mcp.Server, client *api.Client) {
	mutating := &mcp.ToolAnnotations{ReadOnlyHint: false, DestructiveHint: boolPtr(false)}

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_config_patch",
		Description: "Apply a structured AST edit to config/<host>.cue, validate against the CUE schema, and open a PR (or dry-run diff).",
		Annotations: mutating,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in configPatchInput) (*mcp.CallToolResult, *service.ChangeProposal, error) {
		snap, _, err := client.GetConfig(ctx)
		if err != nil {
			return nil, nil, err
		}
		rawValues := make(map[string]json.RawMessage, len(in.Values))
		for k, v := range in.Values {
			encoded, err := json.Marshal(v)
			if err != nil {
				return nil, nil, fmt.Errorf("encode value for %q: %w", k, err)
			}
			rawValues[k] = encoded
		}
		patched, err := service.PatchHost(snap, in.Host, in.Path, rawValues, in.Remove)
		if err != nil {
			return nil, nil, err
		}
		if in.DryRun {
			return nil, &service.ChangeProposal{
				Host:     in.Host,
				Title:    in.Title,
				Revision: snap.Revision,
				DryRun:   true,
				Changed:  patched.Changed,
				Diff:     patched.Diff,
			}, nil
		}
		proposal, _, err := service.ProposeChange(ctx, client, in.Host, in.Title, patched.Source, in.Revision, false)
		return nil, proposal, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_change_create",
		Description: "Validate a full config/<host>.cue file locally against the CUE schema and open a PR (or dry-run diff).",
		Annotations: mutating,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in changeCreateInput) (*mcp.CallToolResult, *service.ChangeProposal, error) {
		proposal, _, err := service.ProposeChange(ctx, client, in.Host, in.Title, in.Source, in.Revision, in.DryRun)
		return nil, proposal, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_change_merge",
		Description: "Queue a validated console pull request for merge and deployment.",
		Annotations: mutating,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in changeHeadInput) (*mcp.CallToolResult, map[string]any, error) {
		detail, _, err := client.GetChange(ctx, in.Number)
		if err != nil {
			return nil, nil, err
		}
		head := in.Head
		if head == "" {
			head = detail.Head
		}
		if !in.AcknowledgeBreaking {
			for _, rev := range detail.Reviews {
				if rev.Revision != "" && detail.Head != "" && rev.Revision != detail.Head {
					continue
				}
				if strings.Contains(rev.Body, "Breaking Major Upgrade") {
					return nil, nil, fmt.Errorf("change #%d includes a Breaking Major Upgrade warning; inspect migration notes and re-call with acknowledgeBreaking=true", in.Number)
				}
			}
		}
		runID, _, err := client.MergeChange(ctx, in.Number, head)
		if err != nil {
			return nil, nil, err
		}
		if !in.Wait {
			return nil, map[string]any{"number": in.Number, "runId": runID, "status": "queued"}, nil
		}
		deployDetail, _, err := service.WatchDeployment(ctx, client, runID, 4*time.Second, nil)
		return nil, map[string]any{"number": in.Number, "runId": runID, "deployment": deployDetail}, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_deploy_run",
		Description: "Dispatch a deployment of the current main revision to a host, optionally waiting for completion.",
		Annotations: mutating,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in deployRunInput) (*mcp.CallToolResult, map[string]any, error) {
		revision := in.Revision
		if revision == "" {
			snap, _, err := client.GetConfig(ctx)
			if err != nil {
				return nil, nil, err
			}
			revision = snap.Revision
		}
		runID, _, err := client.DispatchDeployment(ctx, in.Host, revision)
		if err != nil {
			return nil, nil, err
		}
		if !in.Wait {
			return nil, map[string]any{"host": in.Host, "revision": revision, "runId": runID, "status": "queued"}, nil
		}
		detail, _, err := service.WatchDeployment(ctx, client, runID, 4*time.Second, nil)
		return nil, map[string]any{"host": in.Host, "revision": revision, "runId": runID, "deployment": detail}, err
	})

	mcp.AddTool(server, &mcp.Tool{
		Name:        "homelab_deploy_rollback",
		Description: "Restore a host's CUE configuration from a previous verified revision and open a rollback PR (or dry-run diff).",
		Annotations: mutating,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in deployRollbackInput) (*mcp.CallToolResult, *service.RollbackProposal, error) {
		proposal, _, err := service.RollbackHost(ctx, client, in.Host, in.To, in.Title, in.DryRun)
		return nil, proposal, err
	})
}
