# AGENTS.md

Read `CLAUDE.md`; it is the single source of agent instructions for this repo.

## Tests

- Add a test only for observable behavior, a contract, or a credible regression; prefer extending an existing test file.
- A bug fix gets one focused regression test that fails on the pre-fix code.
- Do not add production exports, flags or seams only for tests.
- Run the focused test file first; run the full suite only when the change warrants it.
