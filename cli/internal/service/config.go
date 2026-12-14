package service

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/pmezard/go-difflib/difflib"
	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/output"
	"homelab/console/editor/cueeditor"
)

var (
	hostIDPattern      = regexp.MustCompile(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`)
	serviceNamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]*$`)
)

// HostSummary is a concise, token-efficient summary of a host from evaluated CUE.
type HostSummary struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	Lifecycle     string   `json:"lifecycle"`
	Bootstrap     string   `json:"bootstrap"`
	Credentials   string   `json:"credentials"`
	ImageDelivery string   `json:"imageDelivery"`
	ImageProxy    string   `json:"imageProxy,omitempty"`
	ServiceCount  int      `json:"serviceCount"`
	Services      []string `json:"services"`
	Sites         []string `json:"sites"`
}

type EvaluatedHost struct {
	Metadata struct {
		Name          string `json:"name"`
		Lifecycle     string `json:"lifecycle"`
		Bootstrap     string `json:"bootstrap"`
		Architecture  string `json:"architecture"`
		Privilege     string `json:"privilege"`
		Credentials   string `json:"credentials"`
		ImageDelivery string `json:"imageDelivery"`
		ImageProxy    string `json:"imageProxy,omitempty"`
	} `json:"metadata"`
	Restart  string                      `json:"restart"`
	Services map[string]EvaluatedService `json:"services"`
	Caddy    struct {
		Email string                    `json:"email"`
		Sites map[string]map[string]any `json:"sites"`
	} `json:"caddy"`
	HostEnv map[string]string `json:"hostEnv"`
}

type EvaluatedService struct {
	Image struct {
		Source string `json:"source"`
		Target string `json:"target"`
	} `json:"image"`
	Database   bool              `json:"database"`
	Env        map[string]string `json:"env,omitempty"`
	InitialEnv map[string]string `json:"initialEnv,omitempty"`
	Compose    map[string]any    `json:"compose,omitempty"`
}

// InspectSnapshot evaluates all hosts in a ConfigSnapshot using the embedded CUE engine.
func InspectSnapshot(snapshot *api.ConfigSnapshot) (map[string]EvaluatedHost, error) {
	raw, err := cueeditor.Inspect(snapshot.Files)
	if err != nil {
		return nil, output.UsageError("cueInvalid", err.Error(), "Run `homelab config validate` to inspect diagnostics.", nil)
	}
	var hosts map[string]EvaluatedHost
	if err := json.Unmarshal(raw, &hosts); err != nil {
		return nil, fmt.Errorf("decode evaluated hosts: %w", err)
	}
	return hosts, nil
}

// SummarizeHosts builds a deterministic sorted slice of HostSummary.
func SummarizeHosts(hosts map[string]EvaluatedHost) []HostSummary {
	ids := slices.Sorted(maps.Keys(hosts))
	out := make([]HostSummary, 0, len(ids))
	for _, id := range ids {
		h := hosts[id]
		services := slices.Sorted(maps.Keys(h.Services))
		sites := slices.Sorted(maps.Keys(h.Caddy.Sites))
		out = append(out, HostSummary{
			ID:            id,
			Name:          h.Metadata.Name,
			Lifecycle:     h.Metadata.Lifecycle,
			Bootstrap:     h.Metadata.Bootstrap,
			Credentials:   h.Metadata.Credentials,
			ImageDelivery: h.Metadata.ImageDelivery,
			ImageProxy:    h.Metadata.ImageProxy,
			ServiceCount:  len(services),
			Services:      services,
			Sites:         sites,
		})
	}
	return out
}

// LoadLocalCUEFiles reads a local private homelab repository's CUE configuration files into a map.
func LoadLocalCUEFiles(root string) (map[string]string, error) {
	files := map[string]string{}
	addIfExists := func(rel string) error {
		full := filepath.Join(root, filepath.FromSlash(rel))
		data, err := os.ReadFile(full)
		if err != nil {
			if os.IsNotExist(err) {
				return nil
			}
			return err
		}
		files[rel] = string(data)
		return nil
	}
	for _, fixed := range []string{"cue.mod/module.cue", "homelab-schema.cue", "homelab-outputs.cue"} {
		if err := addIfExists(fixed); err != nil {
			return nil, err
		}
	}
	entries, err := os.ReadDir(filepath.Join(root, "config"))
	if err != nil {
		return nil, output.UsageError("localConfigNotFound", fmt.Sprintf("could not read %s: %v", filepath.Join(root, "config"), err), "Run inside a private homelab repository or omit --local to read from Homelab Console.", nil)
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".cue") {
			continue
		}
		if err := addIfExists("config/" + entry.Name()); err != nil {
			return nil, err
		}
	}
	if len(files) == 0 {
		return nil, output.UsageError("localConfigEmpty", "no CUE configuration files found", "Ensure config/*.cue exists under the repository root.", nil)
	}
	return files, nil
}

// ValidateFiles runs CUE schema validation and returns structured diagnostics.
func ValidateFiles(files map[string]string) []cueeditor.FileDiagnostic {
	return cueeditor.Validate(files)
}

// UnifiedDiff computes a standard unified diff between original and updated host CUE files.
func UnifiedDiff(host, original, updated string) (string, error) {
	path := "config/" + host + ".cue"
	return difflib.GetUnifiedDiffString(difflib.UnifiedDiff{
		A:        difflib.SplitLines(original),
		B:        difflib.SplitLines(updated),
		FromFile: "a/" + path,
		ToFile:   "b/" + path,
		Context:  3,
	})
}

// PatchResult holds the result of a structured host CUE patch.
type PatchResult struct {
	Host     string `json:"host"`
	Revision string `json:"revision"`
	Changed  bool   `json:"changed"`
	Diff     string `json:"diff"`
	Source   string `json:"source"`
}

// PatchHost edits fields at path within config/<host>.cue and validates against the live project schema.
func PatchHost(snapshot *api.ConfigSnapshot, host string, path []string, values map[string]json.RawMessage, remove []string) (*PatchResult, error) {
	if !hostIDPattern.MatchString(host) || len(host) > 32 {
		return nil, output.UsageError("invalidHostId", fmt.Sprintf("invalid host ID %q", host), "Use lowercase letters, digits, and hyphens (1-32 chars).", nil)
	}
	fileKey := "config/" + host + ".cue"
	original, ok := snapshot.Files[fileKey]
	if !ok {
		return nil, output.UsageError("hostNotFound", fmt.Sprintf("host %q not found in config snapshot", host), "Run `homelab host list` to see available hosts.", nil)
	}
	updated, err := cueeditor.Edit(original, path, values, remove)
	if err != nil {
		return nil, output.UsageError("cueEditFailed", err.Error(), "Check the CUE path and JSON values.", nil)
	}
	candidate := maps.Clone(snapshot.Files)
	candidate[fileKey] = updated
	if diags := cueeditor.Validate(candidate); len(diags) > 0 {
		return nil, output.UsageError("cueValidationFailed", diags[0].Message, "Fix the schema violation before submitting.", diags)
	}
	diff, err := UnifiedDiff(host, original, updated)
	if err != nil {
		return nil, err
	}
	return &PatchResult{
		Host:     host,
		Revision: snapshot.Revision,
		Changed:  original != updated,
		Diff:     diff,
		Source:   updated,
	}, nil
}

// SetServiceImage updates a service's image.source (optionally resolving :latest) and image.target.
func SetServiceImage(
	ctx context.Context,
	client *api.Client,
	snapshot *api.ConfigSnapshot,
	host, serviceName, source, target string,
	resolveLatest bool,
	wait bool,
) (*PatchResult, string, error) {
	if !serviceNamePattern.MatchString(serviceName) {
		return nil, "", output.UsageError("invalidServiceName", fmt.Sprintf("invalid service name %q", serviceName), "Use lowercase letters, digits, underscores, and hyphens.", nil)
	}
	resolvedSource := strings.TrimSpace(source)
	if resolveLatest && strings.HasSuffix(resolvedSource, ":latest") {
		res, err := ResolveImage(ctx, client, resolvedSource, wait)
		if err != nil {
			return nil, "", err
		}
		if res.Source == nil || *res.Source == "" {
			return nil, "", output.UsageError(
				"imageResolutionPending",
				fmt.Sprintf("GHCR image resolution dispatched as run #%d; re-run with --wait to complete.", res.ID),
				"Pass --wait to wait for GitHub Actions image resolution.",
				res,
			)
		}
		resolvedSource = *res.Source
	}
	values := map[string]json.RawMessage{}
	if resolvedSource != "" {
		raw, _ := json.Marshal(resolvedSource)
		values["source"] = raw
	}
	if strings.TrimSpace(target) != "" {
		raw, _ := json.Marshal(strings.TrimSpace(target))
		values["target"] = raw
	}
	if len(values) == 0 {
		return nil, "", output.UsageError("noImageFields", "specify --source and/or --target", "Example: homelab service set-image demo web --source ghcr.io/org/app:latest --resolve --target org/app:v2", nil)
	}
	path := []string{"hosts", host, "services", serviceName, "image"}
	patched, err := PatchHost(snapshot, host, path, values, nil)
	if err != nil {
		return nil, "", err
	}
	return patched, resolvedSource, nil
}
