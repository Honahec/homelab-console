package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/compose-spec/compose-go/v2/dotenv"
)

func TestUpdateEnvFileKeepsValuesAndPrivateMode(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "app.env")
	if err := os.WriteFile(path, []byte("# comment\nOTHER='retained'\nAPP_SECRET='old'\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	want := "it's still $literal # text"
	if err := updateEnvFile(path, "APP_SECRET", want, false); err != nil {
		t.Fatal(err)
	}
	env, err := dotenv.Read(path)
	if err != nil {
		t.Fatal(err)
	}
	if env["APP_SECRET"] != want || env["OTHER"] != "retained" || len(env) != 2 {
		t.Fatal("environment update did not preserve the expected Compose values")
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("expected mode 0600, got %v, %v", info, err)
	}
}

func TestUpdateEnvFileRejectsSymlink(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "target")
	path := filepath.Join(dir, "app.env")
	if err := os.Symlink(target, path); err != nil {
		t.Fatal(err)
	}
	if err := updateEnvFile(path, "APP_SECRET", "value", false); err == nil {
		t.Fatal("expected refusal to replace a symlink")
	}
	if _, err := os.Stat(target); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("unexpected symlink target state: %v", err)
	}
}

func TestInitializeEnvironmentKeepsRotationsAndCommitsCompleteFile(t *testing.T) {
	root := t.TempDir()
	env := filepath.Join(root, "env")
	if err := os.Mkdir(env, 0o700); err != nil {
		t.Fatal(err)
	}
	// Substitute only the decryption subprocess to exercise policy checks and file writes.
	if err := os.WriteFile(filepath.Join(root, "age"), []byte("#!/bin/sh\ncat\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", root+":"+os.Getenv("PATH"))
	path := filepath.Join(env, "app.env")
	if err := os.WriteFile(path, []byte("ROTATED=live\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	payload := func(key string) string { return `{"host":"demo","file":"app","key":"` + key + `","value":"initial"}` }
	policy := envFilePolicy{Keys: []string{"NEW", "ROTATED", "SECOND"}, Raw: true, Initial: map[string]string{"NEW": payload("NEW"), "ROTATED": "unused", "SECOND": payload("OTHER")}}
	run := func() error {
		data, err := json.Marshal(map[string]envFilePolicy{"app": policy})
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(root, "env-files.json"), data, 0o600); err != nil {
			t.Fatal(err)
		}
		return initializeEnvironment([]string{"--host", "demo", "--config", root, "--root", root})
	}
	check := func(want string) {
		t.Helper()
		data, err := os.ReadFile(path)
		if err != nil || string(data) != want {
			t.Fatal("unexpected initialized file", err)
		}
	}
	if run() == nil {
		t.Fatal("accepted ciphertext bound to another key")
	}
	check("ROTATED=live\n")
	policy.Initial["SECOND"] = payload("SECOND")
	for range 2 {
		if err := run(); err != nil {
			t.Fatal(err)
		}
		check("ROTATED=live\nNEW=initial\nSECOND=initial\n")
	}
}
