package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"homelab/console/cli/internal/output"
)

type Client struct {
	BaseURL        string
	Token          string
	Project        string
	UserAgent      string
	HTTPClient     *http.Client
	OnTokenRefresh func(token, expiresAt string)
}

func NewClient(baseURL, token, project, version string) *Client {
	ua := "homelab-cli"
	if version != "" {
		ua += "/" + version
	}
	return &Client{
		BaseURL:   strings.TrimRight(baseURL, "/"),
		Token:     token,
		Project:   project,
		UserAgent: ua,
		HTTPClient: &http.Client{
			Timeout: 30 * time.Second,
		},
	}
}

type ResponseMeta struct {
	StatusCode  int
	RequestID   string
	ContentType string
}

type apiErrorBody struct {
	Error  string         `json:"error"`
	Code   string         `json:"code"`
	Values map[string]any `json:"values"`
}

// DoJSON sends an API request to /api/<path> and decodes a JSON response into out (if non-nil).
func (c *Client) DoJSON(ctx context.Context, method, path string, body any, out any) (ResponseMeta, error) {
	raw, meta, err := c.DoRaw(ctx, method, path, body)
	if err != nil {
		return meta, err
	}
	if out != nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, out); err != nil {
			return meta, &output.CLIError{
				ExitCode: output.ExitRemote,
				Detail: output.ErrorDetail{
					Code:      "invalidResponse",
					Message:   fmt.Sprintf("decode response from %s %s: %v", method, path, err),
					RequestID: meta.RequestID,
				},
				Cause: err,
			}
		}
	}
	return meta, nil
}

// DoRaw sends an API request to /api/<path> and returns raw response bytes + metadata.
func (c *Client) DoRaw(ctx context.Context, method, path string, body any) ([]byte, ResponseMeta, error) {
	if c.BaseURL == "" {
		return nil, ResponseMeta{}, output.UsageError(
			"consoleUrlRequired",
			"Homelab Console URL is not configured.",
			"Run `homelab auth login --console https://<your-console>` or set HOMELAB_CONSOLE_URL.",
			nil,
		)
	}
	url := c.BaseURL + "/api/" + strings.TrimLeft(path, "/")
	var reqBody io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return nil, ResponseMeta{}, fmt.Errorf("encode request body: %w", err)
		}
		reqBody = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, reqBody)
	if err != nil {
		return nil, ResponseMeta{}, fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Accept", "application/json, application/octet-stream")
	if c.UserAgent != "" {
		req.Header.Set("User-Agent", c.UserAgent)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	if c.Project != "" {
		req.Header.Set("X-Homelab-Project", c.Project)
	}

	httpClient := c.HTTPClient
	if httpClient == nil {
		httpClient = http.DefaultClient
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, ResponseMeta{}, &output.CLIError{
			ExitCode: output.ExitRemote,
			Detail: output.ErrorDetail{
				Code:      "networkError",
				Message:   fmt.Sprintf("request to %s failed: %v", url, err),
				Retryable: true,
				Hint:      "Check console URL reachability and network connectivity.",
			},
			Cause: err,
		}
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 16*1024*1024))
	if err != nil {
		return nil, ResponseMeta{}, fmt.Errorf("read response body: %w", err)
	}
	if refreshed := strings.TrimSpace(resp.Header.Get("X-Homelab-Refreshed-Token")); refreshed != "" {
		c.Token = refreshed
		if c.OnTokenRefresh != nil {
			c.OnTokenRefresh(refreshed, strings.TrimSpace(resp.Header.Get("X-Homelab-Token-Expires-At")))
		}
	}
	meta := ResponseMeta{
		StatusCode:  resp.StatusCode,
		RequestID:   resp.Header.Get("X-Request-Id"),
		ContentType: resp.Header.Get("Content-Type"),
	}
	if resp.StatusCode >= 400 {
		return nil, meta, classifyHTTPError(resp.StatusCode, meta.RequestID, raw)
	}
	return raw, meta, nil
}

func classifyHTTPError(status int, requestID string, raw []byte) *output.CLIError {
	var parsed apiErrorBody
	_ = json.Unmarshal(raw, &parsed)
	code := parsed.Code
	if code == "" {
		code = fmt.Sprintf("http_%d", status)
	}
	msg := strings.TrimSpace(parsed.Error)
	if msg == "" {
		msg = fmt.Sprintf("Console returned HTTP %d", status)
	}

	exitCode := output.ExitRemote
	retryable := status >= 500 || status == 429
	hint := ""
	var next []output.NextAction

	switch status {
	case 400, 413, 422:
		exitCode = output.ExitUsage
		if code == "projectRequired" {
			hint = "Pass --project owner/repo, set HOMELAB_PROJECT, or run `homelab project use owner/repo`."
			next = []output.NextAction{{Command: "homelab project use <owner/repo>", Description: "Select default private homelab project"}}
		}
	case 401:
		exitCode = output.ExitAuth
		retryable = false
		hint = "Your CLI session is missing or expired. Re-authenticate with `homelab auth login`."
		next = []output.NextAction{{Command: "homelab auth login", Description: "Authenticate CLI with Homelab Console"}}
	case 403:
		exitCode = output.ExitPermission
		retryable = false
		if perms, ok := parsed.Values["permissions"].(string); ok && perms != "" {
			hint = fmt.Sprintf("Grant GitHub App repository permissions: %s", perms)
		}
	case 404:
		exitCode = output.ExitRemote
		retryable = false
	case 409:
		exitCode = output.ExitConflict
		switch code {
		case "staleSubmission", "staleDeployment", "staleServer", "staleEnrollment", "staleAdoption":
			retryable = true
			hint = "main moved since your last read. Fetch fresh config revision and retry."
			next = []output.NextAction{{Command: "homelab config get", Description: "Read latest main revision"}}
		case "staleChange":
			retryable = true
			hint = "Pull request head changed. Re-read the change to get its latest head SHA."
		case "pendingHostChange":
			retryable = false
			if num, ok := parsed.Values["number"].(string); ok && num != "" {
				hint = fmt.Sprintf("Review or close existing change #%s before opening another change for this host.", num)
				next = []output.NextAction{{Command: "homelab change get " + num, Description: "Inspect existing open change"}}
			}
		case "batchUpdateRequired", "environmentReadRequiresStarter", "imageLookupWorkflowUnavailable":
			retryable = false
			hint = "Your private repository Starter workflows need an update."
			next = []output.NextAction{{Command: "homelab starter sync", Description: "Open a Starter migration PR"}}
		}
	}

	return &output.CLIError{
		ExitCode: exitCode,
		Detail: output.ErrorDetail{
			Code:        code,
			Message:     msg,
			Retryable:   retryable,
			Hint:        hint,
			RequestID:   requestID,
			Details:     parsed.Values,
			NextActions: next,
		},
	}
}
