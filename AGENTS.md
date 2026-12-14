# Working on Homelab Console

This public repository contains the console and the Starter for private homelab projects. Keep inventory, credentials, configuration PRs and deployment runs in the bound private repository. Use example domains and repository names in fixtures and screenshots.

## Code and documentation

- The React interface lives in `src/`, the Cloudflare Worker and GitHub integration in `worker/`, and shared deployment metadata in `shared/`. The CUE editor builds from `cue/` (with reusable Go packages in `cue/cueeditor/`), and the user-facing agent-friendly CLI and stdio MCP server live in `cli/`.
- In `starter/`, host configuration belongs in `config/<host>.cue`. The root CUE rules, CLI, workflows and deployment scripts are managed files. When changing them, check both newly created projects and migrations from existing releases. Make changes to managed deployment files in the public Starter. Existing projects receive them through the console update flow. The operator can request a migration PR during the upgrade or from the updated project and review it before merging. Do not open a migration PR directly in a bound private repository.
- Keep first-time setup and routine updates in `docs/setup.md`, special deployments and troubleshooting in `docs/operations.md`, and contributor instructions in `docs/development.md`. Update the matching `.zh.md` when a guide or the README changes. English is the default and the language selector calls Simplified Chinese “中文”. Use “Homelab Console” in English and “Homelab 控制台” on first mention in Chinese, then “控制台”.
- Commit independently reviewable changes separately. Push completed commits to the branch's upstream after validation. For UI changes, show browser renders of each affected page and the interaction states that changed. Use a sample repository for previews. Use shadcn for the console’s visual design and Carbon guidance for interaction, readability and accessibility. Keep interface copy concise. Omit instructions that repeat visible fields and actions, and keep optional field explanations in contextual help. Follow Carbon content guidance for UI explanations. Lead with the outcome, group related metadata with labels and spacing, and avoid decorative middle dots between fields.

## Validation and releases

Use pnpm and follow the toolchain and test commands in [the developer guide](docs/development.md). For Starter workflow changes, check the generated private repository layout as CI does in [Console checks](.github/workflows/check.yml).

Release only when the maintainer explicitly requests a version. Add the English summary and Chinese translation to the changelog, including the steps existing users should take for a breaking change. Use the version hook and the tagged release workflow described in the developer guide. Verify the published tag and the `latest` install branch. Operators choose when to upgrade their installations from the console.

## Maintaining these instructions

Agents may update this file alongside changes to the repository layout, release process, validation commands or standing maintainer preferences. Verify each instruction against the repository and remove stale guidance. Keep task-specific notes in the relevant commit or PR. Maintain `CLAUDE.md` as a relative symbolic link to `AGENTS.md`.
