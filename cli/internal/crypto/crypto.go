package crypto

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"

	"filippo.io/age"
	"filippo.io/age/armor"
	"golang.org/x/crypto/nacl/box"
	"homelab/console/editor/cueeditor"
)

// SealedSecret matches the Console Worker / GitHub Actions Environment secret payload.
type SealedSecret struct {
	KeyID      string `json:"keyId"`
	Ciphertext string `json:"ciphertext"`
}

// SealGitHubSecret encrypts plaintext with a GitHub Actions libsodium public key
// using anonymous sealed boxes (compatible with libsodium crypto_box_seal).
func SealGitHubSecret(keyID, base64PublicKey, plaintext string) (SealedSecret, error) {
	if strings.TrimSpace(keyID) == "" {
		return SealedSecret{}, errors.New("missing encryption key ID")
	}
	pubBytes, err := base64.StdEncoding.DecodeString(strings.TrimSpace(base64PublicKey))
	if err != nil {
		return SealedSecret{}, fmt.Errorf("decode GitHub public key: %w", err)
	}
	if len(pubBytes) != 32 {
		return SealedSecret{}, fmt.Errorf("unexpected GitHub public key length: %d", len(pubBytes))
	}
	var recipient [32]byte
	copy(recipient[:], pubBytes)
	sealed, err := box.SealAnonymous(nil, []byte(plaintext), &recipient, rand.Reader)
	if err != nil {
		return SealedSecret{}, fmt.Errorf("seal GitHub secret: %w", err)
	}
	return SealedSecret{
		KeyID:      keyID,
		Ciphertext: base64.StdEncoding.EncodeToString(sealed),
	}, nil
}

// SealAgeJSON encrypts a JSON-serializable payload with an age X25519 recipient
// and returns ASCII-armored ciphertext matching the Console Worker's regex.
func SealAgeJSON(recipientStr string, payload any) (string, error) {
	recipient, err := age.ParseX25519Recipient(strings.TrimSpace(recipientStr))
	if err != nil {
		return "", fmt.Errorf("parse age recipient: %w", err)
	}
	plain, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("marshal environment payload: %w", err)
	}
	var buf bytes.Buffer
	armored := armor.NewWriter(&buf)
	w, err := age.Encrypt(armored, recipient)
	if err != nil {
		return "", fmt.Errorf("initialize age encryption: %w", err)
	}
	if _, err := w.Write(plain); err != nil {
		return "", fmt.Errorf("write encrypted payload: %w", err)
	}
	if err := w.Close(); err != nil {
		return "", fmt.Errorf("finalize age encryption: %w", err)
	}
	if err := armored.Close(); err != nil {
		return "", fmt.Errorf("finalize age armor: %w", err)
	}
	return buf.String(), nil
}

// GenerateAgeIdentity creates a fresh ephemeral X25519 identity for reading host environment values.
func GenerateAgeIdentity() (*age.X25519Identity, error) {
	return age.GenerateX25519Identity()
}

// DecryptAgeArmor decrypts an ASCII-armored age ciphertext using the given X25519 identity.
func DecryptAgeArmor(identity *age.X25519Identity, armoredCiphertext string) ([]byte, error) {
	r, err := age.Decrypt(armor.NewReader(strings.NewReader(armoredCiphertext)), identity)
	if err != nil {
		return nil, fmt.Errorf("decrypt age ciphertext: %w", err)
	}
	plain, err := io.ReadAll(io.LimitReader(r, 4*1024*1024))
	if err != nil {
		return nil, fmt.Errorf("read decrypted payload: %w", err)
	}
	return plain, nil
}

// GenerateDeploySSHKey creates an OpenSSH-formatted Ed25519 private key matching the console editor.
func GenerateDeploySSHKey() (string, error) {
	return cueeditor.NewDeployKey()
}

// RedactedValue represents a secret value safely without exposing plaintext to agent transcripts.
type RedactedValue struct {
	Set          bool   `json:"set"`
	Length       int    `json:"length,omitempty"`
	SHA256Prefix string `json:"sha256Prefix,omitempty"`
}

// Redact produces a non-sensitive summary for an optional environment value.
func Redact(value *string) RedactedValue {
	if value == nil {
		return RedactedValue{Set: false}
	}
	sum := sha256.Sum256([]byte(*value))
	return RedactedValue{
		Set:          true,
		Length:       len(*value),
		SHA256Prefix: hex.EncodeToString(sum[:6]),
	}
}
