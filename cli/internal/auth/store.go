package auth

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

type Credential struct {
	ConsoleURL string `json:"consoleUrl"`
	Token      string `json:"token"`
	Login      string `json:"login"`
	ExpiresAt  string `json:"expiresAt,omitempty"`
}

func (c Credential) IsExpired(now time.Time) bool {
	if c.ExpiresAt == "" {
		return false
	}
	t, err := time.Parse(time.RFC3339, c.ExpiresAt)
	if err != nil {
		return false
	}
	return !now.Before(t)
}

type Store struct {
	Dir string
}

type credentialsFile struct {
	Profiles map[string]Credential `json:"profiles"`
}

func NewStore(dir string) *Store {
	return &Store{Dir: dir}
}

func (s *Store) path() string {
	return filepath.Join(s.Dir, "credentials.json")
}

func (s *Store) load() (*credentialsFile, error) {
	data, err := os.ReadFile(s.path())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return &credentialsFile{Profiles: map[string]Credential{}}, nil
		}
		return nil, fmt.Errorf("read credentials: %w", err)
	}
	var file credentialsFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("parse credentials: %w", err)
	}
	if file.Profiles == nil {
		file.Profiles = map[string]Credential{}
	}
	return &file, nil
}

func (s *Store) save(file *credentialsFile) error {
	if err := os.MkdirAll(s.Dir, 0o700); err != nil {
		return fmt.Errorf("create credentials directory: %w", err)
	}
	data, err := json.MarshalIndent(file, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	tmp, err := os.CreateTemp(s.Dir, ".cred-*")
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
	if err := tmp.Chmod(0o600); err != nil {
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
	if err := os.Rename(tmpPath, s.path()); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func (s *Store) Get(profile string) (Credential, bool, error) {
	file, err := s.load()
	if err != nil {
		return Credential{}, false, err
	}
	cred, ok := file.Profiles[profile]
	return cred, ok, nil
}

func (s *Store) Put(profile string, cred Credential) error {
	file, err := s.load()
	if err != nil {
		return err
	}
	file.Profiles[profile] = cred
	return s.save(file)
}

func (s *Store) Delete(profile string) error {
	file, err := s.load()
	if err != nil {
		return err
	}
	delete(file.Profiles, profile)
	return s.save(file)
}
