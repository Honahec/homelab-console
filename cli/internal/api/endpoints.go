package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

// Auth & Session

func (c *Client) GetSession(ctx context.Context) (*Session, ResponseMeta, error) {
	var out Session
	meta, err := c.DoJSON(ctx, "GET", "session", nil, &out)
	return &out, meta, err
}

func (c *Client) ExchangeCLIToken(ctx context.Context, code, codeVerifier, state string) (*CLITokenResponse, ResponseMeta, error) {
	var out CLITokenResponse
	meta, err := c.DoJSON(ctx, "POST", "auth/cli/token", map[string]string{
		"code":         code,
		"codeVerifier": codeVerifier,
		"state":        state,
	}, &out)
	return &out, meta, err
}

func (c *Client) RefreshCLIToken(ctx context.Context) (*CLITokenResponse, ResponseMeta, error) {
	var out CLITokenResponse
	meta, err := c.DoJSON(ctx, "POST", "auth/cli/refresh", map[string]any{}, &out)
	return &out, meta, err
}

// Projects

func (c *Client) ResolveProject(ctx context.Context, fullName string) (*ProjectInfo, ResponseMeta, error) {
	var out ProjectInfo
	q := url.Values{"name": {fullName}}.Encode()
	meta, err := c.DoJSON(ctx, "GET", "projects/resolve?"+q, nil, &out)
	return &out, meta, err
}

func (c *Client) CreateProject(ctx context.Context, name string) (string, ResponseMeta, error) {
	var out struct {
		ID string `json:"id"`
	}
	meta, err := c.DoJSON(ctx, "POST", "projects/create", map[string]string{"name": name}, &out)
	return out.ID, meta, err
}

func (c *Client) InitializeProject(ctx context.Context, fullName, id string) (*ProjectInfo, ResponseMeta, error) {
	body := map[string]string{"name": fullName}
	if id != "" {
		body["id"] = id
	}
	var out ProjectInfo
	meta, err := c.DoJSON(ctx, "POST", "projects/initialize", body, &out)
	return &out, meta, err
}

// Config

func (c *Client) GetConfig(ctx context.Context) (*ConfigSnapshot, ResponseMeta, error) {
	return c.GetConfigAt(ctx, "")
}

func (c *Client) GetConfigAt(ctx context.Context, revision string) (*ConfigSnapshot, ResponseMeta, error) {
	var out ConfigSnapshot
	path := "config"
	if strings.TrimSpace(revision) != "" {
		path += "?" + url.Values{"revision": {strings.TrimSpace(revision)}}.Encode()
	}
	meta, err := c.DoJSON(ctx, "GET", path, nil, &out)
	return &out, meta, err
}

// Changes (Pull Requests)

func (c *Client) ListChanges(ctx context.Context) ([]Change, ResponseMeta, error) {
	var out struct {
		Changes []Change `json:"changes"`
	}
	meta, err := c.DoJSON(ctx, "GET", "changes", nil, &out)
	return out.Changes, meta, err
}

func (c *Client) GetChange(ctx context.Context, number int) (*ChangeDetail, ResponseMeta, error) {
	var out ChangeDetail
	meta, err := c.DoJSON(ctx, "GET", fmt.Sprintf("changes/%d", number), nil, &out)
	return &out, meta, err
}

func (c *Client) CreateChange(ctx context.Context, revision, host, title, source string) (int, ResponseMeta, error) {
	var out struct {
		Number int `json:"number"`
	}
	meta, err := c.DoJSON(ctx, "POST", "changes", map[string]string{
		"revision": revision,
		"host":     host,
		"title":    title,
		"source":   source,
	}, &out)
	return out.Number, meta, err
}

func (c *Client) ApproveChange(ctx context.Context, number int, head string) (ResponseMeta, error) {
	return c.DoJSON(ctx, "POST", fmt.Sprintf("changes/%d/approve", number), map[string]string{"head": head}, nil)
}

func (c *Client) CancelChange(ctx context.Context, number int, head string) (ResponseMeta, error) {
	return c.DoJSON(ctx, "POST", fmt.Sprintf("changes/%d/cancel", number), map[string]string{"head": head}, nil)
}

func (c *Client) MergeChange(ctx context.Context, number int, head string) (int64, ResponseMeta, error) {
	var out struct {
		ID int64 `json:"id"`
	}
	meta, err := c.DoJSON(ctx, "POST", fmt.Sprintf("changes/%d/merge", number), map[string]string{"head": head}, &out)
	return out.ID, meta, err
}

func (c *Client) QueueChanges(ctx context.Context, changes []QueuedChange) (int64, ResponseMeta, error) {
	var out struct {
		ID int64 `json:"id"`
	}
	meta, err := c.DoJSON(ctx, "POST", "changes/queue", changes, &out)
	return out.ID, meta, err
}

func (c *Client) RollbackChange(ctx context.Context, number int, revision string) (int, ResponseMeta, error) {
	var out struct {
		Number int `json:"number"`
	}
	meta, err := c.DoJSON(ctx, "POST", fmt.Sprintf("changes/%d/rollback", number), map[string]string{"revision": revision}, &out)
	return out.Number, meta, err
}

// Deployments

func (c *Client) ListDeployments(ctx context.Context, page int) (*DeploymentList, ResponseMeta, error) {
	if page < 1 {
		page = 1
	}
	var out DeploymentList
	meta, err := c.DoJSON(ctx, "GET", fmt.Sprintf("deployments?page=%d", page), nil, &out)
	return &out, meta, err
}

func (c *Client) DispatchDeployment(ctx context.Context, host, revision string) (int64, ResponseMeta, error) {
	var out struct {
		ID int64 `json:"id"`
	}
	meta, err := c.DoJSON(ctx, "POST", "deployments", map[string]string{
		"host":     host,
		"revision": revision,
	}, &out)
	return out.ID, meta, err
}

func (c *Client) GetDeployment(ctx context.Context, runID int64) (*DeploymentDetail, ResponseMeta, error) {
	var out DeploymentDetail
	meta, err := c.DoJSON(ctx, "GET", fmt.Sprintf("deployments/%d", runID), nil, &out)
	return &out, meta, err
}

func (c *Client) CancelDeployment(ctx context.Context, runID int64, attempt int) (ResponseMeta, error) {
	return c.DoJSON(ctx, "POST", fmt.Sprintf("deployments/%d/cancel", runID), map[string]int{"attempt": attempt}, nil)
}

func (c *Client) GetDeploymentJobLog(ctx context.Context, runID, jobID int64, stepOnly bool) (*JobLogOutput, ResponseMeta, error) {
	path := fmt.Sprintf("deployments/%d/log/%d", runID, jobID)
	if stepOnly {
		path += "?scope=step"
	}
	var out JobLogOutput
	meta, err := c.DoJSON(ctx, "GET", path, nil, &out)
	return &out, meta, err
}

// Hosts & Environment

func (c *Client) GetEncryptionKey(ctx context.Context) (*EncryptionKey, ResponseMeta, error) {
	var out EncryptionKey
	meta, err := c.DoJSON(ctx, "GET", "hosts/encryption-key", nil, &out)
	return &out, meta, err
}

func (c *Client) GetHostStatus(ctx context.Context, host, progress string, runID int64) (*HostStatus, ResponseMeta, error) {
	q := url.Values{}
	if progress != "" {
		q.Set("progress", progress)
	}
	if runID > 0 {
		q.Set("run", strconv.FormatInt(runID, 10))
	}
	path := "hosts/" + url.PathEscape(host)
	if encoded := q.Encode(); encoded != "" {
		path += "?" + encoded
	}
	var out HostStatus
	meta, err := c.DoJSON(ctx, "GET", path, nil, &out)
	return &out, meta, err
}

func (c *Client) BootstrapHost(ctx context.Context, host string, req BootstrapRequest) (int64, ResponseMeta, error) {
	var out struct {
		ID int64 `json:"id"`
	}
	meta, err := c.DoJSON(ctx, "POST", "hosts/"+url.PathEscape(host)+"/bootstrap", req, &out)
	return out.ID, meta, err
}

func (c *Client) AdoptHost(ctx context.Context, host string, req AdoptRequest) (int64, ResponseMeta, error) {
	var out struct {
		ID int64 `json:"id"`
	}
	meta, err := c.DoJSON(ctx, "POST", "hosts/"+url.PathEscape(host)+"/adopt", req, &out)
	return out.ID, meta, err
}

func (c *Client) GetLegacyEntries(ctx context.Context, hosts []string) (map[string]int, ResponseMeta, error) {
	q := url.Values{}
	for _, host := range hosts {
		q.Add("host", host)
	}
	var out map[string]int
	meta, err := c.DoJSON(ctx, "GET", "hosts/legacy/entries?"+q.Encode(), nil, &out)
	return out, meta, err
}

func (c *Client) CleanupLegacyHost(ctx context.Context, host string, runID int64) (ResponseMeta, error) {
	return c.DoJSON(ctx, "POST", "hosts/"+url.PathEscape(host)+"/cleanup-legacy", map[string]int64{"run": runID}, nil)
}

func (c *Client) RetireHost(ctx context.Context, host, revision string) (int64, ResponseMeta, error) {
	var out struct {
		ID int64 `json:"id"`
	}
	meta, err := c.DoJSON(ctx, "POST", "hosts/"+url.PathEscape(host)+"/retire", map[string]string{"revision": revision}, &out)
	return out.ID, meta, err
}

func (c *Client) FinishHostOperation(ctx context.Context, host, revision, operation string, runID int64) (*int, ResponseMeta, error) {
	var out struct {
		Number *int `json:"number"`
	}
	meta, err := c.DoJSON(ctx, "POST", "hosts/"+url.PathEscape(host)+"/finish", map[string]any{
		"revision":  revision,
		"operation": operation,
		"run":       runID,
	}, &out)
	return out.Number, meta, err
}

func (c *Client) RemoveUnreachableHost(ctx context.Context, host, revision, confirmation string, runID int64) (int, ResponseMeta, error) {
	var out struct {
		Number int `json:"number"`
	}
	meta, err := c.DoJSON(ctx, "POST", "hosts/"+url.PathEscape(host)+"/remove-unreachable", map[string]any{
		"revision":     revision,
		"run":          runID,
		"confirmation": confirmation,
	}, &out)
	return out.Number, meta, err
}

func (c *Client) WriteHostEnvironment(ctx context.Context, host, revision, payload string) (int64, ResponseMeta, error) {
	var out struct {
		ID int64 `json:"id"`
	}
	meta, err := c.DoJSON(ctx, "POST", "hosts/"+url.PathEscape(host)+"/environment", map[string]string{
		"revision": revision,
		"payload":  payload,
	}, &out)
	return out.ID, meta, err
}

func (c *Client) StartHostEnvironmentRead(ctx context.Context, host, revision, recipient string, files map[string][]string) (*EnvironmentReadDispatch, ResponseMeta, error) {
	raw, meta, err := c.DoRaw(ctx, "POST", "hosts/"+url.PathEscape(host)+"/environment/read", map[string]any{
		"revision":  revision,
		"recipient": recipient,
		"files":     files,
	})
	if err != nil {
		return nil, meta, err
	}
	if strings.HasPrefix(meta.ContentType, "application/octet-stream") {
		return &EnvironmentReadDispatch{
			Direct:     true,
			Ciphertext: string(raw),
		}, meta, nil
	}
	var out EnvironmentReadDispatch
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, meta, fmt.Errorf("decode environment read response: %w", err)
	}
	return &out, meta, nil
}

func (c *Client) PollHostEnvironmentRead(ctx context.Context, host string, runID int64, revision string) (*string, ResponseMeta, error) {
	var out struct {
		Ciphertext *string `json:"ciphertext"`
	}
	path := fmt.Sprintf("hosts/%s/environment/read/%d?revision=%s", url.PathEscape(host), runID, url.QueryEscape(revision))
	meta, err := c.DoJSON(ctx, "GET", path, nil, &out)
	return out.Ciphertext, meta, err
}

// Images

func (c *Client) ResolveImage(ctx context.Context, source string) (*ImageResolveResult, ResponseMeta, error) {
	var out ImageResolveResult
	meta, err := c.DoJSON(ctx, "POST", "images/resolve", map[string]string{"source": source}, &out)
	return &out, meta, err
}

func (c *Client) PollImageResolution(ctx context.Context, runID int64, source string) (*string, ResponseMeta, error) {
	var out struct {
		Source *string `json:"source"`
	}
	path := fmt.Sprintf("images/resolve/%d?source=%s", runID, url.QueryEscape(source))
	meta, err := c.DoJSON(ctx, "GET", path, nil, &out)
	return out.Source, meta, err
}

// Starter & Console updates

func (c *Client) GetStarterUpdate(ctx context.Context) (*StarterUpdateStatus, ResponseMeta, error) {
	var out StarterUpdateStatus
	meta, err := c.DoJSON(ctx, "GET", "project/starter-update", nil, &out)
	return &out, meta, err
}

func (c *Client) SyncStarter(ctx context.Context, tag string, acknowledgeBreaking bool) (*string, ResponseMeta, error) {
	var out struct {
		Pull *string `json:"pull"`
	}
	meta, err := c.DoJSON(ctx, "POST", "project/starter-update", map[string]any{
		"tag":                 tag,
		"acknowledgeBreaking": acknowledgeBreaking,
	}, &out)
	return out.Pull, meta, err
}

func (c *Client) GetConsoleUpdate(ctx context.Context) (*ConsoleUpdateStatus, ResponseMeta, error) {
	var out ConsoleUpdateStatus
	meta, err := c.DoJSON(ctx, "GET", "console/update", nil, &out)
	return &out, meta, err
}

// Operations & Traces

func (c *Client) ListOperations(ctx context.Context, failedOnly bool, cursor string, limit int) (*OperationList, ResponseMeta, error) {
	q := url.Values{}
	if failedOnly {
		q.Set("failed", "1")
	}
	if cursor != "" {
		q.Set("cursor", cursor)
	}
	if limit > 0 {
		q.Set("limit", strconv.Itoa(limit))
	}
	path := "operations"
	if encoded := q.Encode(); encoded != "" {
		path += "?" + encoded
	}
	var out OperationList
	meta, err := c.DoJSON(ctx, "GET", path, nil, &out)
	return &out, meta, err
}

func (c *Client) GetOperationTrace(ctx context.Context, requestID string) (*OperationTrace, ResponseMeta, error) {
	var out OperationTrace
	meta, err := c.DoJSON(ctx, "GET", "operations/"+url.PathEscape(requestID)+"/trace", nil, &out)
	return &out, meta, err
}
