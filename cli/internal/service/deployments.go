package service

import (
	"context"
	"fmt"
	"time"

	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/output"
)

type WatchEvent struct {
	Time       string `json:"time"`
	RunID      int64  `json:"runId"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion,omitempty"`
	Outcome    string `json:"outcome,omitempty"`
	BatchPhase string `json:"batchPhase,omitempty"`
}

// WatchDeployment polls a deployment run until completion or context timeout.
// onEvent is invoked whenever status, batchPhase, or conclusion changes.
func WatchDeployment(
	ctx context.Context,
	client *api.Client,
	runID int64,
	pollInterval time.Duration,
	onEvent func(WatchEvent),
) (*api.DeploymentDetail, api.ResponseMeta, error) {
	if pollInterval <= 0 {
		pollInterval = 4 * time.Second
	}
	var lastKey string
	notFoundRetries := 0
	const maxInitialNotFoundRetries = 15
	for {
		detail, meta, err := client.GetDeployment(ctx, runID)
		if err != nil {
			// Freshly dispatched workflow runs (and their jobs/artifacts) can briefly return 404
			// while GitHub Actions indexes the run.
			if cliErr, ok := err.(*output.CLIError); ok &&
				(cliErr.Detail.Code == "runNotFound" || cliErr.Detail.Code == "githubNotFound") &&
				notFoundRetries < maxInitialNotFoundRetries {
				notFoundRetries++
				if sleepErr := sleepCtx(ctx, pollInterval); sleepErr != nil {
					return nil, meta, output.TimeoutError(
						fmt.Sprintf("timed out waiting for deployment run #%d to appear", runID),
						output.NextAction{Command: fmt.Sprintf("homelab deploy watch %d", runID), Description: "Continue watching this deployment"},
					)
				}
				continue
			}
			return nil, meta, err
		}
		notFoundRetries = 0

		conclusion := ""
		if detail.Conclusion != nil {
			conclusion = *detail.Conclusion
		}
		key := detail.Status + "|" + detail.BatchPhase + "|" + conclusion + "|" + detail.Outcome
		if key != lastKey {
			lastKey = key
			if onEvent != nil {
				onEvent(WatchEvent{
					Time:       time.Now().UTC().Format(time.RFC3339),
					RunID:      runID,
					Status:     detail.Status,
					Conclusion: conclusion,
					Outcome:    detail.Outcome,
					BatchPhase: detail.BatchPhase,
				})
			}
		}

		if detail.Status == "completed" {
			if conclusion == "failure" || conclusion == "timed_out" {
				reason := "deploymentFailed"
				evidence := ""
				if detail.Preview != nil {
					if detail.Preview.Reason != "" {
						reason = detail.Preview.Reason
					}
					evidence = detail.Preview.Evidence
				}
				return detail, meta, &output.CLIError{
					ExitCode: output.ExitRemote,
					Detail: output.ErrorDetail{
						Code:      reason,
						Message:   fmt.Sprintf("deployment run #%d finished with %s (%s)", runID, conclusion, reason),
						Retryable: false,
						Hint:      evidence,
						RequestID: meta.RequestID,
						Details:   detail,
						NextActions: []output.NextAction{
							{Command: fmt.Sprintf("homelab deploy get %d", runID), Description: "Inspect deployment results and diagnosis"},
						},
					},
				}
			}
			return detail, meta, nil
		}

		if err := sleepCtx(ctx, pollInterval); err != nil {
			return detail, meta, output.TimeoutError(
				fmt.Sprintf("timed out waiting for deployment run #%d (current status: %s)", runID, detail.Status),
				output.NextAction{Command: fmt.Sprintf("homelab deploy watch %d", runID), Description: "Resume watching this deployment"},
			)
		}
	}
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
