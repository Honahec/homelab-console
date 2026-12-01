#!/bin/bash
set -eu
git fetch --depth=1 origin main
if git diff --quiet "$GITHUB_SHA" FETCH_HEAD -- config homelab-schema.cue homelab-outputs.cue cue.mod cmd/homelab ops go.mod go.sum .github/scripts .github/actions/validate-stack .github/workflows/deploy.yml; then
  exit 0
else
  status=$?
  if [ "$status" != 1 ]; then exit "$status"; fi
fi
git rev-parse FETCH_HEAD > "$RUNNER_TEMP/superseded"
echo "superseded=true" >> "$GITHUB_OUTPUT"
echo "部署配置已有更新版本，本次跳过远端操作。" >> "$GITHUB_STEP_SUMMARY"
