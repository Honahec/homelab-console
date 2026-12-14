package cueeditor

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
			source, err := editFields(Request{
				Source: source,
				Path:   servicePath,
				Values: map[string]json.RawMessage{
					"mounts": json.RawMessage(`[{"kind":"volume","name":"app-data","target":"/data","access":"rw"}]`),
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			source, err = editFields(Request{
				Source: source,
				Path:   []string{"hosts", "demo", "topLevel", "volumes"},
				Values: map[string]json.RawMessage{"app-data": json.RawMessage(`{}`)},
			})
			if err != nil {
				t.Fatal(err)
			}
			files["config/demo.cue"] = source
			if _, err := Run(Request{Action: "inspect", Files: files}); err != nil {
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
	source, err := editFields(Request{
		Source: sampleHost,
		Path:   []string{"hosts", "demo", "metadata"},
		Values: map[string]json.RawMessage{"imageDelivery": json.RawMessage(`"direct"`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	files["config/demo.cue"] = source
	raw, err := Run(Request{Action: "inspect", Files: files})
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

	proxied, err := editFields(Request{
		Source: sampleHost,
		Path:   []string{"hosts", "demo", "metadata"},
		Values: map[string]json.RawMessage{"imageProxy": json.RawMessage(`"hub.example.com"`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	files["config/demo.cue"] = proxied
	raw, err = Run(Request{Action: "inspect", Files: files})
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

	invalid, err := editFields(Request{
		Source: proxied,
		Path:   []string{"hosts", "demo", "metadata"},
		Values: map[string]json.RawMessage{"imageDelivery": json.RawMessage(`"ssh"`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	files["config/demo.cue"] = invalid
	if _, err := Run(Request{Action: "inspect", Files: files}); err == nil {
		t.Fatalf("expected conflict between imageDelivery=ssh and imageProxy:\n%s", invalid)
	}
}

func TestValidateAndHostSchema(t *testing.T) {
	files := sampleFiles(t)
	if diags := Validate(files); len(diags) != 0 {
		t.Fatalf("unexpected diagnostics: %+v", diags)
	}

	broken := make(map[string]string, len(files))
	for k, v := range files {
		broken[k] = v
	}
	broken["config/demo.cue"] = strings.Replace(sampleHost, `restart: "unless-stopped"`, `restart: "invalid-policy"`, 1)
	diags := Validate(broken)
	if len(diags) == 0 {
		t.Fatal("expected diagnostics for invalid restart policy")
	}
	if diags[0].File != "config/demo.cue" || diags[0].Line == 0 {
		t.Fatalf("expected file and line in diagnostic, got %+v", diags[0])
	}

	schema, err := HostSchema(files)
	if err != nil {
		t.Fatalf("HostSchema failed: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(schema, &parsed); err != nil {
		t.Fatalf("HostSchema returned invalid JSON: %v", err)
	}
	if _, ok := parsed["properties"]; !ok {
		t.Fatalf("HostSchema missing properties: %s", string(schema))
	}
}

func TestBindMountOwnershipSchema(t *testing.T) {
	files := sampleFiles(t)
	source, err := editFields(Request{
		Source: sampleHost,
		Path:   servicePath,
		Values: map[string]json.RawMessage{
			"mounts": json.RawMessage(`[{"kind":"bind","path":"/srv/homelab/data/app","target":"/app/data","access":"rw","uid":1000,"gid":1000,"mode":"0750"}]`),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	files["config/demo.cue"] = source
	if diags := Validate(files); len(diags) != 0 {
		t.Fatalf("expected valid bind mount with uid/gid/mode, got %+v\n%s", diags, source)
	}

	invalid, err := editFields(Request{
		Source: sampleHost,
		Path:   servicePath,
		Values: map[string]json.RawMessage{
			"mounts": json.RawMessage(`[{"kind":"bind","path":"/srv/homelab/data/app","target":"/app/data","mode":"999"}]`),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	files["config/demo.cue"] = invalid
	if diags := Validate(files); len(diags) == 0 {
		t.Fatalf("expected validation error for non-octal mode 999:\n%s", invalid)
	}
}
