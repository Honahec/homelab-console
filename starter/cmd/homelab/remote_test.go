package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCheckPreflightEnvOnly(t *testing.T) {
	root := t.TempDir()
	config := filepath.Join(root, "release")
	if err := os.MkdirAll(filepath.Join(root, "env"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(config, 0o755); err != nil {
		t.Fatal(err)
	}
	compose := "services:\n  app:\n    env_file:\n      - path: /srv/homelab/env/app.env\n"
	writeTestFile(t, filepath.Join(config, "compose.yaml"), compose, 0o644)
	writeTestFile(t, filepath.Join(config, "Caddyfile"), "{}\n", 0o644)
	writeTestFile(t, filepath.Join(root, "env", "primary.env"), "", 0o600)
	writeTestFile(t, filepath.Join(root, "env", "app.env"), "", 0o600)

	var report bytes.Buffer
	err := checkPreflight(preflightOptions{
		host: "primary", config: config, mode: "env-only", root: root, envReport: &report,
	})
	if err != nil {
		t.Fatalf("checkPreflight() error = %v", err)
	}
	if got := report.String(); got != "[]\n" {
		t.Fatalf("preflight report = %q, want an empty JSON array", got)
	}
}

func TestCheckPreflightMissingEnvReturnsTen(t *testing.T) {
	root := t.TempDir()
	config := filepath.Join(root, "release")
	if err := os.MkdirAll(config, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "env"), 0o755); err != nil {
		t.Fatal(err)
	}
	compose := `services:
  app:
    env_file:
      - path: /srv/homelab/env/primary.env
      - path: /srv/homelab/env/app.env
  worker:
    env_file:
      - path: /srv/homelab/env/app.env
`
	writeTestFile(t, filepath.Join(config, "compose.yaml"), compose, 0o644)
	writeTestFile(t, filepath.Join(config, "Caddyfile"), "{}\n", 0o644)
	writeTestFile(t, filepath.Join(root, "env", "app.env"), "TOKEN=private\n", 0o644)

	var report bytes.Buffer
	err := checkPreflight(preflightOptions{
		host: "primary", config: config, mode: "env-only", root: root, envReport: &report,
	})
	var coded *exitError
	if !errors.As(err, &coded) || coded.code != 10 {
		t.Fatalf("checkPreflight() error = %v, want exit code 10", err)
	}
	if got := report.String(); got != "[\"primary.env\",\"app.env\"]\n" {
		t.Fatalf("preflight report = %q, want unique filenames for missing and incorrectly permissioned files", got)
	}
}

func writeTestFile(t *testing.T, path, content string, mode os.FileMode) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), mode); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatal(err)
	}
}

func TestDeployPreservesVerifiedCaddyfileOnFailure(t *testing.T) {
	for _, failure := range []string{"preflight", "verification"} {
		t.Run(failure, func(t *testing.T) {
			root := t.TempDir()
			previous := filepath.Join(root, "releases", "previous", "node")
			candidate := filepath.Join(root, "releases", "candidate", "node")
			runtime := filepath.Join(root, "runtime", "node")
			ops := filepath.Join(filepath.Dir(candidate), "ops")
			bin := filepath.Join(root, "bin")
			for _, path := range []string{previous, candidate, runtime, ops, bin, filepath.Join(root, "env")} {
				if err := os.MkdirAll(path, 0o755); err != nil {
					t.Fatal(err)
				}
			}

			runtimeFile := filepath.Join(runtime, "Caddyfile")
			writeTestFile(t, runtimeFile, "old\n", 0o644)
			writeTestFile(t, filepath.Join(candidate, "Caddyfile"), "new\n", 0o644)
			writeTestFile(t, filepath.Join(candidate, "compose.yaml"), "services: {}\n", 0o644)
			writeTestFile(t, filepath.Join(root, "env", "node.env"), "", 0o600)
			writeTestFile(t, filepath.Join(bin, "docker"), "#!/bin/sh\nexit 0\n", 0o755)
			writeTestFile(t, filepath.Join(ops, "init-databases.sh"), "#!/bin/sh\nexit 0\n", 0o755)
			writeTestFile(t, filepath.Join(ops, "verify.sh"), "#!/bin/sh\ntest \"$(cat \"$RUNTIME_CADDY\")\" = new || exit 2\nexit 3\n", 0o755)
			t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
			t.Setenv("RUNTIME_CADDY", runtimeFile)
			if err := os.Symlink(previous, filepath.Join(root, "current")); err != nil {
				t.Fatal(err)
			}

			args := []string{"--host", "node", "--config", candidate, "--root", root}
			want := "exit status 3"
			if failure == "preflight" {
				args = append(args, "--min-free-kb", "18446744073709551615")
				want = "insufficient disk space"
			}
			if err := deploy(args); err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("deploy() = %v, want %q", err, want)
			}
			got, err := os.ReadFile(runtimeFile)
			if err != nil || string(got) != "old\n" {
				t.Fatalf("runtime Caddyfile = %q, %v", got, err)
			}
			current, err := os.Readlink(filepath.Join(root, "current"))
			if err != nil || current != previous {
				t.Fatalf("current = %q, %v", current, err)
			}
		})
	}
}

func TestContainerDiagnosticsHelpers(t *testing.T) {
	ndjson := "{\"ID\":\"abc\",\"Name\":\"homelab-demo-app-1\",\"Service\":\"app\",\"State\":\"running\",\"Health\":\"unhealthy\"}\n" +
		"{\"ID\":\"def\",\"Name\":\"homelab-demo-db-1\",\"Service\":\"db\",\"State\":\"running\",\"Health\":\"healthy\"}\n"
	parsed := parseComposePSJSON(ndjson)
	if len(parsed) != 2 || parsed[0].Health != "unhealthy" || parsed[1].Service != "db" {
		t.Fatalf("parseComposePSJSON() = %+v", parsed)
	}
	logs := "2026-12-14 starting app\nopen /app/data/db.sqlite: permission denied\nshutting down\n"
	if got := extractContainerErrorLine(logs); !strings.Contains(got, "permission denied") {
		t.Fatalf("extractContainerErrorLine() = %q, want permission denied line", got)
	}
}

func TestReconcileBindMounts(t *testing.T) {
	root := t.TempDir()
	policyFile := filepath.Join(root, "mounts.json")
	existingDir := filepath.Join(root, "data", "existing")
	if err := os.MkdirAll(existingDir, 0o755); err != nil {
		t.Fatal(err)
	}
	nestedFile := filepath.Join(existingDir, "app.db")
	writeTestFile(t, nestedFile, "sqlite", 0o640)

	policy := `[
		{"path": "/srv/homelab/data/created", "uid": 1000, "gid": 1000, "mode": "0750"},
		{"path": "/srv/homelab/data/existing", "uid": 2000, "gid": 2000, "mode": "0700"}
	]`
	writeTestFile(t, policyFile, policy, 0o644)

	type chownCall struct {
		path     string
		uid, gid int
	}
	var calls []chownCall
	err := reconcileBindMountsWithChown(policyFile, root, func(p string, uid, gid int) error {
		calls = append(calls, chownCall{path: p, uid: uid, gid: gid})
		return nil
	})
	if err != nil {
		t.Fatalf("reconcileBindMountsWithChown() error = %v", err)
	}

	createdInfo, err := os.Stat(filepath.Join(root, "data", "created"))
	if err != nil || !createdInfo.IsDir() || createdInfo.Mode().Perm() != 0o750 {
		t.Fatalf("created bind mount = %v, err=%v; want dir mode 0750", createdInfo, err)
	}
	existingInfo, err := os.Stat(existingDir)
	if err != nil || existingInfo.Mode().Perm() != 0o700 {
		t.Fatalf("existing bind mount mode = %v, want 0700", existingInfo.Mode().Perm())
	}
	// Nested file mode must NOT be altered to directory mode 0700, while ownership IS reconciled.
	nestedInfo, err := os.Stat(nestedFile)
	if err != nil || nestedInfo.Mode().Perm() != 0o640 {
		t.Fatalf("nested file mode changed to %v, want preserved 0640", nestedInfo.Mode().Perm())
	}
	sawNestedChown := false
	for _, call := range calls {
		if call.path == nestedFile && call.uid == 2000 && call.gid == 2000 {
			sawNestedChown = true
		}
	}
	if !sawNestedChown {
		t.Fatalf("expected nested file %s to be chowned to 2000:2000; calls=%+v", nestedFile, calls)
	}

	// Missing mounts.json is a backward-compatible no-op.
	if err := reconcileBindMountsWithChown(filepath.Join(root, "missing.json"), root, os.Lchown); err != nil {
		t.Fatalf("missing mounts.json should succeed, got %v", err)
	}
}
