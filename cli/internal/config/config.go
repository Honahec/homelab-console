package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const DefaultProfile = "default"

// Profile stores the console target and default project for a named profile.
type Profile struct {
	ConsoleURL string `json:"consoleUrl,omitempty"`
	Project    string `json:"project,omitempty"`
	Login      string `json:"login,omitempty"`
}

// File is the persisted ~/.config/homelab/config.json layout.
type File struct {
	ActiveProfile string             `json:"activeProfile,omitempty"`
	Profiles      map[string]Profile `json:"profiles,omitempty"`
}

// Runtime holds effective configuration resolved from flags, env vars, and config files.
type Runtime struct {
	Profile    string
	ConsoleURL string
	Project    string
	Token      string
	Login      string
	ConfigDir  string
}

// Dir returns the user configuration directory for homelab CLI.
func Dir() (string, error) {
	if custom := strings.TrimSpace(os.Getenv("HOMELAB_CONFIG_DIR")); custom != "" {
		return custom, nil
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("locate user config directory: %w", err)
	}
	return filepath.Join(base, "homelab"), nil
}

// Load reads config.json from dir, returning an empty config if it does not exist yet.
func Load(dir string) (*File, error) {
	path := filepath.Join(dir, "config.json")
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return &File{
				ActiveProfile: DefaultProfile,
				Profiles:      map[string]Profile{},
			}, nil
		}
		return nil, fmt.Errorf("read config %s: %w", path, err)
	}
	var cfg File
	if err := json.Unmarshal(data, &cfg); err != nil {
		return nil, fmt.Errorf("parse config %s: %w", path, err)
	}
	if cfg.ActiveProfile == "" {
		cfg.ActiveProfile = DefaultProfile
	}
	if cfg.Profiles == nil {
		cfg.Profiles = map[string]Profile{}
	}
	return &cfg, nil
}

// Save atomically writes config.json with mode 0600.
func Save(dir string, cfg *File) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create config directory: %w", err)
	}
	if cfg.ActiveProfile == "" {
		cfg.ActiveProfile = DefaultProfile
	}
	if cfg.Profiles == nil {
		cfg.Profiles = map[string]Profile{}
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return writeFileAtomic(filepath.Join(dir, "config.json"), data, 0o600)
}

// NormalizeConsoleURL trims whitespace and trailing slashes from a console URL.
func NormalizeConsoleURL(raw string) string {
	return strings.TrimRight(strings.TrimSpace(raw), "/")
}

// Resolve merges explicit flag overrides, environment variables, and persisted profile settings.
func Resolve(dir, flagProfile, flagConsole, flagProject, flagToken string) (*Runtime, *File, error) {
	cfg, err := Load(dir)
	if err != nil {
		return nil, nil, err
	}
	profileName := firstNonEmpty(flagProfile, os.Getenv("HOMELAB_PROFILE"), cfg.ActiveProfile, DefaultProfile)
	profile := cfg.Profiles[profileName]
	rt := &Runtime{
		Profile:    profileName,
		ConsoleURL: NormalizeConsoleURL(firstNonEmpty(flagConsole, os.Getenv("HOMELAB_CONSOLE_URL"), profile.ConsoleURL)),
		Project:    strings.TrimSpace(firstNonEmpty(flagProject, os.Getenv("HOMELAB_PROJECT"), profile.Project)),
		Token:      strings.TrimSpace(firstNonEmpty(flagToken, os.Getenv("HOMELAB_TOKEN"))),
		Login:      profile.Login,
		ConfigDir:  dir,
	}
	return rt, cfg, nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func writeFileAtomic(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
