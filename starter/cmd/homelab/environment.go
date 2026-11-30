package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/compose-spec/compose-go/v2/dotenv"
)

type envFilePolicy struct {
	Keys []string
	Raw  bool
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
	info, err := os.Lstat(path)
	if err == nil {
		if !info.Mode().IsRegular() || info.Mode().Perm() != 0o600 {
			return errors.New("environment file must be a regular file with mode 0600")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	original, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	binding := key + "=" + value
	if !raw {
		binding = key + "='" + strings.ReplaceAll(value, "'", "\\'") + "'"
		parsed, err := dotenv.Parse(strings.NewReader(binding))
		if err != nil || parsed[key] != value {
			return errors.New("the selected Compose environment format cannot represent this value")
		}
	}
	lines := strings.Split(strings.TrimRight(string(original), "\n"), "\n")
	lines = slices.DeleteFunc(lines, func(line string) bool { return strings.HasPrefix(line, key+"=") })
	lines = append(lines, binding)
	next := strings.TrimLeft(strings.Join(lines, "\n"), "\n") + "\n"
	if !raw {
		before, beforeErr := dotenv.Parse(strings.NewReader(string(original)))
		after, afterErr := dotenv.Parse(strings.NewReader(next))
		if beforeErr != nil || afterErr != nil || after[key] != value {
			return errors.New("the production environment file has unsupported syntax")
		}
		for name, current := range before {
			if name != key && after[name] != current {
				return errors.New("this update affects another field in the environment file")
			}
		}
	}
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
