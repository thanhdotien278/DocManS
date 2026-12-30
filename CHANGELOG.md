# Changelog

All notable changes to DocManS are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- [English guide to selecting a proposal team](docs/huong-dan-su-dung/chon-thanh-vien-de-tai.en.md), linked to the Vietnamese version.
- Members responsible for a milestone, including internal and external researchers, can record its completion percentage.
- The Research Board Head can assign and revoke proposal management officers.

### Changed

- **IRB seat conflicts:** by default a Director or Deputy Director holding an IRB council seat can no longer sign that project's other submissions, and a Deputy Head or Oversight Authority can neither be invited to an IRB council nor read the ethics dossier through a seat. System administrators can allow either in the system parameters.
- **Breaking:** organization units no longer grant or block anything, including sign-in; a unit only records where someone works and feeds filtering and statistics. To block a person, lock the account.
- Deputy Head and Oversight Authority can view every project; system administrators, Head and Staff can manage every researcher profile; bulk officer assignment covers the whole institution.
- Intake periods are always institution-wide; the unit selector was removed (the database columns are kept but no longer read).

### Fixed

- `scripts/backup-pm2.sh` and `scripts/restore-pm2.sh` back up and restore a pm2 (non-Docker) server.
- `scripts/restore.sh` works on a new server and over a database with extra schemas, and holds the deploy lock while it runs; backups are kept out of the Docker build context and git.
- Deputy Head sees funding totals but not per-project amounts, and can read the ethics dossier of a project they lead.
- The holder of the only approval step can no longer be invited to that project's IRB council.

### Security

- Overrode `mysql2` to `>=3.25.0` (GHSA-f763-mv98-7rv9).

### Upgrade notes

- Run `npm run prisma:deploy` before starting the API (milestone progress migration).
- Before deploying, review active accounts that have no active organization unit: they can sign in again. Lock any that should stay out.
- Intake periods that were limited to selected units open to everyone.

## [2.0.0] — 2026-12-10

### Added

- **IRB (Ethics) Council workflow:** data models and immutability triggers, council formation with pre-establishment data masking, member reviews, immutable secretary conclusion, certificate issuance and Word export, supplement requests and resubmission, plus leadership approval queue, dashboard, and notifications.
- **Opt-in OpenAPI / Swagger documentation:** `/api/docs` (enabled only when `SWAGGER_ENABLED=true`, off by default) and DB-less `npm run openapi:export` (#85, #118).
- **Management portfolios:** portfolio CRUD, auto-assignment, bulk assignment, and dedicated reviews tab.
- **Scientific & related documents:** validity tracking, document versioning, centralized lookup tab for projects and conferences, and SSE real-time updates.
- **Pre-built GHCR images:** version tags (`v*`) publish `docmans-api` and `docmans-web` images to GHCR, and `docker-compose.ghcr.yml` runs a release from them (#84, #105).

### Changed

- **Breaking:** when `INSTITUTION_NAME`, `INSTITUTION_SHORT_NAME` and `INSTITUTION_OFFICE_NAME` are unset or empty, the API and web app now fall back to the neutral `DocManS Research Institute` / `DOCMANS` / `Research Management Office` instead of legacy built-in institution names (#83, #104).
- Derived decision templates and modal titles from configured `INSTITUTION_*` settings (#103, #114).
- Added the `clarity` institutional UI theme and refined role navigation and shell UX.
- Neutralized remaining legacy institution placeholders, documentation examples, and test fixtures across UI, docs, and tests.

### Fixed

- Prioritized primary organization scope in auth user unit resolution, fixed missing module imports in `DocumentRealtimeModule`, hardened leadership conflict checks, stabilized SSE/DB tests, and cleaned up type-looseness casts.

### Security

- Patched transitive advisories via npm `overrides` (`minimatch` #116; `exceljs` `unzipper` and `archiver-utils` `glob` #117) and updated npm, GitHub Actions, and Docker dependencies (#100, #101, #102, #112).

### Documentation & Maintenance

- Added `ROADMAP.md`, `CITATION.cff`, `docs/openapi.md`, `.github/CODEOWNERS`, `.github/dependabot.yml`, and updated README screenshots (#82).

### Upgrade notes

- Run `npm run prisma:deploy` before starting the API (new migrations add management portfolios, scientific document versions, related documents, and the IRB council workflow).
- Deployments that previously relied on the legacy built-in institution defaults must set all three `INSTITUTION_NAME`, `INSTITUTION_SHORT_NAME`, and `INSTITUTION_OFFICE_NAME` values in `.env` and rebuild the web image. Otherwise new decision numbers use the `DOCMANS` suffix and titles, emails, and exports show the placeholder names.

## [1.3.1] — 2026-11-29

### Fixed

- **Scientific conferences API:** `ConferencesModule` was never registered in the API, so every `/api/v1/conferences` route returned 404 in 1.2.0 and 1.3.0, and the conference pages could not load data. The module is now registered, and a database-backed test checks the conference routes.

### Security

- Patched transitive dependencies through npm `overrides`: `effect` 3.22.x (ReDoS, via `prisma`) and `uuid` 11.1.1 (buffer bounds check, via `exceljs`). This change already shipped in 1.3.0 but was missing from its notes. Advisories for `decode-uri-component` and `stream-json` under `minio` 8.0.7 remain: their patched releases break minio, and the affected code paths are not used.

### Documentation

- The README lists a demo account for every system role and shows screenshots per role. This also shipped in 1.3.0.

## [1.3.0] — 2026-11-29

### Added

- **English interface:** a VI/EN switch at the top right of the app and on the login page. Vietnamese stays the default, and the choice is saved per browser in the `rtms_lang` cookie. Navigation, page titles, login, shared UI, the feature panels, and catalog options (academic rank, degree, research field) are translated. API messages, date and number formats, and exported documents remain Vietnamese.

## [1.2.0] — 2026-11-29

### Added

- **Scientific conferences:** conference lifecycle, guest invitations, paper submissions with versioned files and authors, program schedule, proceedings, statistics, and a conference report. Researchers get a "My conferences" page.
- **Two-step login by email OTP:** set `LOGIN_OTP_MODE=required-roles` to require a one-time code for administrator and leadership accounts. Enable it only after SMTP works. The default is `off`.
- **Operations:** `/api/v1/health` and `/api/v1/health/ready` endpoints, structured JSON logging (`LOG_REQUESTS`), backup, restore, TLS, and MinIO init scripts, and an optional least-privilege MinIO account for the API (`MINIO_APP_ACCESS_KEY`, `MINIO_APP_SECRET_KEY`).
- **CI:** GitHub Actions run repo hygiene checks, migrations on an empty database, typecheck, the type-looseness guard, tests, the web build, and the production image build.
- **Configurable branding:** institution name, short name, and research office name come from `INSTITUTION_NAME`, `INSTITUTION_SHORT_NAME`, and `INSTITUTION_OFFICE_NAME` (web: `NEXT_PUBLIC_INSTITUTION_*` at build time). They apply to page titles, emails, exported reports and decisions, and document number suffixes. Defaults keep the original values.
- **Documentation:** code of conduct, issue forms, pull request template, a guide for adapting DocManS to another institution, the release process, and README screenshots.

### Changed

- Upgraded Next.js from 15 to 16. `middleware.ts` is renamed to `proxy.ts`.
- A single `.env` now holds production configuration. `.env.prod.example` is gone, and `.env.example` is the template. Local development overrides go in `.env.local`.
- Seed accounts and sample names are anonymized. The production domain is removed from the repository.
- Dependency updates: nodemailer 10, axios, form-data, follow-redirects, tmp, brace-expansion, js-yaml, minimatch, and Nx.

### Security

- In production, the session cookie is `__Host-` prefixed, and every cookie-authenticated mutation requires an `X-CSRF-Token` signed with `CSRF_SECRET`.
- A Content Security Policy with a per-request nonce (`CSP_MODE`: `report-only`, `enforce`, or `off`) and a `csp-report` endpoint.
- File uploads are streamed and validated before storage.

### Upgrade notes

- Run `npm run prisma:deploy`. New migrations add login OTP challenges and the conference tables.
- Set `CSRF_SECRET` (at least 32 characters, for example `openssl rand -base64 32`). Without it, the API uses a per-process random key, and users must reload the page after every restart.
- Production users must sign in again once, because the session cookie name changed.
- Copy any settings from the old `.env.prod` into `.env`, then start with `docker compose --env-file .env -f docker-compose.prod.yml up -d --build`.

## [1.1.0] — 2026-11-27

First public release on GitHub. Versions 1.0.0 and 1.0.1 were internal deployment builds and were not published in this repository.

### Added

- **Research proposals:** intake periods, drafts, readiness checks, submission, supplement requests, resubmission, versioned files, and a workflow timeline.
- **Review and approval:** proposal completeness checks, reviewer assignment and evaluation, evaluation councils, and a routed approval chain (staff → board head → department head → leadership) with signed decision packages for topic and funding.
- **Project lifecycle:** milestones and progress reports, change and extension requests, ethics (IRB) dossiers, acceptance dossiers and acceptance councils, funding (grant, disbursement, settlement with invariant checks), liquidation, and closure.
- **Researcher profiles:** scientific CV with education, work history, research experience, publications, change history, and a printable CV form in Vietnamese and English.
- **Student research:** yearly periods, two-step student registration, teams, document upload until the deadline, scoring, and awards.
- **Documents & forms** library for institutional templates.
- **Dashboard and reports:** analytics with drill-down, Gantt view, project health snapshots, and spreadsheet export.
- **Notifications:** in-app notifications for workflow events and HTML email for account activation, approval, and password reset.
- **Accounts and administration:** ten system roles with organization scopes, self-registration by email, self-service password reset, user, catalog, and configuration management, and an audit log.
- **Operations:** Docker Compose for development and production, nginx reverse proxy, Prisma migrations, and a seed snapshot for local data.

### Security

- Hardened authentication, file handling, and nginx configuration.
- File uploads are checked against allowed extensions, size limits, MIME type, and file signature.

[Unreleased]: https://github.com/thanhdotien278/DocManS/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/thanhdotien278/DocManS/compare/v1.3.1...v2.0.0
[1.3.1]: https://github.com/thanhdotien278/DocManS/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/thanhdotien278/DocManS/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/thanhdotien278/DocManS/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/thanhdotien278/DocManS/releases/tag/v1.1.0
