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


def release_notes(before, after):
    if not after.repository:
        return ["镜像未提供可识别的 GitHub 源码仓库。"]

    repo = after.repository
    same_repository = before and before.repository == repo
    compare_url = ""
    if same_repository and before.revision and after.revision and before.revision != after.revision:
        compare_url = f"https://github.com/{repo}/compare/{before.revision}...{after.revision}"

    version = after.version
    if re.fullmatch(r"v?[0-9]+\.[0-9]+(?:\.[0-9]+)*(?:[-.+][a-zA-Z0-9.-]+)?", version):
        for tag in (version, version[1:] if version.startswith("v") else "v" + version):
            release = github(f"repos/{repo}/releases/tags/{tag}")
            if not release.get("body") or release.get("draft"):
                continue
            if after.revision:
                published = github(f"repos/{repo}/commits/{tag}").get("sha", "")
                if not published.startswith(after.revision):
                    continue
            notes = short_notes(release["body"])
            if notes:
                links = [f"https://github.com/{repo}/releases/tag/{tag}"]
                if compare_url:
                    links.append(compare_url)
                return [f"上游发布说明 · {tag}", "", *notes, "", *links]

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
