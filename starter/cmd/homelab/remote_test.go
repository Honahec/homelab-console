package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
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
