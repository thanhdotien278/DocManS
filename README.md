# DocManS

**DocManS** is an open-source, self-hosted platform for managing scientific research at **academies, universities, colleges, schools, and other educational institutions**. It gives a research-management office one place to run calls for proposals, reviews and councils, approvals, funded projects, student research, researcher profiles, files, and reporting.

DocManS was first built for the research-management office of an academy in Vietnam and is designed to be adapted by any educational institution that needs transparent, accountable research administration. It is free to use, inspect, modify, and contribute to under the MIT License.

## Why DocManS?

In many schools and academies, research administration still depends on spreadsheets, email threads, shared folders, and paper approval chains. That makes it hard to see where a proposal or project stands, keep a reliable review trail, apply access rules consistently, and hand work over when staff change.

DocManS brings this work into a single application that each institution hosts itself. Institutions configure their own organization units, intake periods, catalogs, and councils, while every access decision stays tied to organizational scope, record ownership, team participation, reviewer assignment, and workflow state.

### Open Source Commitment

DocManS is intended to be a community project for the education sector, not software for a single institution. The source code is public under the MIT License, and the project welcomes feedback, deployments, documentation improvements, and code contributions from academies, schools, and individual contributors.

## Features

- **Research proposal lifecycle** — intake periods, drafts, readiness checks, submission, supplement requests, resubmission, versioned files, and a workflow timeline.
- **Review, councils, and approval** — completeness checks, reviewer assignment and evaluation, evaluation councils, and a routed approval chain with signed decisions on topic and funding.
- **Project lifecycle** — milestones and progress reports, change and extension requests, ethics (IRB) dossiers, acceptance councils, funding (grant, disbursement, settlement), liquidation, and closure.
- **Student research** — a yearly period run by a responsible staff member; students self-register, form a team under one leader, upload documents until the deadline, and receive a score and award.
- **Researcher profiles** — scientific CVs with education, work history, publications, and a printable CV in Vietnamese and English.
- **Dashboard and reports** — analytics with drill-down, Gantt view, project health, and spreadsheet export.
- **Role- and scope-aware access** — every action is authorized by system role, organization scope, ownership, project participation, reviewer assignment, and workflow state.
- **Notifications** — in-app notifications for workflow events and HTML email for account and password flows.
- **Administration and audit** — users, organization units, catalogs, and configuration, with an audit log of authentication events and data changes.
- **Files and object storage** — validated uploads stored in S3-compatible MinIO.

The user interface is currently in Vietnamese. Translations are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Architecture Overview

DocManS is an Nx workspace with separate web and API applications. The web application communicates with the API over HTTP. The API applies authentication, authorization, validation, workflow rules, and audit logging before it accesses PostgreSQL or object storage.

```text
Browser
  │
  ├── Next.js web application
  │       │
  │       └── NestJS API
  │              ├── PostgreSQL via Prisma
  │              ├── MinIO object storage
  │              └── Session, authorization, workflow, and audit services
  │
  └── Optional Nginx reverse proxy
```

The authorization model is intentionally record-aware: a broad platform role alone does not automatically grant access to institutional research data.

DocManS ships with ten system roles modelled on a typical research-management structure in an academy or university: system administrator, institution leadership (director, deputy director for science, oversight), the research-management office (head, deputy head, staff), the research board head, internal researchers, and external researchers. An eleventh role, student, is limited to student research. Proposals are routed staff → board head → office head → leadership, and only the director approves topics, funding, and liquidation. The full rules are in the [permission matrix](docs/permission-matrix.md).

Seeded local accounts for each role are listed in [docs/development/auth-seed-users.md](docs/development/auth-seed-users.md). To set DocManS up for your own academy or school, read [Adapting DocManS for another institution](docs/adapting-docmans.md).

## Technology Stack

| Area | Technology |
| --- | --- |
| Frontend | Next.js 16, React 19, TypeScript |
| Backend | NestJS 11, TypeScript |
| Database | PostgreSQL 16, Prisma |
| Object storage | MinIO (S3-compatible) |
| Infrastructure | Docker Compose, Nginx, Node.js 22 |
| Workspace | Nx, npm |

## Screenshots

Captured from a local installation with seeded data only.

**Dashboard**: research statistics with filters, KPI cards, and project health trends.

![Dashboard with research statistics and KPI cards](docs/images/dashboard.png)

**Proposal list**: proposals by intake period, responsible officer, schedule, funding, and status.

![Proposal list](docs/images/proposals.png)

**Proposal detail**: proposal status, submitted versions, and submission history.

![Proposal detail](docs/images/proposal-detail.png)

**Project detail**: an approved project with milestones, deadline, and members.

![Approved project detail](docs/images/project-detail.png)

**Administration**: organization units used to scope data access.

![Organization unit administration](docs/images/admin-units.png)

### Demo accounts by role

The seed creates one or more accounts for every system role. All use the password `1234`. They are for local development only, so never use them in production. See [`docs/development/auth-seed-users.md`](docs/development/auth-seed-users.md) for scope and responsibilities.

| Role | System role | Username |
| --- | --- | --- |
| Quản trị hệ thống | `SYSTEM_ADMIN` | `admin` |
| Lãnh đạo phê duyệt (Giám đốc) | `LEADERSHIP_APPROVAL_AUTHORITY` | `director` |
| Phó Giám đốc phụ trách Khoa học | `SCIENCE_DEPUTY_DIRECTOR` | `deputysci` |
| Lãnh đạo giám sát nghiên cứu | `RESEARCH_OVERSIGHT_AUTHORITY` | `oversight` |
| Trưởng phòng quản lý khoa học | `RESEARCH_MANAGEMENT_HEAD` | `rmhead` |
| Phó phòng KHQS | `RESEARCH_MANAGEMENT_DEPUTY_HEAD` | `rmdeputy` |
| Trưởng ban QLKH | `RESEARCH_BOARD_HEAD` | `boardhead` |
| Chuyên viên quản lý khoa học | `RESEARCH_MANAGEMENT_STAFF` | `rmstaff1`, `rmstaff2` |
| Người dùng nghiên cứu nội bộ | `RESEARCHER_INTERNAL_USER` | `pi1`, `int1`–`int3` |
| Nhà nghiên cứu bên ngoài | `EXTERNAL_RESEARCHER_USER` | `ex1`–`ex3` |
| Sinh viên | `STUDENT_USER` | `sv01`–`sv03` |

### Screens by role

Each role sees its own navigation and workspace.

**Internal researcher** (`pi1`): own proposals with role, responsible officer, and status.

![Internal researcher: my proposals](docs/images/role-researcher.png)

**Student researcher** (`sv01`): the yearly student research round and the group's topic.

![Student researcher workspace](docs/images/role-student.png)

**External reviewer** (`ex1`): proposals the user was invited to review.

![External reviewer: review invitations](docs/images/role-external-reviewer.png)

**Research management staff** (`rmstaff1`): intake periods with scope, required files, and status.

![Research management staff: intake periods](docs/images/role-research-staff.png)

**Director** (`director`): funding report across all units.

![Director: funding report](docs/images/role-director.png)

**System administrator** (`admin`): system roles.

![System administrator: system roles](docs/images/role-system-admin.png)

## Getting Started

### Prerequisites

- Git
- [Node.js 22 LTS](https://nodejs.org/en/download) (22.12 or later in the 22.x series) and npm 10 or later for running the applications on your machine
- [Docker Desktop](https://docs.docker.com/get-started/get-docker/) for Windows, macOS, or Linux, or Docker Engine with the Compose plugin on Linux

Download Docker for your operating system, complete the installer, and start Docker Desktop before continuing. On Windows, follow the installer's WSL 2 setup instructions and use a WSL terminal for the commands below. On macOS/Linux, use your terminal. Run all project commands from the repository root.

Check that the tools are available and Docker is running:

```bash
git --version
node --version
npm --version
docker --version
docker compose version
docker info
```

Choose either **Running locally** (Docker for PostgreSQL/MinIO, Node.js on your machine for API/web) or **Docker Deployment** (all services in Docker). Do not run both at once because they use the same ports.

### Installation

Clone the repository and install dependencies:

```bash
git clone https://github.com/thanhdotien278/DocManS.git
cd DocManS
npm ci
cp .env.example .env   # production; dev local: tạo .env.local theo khối cuối .env.example (ghi đè .env)
```

If you already cloned the repository, use the update instructions below instead. Copy `.env.example` only on first setup; keep your existing `.env` / `.env.local` when updating. For the all-Docker route, host Node.js/npm and `npm ci` are optional because the containers install dependencies.

### Environment variables

Start with [`.env.example`](.env.example). The local configuration includes these common settings:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | API URL used by the web application |
| `API_PORT` | API listener port |
| `DATABASE_URL` | PostgreSQL connection string |
| `WEB_ORIGIN` | Allowed web origin for the API |
| `MINIO_ENDPOINT`, `MINIO_PORT` | MinIO connection details |
| `MINIO_BUCKET_NAME` | Bucket used for uploaded files |
| `FILE_MAX_UPLOAD_BYTES` | Maximum upload size |
| `FILE_ALLOWED_EXTENSIONS` | Allowed file extensions |
| `INSTITUTION_NAME`, `INSTITUTION_SHORT_NAME`, `INSTITUTION_OFFICE_NAME` | Institution name, abbreviation used in document numbers, and research office name. Empty keeps the original defaults. The web app reads the same values as `NEXT_PUBLIC_INSTITUTION_*` at build time (see [Adapting DocManS](docs/adapting-docmans.md#5-institution-name-and-branding)) |

The example values are for local development only. Use institution-managed secrets and secure infrastructure settings in shared or production environments.

### Running locally

1. Download the PostgreSQL and MinIO images, then start the services and wait for PostgreSQL to become healthy:

   ```bash
   docker compose pull postgres minio
   docker compose up -d --wait postgres minio
   docker compose ps
   ```

2. Apply database migrations and seed local development data:

   ```bash
   npm run db:setup
   ```

   This generates the Prisma client, applies pending migrations, and runs the seed script. Use the `localhost` database and MinIO settings from `.env.example` for this route. To rerun only the seed after changing catalogs or development fixtures:

   ```bash
   npm run prisma:seed
   ```

   Seed data is intended for local development and can update existing seeded records; it is not a database restore or a production initialization procedure.

3. In separate terminals, start the API and web application:

   ```bash
   npm run dev:api
   ```

   ```bash
   npm run dev:web
   ```

Open <http://localhost:3000>. The API health endpoint is available at <http://localhost:4000/api/v1/health>.

Keep both terminals open. The API command builds and starts the server without a file watcher; restart it after API changes. Stop each application with `Ctrl+C`, then stop PostgreSQL and MinIO with `docker compose stop postgres minio`.

Development accounts and local troubleshooting notes are documented in [docs/development/auth-seed-users.md](docs/development/auth-seed-users.md). Never use these accounts or their default credentials outside a local development environment.

### Pulling updates

Stop the local API/web processes before updating. Commit or stash your own changes first, then update your current branch from its configured upstream:

```bash
git status
git pull --ff-only
npm ci
docker compose up -d --wait postgres minio
npm run db:setup
```

Compare `.env.example` with your `.env.local` for newly added settings, then restart `npm run dev:api` and `npm run dev:web` in separate terminals. If Git reports diverged branches, resolve that before continuing; do not discard local changes to force the pull.

### Verification

```bash
npm run typecheck
npm test
npm run build
```

## Docker Deployment

After cloning the repository and creating `.env`, download the images and start the complete local Docker environment with PostgreSQL, MinIO, API, web application, and Nginx:

```bash
docker compose pull
docker compose up -d
docker compose logs -f api web
```

The API container runs `npm install`, `npm run db:setup` (migrations and seed), and then `npm run dev:api` automatically. The web container installs dependencies and starts Next.js. Wait for both applications to start; the first run can take several minutes. `Ctrl+C` exits the log view while containers keep running.

Compose supplies the internal `postgres` and `minio` hostnames for the API, so you do not need to change your host `.env` connection URLs. To rerun only the seed in this route:

```bash
docker compose exec api npm run prisma:seed
```

Available endpoints:

- <http://localhost:3000> — web application
- <http://localhost:4000/api/v1/health> — API health check
- <http://localhost:8080> — web application through Nginx
- <http://localhost:9001> — MinIO Console

Stop the environment with:

```bash
docker compose down
```

This keeps the database and uploaded files in Docker volumes. Do not add `-v` unless you intend to delete that local data.

To pull code updates for the all-Docker route, commit or stash local changes, then run:

```bash
docker compose down
git pull --ff-only
docker compose pull
docker compose up -d
docker compose logs -f api web
```

Check `.env.example` for new settings before starting the containers. The API startup applies migrations and reruns the seed.

### Troubleshooting startup

- **Cannot connect to the Docker daemon:** start Docker Desktop or the Docker Engine service, then retry `docker info`.
- **Port already in use:** stop the conflicting process/container. This setup uses ports `3000`, `4000`, `5432`, `9000`, `9001`, and, for Nginx, `8080`.
- **Database connection fails:** run `docker compose ps` and `docker compose logs postgres`. Host-run commands use `localhost:5432`; commands inside the API container use `postgres:5432`.
- **Migration fails or a database column is missing:** inspect `npm run prisma:deploy` output and `npx prisma migrate status --schema apps/api/prisma/schema.prisma` (prefix with `docker compose exec api` for the Docker route). Resolve the reported migration issue before seeding; do not reset a database containing data you need.
- **Browser shows `Failed to fetch`:** check the API terminal or `docker compose logs api`, then open the API health endpoint above. Confirm `NEXT_PUBLIC_API_BASE_URL` matches the API address.

The provided Compose configuration is a development starting point. Before a production deployment, review secrets, TLS termination, database backups, storage retention, trusted proxy settings, and institution-specific access policies.

### Triển khai production từ GHCR

Khi đẩy tag ổn định dạng `vX.Y.Z`, GitHub Actions xuất bản hai image `docmans-api` và `docmans-web` cho `linux/amd64`. Sau khi kiểm tra API và trang đăng nhập qua Nginx, workflow gắn thêm tag `vX.Y` và `latest`. Dùng tag đầy đủ để cố định phiên bản triển khai.

Từ thư mục gốc của bản phát hành, dùng Docker Compose v2.24.4 trở lên. Sao chép `.env.example` thành `.env` khi cài mới, điền tên miền, thông tin PostgreSQL/MinIO, `CSRF_SECRET` và token Cloudflare Tunnel. Đặt `DOCMANS_VERSION` trong `.env` bằng tag đã xuất bản. Giữ cả hai tệp Compose cùng thư mục `nginx/` và `scripts/minio-init.sh`. Nếu package GHCR là riêng tư, đăng nhập bằng `docker login ghcr.io` với quyền đọc package.

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.ghcr.yml pull
docker compose -f docker-compose.prod.yml -f docker-compose.ghcr.yml up -d --no-build
```

Next.js nhúng các biến `NEXT_PUBLIC_*` vào mã trình duyệt lúc build. Image Web trên GHCR dùng `NEXT_PUBLIC_API_BASE_URL=/api/v1` để trình duyệt gọi API trên cùng tên miền qua Nginx và dùng nhận diện đơn vị mặc định. Đổi `.env` rồi khởi động lại container không cập nhật các giá trị đã nhúng. Để dùng URL API khác hoặc đổi nhận diện, đặt `NEXT_PUBLIC_API_BASE_URL` và các biến `INSTITUTION_NAME`, `INSTITUTION_SHORT_NAME`, `INSTITUTION_OFFICE_NAME` trong `.env`, rồi chạy `docker compose -f docker-compose.prod.yml up -d --build`. Compose truyền nhóm `INSTITUTION_*` cho API lúc chạy và cho Web qua các build arg `NEXT_PUBLIC_INSTITUTION_*`.


## Project Structure

```text
apps/
  web/                    Next.js application
  api/                    NestJS API and Prisma schema
packages/
  contracts/              Shared API contracts
  permissions/            Shared permission types
  validation/             Shared validation utilities
  ui-tokens/              Shared UI tokens
docs/                     Project and contributor documentation
tests/                    Node.js test suites
docker-compose.yml        Local Docker services
```

## Roadmap

See [ROADMAP.md](ROADMAP.md) for current, next, and later work, with links to the issues that track it. If your institution has a workflow or integration need, please open an issue before starting a large change so the community can discuss the best shared approach.

## Community and Contributions Welcome

DocManS benefits from the experience of research administrators, lecturers, investigators, reviewers, designers, and software contributors. You do not need to write code to help: workflow feedback, documentation corrections, reproducible bug reports, accessibility reviews, translations, and deployment notes are all valuable contributions.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, project conventions, required checks, and pull request process. Release history is in [CHANGELOG.md](CHANGELOG.md). Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

Please keep contributions respectful, evidence-based, and mindful of the security and privacy expectations of research organizations.

## Security

Do not report security vulnerabilities in a public issue. See [SECURITY.md](SECURITY.md) for supported versions and how to report privately through GitHub.

## Citation

If you use DocManS in research or a publication, GitHub's **Cite this repository** button uses [CITATION.cff](CITATION.cff).

## License

DocManS is licensed under the [MIT License](LICENSE). You may use, modify, and distribute the project under its terms. Third-party dependencies remain subject to their own licenses.

## Acknowledgements

DocManS is informed by the everyday work of research administration teams, investigators, reviewers, and technical staff in academies, universities, and schools. Thank you to everyone who shares workflow feedback, tests the software, improves the documentation, and contributes code.
