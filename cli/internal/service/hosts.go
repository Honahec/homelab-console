package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/crypto"
	"homelab/console/cli/internal/output"
)

type BootstrapOptions struct {
	Host            string
	Revision        string
	Endpoint        string
	Port            int
	User            string
	Fingerprint     string
	BootstrapKeyPEM string
	Wait            bool
	AutoFinish      bool
}

type HostOperationResult struct {
	Host       string       `json:"host"`
	Operation  string       `json:"operation"`
	RunID      int64        `json:"runId"`
	Revision   string       `json:"revision"`
	Status     string       `json:"status"`
	Conclusion string       `json:"conclusion,omitempty"`
	Finished   bool         `json:"finished,omitempty"`
	PullNumber *int         `json:"pullNumber,omitempty"`
	Run        *api.HostRun `json:"run,omitempty"`
}

func BootstrapHost(ctx context.Context, client *api.Client, opts BootstrapOptions) (*HostOperationResult, api.ResponseMeta, error) {
	revision := opts.Revision
	if revision == "" {
		snap, meta, err := client.GetConfig(ctx)
		if err != nil {
			return nil, meta, err
		}
		revision = snap.Revision
	}
	pubKey, meta, err := client.GetEncryptionKey(ctx)
	if err != nil {
		return nil, meta, err
	}
	deployKeyPEM, err := crypto.GenerateDeploySSHKey()
	if err != nil {
		return nil, meta, fmt.Errorf("generate deploy SSH key: %w", err)
	}
	sealedBootstrap, err := crypto.SealGitHubSecret(pubKey.KeyID, pubKey.PublicKey, opts.BootstrapKeyPEM)
	if err != nil {
		return nil, meta, err
	}
	sealedDeploy, err := crypto.SealGitHubSecret(pubKey.KeyID, pubKey.PublicKey, deployKeyPEM)
	if err != nil {
		return nil, meta, err
	}
	runID, dispatchMeta, err := client.BootstrapHost(ctx, opts.Host, api.BootstrapRequest{
		Revision:     revision,
		Endpoint:     opts.Endpoint,
		Port:         opts.Port,
		User:         opts.User,
		Fingerprint:  opts.Fingerprint,
		BootstrapKey: sealedBootstrap,
		DeployKey:    sealedDeploy,
	})
	if err != nil {
		return nil, dispatchMeta, err
	}
	result := &HostOperationResult{
		Host:      opts.Host,
		Operation: "bootstrap",
		RunID:     runID,
		Revision:  revision,
		Status:    "queued",
	}
	if !opts.Wait {
		return result, dispatchMeta, nil
	}
	return waitAndMaybeFinish(ctx, client, result, "ssh", opts.AutoFinish)
}

func AdoptHost(ctx context.Context, client *api.Client, host, revision, fingerprint string, wait, autoFinish bool) (*HostOperationResult, api.ResponseMeta, error) {
	if revision == "" {
		snap, meta, err := client.GetConfig(ctx)
		if err != nil {
			return nil, meta, err
		}
		revision = snap.Revision
	}
	pubKey, meta, err := client.GetEncryptionKey(ctx)
	if err != nil {
		return nil, meta, err
	}
	deployKeyPEM, err := crypto.GenerateDeploySSHKey()
	if err != nil {
		return nil, meta, fmt.Errorf("generate deploy SSH key: %w", err)
	}
	sealedDeploy, err := crypto.SealGitHubSecret(pubKey.KeyID, pubKey.PublicKey, deployKeyPEM)
	if err != nil {
		return nil, meta, err
	}
	runID, dispatchMeta, err := client.AdoptHost(ctx, host, api.AdoptRequest{
		Revision:    revision,
		DeployKey:   sealedDeploy,
		Fingerprint: fingerprint,
	})
	if err != nil {
		return nil, dispatchMeta, err
	}
	result := &HostOperationResult{
		Host:      host,
		Operation: "adopt",
		RunID:     runID,
		Revision:  revision,
		Status:    "queued",
	}
	if !wait {
		return result, dispatchMeta, nil
	}
	return waitAndMaybeFinish(ctx, client, result, "ssh", autoFinish)
}

func RetireHost(ctx context.Context, client *api.Client, host, revision string, wait, autoFinish bool) (*HostOperationResult, api.ResponseMeta, error) {
	if revision == "" {
		snap, meta, err := client.GetConfig(ctx)
		if err != nil {
			return nil, meta, err
		}
		revision = snap.Revision
	}
	runID, dispatchMeta, err := client.RetireHost(ctx, host, revision)
	if err != nil {
		return nil, dispatchMeta, err
	}
	result := &HostOperationResult{
		Host:      host,
		Operation: "retire",
		RunID:     runID,
		Revision:  revision,
		Status:    "queued",
	}
	if !wait {
		return result, dispatchMeta, nil
	}
	return waitAndMaybeFinish(ctx, client, result, "", autoFinish)
}

func waitAndMaybeFinish(
	ctx context.Context,
	client *api.Client,
	result *HostOperationResult,
	progress string,
	autoFinish bool,
) (*HostOperationResult, api.ResponseMeta, error) {
	for {
		status, meta, err := client.GetHostStatus(ctx, result.Host, progress, result.RunID)
		if err != nil {
			return result, meta, err
		}
		var current *api.HostRun
		for i := range status.Runs {
			if status.Runs[i].ID == result.RunID {
				current = &status.Runs[i]
				break
			}
		}
		if current != nil {
			result.Status = current.Status
			result.Run = current
			if current.Conclusion != nil {
				result.Conclusion = *current.Conclusion
			}
			if current.Status == "completed" {
				if result.Conclusion != "success" {
					hint := ""
					if status.Progress != nil && status.Progress.AgeMissing {
						hint = "The existing host needs the `age` package installed before adoption."
					}
					return result, meta, &output.CLIError{
						ExitCode: output.ExitRemote,
						Detail: output.ErrorDetail{
							Code:      "hostOperationFailed",
							Message:   fmt.Sprintf("%s operation on host %s finished with %s", result.Operation, result.Host, result.Conclusion),
							Hint:      hint,
							RequestID: meta.RequestID,
							Details:   result,
						},
					}
				}
				if autoFinish {
					pullNum, finishMeta, err := client.FinishHostOperation(ctx, result.Host, result.Revision, result.Operation, result.RunID)
					if err != nil {
						return result, finishMeta, err
					}
					result.Finished = true
					result.PullNumber = pullNum
					return result, finishMeta, nil
				}
				return result, meta, nil
			}
		}
		if err := sleepCtx(ctx, 4*time.Second); err != nil {
			return result, meta, output.TimeoutError(
				fmt.Sprintf("timed out waiting for %s run #%d on host %s", result.Operation, result.RunID, result.Host),
				output.NextAction{Command: fmt.Sprintf("homelab host get %s --run %d", result.Host, result.RunID), Description: "Inspect host operation progress"},
			)
		}
	}
}

type EnvWriteResult struct {
	Host       string `json:"host"`
	File       string `json:"file"`
	Key        string `json:"key"`
	Revision   string `json:"revision"`
	RunID      int64  `json:"runId"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion,omitempty"`
}

func WriteHostEnv(
	ctx context.Context,
	client *api.Client,
	host, file, key, value, revision string,
	wait bool,
) (*EnvWriteResult, api.ResponseMeta, error) {
	if strings.ContainsAny(value, "\x00\r\n") {
		return nil, api.ResponseMeta{}, output.UsageError("invalidEnvValue", "environment value must be single-line and cannot contain NUL or newlines", "", nil)
	}
	if revision == "" {
		snap, meta, err := client.GetConfig(ctx)
		if err != nil {
			return nil, meta, err
		}
		revision = snap.Revision
	}
	status, meta, err := client.GetHostStatus(ctx, host, "", 0)
	if err != nil {
		return nil, meta, err
	}
	if !status.Ready || status.Recipient == "" {
		return nil, meta, output.UsageError(
			"missingRecipient",
			fmt.Sprintf("host %q does not have a registered age encryption recipient yet", host),
			"Complete host bootstrap or adopt and finish it before writing environment values.",
			nil,
		)
	}
	payload := map[string]any{
		"host":      host,
		"file":      file,
		"key":       key,
		"value":     value,
		"revision":  revision,
		"expiresAt": time.Now().Unix() + 900,
	}
	armored, err := crypto.SealAgeJSON(status.Recipient, payload)
	if err != nil {
		return nil, meta, err
	}
	runID, writeMeta, err := client.WriteHostEnvironment(ctx, host, revision, armored)
	if err != nil {
		return nil, writeMeta, err
	}
	result := &EnvWriteResult{
		Host:     host,
		File:     file,
		Key:      key,
		Revision: revision,
		RunID:    runID,
		Status:   "queued",
	}
	if !wait {
		return result, writeMeta, nil
	}
	for {
		st, pollMeta, err := client.GetHostStatus(ctx, host, "environment", runID)
		if err != nil {
			return result, pollMeta, err
		}
		for _, r := range st.Runs {
			if r.ID == runID {
				result.Status = r.Status
				if r.Conclusion != nil {
					result.Conclusion = *r.Conclusion
				}
				if r.Status == "completed" {
					if result.Conclusion != "success" {
						return result, pollMeta, &output.CLIError{
							ExitCode: output.ExitRemote,
							Detail: output.ErrorDetail{
								Code:      "environmentWriteFailed",
								Message:   fmt.Sprintf("environment write run #%d finished with %s", runID, result.Conclusion),
								RequestID: pollMeta.RequestID,
								Details:   result,
							},
						}
					}
					return result, pollMeta, nil
				}
			}
		}
		if err := sleepCtx(ctx, 4*time.Second); err != nil {
			return result, pollMeta, output.TimeoutError(fmt.Sprintf("timed out waiting for environment write run #%d", runID))
		}
	}
}

type EnvReadResult struct {
	Host      string                                     `json:"host"`
	Revision  string                                     `json:"revision"`
	Transport string                                     `json:"transport"` // "vpc" or "actions"
	Revealed  bool                                       `json:"revealed"`
	Redacted  map[string]map[string]crypto.RedactedValue `json:"redacted,omitempty"`
	Values    map[string]map[string]*string              `json:"values,omitempty"`
}

func ReadHostEnv(
	ctx context.Context,
	client *api.Client,
	host, revision string,
	files map[string][]string,
	reveal bool,
) (*EnvReadResult, api.ResponseMeta, error) {
	if revision == "" {
		snap, meta, err := client.GetConfig(ctx)
		if err != nil {
			return nil, meta, err
		}
		revision = snap.Revision
	}
	identity, err := crypto.GenerateAgeIdentity()
	if err != nil {
		return nil, api.ResponseMeta{}, fmt.Errorf("generate ephemeral age identity: %w", err)
	}
	dispatch, meta, err := client.StartHostEnvironmentRead(ctx, host, revision, identity.Recipient().String(), files)
	if err != nil {
		return nil, meta, err
	}
	ciphertext := dispatch.Ciphertext
	transport := "vpc"
	if !dispatch.Direct {
		transport = "actions"
		for {
			ct, pollMeta, err := client.PollHostEnvironmentRead(ctx, host, dispatch.ID, revision)
			if err != nil {
				return nil, pollMeta, err
			}
			if ct != nil && *ct != "" {
				ciphertext = *ct
				meta = pollMeta
				break
			}
			if err := sleepCtx(ctx, 4*time.Second); err != nil {
				return nil, pollMeta, output.TimeoutError(fmt.Sprintf("timed out waiting for environment read run #%d", dispatch.ID))
			}
		}
	}
	plain, err := crypto.DecryptAgeArmor(identity, ciphertext)
	if err != nil {
		return nil, meta, err
	}
	var values map[string]map[string]*string
	if err := json.Unmarshal(plain, &values); err != nil {
		return nil, meta, fmt.Errorf("decode environment values: %w", err)
	}
	res := &EnvReadResult{
		Host:      host,
		Revision:  revision,
		Transport: transport,
		Revealed:  reveal,
	}
	if reveal {
		res.Values = values
	} else {
		redacted := make(map[string]map[string]crypto.RedactedValue, len(values))
		for fileName, entries := range values {
			group := make(map[string]crypto.RedactedValue, len(entries))
			for k, v := range entries {
				group[k] = crypto.Redact(v)
			}
			redacted[fileName] = group
		}
		res.Redacted = redacted
	}
	return res, meta, nil
}
