package main

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var environmentHost = regexp.MustCompile(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`)
var environmentRevision = regexp.MustCompile(`^[0-9a-f]{40}$`)
var environmentToken = regexp.MustCompile(`^[A-Za-z0-9_-]{32,128}$`)
var tunnelTokenPattern = regexp.MustCompile(`^[A-Za-z0-9+/_=-]+$`)

type tunnelTokenRequest struct {
	Host        string `json:"host"`
	Revision    string `json:"revision"`
	ReaderToken string `json:"readerToken"`
	TunnelToken string `json:"tunnelToken"`
	ExpiresAt   int64  `json:"expiresAt"`
}

func writeTunnelTokens(args []string, input io.Reader) error {
	flags := flag.NewFlagSet("write-tunnel-tokens", flag.ContinueOnError)
	host := flags.String("host", "", "host ID")
	revision := flags.String("revision", "", "authorized request revision")
	root := flags.String("root", "/srv/homelab", "homelab root")
	if err := flags.Parse(args); err != nil {
		return err
	}
	var req tunnelTokenRequest
	if err := json.NewDecoder(io.LimitReader(input, 16*1024)).Decode(&req); err != nil {
		return errors.New("invalid encrypted tunnel setup request")
	}
	if !environmentHost.MatchString(*host) || len(*host) > 32 || !environmentRevision.MatchString(*revision) ||
		req.Host != *host || req.Revision != *revision || time.Now().Unix() >= req.ExpiresAt {
		return errors.New("tunnel setup request has expired or targets a different host or revision")
	}
	if !environmentToken.MatchString(req.ReaderToken) {
		return errors.New("the environment reader token must contain 32 to 128 URL-safe characters")
	}
	if len(req.TunnelToken) < 32 || len(req.TunnelToken) > 4096 || !tunnelTokenPattern.MatchString(req.TunnelToken) {
		return errors.New("invalid Cloudflare Tunnel token")
	}
	envDir := filepath.Join(*root, "env")
	if err := os.MkdirAll(envDir, 0o700); err != nil {
		return err
	}
	if err := replaceEnvFile(filepath.Join(envDir, ".reader-token"), req.ReaderToken+"\n"); err != nil {
		return err
	}
	return replaceEnvFile(filepath.Join(envDir, ".tunnel-token"), req.TunnelToken+"\n")
}

func serveEnvironment(args []string) error {
	flags := flag.NewFlagSet("serve-env", flag.ContinueOnError)
	host := flags.String("host", "", "host ID")
	root := flags.String("root", "/srv/homelab", "homelab root")
	tokenFile := flags.String("token-file", "", "file containing the Worker bearer token")
	port := flags.Int("port", 9786, "loopback HTTP port")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if !environmentHost.MatchString(*host) || len(*host) > 32 || *tokenFile == "" || *port < 1 || *port > 65535 {
		return errors.New("serve-env requires a host ID, token file and valid port")
	}
	data, err := readPrivateEnv(*tokenFile)
	if err != nil {
		return err
	}
	token := strings.TrimSpace(data)
	if !environmentToken.MatchString(token) {
		return errors.New("the environment reader token must contain 32 to 128 URL-safe characters")
	}
	base, err := filepath.Abs(*root)
	if err != nil {
		return err
	}
	base, err = filepath.EvalSymlinks(base)
	if err != nil {
		return err
	}
	server := &http.Server{
		Addr:              net.JoinHostPort("127.0.0.1", strconv.Itoa(*port)),
		Handler:           environmentHandler(base, *host, token),
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       5 * time.Second,
		WriteTimeout:      5 * time.Second,
		IdleTimeout:       30 * time.Second,
	}
	return server.ListenAndServe()
}

func environmentHandler(root, host, token string) http.Handler {
	mux := http.NewServeMux()
	authorization := []byte("Bearer " + token)
	mux.HandleFunc("POST /environment", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), authorization) != 1 {
			http.Error(w, "Invalid environment reader token", http.StatusUnauthorized)
			return
		}
		revision := r.Header.Get("X-Homelab-Revision")
		if r.Header.Get("X-Homelab-Host") != host || !environmentRevision.MatchString(revision) {
			http.Error(w, "Invalid environment read target", http.StatusBadRequest)
			return
		}
		config, err := filepath.EvalSymlinks(filepath.Join(root, "candidate"))
		if err != nil || config != filepath.Join(root, "releases", revision, host) {
			http.Error(w, "The requested revision has not been uploaded to this host", http.StatusConflict)
			return
		}
		if r.ContentLength > environmentRequestLimit {
			http.Error(w, "Environment read request is too large", http.StatusRequestEntityTooLarge)
			return
		}
		var encrypted bytes.Buffer
		if err := exportEnvironment(r.Context(), config, root, r.Body, &encrypted); err != nil || encrypted.Len() > 2*1024*1024 {
			http.Error(w, "Could not export the environment", http.StatusUnprocessableEntity)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		_, _ = encrypted.WriteTo(w)
	})
	return mux
}
