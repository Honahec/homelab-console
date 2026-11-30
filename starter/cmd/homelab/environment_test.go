package main

import (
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
