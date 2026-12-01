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
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/compose-spec/compose-go/v2/dotenv"
)

type envFilePolicy struct {
	Keys    []string
	Raw     bool
	Initial map[string]string
}

type environmentUpdate struct {
	Host      string
	Revision  string
	File      string
	Key       string
	Value     string
	ExpiresAt int64
}

var envFileName = regexp.MustCompile("^[a-z0-9][a-z0-9_-]{0,63}$")
var envKey = regexp.MustCompile("^[A-Z][A-Z0-9_]{0,127}$")

func writeProductionEnv(args []string, input io.Reader) error {
	flags := flag.NewFlagSet("write-env", flag.ContinueOnError)
	host := flags.String("host", "", "host ID")
	revision := flags.String("revision", "", "authorized request revision")
	config := flags.String("config", "", "host release configuration")
	root := flags.String("root", "/srv/homelab", "homelab root")
	if err := flags.Parse(args); err != nil {
		return err
	}
	var update environmentUpdate
	decoder := json.NewDecoder(io.LimitReader(input, 64*1024))
	if err := decoder.Decode(&update); err != nil {
		return errors.New("invalid encrypted environment request")
	}
	if *host == "" || *revision == "" || *config == "" || update.Host != *host || update.Revision != *revision || time.Now().Unix() >= update.ExpiresAt {
		return errors.New("environment update has expired or targets a different host or revision")
	}
	if !envFileName.MatchString(update.File) || !envKey.MatchString(update.Key) || len(update.Value) > 8192 || strings.ContainsAny(update.Value, "\x00\r\n") {
		return errors.New("environment update needs a valid key and a single-line value")
	}
	policy, err := os.ReadFile(filepath.Join(*config, "env-files.json"))
	if err != nil {
		return fmt.Errorf("read environment policy: %w", err)
	}
	var files map[string]envFilePolicy
	if err := json.Unmarshal(policy, &files); err != nil {
		return fmt.Errorf("decode environment policy: %w", err)
	}
	file := files[update.File]
	if !slices.Contains(file.Keys, update.Key) {
		return errors.New("the release does not declare this environment key")
	}
	return updateEnvFile(filepath.Join(*root, "env", update.File+".env"), update.Key, update.Value, file.Raw)
}

func updateEnvFile(path, key, value string, raw bool) error {
	original, err := readPrivateEnv(path)
	if err != nil {
		return err
	}
	next, err := withEnvValue(original, key, value, raw)
	if err != nil {
		return err
	}
	return replaceEnvFile(path, next)
}

func readPrivateEnv(path string) (string, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm() != 0o600 {
		return "", errors.New("environment file must be a regular file with mode 0600")
	}
	content, err := os.ReadFile(path)
	return string(content), err
}

func withEnvValue(original, key, value string, raw bool) (string, error) {
	binding := key + "=" + value
	if !raw {
		binding = key + "='" + strings.ReplaceAll(value, "'", "\\'") + "'"
		parsed, err := dotenv.Parse(strings.NewReader(binding))
		if err != nil || parsed[key] != value {
			return "", errors.New("the selected Compose environment format cannot represent this value")
		}
	}
	lines := strings.Split(strings.TrimRight(original, "\n"), "\n")
	lines = slices.DeleteFunc(lines, func(line string) bool { return strings.HasPrefix(line, key+"=") })
	lines = append(lines, binding)
	next := strings.TrimLeft(strings.Join(lines, "\n"), "\n") + "\n"
	if !raw {
		before, beforeErr := dotenv.Parse(strings.NewReader(original))
		after, afterErr := dotenv.Parse(strings.NewReader(next))
		if beforeErr != nil || afterErr != nil || after[key] != value {
			return "", errors.New("the production environment file has unsupported syntax")
		}
		for name, current := range before {
			if name != key && after[name] != current {
				return "", errors.New("this update affects another field in the environment file")
			}
		}
	}
	return next, nil
}

func replaceEnvFile(path, next string) error {
	temp, err := os.CreateTemp(filepath.Dir(path), ".env-update-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if _, err := io.WriteString(temp, next); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(temp.Name(), path)
}

func readProductionEnv(args []string) error {
	if len(args) != 2 || !envKey.MatchString(args[1]) {
		return errors.New("read-env requires a file and environment key")
	}
	values, err := dotenv.Read(args[0])
	if err != nil {
		return errors.New("could not read production environment file")
	}
	if values[args[1]] == "" {
		return errors.New("production environment key is empty")
	}
	_, err = fmt.Fprint(os.Stdout, values[args[1]])
	return err
}

// Initialize only absent keys so a later deployment preserves live rotations.
func initializeEnvironment(args []string) error {
	flags := flag.NewFlagSet("init-env", flag.ContinueOnError)
	host := flags.String("host", "", "host ID")
	config := flags.String("config", "", "generated configuration")
	root := flags.String("root", "/srv/homelab", "homelab root")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *host == "" || *config == "" {
		return errors.New("init-env requires --host and --config")
	}
	data, err := os.ReadFile(filepath.Join(*config, "env-files.json"))
	if err != nil {
		return err
	}
	var files map[string]envFilePolicy
	if err := json.Unmarshal(data, &files); err != nil {
		return err
	}
	for file, policy := range files {
		if len(policy.Initial) == 0 {
			continue
		}
		if !envFileName.MatchString(file) || file == *host {
			return errors.New("invalid service environment file")
		}
		path := filepath.Join(*root, "env", file+".env")
		original, err := readPrivateEnv(path)
		if err != nil {
			return err
		}
		next := original
		keys, err := existingEnvKeys(original, policy.Raw)
		if err != nil {
			return err
		}
		for _, key := range sortedKeys(policy.Initial) {
			if !envKey.MatchString(key) || !slices.Contains(policy.Keys, key) {
				return errors.New("undeclared initial environment key")
			}
			if keys[key] {
				continue
			}
			cmd := exec.Command("age", "--decrypt", "-i", filepath.Join(*root, "env", "age.identity"))
			cmd.Stdin = strings.NewReader(policy.Initial[key])
			plain, err := cmd.Output()
			if err != nil {
				return fmt.Errorf("decrypt initial value for %s/%s: %w", file, key, err)
			}
			var initial struct {
				Host, File, Key string
				Value           *string
			}
			if err := json.Unmarshal(plain, &initial); err != nil || initial.Host != *host || initial.File != file || initial.Key != key || initial.Value == nil || len(*initial.Value) > 8192 || strings.ContainsAny(*initial.Value, "\x00\r\n") {
				return fmt.Errorf("invalid initial value for %s/%s", file, key)
			}
			next, err = withEnvValue(next, key, *initial.Value, policy.Raw)
			if err != nil {
				return err
			}
		}
		if next != original {
			if err := replaceEnvFile(path, next); err != nil {
				return err
			}
		}
	}
	return nil
}

func existingEnvKeys(content string, raw bool) (map[string]bool, error) {
	keys := map[string]bool{}
	if raw {
		for _, line := range strings.Split(content, "\n") {
			name, _, found := strings.Cut(line, "=")
			if found {
				keys[strings.TrimSpace(name)] = true
			}
		}
	} else {
		values, err := dotenv.Parse(strings.NewReader(content))
		if err != nil {
			return nil, errors.New("the production environment file has unsupported syntax")
		}
		for key := range values {
			keys[key] = true
		}
	}
	return keys, nil
}
