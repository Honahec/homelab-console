package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestEditNamedVolumes(t *testing.T) {
	for _, tc := range []struct {
		name     string
		topLevel string
	}{
		{name: "missing topLevel"},
		{name: "missing volumes", topLevel: "topLevel: {}"},
		{name: "existing volumes", topLevel: `topLevel: volumes: {
		// Keep the pre-existing volume declaration.
		"archive": {external: true, name: "example-archive"}
	}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			files := sampleFiles(t)
			source := sampleHost
			if tc.topLevel != "" {
				source = strings.Replace(source, "hostEnv: {}", "hostEnv: {}\n\t"+tc.topLevel, 1)
			}
			source, err := editFields(request{
				Source: source,
				Path:   servicePath,
				Values: map[string]json.RawMessage{
					"mounts": json.RawMessage(`[{"kind":"volume","name":"app-data","target":"/data","access":"rw"}]`),
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			source, err = editFields(request{
				Source: source,
				Path:   []string{"hosts", "demo", "topLevel", "volumes"},
				Values: map[string]json.RawMessage{"app-data": json.RawMessage(`{}`)},
			})
			if err != nil {
				t.Fatal(err)
			}
			files["config/demo.cue"] = source
			if _, err := run(request{Action: "inspect", Files: files}); err != nil {
				t.Fatal(err)
			}
			if tc.name == "existing volumes" &&
				(!strings.Contains(source, "// Keep the pre-existing volume declaration.") ||
					!strings.Contains(source, `name: "example-archive"`)) {
				t.Fatalf("existing volume changed:\n%s", source)
			}
		})
	}
}

func TestEditHostImageDelivery(t *testing.T) {
	files := sampleFiles(t)
	source, err := editFields(request{
		Source: sampleHost,
		Path:   []string{"hosts", "demo", "metadata"},
		Values: map[string]json.RawMessage{"imageDelivery": json.RawMessage(`"direct"`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	files["config/demo.cue"] = source
	raw, err := run(request{Action: "inspect", Files: files})
	if err != nil {
		t.Fatal(err)
	}
	var hosts map[string]struct {
		Metadata struct {
			ImageDelivery string `json:"imageDelivery"`
		} `json:"metadata"`
	}
	if err := json.Unmarshal(raw.(json.RawMessage), &hosts); err != nil {
		t.Fatal(err)
	}
	if got := hosts["demo"].Metadata.ImageDelivery; got != "direct" {
		t.Fatalf("imageDelivery = %q, want direct\n%s", got, source)
	}

	proxied, err := editFields(request{
		Source: sampleHost,
		Path:   []string{"hosts", "demo", "metadata"},
		Values: map[string]json.RawMessage{"imageProxy": json.RawMessage(`"hub.example.com"`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	files["config/demo.cue"] = proxied
	raw, err = run(request{Action: "inspect", Files: files})
	if err != nil {
		t.Fatal(err)
	}
	var proxiedHosts map[string]struct {
		Metadata struct {
			ImageDelivery string `json:"imageDelivery"`
			ImageProxy    string `json:"imageProxy"`
		} `json:"metadata"`
	}
	if err := json.Unmarshal(raw.(json.RawMessage), &proxiedHosts); err != nil {
		t.Fatal(err)
	}
	if got := proxiedHosts["demo"].Metadata; got.ImageDelivery != "direct" || got.ImageProxy != "hub.example.com" {
		t.Fatalf("proxied metadata = %+v, want direct + hub.example.com\n%s", got, proxied)
	}

	invalid, err := editFields(request{
		Source: proxied,
		Path:   []string{"hosts", "demo", "metadata"},
		Values: map[string]json.RawMessage{"imageDelivery": json.RawMessage(`"ssh"`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	files["config/demo.cue"] = invalid
	if _, err := run(request{Action: "inspect", Files: files}); err == nil {
		t.Fatalf("expected conflict between imageDelivery=ssh and imageProxy:\n%s", invalid)
	}
}
