import json
import re
import subprocess
from functools import cache


@cache
def github(path):
    try:
        response = subprocess.run(
            ["gh", "api", path], capture_output=True, text=True, timeout=15, check=True,
        )
        return json.loads(response.stdout)
    except (OSError, subprocess.SubprocessError, ValueError):
        return {}


def github_repository(source):
    match = re.fullmatch(
        r"https://github\.com/([a-zA-Z0-9-]+/[a-zA-Z0-9_][\w.-]*?)(?:\.git)?/?", source, re.ASCII,
    )
    return match[1].lower() if match else ""


def short_notes(body):
    lines = []
    notices = []
    for raw in body.splitlines():
        line = raw.strip()
        quoted = line.startswith(">")
        line = line.lstrip("> ").strip()
        if (
            not line
            or line.startswith(("<!--", "!["))
            or re.fullmatch(r"\[![A-Z]+\]", line)
            or re.search(r"full changelog|^#+\s*new contributors", line, re.IGNORECASE)
        ):
            continue
        target = notices if quoted else lines
        target.append(plain_text(line.lstrip("# ").replace("**", "")))
    return (lines + notices)[:12]


def plain_text(line):
    line = re.sub(r"!?\[([^\]]*)\]\(https?://[^)]+\)", r"\1", line)
    line = re.sub(r"\s+\([0-9a-f]{7,40}\s+by\s+@[^)]+\)$", "", line)
    return line.replace("@", "＠").replace("<", "‹").replace(">", "›")[:300]


SEMVER_RE = re.compile(r"^v?([0-9]+)\.([0-9]+)(?:\.([0-9]+))?(?:[-.+].*)?$")


def parse_semver(version):
    match = SEMVER_RE.fullmatch((version or "").strip())
    if not match:
        return None
    return (int(match[1]), int(match[2]), int(match[3] or 0))


def is_major_upgrade(before_version, after_version):
    old = parse_semver(before_version)
    new = parse_semver(after_version)
    return bool(old and new and new[0] > old[0])


def fetch_tag_release(repo, version, revision=""):
    if not re.fullmatch(r"v?[0-9]+\.[0-9]+(?:\.[0-9]+)*(?:[-.+][a-zA-Z0-9.-]+)?", version):
        return None, ""
    for tag in (version, version[1:] if version.startswith("v") else "v" + version):
        release = github(f"repos/{repo}/releases/tags/{tag}")
        if not release.get("body") or release.get("draft"):
            continue
        if revision:
            published = github(f"repos/{repo}/commits/{tag}").get("sha", "")
            if not published.startswith(revision):
                continue
        return release, tag
    return None, ""


def intervening_major_releases(repo, before_version, after_version, target_tag):
    old = parse_semver(before_version)
    new = parse_semver(after_version)
    if not (old and new and new[0] > old[0]):
        return []
    items = github(f"repos/{repo}/releases?per_page=30")
    if not isinstance(items, list):
        return []
    selected = []
    seen_majors = set()
    for item in items:
        if not isinstance(item, dict) or item.get("draft") or item.get("prerelease") or not item.get("body"):
            continue
        tag = item.get("tag_name") or ""
        if tag == target_tag:
            continue
        ver = parse_semver(tag)
        if not ver or ver <= old or ver >= new:
            continue
        # Prioritize vX.0.0 major boundary releases so breaking changes are never dropped.
        if ver[1] == 0 and ver[2] == 0 and ver[0] not in seen_majors:
            seen_majors.add(ver[0])
            selected.append((ver, tag, item["body"]))
    selected.sort(key=lambda entry: entry[0], reverse=True)
    return selected[:2]


def release_notes(before, after):
    if not after.repository:
        return ["镜像未提供可识别的 GitHub 源码仓库。"]

    repo = after.repository
    same_repository = before and before.repository == repo
    compare_url = ""
    if same_repository and before.revision and after.revision and before.revision != after.revision:
        compare_url = f"https://github.com/{repo}/compare/{before.revision}...{after.revision}"

    release, tag = fetch_tag_release(repo, after.version, after.revision)
    if release and tag:
        notes = short_notes(release["body"])
        if notes:
            blocks = [f"上游发布说明 · {tag}", "", *notes]
            links = [f"https://github.com/{repo}/releases/tag/{tag}"]
            if same_repository and before.version:
                for _, major_tag, major_body in intervening_major_releases(repo, before.version, after.version, tag):
                    major_notes = short_notes(major_body)
                    if major_notes:
                        blocks.extend(["", f"关键主版本发布说明 · {major_tag}", "", *major_notes])
                        links.append(f"https://github.com/{repo}/releases/tag/{major_tag}")
            if compare_url:
                links.append(compare_url)
            return [*blocks, "", *links]

    if compare_url:
        path = f"repos/{repo}/compare/{before.revision}...{after.revision}?per_page=8"
        commits = github(path).get("commits", [])
        if commits:
            subjects = [
                "- " + plain_text(entry["commit"]["message"].split("\n", 1)[0])
                for entry in commits
            ]
            return ["上游提交（节选）", "", *subjects, "", compare_url]
        return ["暂未获取到上游发布说明或提交摘要。", compare_url]

    return ["暂未获取到与镜像版本匹配的上游发布说明。", f"https://github.com/{repo}/releases"]
