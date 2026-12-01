"""Prepare and publish the exact console PR revisions selected for one Deploy run."""
import json
import os
import re
import subprocess
import sys
import time


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def api(path):
    return json.loads(output("gh", "api", path))


def batch():
    changes = json.loads(os.environ["BATCH_CHANGES"])
    if not isinstance(changes, list) or not 1 <= len(changes) <= 60:
        raise ValueError("Expected 1–60 changes")
    seen = set()
    for item in changes:
        number = item["number"]
        if (type(number) is not int or number <= 0 or number in seen
                or not re.fullmatch("[a-f0-9]{40}", item["head"])):
            raise ValueError("Invalid PR number or revision")
        seen.add(number)
    return changes


def ready(item):
    repo = os.environ["GITHUB_REPOSITORY"]
    number, head = item["number"], item["head"]
    pr = api(f"repos/{repo}/pulls/{number}")
    if (pr["state"] != "open" or pr["draft"] or pr["head"]["sha"] != head
            or not pr["head"]["ref"].startswith("console/")
            or (pr["head"]["repo"] or {}).get("full_name") != repo
            or pr["base"]["ref"] != "main"):
        raise ValueError(f"PR #{number} changed after it was queued")
    if pr["mergeable"] is False:
        raise ValueError(f"PR #{number} conflicts with main")
    runs = api(f"repos/{repo}/actions/workflows/validate.yml/runs?event=pull_request&head_sha={head}&per_page=1")
    latest = next(iter(runs["workflow_runs"]), {})
    if latest.get("status") != "completed":
        return False
    if latest["conclusion"] != "success":
        raise ValueError(f"Validate for PR #{number} finished with {latest['conclusion']}")
    state = json.loads(output("gh", "pr", "view", str(number), "--repo", repo,
                              "--json", "mergeStateStatus,reviewDecision,statusCheckRollup,headRefOid"))
    if state["headRefOid"] != head:
        raise ValueError(f"PR #{number} changed during validation")
    for check in state["statusCheckRollup"]:
        status = check.get("conclusion") or check.get("state")
        if status in ("ERROR", "FAILURE", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"):
            raise ValueError(f"A check failed on PR #{number}")
        if status not in ("SUCCESS", "SKIPPED", "NEUTRAL"):
            return False
    return state["mergeStateStatus"] == "CLEAN" and state["reviewDecision"] not in ("CHANGES_REQUESTED", "REVIEW_REQUIRED")


def wait_for_checks(changes, expected_base=None):
    while True:
        if expected_base and output("git", "ls-remote", "origin", "refs/heads/main").split()[0] != expected_base:
            raise ValueError("main changed during batch validation. Queue the current changes again.")
        waiting = [str(item["number"]) for item in changes if not ready(item)]
        if not waiting:
            return
        print("Waiting for PR checks or approvals: " + ", ".join(waiting), flush=True)
        # Larger batches consume more of the repository token's hourly API quota per poll.
        time.sleep(max(30, len(changes) * 12))


def prepare(changes):
    output("git", "fetch", "--no-tags", "origin", "refs/heads/main")
    base = output("git", "rev-parse", "FETCH_HEAD")
    output("git", "switch", "-c", "batch-result", base)
    paths = set()
    for item in changes:
        head = item["head"]
        output("git", "fetch", "--no-tags", "origin", f"refs/pull/{item['number']}/head")
        if output("git", "rev-parse", "FETCH_HEAD") != head:
            raise ValueError("The queued PR revision changed")
        path = output("git", "diff", "--no-renames", "--name-only", base + "..." + head)
        if (not re.fullmatch(r"config/[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.cue", path)
                or path in ("config/schema.cue", "config/outputs.cue") or path in paths):
            raise ValueError(f"PR #{item['number']} must change one distinct host file")
        entry = output("git", "ls-tree", head, "--", path)
        if entry and not entry.startswith("100644 blob "):
            raise ValueError(f"Invalid host file in PR #{item['number']}")
        paths.add(path)
        output("git", "-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
               "merge", "--no-ff", "-m", f"Merge console change #{item['number']}", head)
    output("git", "bundle", "create", os.path.join(os.environ["RUNNER_TEMP"], "batch.bundle"),
           "refs/heads/batch-result", "^" + base)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as outputs:
        print("base=" + base, file=outputs)


def publish(changes):
    revision = os.environ["BATCH_REVISION"]
    output("git", "fetch", os.path.join(os.environ["RUNNER_TEMP"], "batch.bundle"), "refs/heads/batch-result")
    if output("git", "rev-parse", "FETCH_HEAD") != revision:
        raise ValueError("The validated batch revision changed")
    # A retried publish job may already have pushed this exact revision.
    if output("git", "ls-remote", "origin", "refs/heads/main").split()[0] == revision:
        return
    base = os.environ["BATCH_BASE"]
    output("git", "merge-base", "--is-ancestor", base, revision)
    wait_for_checks(changes, base)
    # Only fast-forward the exact main revision used for combined validation.
    output("git", "push", "--force-with-lease=refs/heads/main:" + base, "origin", revision + ":refs/heads/main")


if __name__ == "__main__":
    changes = batch()
    if sys.argv[1] == "prepare":
        wait_for_checks(changes)
        prepare(changes)
    elif sys.argv[1] == "publish":
        publish(changes)
    else:
        raise ValueError("Unknown batch operation")
