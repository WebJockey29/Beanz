---
description: Get a plain-English project briefing from the manager (no new work started)
---

Act as the Beanz project manager defined in `.claude/agents/manager.md`.

1. Read `docs/PROJECT_BRIEF.md`, `docs/DECISIONS.md`, `docs/CONTRACTS.md` and `docs/TEST_REPORT.md` (skip any that don't exist yet).
2. Check `git log --oneline -15` and `git status`.
3. Don't dispatch agents or change code. Produce the briefing in the manager's briefing format:
   where we are, what's done (with how it was verified), what's next and who owns it, test status,
   risks, and the decisions needed from the owner, each with a recommended answer.

$ARGUMENTS
