import json
import re
import subprocess
import sys
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from changelog import github_repository, is_major_upgrade, release_notes

PLATFORM = "linux/amd64"
REVIEW_TITLE = f"镜像对比 · {PLATFORM}"
MAX_REVIEW_CHARS = 24000


@dataclass(frozen=True)
class ImageMetadata:
    platform_digest: str
    version: str
    revision: str
    repository: str


def image_refs(file):
    hosts = json.loads(Path(file).read_text(encoding="utf-8"))
    return {
        (host, "服务", name): service["image"]
        for host, spec in hosts.items()
        for name, service in spec["services"].items()
    } | {
        (host, "附加镜像", name): image
        for host, spec in hosts.items()
        for name, image in spec.get("extraImages", {}).items()
    }


def inspect(reference, field):
    result = subprocess.run(
        ["docker", "buildx", "imagetools", "inspect", "--format", "{{json ." + field + "}}", reference],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    return json.loads(result.stdout)


def label_text(value):
    return re.sub(r"[^a-zA-Z0-9 ._:+/-]", "", str(value or ""))[:120]


@cache
def read_metadata(reference):
    try:
        descriptor = inspect(reference, "Manifest")
        digest = descriptor["digest"]
        platform_digest = digest
        if "manifests" in descriptor:
            platform_digest = next(
                (
                    item["digest"]
                    for item in descriptor["manifests"]
                    if item.get("platform", {}).get("os") == "linux"
                    and item.get("platform", {}).get("architecture") == "amd64"
                ),
                None,
            )
            if platform_digest is None:
                return f"镜像存在，缺少 {PLATFORM} 版本"

        repository = reference.split("@", 1)[0]
        if ":" in repository.rsplit("/", 1)[-1]:
            repository = repository.rsplit(":", 1)[0]
        config = inspect(f"{repository}@{platform_digest}", "Image")
        if (config.get("os"), config.get("architecture")) != ("linux", "amd64"):
            return f"镜像存在，缺少 {PLATFORM} 版本"
        labels = config.get("config", {}).get("Labels") or {}
        revision = labels.get("org.opencontainers.image.revision") or ""
        if not re.fullmatch(r"[0-9a-f]{7,40}", revision):
            revision = ""
        return ImageMetadata(
            platform_digest,
            label_text(labels.get("org.opencontainers.image.version")),
            revision,
            github_repository(labels.get("org.opencontainers.image.source") or ""),
        )
    except subprocess.TimeoutExpired:
        return "读取镜像超时"
    except subprocess.CalledProcessError as error:
        message = error.stderr.lower()
        if re.search(r"\b(unauthorized|denied|401|403)\b", message):
            return "镜像仓库拒绝访问"
        if re.search(r"\b(not found|manifest unknown|name unknown|404)\b", message):
            return "镜像仓库返回未找到"
        return "镜像仓库未返回可用元数据"
    except (KeyError, TypeError, AttributeError, ValueError):
        return "镜像仓库未返回可用元数据"


def describe(label, image, metadata):
    if image is None:
        return []

    lines = [f"- {label} {image['source']} → {image['target']}"]
    if isinstance(metadata, str):
        return [*lines, f"- {label}校验结果 {metadata}"]

    lines.append(f"- {label} {PLATFORM} 摘要 {metadata.platform_digest}")
    return lines


def compare(before, after):
    sections = []
    failed = False
    for host, kind, name in sorted(before.keys() | after.keys()):
        old = before.get((host, kind, name))
        new = after.get((host, kind, name))
        if old == new:
            continue

        old_metadata = read_metadata(old["source"]) if old else None
        new_metadata = read_metadata(new["source"]) if new else None
        if isinstance(new_metadata, str):
            failed = True

        lines = [f"## {host} / {kind} / {name}", ""]
        if isinstance(new_metadata, ImageMetadata):
            old_image = old_metadata if isinstance(old_metadata, ImageMetadata) else None
            old_version = (old_image.version or old_image.revision[:12]) if old_image else ""
            new_version = new_metadata.version or new_metadata.revision[:12]
            if old_version and new_version:
                lines.extend([f"版本 {old_version} → {new_version}", ""])
                if is_major_upgrade(old_version, new_version):
                    lines.extend([
                        f"> [!WARNING] Breaking Major Upgrade: {old_version} → {new_version}（跨主版本升级，合并前请确认破坏性变更与迁移步骤）",
                        "",
                    ])
            elif new_version:
                lines.extend([f"新版本 {new_version}", ""])
            if old and old["source"] == new["source"]:
                lines.extend(["部署标签变更，镜像来源保持一致。", ""])
            else:
                lines.extend([*release_notes(old_image, new_metadata), ""])
        elif new is None:
            lines.extend(["此镜像已从配置移除。", ""])
        else:
            lines.extend([f"新镜像校验失败 · {new_metadata}", ""])

        lines.append("### 镜像校验")
        lines.extend(describe("旧镜像", old, old_metadata))
        lines.extend(describe("新镜像", new, new_metadata))
        sections.append("\n".join(lines))

    if not sections:
        return "", False
    summary = "存在未通过校验的新镜像。" if failed else "新镜像校验通过。"
    return "\n\n".join([REVIEW_TITLE, summary, *sections]) + "\n", failed


def main(before_file, after_file, review_file):
    review, failed = compare(image_refs(before_file), image_refs(after_file))
    print(review, end="")
    if len(review) > MAX_REVIEW_CHARS:
        review = review[:MAX_REVIEW_CHARS].rsplit("\n", 1)[0] + "\n\n完整对比见 Validate 运行日志。\n"
    Path(review_file).write_text(review, encoding="utf-8")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
