package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type exitError struct {
	code    int
	message string
}

func (err *exitError) Error() string {
	return err.message
}

type preflightOptions struct {
	host      string
	config    string
	mode      string
	root      string
	minFreeKB uint64
	envReport io.Writer
}

var envFilePattern = regexp.MustCompile(`(?m)^\s*- path: (/srv/homelab/env/[^\s]+\.env)$`)

func preflight(args []string) error {
	flags := flag.NewFlagSet("preflight", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	options := preflightOptions{}
	flags.StringVar(&options.host, "host", "", "host name")
	flags.StringVar(&options.config, "config", "", "generated config directory")
	flags.StringVar(&options.mode, "mode", "full", "preflight mode")
	flags.StringVar(&options.root, "root", "/srv/homelab", "homelab root")
	flags.Uint64Var(&options.minFreeKB, "min-free-kb", 0, "minimum free disk space")
	reportJSON := flags.Bool("report-json", false, "report environment file issues as JSON")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *reportJSON {
		if options.mode != "env-only" {
			return errors.New("--report-json requires --mode env-only")
		}
		options.envReport = os.Stdout
	}
	return checkPreflight(options)
}

func checkPreflight(options preflightOptions) error {
	if options.host == "" || options.config == "" {
		return errors.New("preflight requires --host and --config")
	}
	compose := filepath.Join(options.config, "compose.yaml")
	if err := requireFile(compose); err != nil {
		return err
	}
	if err := requireFile(filepath.Join(options.config, "Caddyfile")); err != nil {
		return err
	}
	hostEnv := filepath.Join(options.root, "env", options.host+".env")
	content, err := os.ReadFile(compose)
	if err != nil {
		return err
	}
	envPaths := []string{hostEnv}
	for _, match := range envFilePattern.FindAllStringSubmatch(string(content), -1) {
		envPaths = append(envPaths, rootedPath(options.root, match[1]))
	}
	problems := []string{}
	seen := map[string]bool{}
	for _, path := range envPaths {
		if seen[path] {
			continue
		}
		seen[path] = true
		if err := requirePrivateEnv(path); err != nil {
			fmt.Fprintln(os.Stderr, err)
			problems = append(problems, filepath.Base(path))
		}
	}
	if options.envReport != nil {
		if err := json.NewEncoder(options.envReport).Encode(problems); err != nil {
			return err
		}
	}
	if len(problems) > 0 {
		return &exitError{code: 10, message: "production environment is not ready"}
	}
	if options.mode == "env-only" {
		return nil
	}
	if options.mode != "full" {
		return fmt.Errorf("unknown preflight mode: %s", options.mode)
	}
	if err := runCommand("", nil, "docker", "compose", "version"); err != nil {
		return err
	}
	if err := runCommand("", nil, "docker", "compose", "--env-file", hostEnv, "-f", compose, "config", "--quiet"); err != nil {
		return err
	}
	if options.minFreeKB > 0 {
		var stats syscall.Statfs_t
		if err := syscall.Statfs("/", &stats); err != nil {
			return err
		}
		availableKB := stats.Bavail * uint64(stats.Bsize) / 1024
		if availableKB < options.minFreeKB {
			return fmt.Errorf("insufficient disk space: %d KiB available, need %d KiB", availableKB, options.minFreeKB)
		}
	}
	return nil
}

func deploy(args []string) (deployErr error) {
	flags := flag.NewFlagSet("deploy", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	host := flags.String("host", "", "host name")
	revision := flags.String("revision", "origin/main", "Git revision")
	config := flags.String("config", "", "generated config directory")
	root := flags.String("root", "/srv/homelab", "homelab root")
	minFreeKB := flags.Uint64("min-free-kb", 0, "minimum free disk space")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *host == "" || *config == "" {
		return errors.New("deploy requires --host and --config")
	}
	opsDir := filepath.Join(filepath.Dir(*config), "ops")
	if _, err := os.Stat(opsDir); errors.Is(err, os.ErrNotExist) {
		opsDir, err = checkoutLegacyOperations(*root, *host, *revision)
		if err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	if err := replaceSymlink(*config, filepath.Join(*root, "candidate")); err != nil {
		return err
	}
	if err := checkPreflight(preflightOptions{host: *host, config: *config, root: *root, mode: "full", minFreeKB: *minFreeKB}); err != nil {
		return err
	}
	if err := runCommand("", nil, filepath.Join(opsDir, "init-databases.sh"), *host, *config); err != nil {
		return err
	}
	if err := reconcileBindMounts(filepath.Join(*config, "mounts.json"), *root); err != nil {
		return err
	}
	runtime := filepath.Join(*root, "runtime", *host)
	if err := os.MkdirAll(runtime, 0o755); err != nil {
		return err
	}
	caddyfile := filepath.Join(runtime, "Caddyfile")
	previous, err := os.ReadFile(caddyfile)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	hadCaddyfile := err == nil
	next, err := os.ReadFile(filepath.Join(*config, "Caddyfile"))
	if err != nil {
		return err
	}
	envFile := filepath.Join(*root, "env", *host+".env")
	compose := filepath.Join(*config, "compose.yaml")
	composeArgs := []string{"compose", "--env-file", envFile, "-f", compose}
	services, err := commandOutput("", "docker", append(composeArgs, "config", "--services")...)
	if err != nil {
		return err
	}
	current := filepath.Join(*root, "current")
	previousRelease, err := os.Readlink(current)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if !hadCaddyfile || !bytes.Equal(previous, next) {
		if err := writeCaddyfile(caddyfile, next); err != nil {
			return err
		}
		defer func() {
			if deployErr != nil {
				if err := restoreCaddyfile(caddyfile, previous, hadCaddyfile, previousRelease, envFile); err != nil {
					deployErr = errors.Join(deployErr, fmt.Errorf("restore previous Caddy configuration: %w", err))
				}
			}
		}()
	}
	if err := runCommand("", nil, "docker", append(composeArgs, "up", "-d", "--pull", "never", "--remove-orphans", "--wait", "--wait-timeout", "180")...); err != nil {
		reportUnhealthyContainers(composeArgs)
		return err
	}
	if containsLine(services, "caddy") {
		if err := reconcileCaddy(composeArgs, caddyfile); err != nil {
			return err
		}
	}
	if err := runCommand("", nil, filepath.Join(opsDir, "verify.sh"), *host, *config); err != nil {
		return err
	}
	if err := runCommand("", nil, filepath.Join(opsDir, "cleanup-images.sh"), *host, *config); err != nil {
		return err
	}
	return replaceSymlink(*config, current)
}

func restoreCaddyfile(path string, previous []byte, existed bool, release, envFile string) error {
	if !existed {
		return os.Remove(path)
	}
	if err := writeCaddyfile(path, previous); err != nil {
		return err
	}
	if release == "" {
		return nil
	}
	if !filepath.IsAbs(release) {
		release = filepath.Join(filepath.Dir(filepath.Dir(envFile)), release)
	}
	args := []string{"compose", "--env-file", envFile, "-f", filepath.Join(release, "compose.yaml")}
	services, err := commandOutput("", "docker", append(args, "config", "--services")...)
	if err != nil {
		return err
	}
	if containsLine(services, "caddy") {
		return reconcileCaddy(args, path)
	}
	return nil
}

func checkoutLegacyOperations(root, host, revision string) (string, error) {
	stack := filepath.Join(root, "stack")
	if err := runCommand(stack, nil, "git", "fetch", "--prune", "origin"); err != nil {
		return "", err
	}
	dirty, err := dirtyWorktree(stack)
	if err != nil {
		return "", err
	}
	if dirty {
		if err := backupAndCleanWorktree(stack, root, host); err != nil {
			return "", err
		}
	}
	if err := runCommand(stack, nil, "git", "checkout", "--detach", revision); err != nil {
		return "", err
	}
	return filepath.Join(stack, "ops"), nil
}

func reconcileCaddy(composeArgs []string, caddyfile string) error {
	file, err := os.Open(caddyfile)
	if err != nil {
		return err
	}
	cmp := exec.Command("docker", append(composeArgs, "exec", "-T", "caddy", "cmp", "-s", "/etc/caddy/Caddyfile", "-")...)
	cmp.Stdin = file
	cmp.Stdout = os.Stdout
	cmp.Stderr = os.Stderr
	matched := cmp.Run() == nil
	file.Close()
	if !matched {
		if err := runCommand("", nil, "docker", append(composeArgs, "up", "-d", "--pull", "never", "--no-deps", "--force-recreate", "caddy")...); err != nil {
			return err
		}
	}
	if err := runCommand("", nil, "docker", append(composeArgs, "exec", "-T", "caddy", "caddy", "validate", "--config", "/etc/caddy/Caddyfile")...); err != nil {
		return err
	}
	wgetArgs := append(composeArgs, "exec", "-T", "caddy", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:2019/config/")
	if !commandSucceeds("", "docker", wgetArgs...) {
		if err := runCommand("", nil, "docker", append(composeArgs, "up", "-d", "--pull", "never", "--no-deps", "--force-recreate", "caddy")...); err != nil {
			return err
		}
	}
	return runCommand("", nil, "docker", append(composeArgs, "exec", "-T", "caddy", "caddy", "reload", "--address", "127.0.0.1:2019", "--config", "/etc/caddy/Caddyfile")...)
}

func dirtyWorktree(stack string) (bool, error) {
	if !commandSucceeds(stack, "git", "diff", "--quiet") || !commandSucceeds(stack, "git", "diff", "--cached", "--quiet") {
		return true, nil
	}
	untracked, err := commandOutput(stack, "git", "ls-files", "--others", "--exclude-standard")
	if err != nil {
		return false, err
	}
	return strings.TrimSpace(untracked) != "", nil
}

func backupAndCleanWorktree(stack, root, host string) error {
	directory := filepath.Join(root, "backups", "working-tree")
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return err
	}
	archive := filepath.Join(directory, host+"-"+time.Now().UTC().Format("20060102T150405Z")+".tgz")
	if err := runCommand(stack, nil, "tar", "--exclude=.git", "-czf", archive, "."); err != nil {
		return err
	}
	if err := os.Chmod(archive, 0o600); err != nil {
		return err
	}
	if err := runCommand(stack, nil, "git", "reset", "--hard", "HEAD"); err != nil {
		return err
	}
	return runCommand(stack, nil, "git", "clean", "-fd")
}

func requireFile(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("not a regular file: %s", path)
	}
	return nil
}

func requirePrivateEnv(path string) error {
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("missing environment file: %s", path)
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("not a regular environment file: %s", path)
	}
	if info.Mode().Perm() != 0o600 {
		return fmt.Errorf("environment file must have mode 600: %s", path)
	}
	return nil
}

func rootedPath(root, path string) string {
	if root == "/srv/homelab" {
		return path
	}
	return filepath.Join(root, strings.TrimPrefix(path, "/srv/homelab/"))
}

func writeCaddyfile(path string, content []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".caddy-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(content)
	if err := errors.Join(writeErr, file.Chmod(0o644), file.Close()); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

func replaceSymlink(target, link string) error {
	temporary := link + ".tmp-" + strconv.Itoa(os.Getpid())
	_ = os.Remove(temporary)
	if err := os.Symlink(target, temporary); err != nil {
		return err
	}
	if err := os.Rename(temporary, link); err != nil {
		os.Remove(temporary)
		return err
	}
	return nil
}

func runCommand(dir string, stdin io.Reader, name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	cmd.Stdin = stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

func commandOutput(dir, name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	output, err := cmd.Output()
	if err != nil {
		return "", commandError(cmd, err)
	}
	return string(output), nil
}

func commandSucceeds(dir, name string, args ...string) bool {
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	return cmd.Run() == nil
}

func containsLine(output, expected string) bool {
	for _, line := range strings.Split(output, "\n") {
		if line == expected {
			return true
		}
	}
	return false
}

type composeContainerSummary struct {
	ID       string `json:"ID"`
	Name     string `json:"Name"`
	Service  string `json:"Service"`
	State    string `json:"State"`
	Status   string `json:"Status"`
	Health   string `json:"Health"`
	ExitCode int    `json:"ExitCode"`
}

// reportUnhealthyContainers dumps container health and tail logs on compose up failure
// so deployment logs and Console diagnostics surface the actual container error.
func reportUnhealthyContainers(composeArgs []string) {
	psOut, err := commandOutput("", "docker", append(composeArgs, "ps", "-a", "--format", "json")...)
	if err != nil || strings.TrimSpace(psOut) == "" {
		return
	}
	containers := parseComposePSJSON(psOut)
	for _, item := range containers {
		unhealthy := item.Health == "unhealthy" || item.Health == "starting"
		notRunning := item.State != "running"
		if !unhealthy && !notRunning {
			continue
		}
		label := item.Name
		if label == "" {
			label = item.Service
		}
		stateDesc := item.State
		if item.Health != "" {
			stateDesc += "/" + item.Health
		}
		fmt.Fprintf(os.Stderr, "::group::Container diagnostics: %s (%s)\n", label, stateDesc)
		fmt.Fprintf(os.Stderr, "service=%s state=%s health=%s exitCode=%d status=%s\n", item.Service, item.State, item.Health, item.ExitCode, item.Status)

		var detailLine string
		if healthJSON, err := commandOutput("", "docker", "inspect", "--format", "{{json .State.Health}}", item.ID); err == nil {
			trimmed := strings.TrimSpace(healthJSON)
			if trimmed != "" && trimmed != "null" {
				fmt.Fprintf(os.Stderr, "health=%s\n", trimmed)
			}
		}
		if logsOut, err := commandOutput("", "docker", "logs", "--tail", "80", item.ID); err == nil && strings.TrimSpace(logsOut) != "" {
			fmt.Fprintln(os.Stderr, logsOut)
			detailLine = extractContainerErrorLine(logsOut)
		}
		fmt.Fprintln(os.Stderr, "::endgroup::")
		if detailLine != "" {
			fmt.Fprintf(os.Stderr, "::error::container %s (%s): %s\n", label, stateDesc, detailLine)
		}
	}
}

func parseComposePSJSON(raw string) []composeContainerSummary {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	if strings.HasPrefix(trimmed, "[") {
		var list []composeContainerSummary
		if json.Unmarshal([]byte(trimmed), &list) == nil {
			return list
		}
	}
	var out []composeContainerSummary
	for _, line := range strings.Split(trimmed, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		var item composeContainerSummary
		if json.Unmarshal([]byte(line), &item) == nil && item.ID != "" {
			out = append(out, item)
		}
	}
	return out
}

var containerErrorHint = regexp.MustCompile(`(?i)(permission denied|eacces|enoent|fatal|panic|error[: ]|failed to|cannot |unable to|address already in use|connection refused|timed out|killed)`)

func extractContainerErrorLine(logs string) string {
	lines := strings.Split(strings.TrimSpace(logs), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		if line == "" {
			continue
		}
		if containerErrorHint.MatchString(line) {
			if len(line) > 360 {
				return line[:360]
			}
			return line
		}
	}
	for i := len(lines) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(lines[i]); line != "" {
			if len(line) > 360 {
				return line[:360]
			}
			return line
		}
	}
	return ""
}

func reconcileBindMounts(policyPath, root string) error {
	return reconcileBindMountsWithChown(policyPath, root, os.Lchown)
}

func reconcileBindMountsWithChown(policyPath, root string, lchown func(string, int, int) error) error {
	raw, err := os.ReadFile(policyPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var mounts []bindMountPolicy
	if err := json.Unmarshal(raw, &mounts); err != nil {
		return fmt.Errorf("parse %s: %w", policyPath, err)
	}
	for _, mount := range mounts {
		if mount.Path == "" {
			continue
		}
		targetPath := mount.Path
		if strings.HasPrefix(targetPath, "/srv/homelab/") && root != "/srv/homelab" {
			targetPath = filepath.Join(root, strings.TrimPrefix(targetPath, "/srv/homelab/"))
		}
		var desiredMode os.FileMode
		hasMode := false
		if mount.Mode != "" {
			parsed, err := strconv.ParseUint(mount.Mode, 8, 32)
			if err != nil {
				return fmt.Errorf("invalid mount mode %q for %s: %w", mount.Mode, mount.Path, err)
			}
			desiredMode = os.FileMode(parsed)
			hasMode = true
		}
		info, err := os.Lstat(targetPath)
		if errors.Is(err, os.ErrNotExist) {
			createMode := os.FileMode(0o755)
			if hasMode {
				createMode = desiredMode
			}
			if err := os.MkdirAll(targetPath, createMode); err != nil {
				return fmt.Errorf("create bind mount directory %s: %w", targetPath, err)
			}
			info, err = os.Lstat(targetPath)
			if err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		if hasMode && info.Mode().Perm() != desiredMode {
			if err := os.Chmod(targetPath, desiredMode); err != nil {
				return fmt.Errorf("chmod bind mount %s to %s: %w", targetPath, mount.Mode, err)
			}
		}
		if mount.UID == nil && mount.GID == nil {
			continue
		}
		if info.IsDir() {
			err = filepath.WalkDir(targetPath, func(p string, d os.DirEntry, walkErr error) error {
				if walkErr != nil {
					return walkErr
				}
				entryInfo, err := d.Info()
				if err != nil {
					return err
				}
				return ensureOwnership(p, entryInfo, mount.UID, mount.GID, lchown)
			})
			if err != nil {
				return fmt.Errorf("chown bind mount %s: %w", targetPath, err)
			}
		} else {
			if err := ensureOwnership(targetPath, info, mount.UID, mount.GID, lchown); err != nil {
				return fmt.Errorf("chown bind mount %s: %w", targetPath, err)
			}
		}
	}
	return nil
}

func ensureOwnership(path string, info os.FileInfo, uid, gid *int, lchown func(string, int, int) error) error {
	wantUID := -1
	wantGID := -1
	needChange := false
	stat, hasStat := info.Sys().(*syscall.Stat_t)
	if uid != nil {
		wantUID = *uid
		if !hasStat || int(stat.Uid) != wantUID {
			needChange = true
		}
	}
	if gid != nil {
		wantGID = *gid
		if !hasStat || int(stat.Gid) != wantGID {
			needChange = true
		}
	}
	if !needChange {
		return nil
	}
	return lchown(path, wantUID, wantGID)
}
