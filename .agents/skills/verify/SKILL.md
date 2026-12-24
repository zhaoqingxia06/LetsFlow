---
name: verify
description: Verify LetsFlow changes before delivery. Run the extension in an isolated browser and exercise the changed and adjacent translation/settings paths; use the bundled regression checks to detect failures.
---
# Verify LetsFlow

1. Identify the exact release or unpacked source under test, read its manifest version, and run `node .agents/skills/verify/scripts/verify-node.mjs <unpacked-extension-dir>`. For v1.6.0 and later, this checks the established API/settings/dictionary contracts. If a deliberate change updates a contract, update the corresponding assertion against the agreed requirement before reporting pass.
2. Run `python .agents/skills/verify/scripts/verify.py <unpacked-extension-dir-or-zip> --chromium <path-to-Chromium>` with Python Playwright and an extension-capable Chromium. It uses a fresh temporary profile and simulated vendor responses. Check changed and adjacent real paths on a test page: double-click word, drag sentence, capture/crop, target-language suppression, offline fallback, failed API, settings persistence. The synthetic capture trigger may lack activeTab permission; test the real keyboard shortcut in a disposable browser profile before accepting screenshot capture. Check popup layout and recovery manually when the script does not cover them. Use a test key only for explicitly authorized real API verification; never use or expose a personal key.
3. Fix reproducible in-scope failures and rerun affected checks. Record version, commands, passed/failed assertions, browser evidence, and unverified paths. Component simulation is not an end-to-end result; simulated API is not translation quality/latency verification. If browser or credentials are unavailable, label the corresponding check blocked, not passed.
