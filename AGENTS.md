# Working on SPIN

`WebApp/` is the Git repository for SPIN, a file-based 2D and 3D exhibit service hub. Run repository commands from this directory. See [README.md](README.md) for installation and usage, the [content format](backend/content-format.md) for the file contract, and [Development and tests](tests/README.md) for test setup.

## Branches, commits, and pull requests

1. Check `git status` and preserve existing work. Use Git locally and `gh` for GitHub. Do each pull request task in a temporary linked Git worktree so the primary checkout stays available. Before branching, check open pull requests for overlapping work. Group features, fixes, and other changes that are likely to conflict or depend on one another in the same branch and pull request. Look for overlapping edits to the same code, tests, or data contracts. If a pull request already covers the overlapping work, use its existing branch for the follow-up. Keep independently mergeable changes on separate short-lived branches from `origin/main` after running `git fetch origin main`.
2. Commit by coherent, reviewable change. Use one commit for a small task and split larger tasks at boundaries that reviewers can understand and verify independently. Keep an implementation, its affected tests, and closely related documentation together. Fold incidental fixes into their logical change when safe. Use short, specific commit subjects.
3. Push the branch and update its open pull request or open one targeting `main`. Summarize what changed, give a short verification path, and report which checks ran. Keep `CI / required` green before merge. The repository owner decides when to merge.
4. When the work is finished, verify the commits are pushed and the pull request is open or updated. Confirm that the temporary checkout has no unsaved work, then remove it with `git worktree remove`. Keep the branch available for review.
5. Keep automatic source-branch deletion enabled on GitHub. After merge, verify that GitHub removed the source branch and prune its stale remote-tracking ref. Remove a local task branch only after verifying its work was merged. Preserve unmerged branches unless the user explicitly asks to discard them.

## Runtime and data contracts

- Keep `frontend/` as the public web root. Keep PHP 8.1+ as the server runtime and serve browser dependencies locally. Preserve ordinary HTTP with WebGL 2 and WebGPU on supported origins. Use Node.js and Python for development and tests. Keep development dependencies and generated test output under `tests/`. GitHub Actions validates changes. Packaging and deployment belong outside the repository.
- Keep the ignored local `config.php` at the repository root and the tracked example in `backend/`. Support a read-only application directory and configurable content directories outside it, including on Windows with Apache and FastCGI. Use disposable synthetic content for development and tests. Keep live config, content, and screenshots containing that data out of commits.
- Treat the content files as the source of truth. Preserve existing data compatibility and reuse the filename validation, revision checks, and locked file writes. Keep Markdown posts, exhibit-relative photo references, and Windows `.url` shortcuts editable by hand. Update the [content format reference](backend/content-format.md) when the file contract changes.
- Discover floors by canonical integer folder names and exhibits by folder name, including exhibits without metadata. Keep placement independent of service status. Manage the floor and shared hardware libraries on disk. Derive optional list groups from the first hyphen and display the full exhibit name. Keep grouping in list sections and filters.

## UI and editing

- Use the existing German and English strings, Inter typography, Lucide icons, and palette tokens. Preserve responsive navigation, keyboard access, status text, and reduced-motion behavior.
- Keep 2D as the default and use the same floor geometry in both map modes. Preserve camera focus on the selection. Use one interactive inspector for multiple selections, and keep it in place when stepping between components of the same exhibit or confirming a new exhibit's name. Keep inspector movement tied to exhibit context changes and list movement tied to changes that originate in the list.
- Keep drafts and Undo in the current browser session. Structural changes persist on signed Save and record the last editor. Keep Save and Cancel together and preserve confirmations for destructive changes. Standalone service status changes save immediately without a signature.
- Preserve the distinction between whole-exhibit and local component transforms, including rotated local axes after saving and reloading. Keep transform and camera values to at most six decimal places. Make each confirmed transform or join one undoable operation. A single-component exhibit opens its component controls directly.

## Tests and verification

- Limit local verification to static review and analysis of the diff, source, tests, and configuration. Do not run test commands, build or launch the app for verification, or run browser, screenshot, or performance checks locally. This includes `node tests/check-source.mjs`, which runs tests as well as static checks.
- Use automated GitHub Actions CI for test execution. Review the pull request’s `CI / required` result and relevant job logs. If CI has not run or does not cover a check, report it as unverified rather than running it locally. See [test setup](tests/README.md) for what the checks cover.
- When a change intentionally alters behavior covered by a test, update the affected tests and fixtures in the same commit as the implementation. Preserve unrelated assertions and fix unintended regressions in the implementation. Add focused coverage when a new behavior or regression warrants it.
- Use synthetic data with varied floor numbers, geometry, and filenames. Verify interaction and rendering changes through automated CI coverage. Use comparable conditions and a fixed baseline for visual or performance claims.
