package output

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestSelectFieldsObjectAndSlice(t *testing.T) {
	input := []map[string]any{
		{"id": "demo", "metadata": map[string]any{"name": "Demo", "lifecycle": "active"}, "extra": 123},
		{"id": "prod", "metadata": map[string]any{"name": "Prod", "lifecycle": "pending"}, "extra": 456},
	}
	projected, err := SelectFields(input, []string{"id,metadata.name"})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(projected)
	want := `[{"id":"demo","metadata":{"name":"Demo"}},{"id":"prod","metadata":{"name":"Prod"}}]`
	if string(raw) != want {
		t.Fatalf("projected = %s, want %s", string(raw), want)
	}
}

func TestPrinterJSONEnvelopeAndStructuredError(t *testing.T) {
	var out, errBuf bytes.Buffer
	p := &Printer{Out: &out, Err: &errBuf, Format: FormatJSON}
	if err := p.Result(
		map[string]any{"host": "demo"},
		&Meta{Project: "tester/lab", RequestID: "req-1"},
		nil,
		"demo",
		NextAction{Command: "homelab host get demo", Description: "Inspect host"},
	); err != nil {
		t.Fatal(err)
	}
	var env Envelope
	if err := json.Unmarshal(out.Bytes(), &env); err != nil {
		t.Fatalf("invalid JSON envelope: %v\n%s", err, out.String())
	}
	if !env.OK || env.Meta == nil || env.Meta.RequestID != "req-1" || len(env.NextActions) != 1 {
		t.Fatalf("unexpected envelope: %+v", env)
	}

	code := p.PrintError(AuthError("sessionExpired", "Token expired", "Login again"))
	if code != ExitAuth {
		t.Fatalf("exit code = %d, want %d", code, ExitAuth)
	}
	var errEnv Envelope
	if err := json.Unmarshal(errBuf.Bytes(), &errEnv); err != nil {
		t.Fatalf("invalid error JSON: %v\n%s", err, errBuf.String())
	}
	if errEnv.OK || errEnv.Error == nil || errEnv.Error.Code != "sessionExpired" {
		t.Fatalf("unexpected error envelope: %+v", errEnv)
	}
}

func TestResolveFormatNonTTYDefaultsToJSON(t *testing.T) {
	t.Setenv("HOMELAB_OUTPUT", "")
	t.Setenv("CI", "")
	var buf bytes.Buffer
	fmtMode, isTTY, err := ResolveFormat("auto", &buf)
	if err != nil {
		t.Fatal(err)
	}
	if isTTY || fmtMode != FormatJSON {
		t.Fatalf("got (%q, %v), want (json, false)", fmtMode, isTTY)
	}
	if _, _, err := ResolveFormat("bogus", &buf); err == nil || !strings.Contains(err.Error(), "unsupported output format") {
		t.Fatalf("expected error for invalid format, got %v", err)
	}
}
