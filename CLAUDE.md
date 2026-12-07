# CLAUDE.md

DocManS (legacy name RTMS): internal research-management system for Học viện Quân y. All users, UI copy and docs are Vietnamese; keep English only for identifiers, paths and commands. Domain terms are fixed in `CONTEXT.md`.

## Commands

```bash
npm test                 # builds the API first; tests import compiled code from dist/
npm run build:api && node --test tests/<file>.test.mjs   # one test file
npm run typecheck        # also what `npm run lint` runs; there is no ESLint
npm run dev:api          # no watch mode: rerun after every API edit
npm run dev:web          # Next.js on :3000
docker compose up -d postgres minio && npm run db:setup  # *-db tests need this
```

Dev logins: `docs/development/auth-seed-users.md`.

## Judgment calls the checks cannot make

- **Authorization**: business endpoints are gated by the `assertCanX` helpers in `apps/api/src/proposals-shared/proposal-access.ts` (throw `ForbiddenException`), not by `permission-policy.ts`. When roles, scopes or workflow states change, update `docs/permission-matrix.md` in the same change.
- **Validation**: a DTO is a plain shape; a sibling `xxxPipe` const validates it via `proposals-shared/proposal-validation.ts` and throws `BadRequestException` with a Vietnamese message. Bind per parameter: `@Body(xxxPipe)`.
- **Mutations and auth events** are recorded through `AuditLogService`.
- **Web**: `app/*/page.tsx` renders `Breadcrumb` + `PageHeader` + a `"use client"` panel from `components/<feature>/`; the panel owns state and calls the API through `src/lib/*-api.ts`. Visual rules: `docs/ux-design-guidelines.md`.
- **Service tests** build services from `dist/` with hand-written fake Prisma/storage/audit objects. A new Prisma call in a service means extending the fakes in its test file.
- Keep diffs scoped to the request; do not refactor unrelated code.

Issues: GitHub Issues via `gh`; triage labels `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.
