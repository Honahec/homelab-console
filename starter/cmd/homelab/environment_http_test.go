package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestEnvironmentHandlerChecksTokenHostAndCandidateRevision(t *testing.T) {
	root := t.TempDir()
	revision := strings.Repeat("a", 40)
	config := filepath.Join(root, "releases", revision, "demo")
	if err := os.MkdirAll(config, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(config, filepath.Join(root, "candidate")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(config, "env-files.json"), []byte(`{"demo":{"keys":["EXAMPLE"]}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "age"), []byte("#!/bin/sh\ncat >/dev/null\nprintf 'encrypted response'\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", root+":"+os.Getenv("PATH"))
	const token = "sample-token-for-testing-environment-read"
	handler := environmentHandler(root, "demo", token)
	input := `{"recipient":"age1` + strings.Repeat("q", 58) + `","files":{"demo":["EXAMPLE"]}}`
	for _, tc := range []struct {
		name, method, path, token, host, revision string
		status                                    int
	}{
		{"no token", "POST", "/environment", "", "demo", revision, 401},
		{"wrong token", "POST", "/environment", "wrong-token", "demo", revision, 401},
		{"different host", "POST", "/environment", token, "other", revision, 400},
		{"different revision", "POST", "/environment", token, "demo", strings.Repeat("b", 40), 409},
		{"other method", "GET", "/environment", token, "demo", revision, 405},
		{"other operation", "POST", "/write-env", token, "demo", revision, 404},
		{"valid read", "POST", "/environment", token, "demo", revision, 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(input))
			req.Header.Set("Authorization", "Bearer "+tc.token)
			req.Header.Set("X-Homelab-Host", tc.host)
			req.Header.Set("X-Homelab-Revision", tc.revision)
			recorder := httptest.NewRecorder()
			handler.ServeHTTP(recorder, req)
			result := recorder.Result()
			defer result.Body.Close()
			if result.StatusCode != tc.status {
				t.Fatalf("got %d, want %d", result.StatusCode, tc.status)
			}
			if result.StatusCode != http.StatusOK {
				return
			}
			if result.Header.Get("Cache-Control") != "no-store" || result.Header.Get("Content-Type") != "application/octet-stream" {
				t.Fatal("unexpected response headers", result.Header)
			}
			if encrypted, err := io.ReadAll(result.Body); err != nil || string(encrypted) != "encrypted response" {
				t.Fatal("expected the encryption subprocess output", err)
			}
		})
	}
}

func TestWriteTunnelTokensValidatesAndWritesPrivateFiles(t *testing.T) {
	root := t.TempDir()
	revision := strings.Repeat("a", 40)
	readerToken := "sample-reader-token-with-sufficient-length-32"
	tunnelToken := "eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJ0dW5uZWwtaWQiLCJzIjoic2VjcmV0In0="
	future := time.Now().Add(10 * time.Minute).Unix()
	makeBody := func(host, rev, rt, tt string, exp int64) string {
		return fmt.Sprintf(`{"host":%q,"revision":%q,"readerToken":%q,"tunnelToken":%q,"expiresAt":%d}`, host, rev, rt, tt, exp)
	}
	for _, tc := range []struct {
		name string
		body string
	}{
		{"expired", makeBody("demo", revision, readerToken, tunnelToken, time.Now().Add(-time.Minute).Unix())},
		{"wrong host", makeBody("other", revision, readerToken, tunnelToken, future)},
		{"wrong revision", makeBody("demo", strings.Repeat("b", 40), readerToken, tunnelToken, future)},
		{"short reader token", makeBody("demo", revision, "short", tunnelToken, future)},
		{"invalid tunnel token", makeBody("demo", revision, readerToken, "has space\nline", future)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := writeTunnelTokens([]string{"--host", "demo", "--revision", revision, "--root", root}, strings.NewReader(tc.body))
			if err == nil {
				t.Fatalf("expected error for %s", tc.name)
			}
		})
	}
	err := writeTunnelTokens(
		[]string{"--host", "demo", "--revision", revision, "--root", root},
		strings.NewReader(makeBody("demo", revision, readerToken, tunnelToken, future)),
	)
	if err != nil {
		t.Fatalf("writeTunnelTokens failed: %v", err)
	}
	for name, want := range map[string]string{
		".reader-token": readerToken + "\n",
		".tunnel-token": tunnelToken + "\n",
	} {
		path := filepath.Join(root, "env", name)
		info, err := os.Stat(path)
		if err != nil {
			t.Fatalf("stat %s: %v", name, err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("%s mode = %o, want 0600", name, info.Mode().Perm())
		}
		got, err := os.ReadFile(path)
		if err != nil || string(got) != want {
			t.Fatalf("%s content = %q (err=%v), want %q", name, string(got), err, want)
		}
	}
}
