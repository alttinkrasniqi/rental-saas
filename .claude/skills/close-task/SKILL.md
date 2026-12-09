---
name: close-task
description: End-of-task routine: update the living docs, report honestly, and say whether to continue here or start a fresh session. Use when a feature or PR is done.
---

1. Update only what changed: `docs/backlog.md` (status), `docs/quality/known-issues.md`,
   `docs/product/feature-inventory.md`, `docs/engineering/database.md` if schema changed.
2. Report in plain language: what changed, what was verified (real results), what was NOT verified, what the
   founder must do (and why). Keep it short; detail lives in the PR/doc.
3. Fresh session advice: recommend a new session when a PR is merged, the topic changes, or the conversation has
   passed roughly 150 tool calls or many large file reads. Leave state in the backlog/PR, not only in chat.
4. Save to memory only non-obvious founder preferences or decisions, never what the repo already records.
