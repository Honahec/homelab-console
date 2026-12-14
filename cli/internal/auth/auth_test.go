package auth

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestPKCEAndAuthorizeURL(t *testing.T) {
	p, err := NewPKCE()
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte(p.Verifier))
	want := base64.RawURLEncoding.EncodeToString(sum[:])
	if p.Challenge != want {
		t.Fatalf("challenge mismatch: got %q, want %q", p.Challenge, want)
	}
	u, err := AuthorizeURL("https://console.example", p, 45678)
	if err != nil {
		t.Fatal(err)
	}
	if u == "" {
		t.Fatal("empty authorize URL")
	}
}

func TestCredentialStorePermissionsAndExpiry(t *testing.T) {
	dir := t.TempDir()
	store := NewStore(dir)
	cred := Credential{
		ConsoleURL: "https://console.example",
		Token:      "secret-jwe",
		Login:      "tester",
		ExpiresAt:  time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
	}
	if err := store.Put("default", cred); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dir, "credentials.json"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("credentials.json mode = %o, want 0600", info.Mode().Perm())
	}
	loaded, ok, err := store.Get("default")
	if err != nil || !ok || loaded.Token != "secret-jwe" || loaded.IsExpired(time.Now()) {
		t.Fatalf("unexpected loaded cred: %+v, ok=%v, err=%v", loaded, ok, err)
	}
	if err := store.Delete("default"); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := store.Get("default"); err != nil || ok {
		t.Fatalf("expected deleted credential, got ok=%v err=%v", ok, err)
	}
}

func TestLoopbackServerValidatesState(t *testing.T) {
	ls, err := StartLoopback("expected-state-123456")
	if err != nil {
		t.Fatal(err)
	}
	defer ls.Close()

	// Wrong state returns 400.
	resp, err := http.Get(fmt.Sprintf("http://127.0.0.1:%d/callback?code=abc&state=wrong", ls.Port))
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("wrong state status = %d, want 400", resp.StatusCode)
	}

	// Valid state returns 200 and unblocks Wait.
	go func() {
		r, err := http.Get(fmt.Sprintf("http://127.0.0.1:%d/callback?code=good-code&state=expected-state-123456", ls.Port))
		if err == nil {
			_ = r.Body.Close()
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	code, err := ls.Wait(ctx)
	if err != nil || code != "good-code" {
		t.Fatalf("Wait() = (%q, %v), want (good-code, nil)", code, err)
	}
}
