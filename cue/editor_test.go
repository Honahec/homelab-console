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
