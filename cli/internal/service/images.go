package service

import (
	"context"
	"fmt"
	"time"

	"homelab/console/cli/internal/api"
	"homelab/console/cli/internal/output"
)

// ResolveImage resolves a :latest image reference to an immutable @sha256:... digest.
// If the Worker delegates private GHCR resolution to GitHub Actions and wait is true,
// this polls until completion.
func ResolveImage(ctx context.Context, client *api.Client, source string, wait bool) (*api.ImageResolveResult, error) {
	res, _, err := client.ResolveImage(ctx, source)
	if err != nil {
		return nil, err
	}
	if (res.Source != nil && *res.Source != "") || !wait || res.ID == 0 {
		return res, nil
	}
	for {
		resolved, _, err := client.PollImageResolution(ctx, res.ID, source)
		if err != nil {
			return nil, err
		}
		if resolved != nil && *resolved != "" {
			return &api.ImageResolveResult{Source: resolved, ID: res.ID}, nil
		}
		if err := sleepCtx(ctx, 4*time.Second); err != nil {
			return res, output.TimeoutError(
				fmt.Sprintf("timed out waiting for image resolution run #%d", res.ID),
				output.NextAction{Command: fmt.Sprintf("homelab image resolve %q --wait", source), Description: "Retry resolving the image digest"},
			)
		}
	}
}
