package cli

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"golang.org/x/crypto/nacl/box"
	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/crypto"
	"homelab/console/cli/internal/output"
)

const sampleHostCUE = `package homelab

hosts: demo: {
	metadata: name: "Example server"
	restart: "unless-stopped"
	networks: {edge: {}, backend: {}}
	caddy: {email: "ops@example.com", sites: {}}
	hostEnv: {}
	services: {
		"web": {
			image: {source: "ghcr.io/example/web:sha-abcdef1", target: "example/web:v1"}
			compose: {
				networks: ["edge"]
				env_file: [{path: "/srv/homelab/env/web.env", required: false}]
			}
		}
	}
}
`

func loadStarterFiles(t *testing.T) map[string]string {
	t.Helper()
	files := map[string]string{"config/demo.cue": sampleHostCUE}
	for _, name := range []string{"cue.mod/module.cue", "config/00-package.cue", "homelab-schema.cue", "homelab-outputs.cue"} {
		data, err := os.ReadFile("../../../starter/" + name)
		if err != nil {
			t.Fatal(err)
		}
		files[name] = string(data)
	}
	return files
}

func runCLI(t *testing.T, cfgDir, stdin string, args ...string) (int, string, string) {
	t.Helper()
	var out, errBuf bytes.Buffer
	app := NewApp(strings.NewReader(stdin), &out, &errBuf)
	app.ConfigDir = cfgDir
	code := app.Execute(args)
	return code, out.String(), errBuf.String()
}

func TestEndToEndCLIAgentWorkflows(t *testing.T) {
	files := loadStarterFiles(t)
	rev := strings.Repeat("a", 40)
	prevRev := strings.Repeat("1", 40)
	head := strings.Repeat("b", 40)
	digest := "sha256:" + strings.Repeat("c", 64)
	oldFiles := make(map[string]string, len(files))
	for k, v := range files {
		oldFiles[k] = v
	}
	oldFiles["config/demo.cue"] = strings.Replace(sampleHostCUE, `target: "example/web:v1"`, `target: "example/web:v0"`, 1)

	hostAgeID, err := crypto.GenerateAgeIdentity()
	if err != nil {
		t.Fatal(err)
	}
	ghPub, ghPriv, err := box.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}

	var (
		imagePolls     atomic.Int32
		deployPolls    atomic.Int32
		envReadDirect  atomic.Bool
		lastWrittenEnv atomic.Value
		lastCreatedPR  atomic.Value
	)
	envReadDirect.Store(true)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Request-Id", "req-test-123")
		if r.URL.Path != "/api/console/update" && r.Header.Get("Authorization") != "Bearer valid-cli-token" {
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]string{"code": "sessionExpired", "error": "expired"})
			return
		}
		switch {
		case r.Method == "GET" && r.URL.Path == "/api/session":
			login := "tester"
			_ = json.NewEncoder(w).Encode(api.Session{Login: &login, Configured: true, AuthMode: "bearer", ExpiresAt: "2099-01-01T00:00:00Z"})
		case r.Method == "GET" && r.URL.Path == "/api/projects/resolve":
			_ = json.NewEncoder(w).Encode(api.ProjectInfo{ID: "9", Name: "tester/lab", DefaultBranch: "main", CanWrite: true})
		case r.Method == "GET" && r.URL.Path == "/api/config":
			if r.URL.Query().Get("revision") == prevRev {
				_ = json.NewEncoder(w).Encode(api.ConfigSnapshot{Revision: prevRev, Files: oldFiles})
				return
			}
			_ = json.NewEncoder(w).Encode(api.ConfigSnapshot{Revision: rev, Files: files})
		case r.Method == "POST" && r.URL.Path == "/api/images/resolve":
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 77})
		case r.Method == "GET" && r.URL.Path == "/api/images/resolve/77":
			if imagePolls.Add(1) == 1 {
				w.WriteHeader(http.StatusAccepted)
				_ = json.NewEncoder(w).Encode(map[string]any{"source": nil})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"source": "ghcr.io/example/web@" + digest})
		case r.Method == "POST" && r.URL.Path == "/api/changes":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			lastCreatedPR.Store(body)
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{"number": 12})
		case r.Method == "GET" && r.URL.Path == "/api/changes":
			_ = json.NewEncoder(w).Encode(map[string]any{"changes": []api.Change{
				{Number: 12, Head: head, Title: "chore(demo): update web image", State: "open"},
				{Number: 13, Head: head, Title: "chore(demo): major upgrade web", State: "open"},
				{Number: 14, Head: head, Title: "chore(other): old merged change", State: "closed"},
			}})
		case r.Method == "GET" && r.URL.Path == "/api/changes/12":
			chk := "success"
			_ = json.NewEncoder(w).Encode(api.ChangeDetail{Change: api.Change{Number: 12, Head: head, Title: "chore(demo): update web image", State: "open"}, Check: &chk})
		case r.Method == "GET" && r.URL.Path == "/api/changes/13":
			chk := "success"
			_ = json.NewEncoder(w).Encode(api.ChangeDetail{
				Change:  api.Change{Number: 13, Head: head, Title: "chore(demo): major upgrade web", State: "open"},
				Check:   &chk,
				Reviews: []api.ChangeReview{{Reviewer: "github-actions[bot]", Revision: head, Body: "> [!WARNING] Breaking Major Upgrade: 2.19.3 → 3.1.0\nReview v3.0.0 release notes."}},
			})
		case r.Method == "POST" && (r.URL.Path == "/api/changes/12/merge" || r.URL.Path == "/api/changes/13/merge"):
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 500})
		case r.Method == "GET" && r.URL.Path == "/api/deployments":
			conc := "success"
			demoHost := "demo"
			otherHost := "other"
			_ = json.NewEncoder(w).Encode(api.DeploymentList{Runs: []api.DeploymentRun{
				{ID: 500, Status: "completed", Conclusion: &conc, Revision: rev, Source: api.DeploymentSource{Title: "Deploy demo", Host: &demoHost}},
				{ID: 501, Status: "completed", Conclusion: &conc, Revision: rev, Source: api.DeploymentSource{Title: "Deploy other", Host: &otherHost}},
			}})
		case r.Method == "GET" && r.URL.Path == "/api/deployments/500":
			if deployPolls.Add(1) == 1 {
				_ = json.NewEncoder(w).Encode(api.DeploymentDetail{Status: "in_progress", Attempt: 1, Revision: rev, BatchPhase: "validatingBatch"})
				return
			}
			conc := "success"
			_ = json.NewEncoder(w).Encode(api.DeploymentDetail{
				Status:     "completed",
				Conclusion: &conc,
				Outcome:    "verified",
				Attempt:    1,
				Revision:   rev,
				Results:    []api.DeployResult{{Host: "demo", Revision: rev, PreviousRevision: prevRev, State: "verified"}},
			})
		case r.Method == "GET" && r.URL.Path == "/api/deployments/501":
			conc := "failure"
			_ = json.NewEncoder(w).Encode(api.DeploymentDetail{
				Status:     "completed",
				Conclusion: &conc,
				Attempt:    1,
				Revision:   rev,
				Preview:    &api.DeploymentPreview{Job: 901, Reason: "diskSpace", Evidence: "insufficient disk space", Log: "HUGE RAW LOG"},
			})
		case r.Method == "GET" && r.URL.Path == "/api/hosts/encryption-key":
			_ = json.NewEncoder(w).Encode(api.EncryptionKey{KeyID: "gh-key-1", PublicKey: base64.StdEncoding.EncodeToString(ghPub[:])})
		case r.Method == "POST" && r.URL.Path == "/api/hosts/demo/bootstrap":
			var req api.BootstrapRequest
			_ = json.NewDecoder(r.Body).Decode(&req)
			rawBoot, _ := base64.StdEncoding.DecodeString(req.BootstrapKey.Ciphertext)
			plainBoot, ok := box.OpenAnonymous(nil, rawBoot, ghPub, ghPriv)
			if !ok || string(plainBoot) != "BOOTSTRAP-KEY-PEM" {
				http.Error(w, "bad bootstrap secret", 400)
				return
			}
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 801})
		case r.Method == "GET" && r.URL.Path == "/api/hosts/demo":
			_ = json.NewEncoder(w).Encode(api.HostStatus{Ready: true, Recipient: hostAgeID.Recipient().String()})
		case r.Method == "POST" && r.URL.Path == "/api/hosts/demo/environment":
			var body struct {
				Payload string `json:"payload"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			plain, err := crypto.DecryptAgeArmor(hostAgeID, body.Payload)
			if err != nil {
				http.Error(w, "age decrypt failed", 400)
				return
			}
			lastWrittenEnv.Store(string(plain))
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 802})
		case r.Method == "POST" && r.URL.Path == "/api/hosts/demo/environment/read":
			var req struct {
				Recipient string `json:"recipient"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			v := "super-secret-db-pass"
			armored, _ := crypto.SealAgeJSON(req.Recipient, map[string]map[string]*string{"web": {"DB_PASSWORD": &v}})
			if envReadDirect.Load() {
				w.Header().Set("Content-Type", "application/octet-stream")
				_, _ = w.Write([]byte(armored))
				return
			}
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 803, "url": "https://github.com/tester/lab/actions/runs/803"})
		case r.Method == "GET" && r.URL.Path == "/api/project/starter-update":
			_ = json.NewEncoder(w).Encode(api.StarterUpdateStatus{State: "current"})
		case r.Method == "GET" && r.URL.Path == "/api/console/update":
			_ = json.NewEncoder(w).Encode(api.ConsoleUpdateStatus{Current: "v3.2.0", Latest: "v3.2.0"})
		case r.Method == "GET" && r.URL.Path == "/api/operations":
			_ = json.NewEncoder(w).Encode(api.OperationList{Entries: []api.OperationEntry{{RequestID: "req-1", Method: "GET", Route: "/api/config", Status: 200}}})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfgDir := t.TempDir()

	// 1. Login with token & select project.
	code, out, errOut := runCLI(t, cfgDir, "", "auth", "login", "--console", srv.URL, "--token", "valid-cli-token")
	if code != output.ExitOK {
		t.Fatalf("auth login failed (%d): out=%s err=%s", code, out, errOut)
	}
	code, out, errOut = runCLI(t, cfgDir, "", "project", "use", "tester/lab")
	if code != output.ExitOK || !strings.Contains(out, `"name": "tester/lab"`) {
		t.Fatalf("project use failed (%d): out=%s err=%s", code, out, errOut)
	}

	// 2. Host list + field projection.
	code, out, errOut = runCLI(t, cfgDir, "", "host", "list", "--fields", "revision")
	if code != output.ExitOK || !strings.Contains(out, rev) || strings.Contains(out, "Example server") {
		t.Fatalf("host list --fields failed (%d): out=%s err=%s", code, out, errOut)
	}

	// 3. service set-image with async GHCR :latest resolution + dry-run.
	code, out, errOut = runCLI(t, cfgDir, "", "service", "set-image", "demo", "web",
		"--source", "ghcr.io/example/web:latest", "--resolve", "--wait", "--target", "example/web:v2", "--dry-run")
	if code != output.ExitOK || !strings.Contains(out, digest) || !strings.Contains(out, `"dryRun": true`) {
		t.Fatalf("service set-image dry-run failed (%d): out=%s err=%s", code, out, errOut)
	}

	// 4. Submit actual PR via config patch.
	code, out, errOut = runCLI(t, cfgDir, "", "config", "patch", "demo",
		"--path", "hosts.demo.metadata", "--set", `imageDelivery="direct"`, "--title", "chore(demo): direct pulls")
	if code != output.ExitOK || !strings.Contains(out, `"number": 12`) {
		t.Fatalf("config patch failed (%d): out=%s err=%s", code, out, errOut)
	}
	prBody, _ := lastCreatedPR.Load().(map[string]string)
	if !strings.Contains(prBody["source"], `imageDelivery: "direct"`) {
		t.Fatalf("unexpected submitted CUE source:\n%s", prBody["source"])
	}

	// 5. Destructive action without --yes returns ExitUsage (2).
	code, _, errOut = runCLI(t, cfgDir, "", "change", "cancel", "12")
	if code != output.ExitUsage || !strings.Contains(errOut, `"confirmationRequired"`) {
		t.Fatalf("expected ExitUsage for missing --yes, got code=%d err=%s", code, errOut)
	}

	// 6. Merge & watch deployment with NDJSON streaming.
	code, out, errOut = runCLI(t, cfgDir, "", "change", "merge", "12", "--wait", "--stream")
	if code != output.ExitOK || !strings.Contains(out, `"batchPhase":"validatingBatch"`) || !strings.Contains(out, `"outcome": "verified"`) {
		t.Fatalf("change merge --wait --stream failed (%d): out=%s err=%s", code, out, errOut)
	}

	// 6b. Breaking Major Upgrade blocks merge until --acknowledge-breaking is set.
	code, _, errOut = runCLI(t, cfgDir, "", "change", "merge", "13")
	if code != output.ExitUsage || !strings.Contains(errOut, `"breakingMajorUpgrade"`) {
		t.Fatalf("expected ExitUsage + breakingMajorUpgrade for PR #13, got code=%d err=%s", code, errOut)
	}
	code, out, errOut = runCLI(t, cfgDir, "", "change", "merge", "13", "--acknowledge-breaking")
	if code != output.ExitOK || !strings.Contains(out, `"status": "queued"`) {
		t.Fatalf("change merge 13 --acknowledge-breaking failed (%d): out=%s err=%s", code, out, errOut)
	}

	// 6c. Change list & deploy list filtering.
	code, out, errOut = runCLI(t, cfgDir, "", "change", "list", "--state", "open", "--limit", "1")
	if code != output.ExitOK || !strings.Contains(out, `"number": 12`) || strings.Contains(out, `"number": 14`) || strings.Contains(out, `"number": 13`) {
		t.Fatalf("change list --state open --limit 1 failed (%d): out=%s err=%s", code, out, errOut)
	}
	code, out, errOut = runCLI(t, cfgDir, "", "deploy", "list", "--host", "demo", "--limit", "1")
	if code != output.ExitOK || !strings.Contains(out, `"id": 500`) || strings.Contains(out, `"id": 501`) {
		t.Fatalf("deploy list --host demo --limit 1 failed (%d): out=%s err=%s", code, out, errOut)
	}

	// 6d. deploy rollback auto-detects PreviousRevision and produces dry-run diff.
	code, out, errOut = runCLI(t, cfgDir, "", "deploy", "rollback", "demo", "--dry-run")
	if code != output.ExitOK || !strings.Contains(out, prevRev) || !strings.Contains(out, "example/web:v0") {
		t.Fatalf("deploy rollback --dry-run failed (%d): out=%s err=%s", code, out, errOut)
	}

	// 7. Failed deployment inspect omits raw log by default; watch returns ExitRemote (6) with diagnosis.
	code, out, errOut = runCLI(t, cfgDir, "", "deploy", "get", "501")
	if code != output.ExitOK || !strings.Contains(out, `"reason": "diskSpace"`) || strings.Contains(out, "HUGE RAW LOG") {
		t.Fatalf("deploy get diagnosis check failed (%d): out=%s err=%s", code, out, errOut)
	}
	code, _, errOut = runCLI(t, cfgDir, "", "deploy", "watch", "501", "--interval", "10ms")
	if code != output.ExitRemote || !strings.Contains(errOut, `"code": "diskSpace"`) {
		t.Fatalf("deploy watch failed run expected ExitRemote + diskSpace, got code=%d err=%s", code, errOut)
	}

	// 8. Bootstrap host seals SSH keys client-side.
	code, out, errOut = runCLI(t, cfgDir, "BOOTSTRAP-KEY-PEM\n", "host", "bootstrap", "demo",
		"--endpoint", "203.0.113.10", "--fingerprint", "SHA256:"+strings.Repeat("A", 43), "--key-stdin")
	if code != output.ExitOK || !strings.Contains(out, `"runId": 801`) {
		t.Fatalf("host bootstrap failed (%d): out=%s err=%s", code, out, errOut)
	}

	// 9. Env set encrypts client-side with age; env read redacts by default and writes 0600 with --output-file.
	code, out, errOut = runCLI(t, cfgDir, "my-secret-val\n", "env", "set", "demo", "web", "DB_PASSWORD", "--value-stdin")
	if code != output.ExitOK || !strings.Contains(out, `"runId": 802`) {
		t.Fatalf("env set failed (%d): out=%s err=%s", code, out, errOut)
	}
	written, _ := lastWrittenEnv.Load().(string)
	if !strings.Contains(written, `"value":"my-secret-val"`) {
		t.Fatalf("decrypted env write mismatch: %s", written)
	}

	code, out, errOut = runCLI(t, cfgDir, "", "env", "list", "demo")
	if code != output.ExitOK || !strings.Contains(out, `"DB_PASSWORD"`) || strings.Contains(out, "super-secret-db-pass") {
		t.Fatalf("env list failed (%d): out=%s err=%s", code, out, errOut)
	}

	code, out, errOut = runCLI(t, cfgDir, "", "env", "read", "demo", "--file", "web", "--keys", "DB_PASSWORD")
	if code != output.ExitOK || strings.Contains(out, "super-secret-db-pass") || !strings.Contains(out, `"set": true`) {
		t.Fatalf("env read default redaction failed (%d): out=%s err=%s", code, out, errOut)
	}

	secretOut := filepath.Join(t.TempDir(), "secrets.json")
	code, out, errOut = runCLI(t, cfgDir, "", "env", "read", "demo", "--file", "web", "--keys", "DB_PASSWORD", "--output-file", secretOut)
	if code != output.ExitOK || strings.Contains(out, "super-secret-db-pass") {
		t.Fatalf("env read --output-file failed (%d): out=%s err=%s", code, out, errOut)
	}
	info, err := os.Stat(secretOut)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("output-file mode = %v, err=%v", info.Mode().Perm(), err)
	}
	secretBytes, _ := os.ReadFile(secretOut)
	if !strings.Contains(string(secretBytes), "super-secret-db-pass") {
		t.Fatalf("output-file missing decrypted secret: %s", string(secretBytes))
	}

	// 10. Starter, Console, Ops, Describe, Agent Skill.
	for _, tc := range [][]string{
		{"starter", "status"},
		{"console", "update-status"},
		{"ops", "list"},
		{"describe", "change", "merge"},
		{"agent", "guide"},
	} {
		code, out, errOut = runCLI(t, cfgDir, "", tc...)
		if code != output.ExitOK || out == "" {
			t.Fatalf("command %v failed (%d): out=%s err=%s", tc, code, out, errOut)
		}
	}

	// 11. Expired / bad token maps to ExitAuth (3).
	t.Setenv("HOMELAB_TOKEN", "bad-token")
	code, _, errOut = runCLI(t, cfgDir, "", "host", "list")
	if code != output.ExitAuth || !strings.Contains(errOut, `"sessionExpired"`) {
		t.Fatalf("expected ExitAuth for bad token, got code=%d err=%s", code, errOut)
	}
}
