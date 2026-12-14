package crypto

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"regexp"
	"strings"
	"testing"

	"golang.org/x/crypto/nacl/box"
)

var workerAgeRegex = regexp.MustCompile(`^-----BEGIN AGE ENCRYPTED FILE-----\n(?:[A-Za-z0-9+/=]{1,64}\n)+-----END AGE ENCRYPTED FILE-----\n?$`)

func TestSealGitHubSecretRoundTrip(t *testing.T) {
	pub, priv, err := box.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pubB64 := base64.StdEncoding.EncodeToString(pub[:])
	secret := "-----BEGIN OPENSSH PRIVATE KEY-----\ntest-key\n-----END OPENSSH PRIVATE KEY-----"

	sealed, err := SealGitHubSecret("key-42", pubB64, secret)
	if err != nil {
		t.Fatalf("SealGitHubSecret failed: %v", err)
	}
	if sealed.KeyID != "key-42" {
		t.Fatalf("KeyID = %q, want key-42", sealed.KeyID)
	}
	raw, err := base64.StdEncoding.DecodeString(sealed.Ciphertext)
	if err != nil {
		t.Fatalf("decode ciphertext: %v", err)
	}
	plain, ok := box.OpenAnonymous(nil, raw, pub, priv)
	if !ok {
		t.Fatal("box.OpenAnonymous could not decrypt sealed secret")
	}
	if string(plain) != secret {
		t.Fatalf("decrypted = %q, want %q", string(plain), secret)
	}
}

func TestAgeEncryptDecryptMatchesWorkerFormat(t *testing.T) {
	id, err := GenerateAgeIdentity()
	if err != nil {
		t.Fatal(err)
	}
	payload := map[string]any{
		"host":      "demo",
		"file":      "web",
		"key":       "API_KEY",
		"value":     "s3cr3t=value",
		"revision":  strings.Repeat("a", 40),
		"expiresAt": int64(2000000000),
	}
	armored, err := SealAgeJSON(id.Recipient().String(), payload)
	if err != nil {
		t.Fatalf("SealAgeJSON failed: %v", err)
	}
	if !workerAgeRegex.MatchString(armored) {
		t.Fatalf("armored age ciphertext does not match Worker regex:\n%s", armored)
	}
	plain, err := DecryptAgeArmor(id, armored)
	if err != nil {
		t.Fatalf("DecryptAgeArmor failed: %v", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(plain, &decoded); err != nil {
		t.Fatalf("unmarshal decrypted JSON: %v", err)
	}
	if decoded["value"] != "s3cr3t=value" || decoded["key"] != "API_KEY" {
		t.Fatalf("unexpected decoded payload: %+v", decoded)
	}
}

func TestGenerateDeploySSHKeyAndRedact(t *testing.T) {
	pem, err := GenerateDeploySSHKey()
	if err != nil {
		t.Fatalf("GenerateDeploySSHKey failed: %v", err)
	}
	if !strings.HasPrefix(pem, "-----BEGIN OPENSSH PRIVATE KEY-----") {
		t.Fatalf("unexpected key format: %q", pem[:min(40, len(pem))])
	}
	if r := Redact(nil); r.Set || r.Length != 0 || r.SHA256Prefix != "" {
		t.Fatalf("unexpected nil redaction: %+v", r)
	}
	v := "super-secret"
	r := Redact(&v)
	if !r.Set || r.Length != len(v) || len(r.SHA256Prefix) != 12 {
		t.Fatalf("unexpected redaction: %+v", r)
	}
}
