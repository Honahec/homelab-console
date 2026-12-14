package cueeditor

import (
	"strings"
	"testing"
)

func TestRestoreSection(t *testing.T) {
	base := "package example\n\nservice: {\n\t// Keep the expression.\n\tports: [basePort + 1]\n\timage: \"v1\"\n}\nbasePort: 80\n"
	req := Request{Original: base, Source: strings.Replace(strings.Replace(base, "[basePort + 1]", "[9000]", 1), "image: \"v1\"", "image: \"v2\"\n compose: {network_mode: \"host\"}", 1), Paths: [][]string{{"service", "ports"}, {"service", "compose", "network_mode"}}}
	got, err := restoreFields(req)
	if err != nil || !strings.Contains(got, "basePort + 1") || !strings.Contains(got, "\"v2\"") || strings.Contains(got, "compose:") || !strings.Contains(got, "Keep the expression") {
		t.Fatalf("restored %s: %v", got, err)
	}
	req.Source = got
	req.Paths = [][]string{{"service", "image"}}
	got, err = restoreFields(req)
	if err != nil || got != base {
		t.Fatalf("wanted exact original, got %q: %v", got, err)
	}
}
