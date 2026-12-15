package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

type endpoint struct {
	Service string `json:"service"`
	Port    int    `json:"port"`
}

type route struct {
	Path     string   `json:"path"`
	Upstream endpoint `json:"upstream"`
}

type routeSite struct {
	Routes         []route `json:"routes"`
	FallbackStatus int     `json:"fallbackStatus"`
}

type caddyConfig struct {
	Email               string               `json:"email"`
	TrustPrivateProxies bool                 `json:"trustPrivateProxies"`
	AccessLog           bool                 `json:"accessLog"`
	StaticSites         map[string]string    `json:"staticSites"`
	ProxySites          map[string]endpoint  `json:"proxySites"`
	RouteSites          map[string]routeSite `json:"routeSites"`
}

type bindMountPolicy struct {
	Path string `json:"path"`
	UID  *int   `json:"uid,omitempty"`
	GID  *int   `json:"gid,omitempty"`
	Mode string `json:"mode,omitempty"`
}

type generatedConfig struct {
	EnvFiles    map[string]envFilePolicy     `json:"envFiles"`
	Compose     string                       `json:"compose"`
	Images      string                       `json:"images"`
	Databases   string                       `json:"databases"`
	HostEnv     map[string]string            `json:"hostEnv"`
	Caddy       caddyConfig                  `json:"caddy"`
	EnvExamples map[string]map[string]string `json:"envExamples"`
	BindMounts  []bindMountPolicy            `json:"bindMounts"`
}

func main() {
	if len(os.Args) < 2 {
		fatalf("usage: homelab <generate|transfer-images|pull-images|preflight|deploy> [options]")
	}

	var err error
	switch os.Args[1] {
	case "generate":
		err = generate(os.Args[2:])
	case "transfer-images":
		err = transferImages(os.Args[2:])
	case "pull-images":
		err = pullImages(os.Args[2:], os.Stdin)
	case "preflight":
		err = preflight(os.Args[2:])
	case "deploy":
		err = deploy(os.Args[2:])
	case "init-env":
		err = initializeEnvironment(os.Args[2:])
	case "write-env":
		err = writeProductionEnv(os.Args[2:], os.Stdin)
	case "export-env":
		err = exportProductionEnv(os.Args[2:], os.Stdin, os.Stdout)
	case "serve-env":
		err = serveEnvironment(os.Args[2:])
	case "write-tunnel-tokens":
		err = writeTunnelTokens(os.Args[2:], os.Stdin)
	case "read-env":
		err = readProductionEnv(os.Args[2:])
	default:
		err = fmt.Errorf("unknown command %q", os.Args[1])
	}
	if err != nil {
		code := 1
		var coded *exitError
		if errors.As(err, &coded) {
			code = coded.code
		}
		fmt.Fprintln(os.Stderr, err)
		os.Exit(code)
	}
}

func generate(args []string) error {
	flags := flag.NewFlagSet("generate", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	output := flags.String("output", "", "output directory")
	root := flags.String("root", ".", "repository root")
	hosts := flags.String("hosts", "", "comma-separated host names (default: all hosts with services)")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *output == "" {
		return errors.New("generate requires --output")
	}
	if _, err := os.Stat(*output); err == nil {
		return fmt.Errorf("output already exists: %s", *output)
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	absoluteRoot, err := filepath.Abs(*root)
	if err != nil {
		return err
	}
	*root = absoluteRoot
	if err := checkCUEVersion(); err != nil {
		return err
	}
	if err := run(*root, "cue", "vet", filepath.Join(*root, "config")); err != nil {
		return err
	}
	configJSON, err := cueExport(*root, "outputs", "json")
	if err != nil {
		return err
	}
	var configs map[string]generatedConfig
	if err := json.Unmarshal([]byte(configJSON), &configs); err != nil {
		return fmt.Errorf("decode CUE outputs: %w", err)
	}
	selected := sortedKeys(configs)
	if *hosts != "" {
		selected = splitHosts(*hosts)
		for _, host := range selected {
			if _, ok := configs[host]; !ok {
				return fmt.Errorf("host %q has no deployment configuration", host)
			}
		}
	}
	if err := os.MkdirAll(*output, 0o755); err != nil {
		return err
	}
	for _, host := range selected {
		if err := generateHost(filepath.Join(*output, host), configs[host]); err != nil {
			return fmt.Errorf("generate %s: %w", host, err)
		}
	}
	return nil
}

func generateHost(dir string, config generatedConfig) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if err := writeFile(filepath.Join(dir, "compose.yaml"), config.Compose+"\n"); err != nil {
		return err
	}
	if err := writeFile(filepath.Join(dir, "images.txt"), config.Images+"\n"); err != nil {
		return err
	}
	if err := writeFile(filepath.Join(dir, "databases.txt"), config.Databases+"\n"); err != nil {
		return err
	}
	if err := writeEnv(filepath.Join(dir, ".env.example"), config.HostEnv); err != nil {
		return err
	}
	if err := writeCaddy(filepath.Join(dir, "Caddyfile"), config.Caddy); err != nil {
		return err
	}
	policy, err := json.Marshal(config.EnvFiles)
	if err != nil {
		return err
	}
	if err := writeFile(filepath.Join(dir, "env-files.json"), string(policy)+"\n"); err != nil {
		return err
	}
	mounts := config.BindMounts
	if mounts == nil {
		mounts = []bindMountPolicy{}
	}
	mountsJSON, err := json.Marshal(mounts)
	if err != nil {
		return err
	}
	if err := writeFile(filepath.Join(dir, "mounts.json"), string(mountsJSON)+"\n"); err != nil {
		return err
	}
	for app, values := range config.EnvExamples {
		if err := writeEnv(filepath.Join(dir, app+".env.example"), values); err != nil {
			return err
		}
	}
	return nil
}

func cueExport(root, expression, format string) (string, error) {
	cmd := exec.Command("cue", "export", "./config", "-e", expression, "--out", format)
	cmd.Dir = root
	output, err := cmd.Output()
	if err != nil {
		return "", commandError(cmd, err)
	}
	return string(output), nil
}

func checkCUEVersion() error {
	cmd := exec.Command("cue", "version")
	output, err := cmd.Output()
	if err != nil {
		return commandError(cmd, err)
	}
	firstLine, _, _ := strings.Cut(string(output), "\n")
	if firstLine != "cue version v0.17.0" {
		return fmt.Errorf("CUE v0.17.0 required, found %q", firstLine)
	}
	return nil
}

func run(dir, name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

func commandError(cmd *exec.Cmd, err error) error {
	if exitErr, ok := err.(*exec.ExitError); ok {
		return fmt.Errorf("%s: %s", strings.Join(cmd.Args, " "), strings.TrimSpace(string(exitErr.Stderr)))
	}
	return err
}

func writeFile(path, content string) error {
	return os.WriteFile(path, []byte(content), 0o644)
}

func writeEnv(path string, values map[string]string) error {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	var builder strings.Builder
	for _, key := range keys {
		fmt.Fprintf(&builder, "%s=%s\n", key, values[key])
	}
	return writeFile(path, builder.String())
}

func writeCaddy(path string, config caddyConfig) error {
	var builder strings.Builder
	fmt.Fprintf(&builder, "{\n\temail %s\n", config.Email)
	if config.TrustPrivateProxies {
		builder.WriteString("\tservers {\n\t\ttrusted_proxies static private_ranges\n\t\ttrusted_proxies_strict\n\t\tclient_ip_headers CF-Connecting-IP X-Forwarded-For\n\t}\n")
	}
	builder.WriteString("}\n\n")
	for _, domain := range sortedKeys(config.StaticSites) {
		fmt.Fprintf(&builder, "%s {\n", domain)
		writeCaddyAccessLog(&builder, domain, config.AccessLog)
		fmt.Fprintf(&builder, "\trespond %q\n}\n\n", config.StaticSites[domain])
	}
	proxyDomains := sortedKeys(config.ProxySites)
	for _, domain := range proxyDomains {
		endpoint := config.ProxySites[domain]
		fmt.Fprintf(&builder, "%s {\n", domain)
		writeCaddyAccessLog(&builder, domain, config.AccessLog)
		fmt.Fprintf(&builder, "\treverse_proxy %s:%d\n}\n\n", endpoint.Service, endpoint.Port)
	}
	routeDomains := sortedKeys(config.RouteSites)
	for _, domain := range routeDomains {
		site := config.RouteSites[domain]
		fmt.Fprintf(&builder, "%s {\n", domain)
		writeCaddyAccessLog(&builder, domain, config.AccessLog)
		for index, item := range site.Routes {
			fmt.Fprintf(&builder, "\t@route%d path %s\n\thandle @route%d {\n\t\treverse_proxy %s:%d\n\t}\n", index, item.Path, index, item.Upstream.Service, item.Upstream.Port)
		}
		fmt.Fprintf(&builder, "\trespond %d\n}\n\n", site.FallbackStatus)
	}
	return writeFile(path, builder.String())
}

func writeCaddyAccessLog(builder *strings.Builder, domain string, enabled bool) {
	if !enabled {
		return
	}
	fmt.Fprintf(builder, `	log {
		output file /data/access/%s.json {
			mode 0600
			roll_size 10MiB
			roll_keep 5
			roll_keep_for 168h
		}
		format filter {
			wrap json
			request>uri regexp "[?].*$" ""
			request>headers>Referer delete
			request>headers>Cookie delete
			request>headers>X-Csrf-Token delete
			request>headers>Authorization delete
			request>headers>Proxy-Authorization delete
			request>headers>X-Api-Key delete
			resp_headers>Set-Cookie delete
			resp_headers>Location delete
		}
	}
`, domain)
}

func sortedKeys[T any](values map[string]T) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func splitHosts(value string) []string {
	var hosts []string
	for _, host := range strings.Split(value, ",") {
		if host = strings.TrimSpace(host); host != "" {
			hosts = append(hosts, host)
		}
	}
	return hosts
}

func shellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}

func fatalf(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	os.Exit(1)
}
