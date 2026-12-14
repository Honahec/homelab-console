package cueeditor

import (
	"maps"
	"os"
	"slices"
	"strings"
	"testing"
	"unicode/utf16"
)

const sampleHost = `package homelab

// Sample with 中文 and an astral character 🪴 before the service.
hosts: demo: {
	metadata: name: "Example server"
	restart: "unless-stopped"
	networks: {edge: {}, backend: {}}
	caddy: {email: "ops@example.com", sites: {}}
	hostEnv: {}
	services: {
		"web-api": {
			image: {source: "ghcr.io/example/web:sha-abcdef1", target: "example/web:v1"}
			compose: {networks: ["backend"]}
		}
		// Preserve this comment and the original spacing around the sibling.
		worker:  {image: {source: "ghcr.io/example/worker:sha-abcdef2", target: "example/worker:v1"}, compose: {}}
	}
}
`

var servicePath = []string{"hosts", "demo", "services", "web-api"}

func sampleFiles(t *testing.T) map[string]string {
	t.Helper()
	files := map[string]string{"config/demo.cue": sampleHost}
	for _, name := range []string{"cue.mod/module.cue", "config/00-package.cue", "homelab-schema.cue", "homelab-outputs.cue"} {
		data, err := os.ReadFile("../../starter/" + name)
		if err != nil {
			t.Fatal(err)
		}
		files[name] = string(data)
	}
	return files
}

func TestServiceSource(t *testing.T) {
	before, err := serviceRange(sampleHost, servicePath)
	if err != nil || before == nil {
		t.Fatalf("source range: %v, %v", before, err)
	}
	prefix := strings.Split(sampleHost, "\"web-api\": ")[0] + "\"web-api\": "
	if want := len(utf16.Encode([]rune(prefix))); before.From != want {
		t.Fatalf("service starts at %d, want %d UTF-16 units", before.From, want)
	}
	tail := sampleHost[byteOffset(sampleHost, before.To):]
	updated, err := formatService(sampleHost, `{image: {source: "ghcr.io/example/web:sha-abcdef1", target: "example/web:v2"}, compose: {network_mode: "host"}}`, servicePath)
	if err != nil || !strings.HasPrefix(updated, prefix) || !strings.HasSuffix(updated, tail) || !strings.Contains(updated, "\"example/web:v2\"") {
		t.Fatalf("formatted service: %s, %v", updated, err)
	}
	if _, err := formatService(sampleHost, "{}\nworker: {}", servicePath); err == nil {
		t.Fatal("accepted a second service declaration as part of the edit")
	}
	withComment, err := formatService(sampleHost, "// comment after the label\n{}", servicePath)
	if err != nil || !strings.Contains(withComment, "// comment after the label\n{") {
		t.Fatalf("service with a new leading comment: %s, %v", withComment, err)
	}
	splitService := strings.Replace(sampleHost, "worker:  {", "\"web-api\": {}\n\t\tworker: {", 1)
	if rangeBefore, err := serviceRange(splitService, servicePath); err != nil || rangeBefore != nil {
		t.Fatalf("ambiguous declaration: %v, %v", rangeBefore, err)
	}
}

func TestServiceCompletions(t *testing.T) {
	files := sampleFiles(t)
	files["homelab-schema.cue"] = strings.Replace(files["homelab-schema.cue"],
		"#ComposeService: {", "#ComposeService: {\n custom_setting?: \"a\" | \"b\"", 1)
	for _, tc := range []struct {
		text string
		want string
		edit string
	}{
		{`net¦`, "network_mode", "network_mode: "},
		{`¦`, "custom_setting", "custom_setting: "},
		{`network_m¦ode: "host"`, "network_mode", "network_mode"},
		{`network_mode: "n¦`, `"none"`, `"none"`},
		{`networks: ["ba¦"]`, `"backend"`, `"backend"`},
		{`depends_on: worker: condition: "service_¦"`, `"service_healthy"`, `"service_healthy"`},
		{`read_only: ¦`, "true", "true"},
		{`networks: ["backend"], ¦`, "network_mode", "network_mode: "},
		{`// net¦`, "", ""},
	} {
		t.Run(tc.text, func(t *testing.T) {
			left, right, _ := strings.Cut(tc.text, "¦")
			source, tail, _ := strings.Cut(sampleHost, "{networks: [\"backend\"]}")
			before := source + "{\n" + left
			full := before + right + "\n}" + tail
			result := complete(Request{Files: files, Source: full, Offset: utf16Offset(before, len(before))})
			if tc.want == "" {
				if len(result.Items) > 0 {
					t.Fatalf("got completions inside a comment: %+v", result)
				}
				return
			}
			if !slices.ContainsFunc(result.Items, func(item Completion) bool { return item.Label == tc.want && item.Text == tc.edit }) {
				t.Fatalf("want %q → %q, got %+v", tc.want, tc.edit, result)
			}
		})
	}
}

func TestSourceDiagnostics(t *testing.T) {
	files := sampleFiles(t)
	filename := "config/demo.cue"
	if result := diagnostics(Request{Files: files, Filename: filename}); len(result) > 0 {
		t.Fatalf("unexpected diagnostics: %+v", result)
	}
	for _, bad := range []string{`{network_mode: }`, `{network_mode: "missing"}`} {
		edited := maps.Clone(files)
		edited[filename] = strings.Replace(sampleHost, "{networks: [\"backend\"]}", bad, 1)
		result := diagnostics(Request{Files: edited, Filename: filename})
		if !slices.ContainsFunc(result, func(item Diagnostic) bool {
			at := byteOffset(edited[filename], item.Offset)
			start := strings.Index(edited[filename], bad)
			return at >= start && at <= start+len(bad)
		}) {
			t.Fatalf("%s: expected a diagnostic in the edited block, got %+v", bad, result)
		}
	}
	scope, err := serviceRange(sampleHost, servicePath)
	if err != nil || scope == nil {
		t.Fatalf("source range: %v, %v", scope, err)
	}
	cut := byteOffset(sampleHost, scope.To) - 1
	files[filename] = sampleHost[:cut] + sampleHost[cut+1:]
	scope.To--
	if result := diagnostics(Request{Files: files, Filename: filename, Range: scope}); len(result) == 0 {
		t.Fatal("missing service delimiter was not diagnosed inside its scope")
	}
}
