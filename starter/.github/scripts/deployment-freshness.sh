#!/bin/bash
set -eu
git fetch --depth=1 origin main
scope=$(bash "$(dirname "$0")/deployment-scope.sh" "${DEPLOY_REVISION:-$GITHUB_SHA}" FETCH_HEAD)
# A newer push supersedes a run only when it covers every selected host.
superseded=$(jq -cn --argjson scope "$scope" --argjson targets "${1:-null}" '
  if $scope == null then true
  elif $targets == null then ($scope | length) > 0
  else ($targets - $scope | length) == 0 end')
if [ "$superseded" != true ]; then exit 0; fi
git rev-parse FETCH_HEAD > "$RUNNER_TEMP/superseded"
echo "superseded=true" >> "$GITHUB_OUTPUT"
echo "部署配置已有更新版本，本次跳过远端操作。" >> "$GITHUB_STEP_SUMMARY"
