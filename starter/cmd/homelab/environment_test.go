package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"strings"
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

func TestExportEnvironmentSelectsDeclaredKeysAndEncryptsBeforeOutput(t *testing.T) {
	root := t.TempDir()
	envDir := filepath.Join(root, "env")
	if err := os.Mkdir(envDir, 0o700); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{
		"demo.env": "QUOTED='visible $literal # example'\nUNDECLARED=private\n",
		"web.env":  "\uFEFFLITERAL=  \"keep=$dollar\" # example  \r\nEMPTY=\r\nUNREQUESTED=private\r\n",
	} {
		if err := os.WriteFile(filepath.Join(envDir, name), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	policy := `{"demo":{"keys":["QUOTED","MISSING"]},"web":{"keys":["LITERAL","EMPTY","UNREQUESTED"],"raw":true},"unwritten":{"keys":["TOKEN"]}}`
	if err := os.WriteFile(filepath.Join(root, "env-files.json"), []byte(policy), 0o600); err != nil {
		t.Fatal(err)
	}
	// Capture the encryption input without exposing it on stdout.
	if err := os.WriteFile(filepath.Join(root, "age"), []byte("#!/bin/sh\ncat > \"$ENCRYPTION_INPUT\"\nprintf 'encrypted'\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	plainPath := filepath.Join(root, "encryption-input.json")
	t.Setenv("PATH", root+":"+os.Getenv("PATH"))
	t.Setenv("ENCRYPTION_INPUT", plainPath)
	request := `{"recipient":"age1` + strings.Repeat("q", 58) + `","files":{"demo":["QUOTED","MISSING","UNDECLARED"],"web":["LITERAL","EMPTY","PENDING"],"unwritten":["TOKEN"]}}`
	var output bytes.Buffer
	args := []string{"--config", root, "--root", root}
	if err := exportProductionEnv(args, strings.NewReader(request), &output); err != nil {
		t.Fatal(err)
	}
	if output.String() != "encrypted" {
		t.Fatal("export did not return the encryption result")
	}
	plain, err := os.ReadFile(plainPath)
	if err != nil {
		t.Fatal(err)
	}
	var values map[string]map[string]any
	if err := json.Unmarshal(plain, &values); err != nil {
		t.Fatal(err)
	}
	if len(values) != 3 ||
		!maps.Equal(values["demo"], map[string]any{"QUOTED": "visible $literal # example", "MISSING": nil}) ||
		!maps.Equal(values["web"], map[string]any{"LITERAL": "  \"keep=$dollar\" # example  ", "EMPTY": ""}) ||
		!maps.Equal(values["unwritten"], map[string]any{"TOKEN": nil}) {
		t.Fatal("export did not preserve declared values and unset keys")
	}
	if err := os.Chmod(filepath.Join(envDir, "demo.env"), 0o644); err != nil {
		t.Fatal(err)
	}
	output.Reset()
	if err := exportProductionEnv(args, strings.NewReader(request), &output); err == nil || output.Len() != 0 {
		t.Fatal("export accepted an environment file without private permissions")
	}
}

func TestExportEnvironmentWildcardListsAuthorizedUndeclaredKeys(t *testing.T) {
	root := t.TempDir()
	envDir := filepath.Join(root, "env")
	if err := os.Mkdir(envDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(envDir, "pocket-id.env"), []byte("APP_URL=https://auth.example.com\nENCRYPTION_KEY=secret\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(envDir, "unauthorized.env"), []byte("NOPE=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	policy := `{"pocket-id":{"keys":[],"raw":false}}`
	if err := os.WriteFile(filepath.Join(root, "env-files.json"), []byte(policy), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "age"), []byte("#!/bin/sh\ncat > \"$ENCRYPTION_INPUT\"\nprintf 'encrypted'\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	plainPath := filepath.Join(root, "wildcard-input.json")
	t.Setenv("PATH", root+":"+os.Getenv("PATH"))
	t.Setenv("ENCRYPTION_INPUT", plainPath)
	request := `{"recipient":"age1` + strings.Repeat("q", 58) + `","files":{"pocket-id":["*"],"unauthorized":["*"]}}`
	var output bytes.Buffer
	if err := exportProductionEnv([]string{"--config", root, "--root", root}, strings.NewReader(request), &output); err != nil {
		t.Fatal(err)
	}
	plain, err := os.ReadFile(plainPath)
	if err != nil {
		t.Fatal(err)
	}
	var values map[string]map[string]any
	if err := json.Unmarshal(plain, &values); err != nil {
		t.Fatal(err)
	}
	if _, leaked := values["unauthorized"]; leaked {
		t.Fatalf("unauthorized file should not be exported: %+v", values)
	}
	if !maps.Equal(values["pocket-id"], map[string]any{"APP_URL": "https://auth.example.com", "ENCRYPTION_KEY": "secret"}) {
		t.Fatalf("unexpected wildcard export: %+v", values["pocket-id"])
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
