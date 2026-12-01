import { ConsoleError } from "./console-error.ts";
import { diffArrays } from "diff";
import type { treeAt } from "./updates.ts";
import type { repository } from "./github.ts";

type Tree = Awaited<ReturnType<typeof treeAt>>;
type Target = ReturnType<typeof repository>;
type Edit = { start: number; end: number; text: string };
const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

function edits(base: string[], text: string) {
  const diff = diffArrays(base, lines(text), { timeout: 60, maxEditLength: 6000 });
  if (!diff) return null;
  const result: Edit[] = [];
  let offset = 0;
  let edit: Edit | undefined;
  for (const part of diff) {
    if (part.added || part.removed) {
      if (!edit) {
        edit = { start: offset, end: offset, text: "" };
        result.push(edit);
      }
      if (part.added) edit.text += part.value.join("");
      else {
        offset += part.count;
        edit.end = offset;
      }
    } else {
      offset += part.count;
      edit = undefined;
    }
  }
  return result;
}

export function mergeText(original: string, theirs: string, ours: string): string | null {
  const base = lines(original);
  const a = edits(base, theirs),
    b = edits(base, ours);
  if (!a || !b) return null;
  const all = [...a, ...b].sort((x, y) => x.start - y.start || x.end - y.end);
  let output = "",
    offset = 0;
  let previous: Edit | undefined;
  for (const edit of all) {
    if (previous?.start === edit.start && previous.end === edit.end && previous.text === edit.text)
      continue;
    if (edit.start < offset && previous?.text === "" && edit.text === "") {
      offset = Math.max(offset, edit.end);
      continue;
    }
    if (edit.start < offset || previous?.start === edit.start) return null;
    output += base.slice(offset, edit.start).join("") + edit.text;
    offset = edit.end;
    previous = edit;
  }
  return output + base.slice(offset).join("");
}

// Fetch only overlapping text blobs, in one request. All private blobs are
// read from the bound repository and all merged text is written back there.
export async function mergeCustomFiles(target: Target, base: Tree, next: Tree, local: Tree) {
  const candidates = [];
  for (const [path, before] of base) {
    const after = next.get(path),
      here = local.get(path);
    if (
      after &&
      here &&
      before.type === "blob" &&
      ["100644", "100755"].includes(before.mode) &&
      before.mode === after.mode &&
      before.mode === here.mode &&
      before.sha !== after.sha &&
      here.sha !== before.sha &&
      here.sha !== after.sha
    ) {
      candidates.push({ path, before, after, here });
    }
  }
  const merged = new Map<
    string,
    { content: string; mode: "100644" | "100755"; changed: boolean }
  >();
  if (!candidates.length) return merged;
  type Blob = { text: string | null; isBinary: boolean; isTruncated: boolean };
  const select = (key: string, sha: string) => {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("Invalid Git blob ID");
    return key + ':object(oid:"' + sha + '"){...on Blob{text isBinary isTruncated}}';
  };
  const fields = candidates.map(({ before, after, here }, i) => ({
    upstream: select("a" + i, before.sha) + " " + select("b" + i, after.sha),
    private: select("c" + i, here.sha),
  }));
  const data = await target.client.graphql<{
    upstream: Record<string, Blob>;
    local: Record<string, Blob>;
  }>(
    'query($owner:String!,$repo:String!){upstream:repository(owner:"Honahec",name:"homelab-console"){' +
      fields.map((f) => f.upstream).join(" ") +
      "} local:repository(owner:$owner,name:$repo){" +
      fields.map((f) => f.private).join(" ") +
      "}}",
    { owner: target.owner, repo: target.repo },
  );
  for (const [i, { path, here }] of candidates.entries()) {
    const [before, after, own] = [
      data.upstream["a" + i],
      data.upstream["b" + i],
      data.local["c" + i],
    ];
    const readable = [before, after, own].every(
      (b) => b && !b.isBinary && !b.isTruncated && typeof b.text === "string",
    );
    const content = readable ? mergeText(before.text!, after.text!, own.text!) : null;
    if (content === null)
      throw new ConsoleError(409, "请先手动合并有本地变更的路径：" + path, "mergePath", { path });
    merged.set(path, {
      content,
      mode: here.mode as "100644" | "100755",
      changed: content !== own.text,
    });
  }
  return merged;
}
