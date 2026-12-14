package auth

import (
	"context"
	"crypto/subtle"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"runtime"
	"strconv"
	"time"
)

// AuthorizeURL builds the browser URL on the Homelab Console for CLI authorization.
func AuthorizeURL(consoleURL string, pkce PKCE, loopbackPort int) (string, error) {
	parsed, err := url.Parse(consoleURL)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Host == "" {
		return "", fmt.Errorf("invalid console URL %q", consoleURL)
	}
	q := url.Values{}
	q.Set("cli_auth", "1")
	q.Set("code_challenge", pkce.Challenge)
	q.Set("state", pkce.State)
	if loopbackPort > 0 {
		q.Set("port", strconv.Itoa(loopbackPort))
	}
	parsed.Path = "/"
	parsed.RawQuery = q.Encode()
	parsed.Fragment = ""
	return parsed.String(), nil
}

// LoopbackServer listens on 127.0.0.1:<random-port> for the CLI OAuth callback.
type LoopbackServer struct {
	Port     int
	listener net.Listener
	server   *http.Server
	codeCh   chan string
	errCh    chan error
}

func StartLoopback(expectedState string) (*LoopbackServer, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("bind local callback server: %w", err)
	}
	tcpAddr, ok := ln.Addr().(*net.TCPAddr)
	if !ok {
		_ = ln.Close()
		return nil, fmt.Errorf("unexpected listener address %T", ln.Addr())
	}
	ls := &LoopbackServer{
		Port:     tcpAddr.Port,
		listener: ln,
		codeCh:   make(chan string, 1),
		errCh:    make(chan error, 1),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/callback", func(w http.ResponseWriter, r *http.Request) {
		state := r.URL.Query().Get("state")
		code := r.URL.Query().Get("code")
		if code == "" || subtle.ConstantTimeCompare([]byte(state), []byte(expectedState)) != 1 {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte("<!doctype html><title>Homelab CLI</title><p>Invalid authorization callback. Return to your terminal and try again.</p>"))
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<!doctype html><title>Homelab CLI</title><p>Authorization received. You may close this tab and return to your terminal.</p>"))
		select {
		case ls.codeCh <- code:
		default:
		}
	})
	ls.server = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		if err := ls.server.Serve(ln); err != nil && err != http.ErrServerClosed {
			select {
			case ls.errCh <- err:
			default:
			}
		}
	}()
	return ls, nil
}

func (ls *LoopbackServer) Wait(ctx context.Context) (string, error) {
	defer ls.Close()
	select {
	case code := <-ls.codeCh:
		return code, nil
	case err := <-ls.errCh:
		return "", err
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func (ls *LoopbackServer) Close() {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = ls.server.Shutdown(ctx)
}

// OpenBrowser launches the OS default browser in a best-effort manner.
func OpenBrowser(targetURL string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", targetURL)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", targetURL)
	default:
		cmd = exec.Command("xdg-open", targetURL)
	}
	return cmd.Start()
}
