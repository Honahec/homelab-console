package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"regexp"
	"sort"
	"strings"
	"time"
)

type imageEntry struct {
	source string
	target string
}

type registryCredential struct {
	Registry string `json:"registry"`
	Username string `json:"username"`
	Password string `json:"password"`
}

var (
	imageReferencePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@-]*$`)
	registryHostPattern   = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?$`)
)

const credentialsStdinLimit = 64 * 1024

func readImageManifest(path string) ([]imageEntry, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var entries []imageEntry
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		parts := strings.SplitN(line, "|", 2)
		if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
			return nil, fmt.Errorf("invalid image manifest line: %q", line)
		}
		source, target := parts[0], parts[1]
		if !imageReferencePattern.MatchString(source) {
			return nil, fmt.Errorf("invalid source image reference: %s", source)
		}
		if err := validateTarget(target); err != nil {
			return nil, err
		}
		entries = append(entries, imageEntry{source: source, target: target})
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return entries, nil
}

func normalizeRegistry(value string) string {
	host := strings.ToLower(strings.TrimSpace(value))
	host = strings.TrimPrefix(host, "https://")
	host = strings.TrimPrefix(host, "http://")
	host = strings.TrimSuffix(host, "/")
	switch host {
	case "docker.io", "index.docker.io", "index.docker.io/v1", "registry-1.docker.io":
		return "docker.io"
	default:
		return host
	}
}

func normalizeProxy(value string) (string, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "", nil
	}
	host := normalizeRegistry(trimmed)
	if !registryHostPattern.MatchString(host) {
		return "", fmt.Errorf("invalid image proxy host: %q", value)
	}
	return host, nil
}

func isLocalOnlyImage(reference string) bool {
	first, _, hasSlash := strings.Cut(reference, "/")
	if !hasSlash {
		return false
	}
	lower := strings.ToLower(first)
	return lower == "homelab" || lower == "localhost" || strings.HasPrefix(lower, "localhost:")
}

func proxyImageSource(source, proxy string) string {
	if proxy == "" || isLocalOnlyImage(source) {
		return source
	}
	if first, _, hasSlash := strings.Cut(source, "/"); hasSlash && normalizeRegistry(first) == proxy {
		return source
	}
	return proxy + "/" + source
}

func imageRegistry(reference string) string {
	name := reference
	if idx := strings.Index(name, "@"); idx >= 0 {
		name = name[:idx]
	}
	first, _, hasSlash := strings.Cut(name, "/")
	if !hasSlash || (!strings.ContainsAny(first, ".:") && first != "localhost") {
		return "docker.io"
	}
	return normalizeRegistry(first)
}

func validateCredential(cred registryCredential) (registryCredential, error) {
	cred.Registry = normalizeRegistry(cred.Registry)
	cred.Username = strings.TrimSpace(cred.Username)
	if !registryHostPattern.MatchString(cred.Registry) {
		return registryCredential{}, fmt.Errorf("invalid registry host: %q", cred.Registry)
	}
	if cred.Username == "" || cred.Password == "" {
		return registryCredential{}, fmt.Errorf("incomplete credentials for registry %s", cred.Registry)
	}
	if strings.ContainsAny(cred.Username, "\x00\r\n") || strings.ContainsAny(cred.Password, "\x00\r\n") {
		return registryCredential{}, fmt.Errorf("invalid credential characters for registry %s", cred.Registry)
	}
	return cred, nil
}

func registryCredentialsFromEnv(includeGHCR bool) ([]registryCredential, error) {
	byRegistry := map[string]registryCredential{}
	add := func(raw registryCredential) error {
		cred, err := validateCredential(raw)
		if err != nil {
			return err
		}
		byRegistry[cred.Registry] = cred
		return nil
	}
	if includeGHCR {
		user := strings.TrimSpace(os.Getenv("GHCR_USERNAME"))
		token := os.Getenv("GHCR_TOKEN")
		if user != "" && token != "" {
			if err := add(registryCredential{Registry: "ghcr.io", Username: user, Password: token}); err != nil {
				return nil, err
			}
		}
	}
	if user, token := strings.TrimSpace(os.Getenv("DOCKERHUB_USERNAME")), os.Getenv("DOCKERHUB_TOKEN"); user != "" && token != "" {
		if err := add(registryCredential{Registry: "docker.io", Username: user, Password: token}); err != nil {
			return nil, err
		}
	}
	if extra := strings.TrimSpace(os.Getenv("REGISTRY_CREDENTIALS")); extra != "" {
		var parsed []registryCredential
		if err := json.Unmarshal([]byte(extra), &parsed); err != nil {
			return nil, errors.New("REGISTRY_CREDENTIALS must be a JSON array of registry credentials")
		}
		for _, item := range parsed {
			if err := add(item); err != nil {
				return nil, err
			}
		}
	}
	result := make([]registryCredential, 0, len(byRegistry))
	for _, key := range sortedKeys(byRegistry) {
		result = append(result, byRegistry[key])
	}
	return result, nil
}

func readCredentialsStdin(input io.Reader) ([]registryCredential, error) {
	data, err := io.ReadAll(io.LimitReader(input, credentialsStdinLimit))
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, nil
	}
	var parsed []registryCredential
	if err := json.Unmarshal(data, &parsed); err != nil {
		return nil, errors.New("invalid registry credentials payload")
	}
	byRegistry := map[string]registryCredential{}
	for _, item := range parsed {
		cred, err := validateCredential(item)
		if err != nil {
			return nil, err
		}
		byRegistry[cred.Registry] = cred
	}
	result := make([]registryCredential, 0, len(byRegistry))
	for _, key := range sortedKeys(byRegistry) {
		result = append(result, byRegistry[key])
	}
	return result, nil
}

func filterCredentials(credentials []registryCredential, entries []imageEntry, proxy string) []registryCredential {
	needed := map[string]bool{}
	for _, entry := range entries {
		needed[imageRegistry(proxyImageSource(entry.source, proxy))] = true
	}
	var filtered []registryCredential
	for _, cred := range credentials {
		if needed[cred.Registry] {
			filtered = append(filtered, cred)
		}
	}
	return filtered
}

func loginEphemeral(credentials []registryCredential) (string, map[string]bool, error) {
	if len(credentials) == 0 {
		return "", nil, nil
	}
	configDir, err := os.MkdirTemp("", "homelab-docker-*")
	if err != nil {
		return "", nil, err
	}
	loggedIn := map[string]bool{}
	for _, cred := range credentials {
		args := []string{"--config", configDir, "login", "--username=" + cred.Username, "--password-stdin"}
		if cred.Registry != "docker.io" {
			args = append(args, cred.Registry)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		cmd := exec.CommandContext(ctx, "docker", args...)
		cmd.Stdin = strings.NewReader(cred.Password)
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		err := cmd.Run()
		cancel()
		if err != nil {
			_ = os.RemoveAll(configDir)
			return "", nil, fmt.Errorf("docker login %s: %w", cred.Registry, err)
		}
		loggedIn[cred.Registry] = true
	}
	return configDir, loggedIn, nil
}

func dockerPull(configDir string, loggedIn map[string]bool, source string) error {
	args := []string{}
	if configDir != "" && loggedIn[imageRegistry(source)] {
		args = append(args, "--config", configDir)
	}
	args = append(args, "pull", source)
	return run(".", "docker", args...)
}

func transferImages(args []string) error {
	flags := flag.NewFlagSet("transfer-images", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	manifest := flags.String("manifest", "", "image manifest")
	destination := flags.String("destination", "", "SSH destination")
	port := flags.String("port", "", "SSH port")
	sudo := flags.String("sudo", "", "remote sudo command")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *manifest == "" || *destination == "" || *port == "" {
		return errors.New("transfer-images requires --manifest, --destination and --port")
	}
	entries, err := readImageManifest(*manifest)
	if err != nil {
		return err
	}
	missing, err := missingRemoteImages(entries, *destination, *port, *sudo)
	if err != nil {
		return err
	}
	if len(missing) == 0 {
		return nil
	}
	creds, err := registryCredentialsFromEnv(false)
	if err != nil {
		return err
	}
	configDir, loggedIn, err := loginEphemeral(filterCredentials(creds, missing, ""))
	if err != nil {
		return err
	}
	if configDir != "" {
		defer os.RemoveAll(configDir)
	}
	pulled := map[string]bool{}
	targets := make([]string, 0, len(missing))
	for _, entry := range missing {
		if !pulled[entry.source] {
			if err := dockerPull(configDir, loggedIn, entry.source); err != nil {
				return err
			}
			pulled[entry.source] = true
		}
		if entry.source != entry.target {
			if err := run(".", "docker", "tag", entry.source, entry.target); err != nil {
				return err
			}
		}
		targets = append(targets, entry.target)
	}
	return saveAndLoad(targets, *destination, *port, *sudo)
}

func pullImages(args []string, stdin io.Reader) error {
	flags := flag.NewFlagSet("pull-images", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	manifest := flags.String("manifest", "", "image manifest")
	proxyFlag := flags.String("proxy", "", "registry proxy host")
	destination := flags.String("destination", "", "SSH destination for remote pull orchestration")
	port := flags.String("port", "", "SSH port")
	sudo := flags.String("sudo", "", "remote sudo command")
	remoteBinary := flags.String("remote-binary", "", "remote homelab binary path")
	remoteManifest := flags.String("remote-manifest", "", "remote image manifest path")
	credentialsStdin := flags.Bool("credentials-stdin", false, "read registry credentials JSON from stdin")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *manifest == "" {
		return errors.New("pull-images requires --manifest")
	}
	proxy, err := normalizeProxy(*proxyFlag)
	if err != nil {
		return err
	}
	if *destination != "" {
		if *port == "" || *remoteBinary == "" || *remoteManifest == "" {
			return errors.New("pull-images with --destination requires --port, --remote-binary and --remote-manifest")
		}
		if *credentialsStdin {
			return errors.New("--credentials-stdin cannot be combined with --destination")
		}
		return pullImagesRemote(*manifest, proxy, *destination, *port, *sudo, *remoteBinary, *remoteManifest)
	}
	var creds []registryCredential
	if *credentialsStdin {
		creds, err = readCredentialsStdin(stdin)
		if err != nil {
			return err
		}
	}
	return pullImagesLocal(*manifest, proxy, creds)
}

func pullImagesRemote(manifest, proxy, destination, port, sudo, remoteBinary, remoteManifest string) error {
	entries, err := readImageManifest(manifest)
	if err != nil {
		return err
	}
	missing, err := missingRemoteImages(entries, destination, port, sudo)
	if err != nil {
		return err
	}
	if len(missing) == 0 {
		return nil
	}
	creds, err := registryCredentialsFromEnv(true)
	if err != nil {
		return err
	}
	filtered := filterCredentials(creds, missing, proxy)
	if filtered == nil {
		filtered = []registryCredential{}
	}
	payload, err := json.Marshal(filtered)
	if err != nil {
		return err
	}
	parts := []string{
		sudo,
		shellQuote(remoteBinary),
		"pull-images",
		"--manifest",
		shellQuote(remoteManifest),
		"--credentials-stdin",
	}
	if proxy != "" {
		parts = append(parts, "--proxy", shellQuote(proxy))
	}
	command := strings.TrimSpace(strings.Join(parts, " "))
	remote := exec.Command("ssh", "-p", port, destination, command)
	remote.Stdin = bytes.NewReader(payload)
	remote.Stdout = os.Stdout
	remote.Stderr = os.Stderr
	return remote.Run()
}

func pullImagesLocal(manifest, proxy string, creds []registryCredential) error {
	entries, err := readImageManifest(manifest)
	if err != nil {
		return err
	}
	allTargets := map[string]bool{}
	var missing []imageEntry
	for _, entry := range entries {
		allTargets[entry.target] = true
		if localImageExists(entry.target) {
			continue
		}
		missing = append(missing, entry)
	}
	if len(missing) == 0 {
		return nil
	}
	configDir, loggedIn, err := loginEphemeral(filterCredentials(creds, missing, proxy))
	if err != nil {
		return err
	}
	if configDir != "" {
		defer os.RemoveAll(configDir)
	}
	pulled := map[string]bool{}
	for _, entry := range missing {
		pullRef := proxyImageSource(entry.source, proxy)
		if !pulled[pullRef] {
			if err := dockerPull(configDir, loggedIn, pullRef); err != nil {
				return err
			}
			pulled[pullRef] = true
		}
		if pullRef != entry.target {
			if err := run(".", "docker", "tag", pullRef, entry.target); err != nil {
				return err
			}
		}
	}
	// Remove temporary source references so only target tags remain, matching SSH load
	// and keeping cleanup-images.sh free of multi-repository tag conflicts.
	sources := make([]string, 0, len(pulled))
	for source := range pulled {
		if !allTargets[source] {
			sources = append(sources, source)
		}
	}
	sort.Strings(sources)
	for _, source := range sources {
		_ = exec.Command("docker", "image", "rm", source).Run()
	}
	return nil
}

func validateTarget(target string) error {
	if !imageReferencePattern.MatchString(target) {
		return fmt.Errorf("invalid target image reference: %s", target)
	}
	if strings.Contains(target, "@") {
		return fmt.Errorf("target image must use an explicit tag for docker save/load: %s", target)
	}
	name := target[strings.LastIndex(target, "/")+1:]
	if !strings.Contains(name, ":") {
		return fmt.Errorf("target image must use an explicit tag for docker save/load: %s", target)
	}
	return nil
}

func localImageExists(target string) bool {
	return exec.Command("docker", "image", "inspect", target).Run() == nil
}

func missingRemoteImages(entries []imageEntry, destination, port, sudo string) ([]imageEntry, error) {
	if len(entries) == 0 {
		return nil, nil
	}
	var input strings.Builder
	seen := map[string]bool{}
	for _, entry := range entries {
		if seen[entry.target] {
			continue
		}
		seen[entry.target] = true
		input.WriteString(entry.target)
		input.WriteByte('\n')
	}
	script := `while IFS= read -r img; do [ -n "$img" ] || continue; docker image inspect "$img" >/dev/null 2>&1 || printf '%s\n' "$img"; done`
	command := strings.TrimSpace(sudo + " sh -c " + shellQuote(script))
	cmd := exec.Command("ssh", "-p", port, destination, command)
	cmd.Stdin = strings.NewReader(input.String())
	cmd.Stderr = os.Stderr
	output, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	missingSet := map[string]bool{}
	for _, line := range strings.Split(string(output), "\n") {
		if target := strings.TrimSpace(line); target != "" {
			missingSet[target] = true
		}
	}
	var missing []imageEntry
	for _, entry := range entries {
		if missingSet[entry.target] {
			missing = append(missing, entry)
		}
	}
	return missing, nil
}

func saveAndLoad(targets []string, destination, port, sudo string) error {
	save := exec.Command("docker", append([]string{"save"}, targets...)...)
	stdout, err := save.StdoutPipe()
	if err != nil {
		return err
	}
	if err := save.Start(); err != nil {
		return err
	}
	gzipCmd := exec.Command("gzip", "-1")
	gzipCmd.Stdin = stdout
	gzipOutput, err := gzipCmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := gzipCmd.Start(); err != nil {
		return err
	}
	args := []string{"-p", port, destination}
	command := strings.TrimSpace(sudo + " sh -c " + shellQuote("gunzip | docker load"))
	args = append(args, command)
	remote := exec.Command("ssh", args...)
	remote.Stdin = gzipOutput
	remote.Stdout = os.Stdout
	remote.Stderr = os.Stderr
	if err := remote.Run(); err != nil {
		return err
	}
	if err := gzipCmd.Wait(); err != nil {
		return err
	}
	return save.Wait()
}
