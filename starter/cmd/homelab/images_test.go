package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestImageRegistry(t *testing.T) {
	cases := map[string]string{
		"caddy@sha256:d8542f48d34a9cf4e4c11a478865229840e87e4c96ea3f439101f31a5d35f75f":                "docker.io",
		"caddy:sha-1234567":                                                                            "docker.io",
		"calciumion/new-api@sha256:d6effcdbc58175494765c0cc5954bdacb2300516eec79ba1a9c61f9b9fae7b49":   "docker.io",
		"myorg/app:sha-abcdef1":                                                                        "docker.io",
		"docker.io/library/caddy@sha256:d8542f48d34a9cf4e4c11a478865229840e87e4c96ea3f439101f31a5d35f": "docker.io",
		"index.docker.io/library/caddy:sha-1234567":                                                    "docker.io",
		"registry-1.docker.io/library/caddy:sha-1234567":                                               "docker.io",
		"ghcr.io/owner/app@sha256:5d944aaf0f259e661d29f82ca3817d54b35d95c1b109ec48057a48081a371ab8":    "ghcr.io",
		"GHCR.IO/Owner/App:sha-1234567":                                                                "ghcr.io",
		"localhost/app:sha-1234567":                                                                    "localhost",
		"localhost:5000/ns/app:sha-1234567":                                                            "localhost:5000",
		"registry.example.com:8443/ns/app@sha256:1234":                                                 "registry.example.com:8443",
		"hub.example.com/ghcr.io/owner/app@sha256:1234":                                                "hub.example.com",
	}
	for reference, want := range cases {
		if got := imageRegistry(reference); got != want {
			t.Errorf("imageRegistry(%q) = %q, want %q", reference, got, want)
		}
	}
}

func TestProxyImageSource(t *testing.T) {
	cases := map[string]string{
		"caddy@sha256:d854":                      "hub.example.com/caddy@sha256:d854",
		"calciumion/new-api@sha256:d6ef":         "hub.example.com/calciumion/new-api@sha256:d6ef",
		"docker.io/library/caddy@sha256:d854":    "hub.example.com/docker.io/library/caddy@sha256:d854",
		"ghcr.io/owner/private@sha256:5d94":      "hub.example.com/ghcr.io/owner/private@sha256:5d94",
		"hub.example.com/caddy@sha256:d854":      "hub.example.com/caddy@sha256:d854",
		"homelab/local-only:sha-1234567":         "homelab/local-only:sha-1234567",
		"localhost:5000/local-image:sha-1234567": "localhost:5000/local-image:sha-1234567",
	}
	for source, want := range cases {
		if got := proxyImageSource(source, "hub.example.com"); got != want {
			t.Errorf("proxyImageSource(%q) = %q, want %q", source, got, want)
		}
	}
	if got := proxyImageSource("caddy@sha256:d854", ""); got != "caddy@sha256:d854" {
		t.Errorf("empty proxy modified source: %q", got)
	}
}

func TestRegistryCredentialsFromEnv(t *testing.T) {
	t.Setenv("GHCR_USERNAME", "octocat")
	t.Setenv("GHCR_TOKEN", "ghcr-secret")
	t.Setenv("DOCKERHUB_USERNAME", "dockeruser")
	t.Setenv("DOCKERHUB_TOKEN", "docker-secret")
	t.Setenv("REGISTRY_CREDENTIALS", `[{"registry":"https://Registry.Example.com/","username":"bot","password":"extra-secret"}]`)

	creds, err := registryCredentialsFromEnv(true)
	if err != nil {
		t.Fatalf("registryCredentialsFromEnv(true) error = %v", err)
	}
	want := []registryCredential{
		{Registry: "docker.io", Username: "dockeruser", Password: "docker-secret"},
		{Registry: "ghcr.io", Username: "octocat", Password: "ghcr-secret"},
		{Registry: "registry.example.com", Username: "bot", Password: "extra-secret"},
	}
	if len(creds) != len(want) {
		t.Fatalf("got %d credentials, want %d: %+v", len(creds), len(want), creds)
	}
	for i := range want {
		if creds[i] != want[i] {
			t.Errorf("creds[%d] = %+v, want %+v", i, creds[i], want[i])
		}
	}

	noGHCR, err := registryCredentialsFromEnv(false)
	if err != nil {
		t.Fatalf("registryCredentialsFromEnv(false) error = %v", err)
	}
	if len(noGHCR) != 2 || noGHCR[0].Registry != "docker.io" || noGHCR[1].Registry != "registry.example.com" {
		t.Fatalf("registryCredentialsFromEnv(false) = %+v", noGHCR)
	}
}

func TestValidateCredentialRejectsInvalidHostAndNewlines(t *testing.T) {
	invalid := []registryCredential{
		{Registry: "--password", Username: "u", Password: "p"},
		{Registry: "ghcr.io/path", Username: "u", Password: "p"},
		{Registry: "ghcr.io", Username: "bad\nuser", Password: "p"},
		{Registry: "ghcr.io", Username: "u", Password: "bad\npass"},
		{Registry: "ghcr.io", Username: "", Password: "p"},
	}
	for _, item := range invalid {
		if _, err := validateCredential(item); err == nil {
			t.Errorf("validateCredential(%+v) succeeded, want error", item)
		}
	}
}

func TestPullImagesLocal(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	logFile := filepath.Join(dir, "docker.log")
	configDirFile := filepath.Join(dir, "config-dir.txt")
	dockerScript := `#!/bin/sh
set -eu
printf 'ARGS:%s\n' "$*" >> "$DOCKER_LOG"
config=""
if [ "${1:-}" = "--config" ]; then
  config=$2
  printf '%s\n' "$config" > "$CONFIG_DIR_FILE"
  shift 2
fi
case "${1:-}" in
  image)
    if [ "${2:-}" = "inspect" ]; then
      if [ "${3:-}" = "homelab/existing:v1" ]; then exit 0; fi
      exit 1
    fi
    if [ "${2:-}" = "rm" ]; then exit 0; fi
    ;;
  login)
    pass=$(cat)
    printf 'LOGIN:%s:%s\n' "$*" "$pass" >> "$DOCKER_LOG"
    exit 0
    ;;
  pull|tag)
    exit 0
    ;;
esac
exit 1
`
	writeTestFile(t, filepath.Join(bin, "docker"), dockerScript, 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("DOCKER_LOG", logFile)
	t.Setenv("CONFIG_DIR_FILE", configDirFile)

	manifest := filepath.Join(dir, "images.txt")
	writeTestFile(t, manifest, strings.Join([]string{
		"ghcr.io/owner/existing@sha256:1111111111111111111111111111111111111111111111111111111111111111|homelab/existing:v1",
		"ghcr.io/owner/private:sha-abcdef1|homelab/private:sha-abcdef1",
		"ghcr.io/owner/private:sha-abcdef1|homelab/private-worker:sha-abcdef1",
		"caddy@sha256:2222222222222222222222222222222222222222222222222222222222222222|homelab/caddy:v2",
	}, "\n")+"\n", 0o644)

	credsJSON := `[
		{"registry":"ghcr.io","username":"octocat","password":"top-secret"},
		{"registry":"quay.io","username":"unused","password":"unused-secret"}
	]`
	err := pullImages([]string{"--manifest", manifest, "--credentials-stdin"}, strings.NewReader(credsJSON))
	if err != nil {
		t.Fatalf("pullImages() error = %v", err)
	}

	logBytes, err := os.ReadFile(logFile)
	if err != nil {
		t.Fatal(err)
	}
	logText := string(logBytes)

	if !strings.Contains(logText, "LOGIN:login --username=octocat --password-stdin ghcr.io:top-secret") {
		t.Fatalf("expected ghcr.io login with password on stdin, log:\n%s", logText)
	}
	if strings.Contains(logText, "quay.io") {
		t.Fatalf("unexpected login for unused registry quay.io, log:\n%s", logText)
	}
	configDirBytes, err := os.ReadFile(configDirFile)
	if err != nil {
		t.Fatal(err)
	}
	configDir := strings.TrimSpace(string(configDirBytes))
	if _, err := os.Stat(configDir); !os.IsNotExist(err) {
		t.Fatalf("temporary docker config dir %q was not removed", configDir)
	}
	if strings.Count(logText, "pull ghcr.io/owner/private:sha-abcdef1") != 1 {
		t.Fatalf("expected shared source to be pulled once with --config, log:\n%s", logText)
	}
	if !strings.Contains(logText, "ARGS:--config "+configDir+" pull ghcr.io/owner/private:sha-abcdef1") {
		t.Fatalf("expected ghcr.io pull to use ephemeral --config, log:\n%s", logText)
	}
	if !strings.Contains(logText, "ARGS:pull caddy@sha256:2222222222222222222222222222222222222222222222222222222222222222") {
		t.Fatalf("expected uncredentialed docker.io pull to use default docker config, log:\n%s", logText)
	}
	if !strings.Contains(logText, "ARGS:tag ghcr.io/owner/private:sha-abcdef1 homelab/private:sha-abcdef1") ||
		!strings.Contains(logText, "ARGS:tag ghcr.io/owner/private:sha-abcdef1 homelab/private-worker:sha-abcdef1") {
		t.Fatalf("expected both targets to be tagged, log:\n%s", logText)
	}
	if !strings.Contains(logText, "ARGS:image rm ghcr.io/owner/private:sha-abcdef1") {
		t.Fatalf("expected temporary source reference to be untagged, log:\n%s", logText)
	}
}

func TestPullImagesLocalWithProxy(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	logFile := filepath.Join(dir, "docker.log")
	dockerScript := `#!/bin/sh
set -eu
printf 'ARGS:%s\n' "$*" >> "$DOCKER_LOG"
if [ "${1:-}" = "--config" ]; then shift 2; fi
case "${1:-}" in
  image)
    if [ "${2:-}" = "inspect" ]; then exit 1; fi
    if [ "${2:-}" = "rm" ]; then exit 0; fi
    ;;
  login)
    pass=$(cat)
    printf 'LOGIN:%s:%s\n' "$*" "$pass" >> "$DOCKER_LOG"
    exit 0
    ;;
  pull|tag) exit 0 ;;
esac
exit 1
`
	writeTestFile(t, filepath.Join(bin, "docker"), dockerScript, 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("DOCKER_LOG", logFile)

	manifest := filepath.Join(dir, "images.txt")
	writeTestFile(t, manifest, strings.Join([]string{
		"caddy@sha256:2222222222222222222222222222222222222222222222222222222222222222|homelab/caddy:v2",
		"ghcr.io/owner/private:sha-abcdef1|homelab/private:sha-abcdef1",
	}, "\n")+"\n", 0o644)

	credsJSON := `[
		{"registry":"ghcr.io","username":"octocat","password":"ghcr-secret"},
		{"registry":"hub.example.com","username":"proxy-user","password":"proxy-secret"}
	]`
	err := pullImages([]string{"--manifest", manifest, "--proxy", "hub.example.com", "--credentials-stdin"}, strings.NewReader(credsJSON))
	if err != nil {
		t.Fatalf("pullImages(--proxy) error = %v", err)
	}
	logBytes, err := os.ReadFile(logFile)
	if err != nil {
		t.Fatal(err)
	}
	logText := string(logBytes)
	if !strings.Contains(logText, "LOGIN:login --username=proxy-user --password-stdin hub.example.com:proxy-secret") {
		t.Fatalf("expected proxy login, log:\n%s", logText)
	}
	if strings.Contains(logText, "ghcr-secret") || strings.Contains(logText, "login --username=octocat") {
		t.Fatalf("proxied host should not log in to ghcr.io, log:\n%s", logText)
	}
	for _, expected := range []string{
		"pull hub.example.com/caddy@sha256:2222222222222222222222222222222222222222222222222222222222222222",
		"tag hub.example.com/caddy@sha256:2222222222222222222222222222222222222222222222222222222222222222 homelab/caddy:v2",
		"pull hub.example.com/ghcr.io/owner/private:sha-abcdef1",
		"tag hub.example.com/ghcr.io/owner/private:sha-abcdef1 homelab/private:sha-abcdef1",
		"image rm hub.example.com/ghcr.io/owner/private:sha-abcdef1",
	} {
		if !strings.Contains(logText, expected) {
			t.Fatalf("expected %q in docker log:\n%s", expected, logText)
		}
	}
}

func TestPullImagesLocalSkipsLoginWhenAllExist(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	logFile := filepath.Join(dir, "docker.log")
	writeTestFile(t, filepath.Join(bin, "docker"), `#!/bin/sh
printf '%s\n' "$*" >> "$DOCKER_LOG"
if [ "$1" = "image" ] && [ "$2" = "inspect" ]; then exit 0; fi
exit 1
`, 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("DOCKER_LOG", logFile)

	manifest := filepath.Join(dir, "images.txt")
	writeTestFile(t, manifest, "ghcr.io/owner/app:sha-1234567|homelab/app:sha-1234567\n", 0o644)

	err := pullImages(
		[]string{"--manifest", manifest, "--credentials-stdin"},
		strings.NewReader(`[{"registry":"ghcr.io","username":"octocat","password":"secret"}]`),
	)
	if err != nil {
		t.Fatalf("pullImages() error = %v", err)
	}
	logBytes, err := os.ReadFile(logFile)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(logBytes), "login") || strings.Contains(string(logBytes), "pull") {
		t.Fatalf("unexpected docker login/pull when all images exist:\n%s", logBytes)
	}
}

func TestPullImagesRemoteFiltersCredentialsAndBatchesInspect(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	sshLog := filepath.Join(dir, "ssh.log")
	stdinFile := filepath.Join(dir, "ssh-stdin.json")
	sshScript := `#!/bin/sh
set -eu
printf 'CALL:%s\n' "$*" >> "$SSH_LOG"
case "$*" in
  *"docker image inspect"*)
    while IFS= read -r img; do
      if [ "$img" != "homelab/existing:v1" ]; then printf '%s\n' "$img"; fi
    done
    exit 0
    ;;
  *"pull-images"*) cat > "$SSH_STDIN"; exit 0 ;;
esac
exit 1
`
	writeTestFile(t, filepath.Join(bin, "ssh"), sshScript, 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("SSH_LOG", sshLog)
	t.Setenv("SSH_STDIN", stdinFile)
	t.Setenv("GHCR_USERNAME", "octocat")
	t.Setenv("GHCR_TOKEN", "ghcr-secret")
	t.Setenv("DOCKERHUB_USERNAME", "dockeruser")
	t.Setenv("DOCKERHUB_TOKEN", "docker-secret")
	t.Setenv("REGISTRY_CREDENTIALS", `[{"registry":"hub.example.com","username":"proxy-user","password":"proxy-secret"}]`)

	manifest := filepath.Join(dir, "images.txt")
	writeTestFile(t, manifest, strings.Join([]string{
		"ghcr.io/owner/existing:sha-1111111|homelab/existing:v1",
		"caddy@sha256:2222222222222222222222222222222222222222222222222222222222222222|homelab/caddy:v2",
		"ghcr.io/owner/app:sha-3333333|homelab/app:v3",
	}, "\n")+"\n", 0o644)

	err := pullImages([]string{
		"--manifest", manifest,
		"--proxy", "hub.example.com",
		"--destination", "homelab@host.example",
		"--port", "2222",
		"--sudo", "sudo",
		"--remote-binary", "/srv/homelab/releases/abc/homelab",
		"--remote-manifest", "/srv/homelab/releases/abc/node/images.txt",
	}, bytes.NewReader(nil))
	if err != nil {
		t.Fatalf("pullImages(remote) error = %v", err)
	}

	payload, err := os.ReadFile(stdinFile)
	if err != nil {
		t.Fatal(err)
	}
	var sent []registryCredential
	if err := json.Unmarshal(payload, &sent); err != nil {
		t.Fatalf("decode ssh stdin: %v (%q)", err, payload)
	}
	if len(sent) != 1 || sent[0].Registry != "hub.example.com" || sent[0].Password != "proxy-secret" {
		t.Fatalf("sent credentials = %+v, want only hub.example.com", sent)
	}

	sshLogBytes, err := os.ReadFile(sshLog)
	if err != nil {
		t.Fatal(err)
	}
	logText := string(sshLogBytes)
	if strings.Count(logText, "CALL:") != 2 {
		t.Fatalf("expected exactly 2 SSH calls (1 batch inspect + 1 pull), got:\n%s", logText)
	}
	if !strings.Contains(logText, "sudo '/srv/homelab/releases/abc/homelab' pull-images --manifest '/srv/homelab/releases/abc/node/images.txt' --credentials-stdin --proxy 'hub.example.com'") {
		t.Fatalf("unexpected ssh invocation:\n%s", logText)
	}
}

func TestPullImagesRemoteSkipsWhenAllExist(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	sshLog := filepath.Join(dir, "ssh.log")
	writeTestFile(t, filepath.Join(bin, "ssh"), `#!/bin/sh
printf 'CALL:%s\n' "$*" >> "$SSH_LOG"
case "$*" in
  *"docker image inspect"*) exit 0 ;;
esac
exit 1
`, 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("SSH_LOG", sshLog)
	t.Setenv("GHCR_USERNAME", "octocat")
	t.Setenv("GHCR_TOKEN", "ghcr-secret")

	manifest := filepath.Join(dir, "images.txt")
	writeTestFile(t, manifest, "ghcr.io/owner/app:sha-1111111|homelab/app:v1\n", 0o644)

	err := pullImages([]string{
		"--manifest", manifest,
		"--destination", "homelab@host.example",
		"--port", "22",
		"--remote-binary", "/srv/homelab/releases/abc/homelab",
		"--remote-manifest", "/srv/homelab/releases/abc/node/images.txt",
	}, bytes.NewReader(nil))
	if err != nil {
		t.Fatalf("pullImages(remote) error = %v", err)
	}
	logBytes, err := os.ReadFile(sshLog)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(logBytes), "CALL:") != 1 || strings.Contains(string(logBytes), "pull-images") {
		t.Fatalf("expected 1 batch inspect SSH call and no pull-images call:\n%s", logBytes)
	}
}
