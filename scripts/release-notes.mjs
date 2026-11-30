import { readFileSync } from "node:fs";

const tag = process.argv[2];
const changelog = readFileSync("CHANGELOG.md", "utf8");
const sections = changelog.split(/^## /m).slice(1);
const matches = sections.map((section) => section.split("\n"))
  .filter(([heading]) => heading.trim() === tag);
const notes = matches[0]?.slice(1).join("\n").trim();

if (matches.length !== 1 || !notes) {
  console.error(`Expected one non-empty "## ${tag}" section in CHANGELOG.md`);
  process.exit(1);
}
console.log(notes);
