# Chromex

One personal Manifest V3 extension for Brave on macOS. The only included customization is an optional reading theme for example.com. No site starts enabled.

## Install once

1. Open `brave://extensions` and enable Developer mode.
2. Click **Load unpacked** and choose the **dist** folder in this project. Keep the folder path stable.
3. Pin Chromex. In its popup, select **Enable** for the site you want and approve the exact host in Brave.
4. Visit or refresh https://example.com/ to try the cream background and green heading. Disable and refresh to undo.

## Ask Codex for a change

Give the exact URL, desired effect and whether to deploy. For example, “On https://example.com/ make the heading navy. Review the change, audit and deploy.”

The extension checks for a new local build about once per minute. Automatic pickup is experimental. Compare the popup ID with the deployment output. If it differs, use **Reload extension** or the reload button on `brave://extensions`. Refresh affected tabs after saving work. Changes to an already loaded page may persist until refresh.

## Development and release

Use Node 22+ with npm and Brave installed in /Applications. No package installation is needed. Run from the repository root. Inspect any changes to npm scripts and tooling before executing them.

- Create one folder per exact HTTPS hostname under `sites/`. Copy the example site.json, give it a unique lowercase ID and set matches to exact paths or paths with one trailing wildcard. Matching ignores query strings and fragments. Browser access covers the whole host.
- Include style.css, index.js or both. JavaScript runs as a function body in an isolated world on route entry and may return a cleanup function. Keep it small. The conservative checks reject CSS at-rules and remote resources. Some pages may block added styles.
- Run `npm run audit:security` or `npm run check` to stage, inspect and test without publishing. Both launch a temporary headless Brave profile. `npm test` runs just the Node regression tests.
- Follow the [security checklist](SPEC.md#security-review-before-installation-and-every-release). Compare all build inputs with the source in the last snapshot identified by .chromex/current.json. Diagnose failures and fix unsafe changes. After reviewing the exact source, record findings and fixes with `npm run review -- HASH "Review notes"` using the full source hash from the audit.
- Run `npm run deploy`. This repeats checks, requires matching review notes and publishes the checked files to dist. Changed inputs require a new review. Keep .chromex local and private. It contains reports, source snapshots and rollback state.
- Run `npm run rollback` to rebuild the previous distinct reviewed source with the current tooling. The working source stays unchanged. If a release appears unsafe, disable Chromex and refresh affected tabs first.

## Limits

The checks use pattern matching, controlled manifest generation, file hashes, regression tests and a browser smoke test. Review notes are a local record. Anyone able to rewrite the project and local state can also rewrite that record. Review site code and tooling manually. The build rejects declared dependencies pending an advisory scanning workflow. Browser tests cover the popup and initial permissions. Route handling, permission revocation and reload logic also have simulated tests. Verify real site behavior, permission prompts and automatic pickup in the installed profile.
