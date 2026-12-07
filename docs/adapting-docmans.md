# Adapting DocManS for another institution

DocManS was built for the research-management office of one Vietnamese military medical academy, but the workflow it models (proposal intake, review, approval, project tracking, acceptance, liquidation) is common to most academies, universities, and schools. This guide lists what you configure after installation, what is fixed by design, and what is still hard-coded.

Install and seed the system first by following **Getting Started** in the [README](../README.md). Everything below assumes you are signed in as a system administrator (`SYSTEM_ADMIN`).

## 1. Configure after install

### Organization units and positions

Open **Đơn vị** (`/units`). Units form a tree (`OrganizationUnit.parentId`) and each unit has a **code** and a **type**:

| Type | Meaning | Positions available |
| --- | --- | --- |
| `INSTITUTE` | Viện / institute | Giám đốc (1), Phó Giám đốc (up to 5) |
| `DEPARTMENT` | Phòng / office | Trưởng phòng (1), Phó phòng (up to 2) |
| `FACULTY` | Khoa / faculty | Trưởng khoa (1), Phó khoa (up to 2) |
| `DIVISION` | Bộ môn / division | Chủ nhiệm (1), Phó chủ nhiệm (up to 2) |
| `OTHER` | anything else | none |

- **Unit codes matter.** The proposal code is `<year>-<host unit code>-<sequence>` (see section 4), so choose short, stable codes before the first proposal is submitted.
- **Positions are display-only.** A position appears next to the holder's name and in exported documents; it never grants permission. Access comes from the system role and organization scope (section 2).
- The seed loads the original academy's unit list from `apps/api/prisma/hvqy-organization-units.json`. For a new deployment, replace that file with your own units before running `npm run db:setup`, or edit the units in the UI afterwards. Keep the `EXT` unit (Đơn vị ngoài): external researchers are attached to it.
- Position types and limits live in `apps/api/src/organization/unit-positions.ts`.

### Users and organization scopes

Open **Người dùng** (`/users`). Each account has exactly one system role and zero or more organization scopes. Scoped roles (research-management staff, unit-level readers) only see records whose host unit is inside their scope. Self-registration requests appear under **Yêu cầu đăng ký** (`/registration-requests`) once enabled (see system parameters).

### Catalogs

Open **Danh mục** (`/catalogs`). Catalog items are code/name pairs grouped by type:

| Catalog type | Used for |
| --- | --- |
| `research-field` | Research fields on proposals and researcher profiles |
| `academic-rank` | GS., PGS. on CVs and documents |
| `academic-degree` | TS., ThS., BSCKI, BSCKII on CVs and documents |
| `proposal-type` | Proposal type on intake |
| `proposal-nature` | Nature of the topic (seeded: military, civil) |
| `priority` | Priority level of a proposal |
| `report-type` | Progress report types |
| `scoring-criterion` | Criteria reviewers score against |

Replace the seeded values with your institution's lists. Items in use are soft-deleted (deactivated), not removed. The academic-title abbreviations printed on documents (`GS.`, `PGS.`, `TS.`…) are mapped from catalog codes in `formatAcademicTitleFromProfile` (`apps/api/src/proposals-shared/document-number.ts`).

### System parameters

Open **Cấu hình hệ thống** (`/system-settings`). Values are validated on save.

| Key | Default | Purpose |
| --- | --- | --- |
| `session_timeout_minutes` | `720` | Session lifetime, 15–1440 minutes |
| `file_max_upload_mb` | `10` | Upload size cap; cannot exceed `FILE_MAX_UPLOAD_BYTES` from the environment |
| `self_registration_enabled` | `false` | Let researchers request an account by email |
| `student_registration_enabled` | `false` | Let students request an account |
| `participant_policy` | all `pi: true, view: false, manage: false` | Whether research-office roles (TP, TB, CV) may lead or join proposals, see management data on them, and manage records they take part in |
| `ui_theme` | `classic` | Interface layout: `classic`, `workspace`, `guided`, `academy` |

Notification templates (`user_created`, `researcher_account_activation`) are edited on the same screen. Email delivery needs the `SMTP_*` variables in `.env`; see `.env.example`.

## 2. The ten system roles

DocManS assumes a research-management structure with institution leadership, one research-management office, and researchers. Map your own titles onto these roles:

| Role code | Original title | Typical equivalent elsewhere |
| --- | --- | --- |
| `SYSTEM_ADMIN` | Quản trị hệ thống | IT / system administrator (no research data access beyond admin screens) |
| `LEADERSHIP_APPROVAL_AUTHORITY` | Giám đốc | Rector, president, or director: final approver |
| `SCIENCE_DEPUTY_DIRECTOR` | Phó Giám đốc phụ trách Khoa học | Vice-rector for research: signs on behalf of the director for some procedures |
| `RESEARCH_OVERSIGHT_AUTHORITY` | Phó Giám đốc khác | Other vice-rectors: read-only monitoring |
| `RESEARCH_MANAGEMENT_HEAD` | Trưởng phòng KHQS | Head of the research office |
| `RESEARCH_MANAGEMENT_DEPUTY_HEAD` | Phó phòng KHQS | Deputy head of the research office |
| `RESEARCH_BOARD_HEAD` | Trưởng ban QLKH (one person) | Research-management section lead who checks staff work |
| `RESEARCH_MANAGEMENT_STAFF` | Chuyên viên QLKH | Research-office officers who handle dossiers |
| `RESEARCHER_INTERNAL_USER` | Nhà nghiên cứu nội bộ | Lecturers and researchers |
| `EXTERNAL_RESEARCHER_USER` | Nhà nghiên cứu bên ngoài | Collaborators from other organizations |

An eleventh role, `STUDENT_USER`, is limited to student research. Record-level roles (principal investigator, secretary, member, reviewer, council member, IRB member, responsible officer) are not account roles: they come from the user's relationship with a specific proposal, project, or council. The full rules are in the [permission matrix](permission-matrix.md).

If your institution has no separate board head or deputy head, you can leave those roles unassigned, but the approval chain still passes through them (section 3).

## 3. Approval routing and councils

**Fixed by the permission matrix.** These rules are enforced in code (`assertCan*` helpers in `apps/api/src/proposals-shared/proposal-access.ts` and the approvals module), not configured:

- Formal submissions (tờ trình) are routed **staff → board head → office head → leadership**. Each step can approve or return.
- Only the director (`LEADERSHIP_APPROVAL_AUTHORITY`) approves topics and funding, contract liquidation, and funding increases.
- Evaluation councils, IRB councils and certificates, acceptance councils, extensions, and adjustments may be signed by the director or the science deputy director.
- Small tasks (completeness check, supplement request, reviewer assignment, progress report review) are done by the responsible staff member without routing.

See section 7.4 of the [permission matrix](permission-matrix.md) for the full list. Changing the chain means changing code and updating that document in the same pull request; open an issue first.

**Configurable per record.**

- Intake periods (`/proposal-intake-periods`): open and close dates, host units, and the responsible staff member, who is then assigned to every proposal submitted in that period.
- Reviewers and council members are invited per proposal or project from any account with a scientific CV, and must accept the invitation.
- Council chair, secretary, and members are chosen per council.

## 4. Document numbering and exported formats

Numbers are allocated atomically per scope and per calendar year (Vietnam time) from the `document_number_counters` table, in `apps/api/src/proposals-shared/document-number.ts`:

| Document | Format | Example |
| --- | --- | --- |
| Proposal code | `<year>-<host unit code>-<NNN>` | `2026-KHTH-001` |
| Decision (quyết định), when not typed in manually | `<NNN>/QĐ-<short name>/<year>` | `012/QĐ-HVQY/2026` |
| Liquidation minutes | `<N>/BBTL-<short name>/<year>` | `3/BBTL-HVQY/2026` |

Decision numbers can always be entered by hand; a manually entered number is checked for duplicates and the counter skips it. The short name comes from `INSTITUTION_SHORT_NAME` (section 5).

Exported formats:

- **Word (.docx)** decisions and minutes generated in the browser from `apps/web/src/lib/decision-templates.ts`, `decision-document.ts`, and `word-export.ts`: evaluation council, topic and funding approval, product appraisal, acceptance council. They follow the original academy's administrative layout (national motto, issuing body, legal bases, recipients).
- **Word** periodic research report (`apps/web/src/lib/khqs-report-word.ts`) and **Excel** report tables (`apps/api/src/khqs-reports/khqs-report-excel.ts`).
- **Excel** dashboard exports (`apps/api/src/dashboard/dashboard-export.service.ts`) and conference statistics.
- **Printable scientific CV** in Vietnamese and English from the researcher profile.

The legal bases and template wording reflect Vietnamese regulations and the original institution's forms. Review them with your own records office before issuing documents.

## 5. Institution name and branding

Set these in `.env` before building. Empty values fall back to neutral placeholders, so every deployment should set all three.

| Variable | Default | Used in |
| --- | --- | --- |
| `INSTITUTION_NAME` | `DocManS Research Institute` | Page title and header, email sender and footer, report headers, Word and Excel exports (upper-cased where the form requires it) |
| `INSTITUTION_SHORT_NAME` | `DOCMANS` | Document number suffixes: `QĐ-<short>`, `BBTL-<short>`, `BC-<short>` |
| `INSTITUTION_OFFICE_NAME` | `Research Management Office` | Email sender name, report headers, and the requesting-office line in decision documents |

- The API reads `INSTITUTION_*` at runtime (`apps/api/src/infrastructure/institution.ts`).
- The web app reads `NEXT_PUBLIC_INSTITUTION_*` (`apps/web/src/lib/institution.ts`). Next.js embeds these at build time, so rebuild the web app after changing them. `docker-compose.prod.yml` passes the `INSTITUTION_*` values from `.env` as build arguments, so you set them once. For `npm run dev:web`, put the `NEXT_PUBLIC_INSTITUTION_*` values in `apps/web/.env.local`.
- **Logo**: replace `apps/web/public/logo.png` before building. The path is fixed because the auth proxy only lets that file through to signed-out users.
- Changing the short name affects new numbers only. Numbers already issued are stored as text and stay as they were.

## 6. What is still hard-coded

Các hạng mục sau **không còn** bị gắn cứng (đã xử lý theo issue #103):

- **Căn cứ pháp lý trong quyết định**: `DECISION_BASES` trong `apps/web/src/lib/decision-document.ts` dẫn các văn bản khung chung của Việt Nam và để trống căn cứ quy chế (số/ngày … của &lt;institution&gt;) để nơi ban hành điền khi ký. Không còn trích dẫn quy chế riêng của đơn vị gốc; sửa trực tiếp hằng số nếu đơn vị bạn muốn trích dẫn cố định.
- **Đơn vị đề nghị và các điều khoản thi hành trong quyết định**: lấy theo `INSTITUTION_OFFICE_NAME` ("Thủ trưởng &lt;office&gt;"), đồng nhất với cơ quan được nêu ở các điều thi hành của mẫu quyết định.
- **Tiêu đề hộp thoại**: các hộp thoại quyết định không còn in số hiệu mẫu (ví dụ "Mẫu QĐ 4626/QĐ-HVQY"); mỗi hộp thoại hiện tên văn bản trung tính kèm tên đơn vị đã cấu hình.
- **Tham chiếu mẫu biểu**: bố cục quyết định vẫn mô phỏng các mẫu của đơn vị gốc; lịch sử đó chỉ còn ở comment trong mã nguồn, không xuất hiện trong văn bản sinh ra hay giao diện.

Vẫn còn gắn cứng:

- **Generic wording**: labels such as "Cấp Học viện", "Toàn Học viện", and "Ngoài Học viện" assume the institution is an academy (học viện).
- **Data conventions**: student units are recognised by the `HVQY-HE-` code prefix (`apps/api/src/registration/registration.service.ts`), and proposal codes starting with `HVQY` are classified as military (`apps/web/src/lib/proposal-classification.ts`).
- **Seed data**: `apps/api/prisma/hvqy-organization-units.json` and catalog values in `apps/api/prisma/seed.mjs`.
- **Interface language**: all copy is Vietnamese. An English interface is tracked in [issue #66](https://github.com/thanhdotien278/DocManS/issues/66).

To find the remaining occurrences:

```bash
rg -n "Học viện Quân y|HVQY" apps/api/src apps/web/src
```

If you adapt DocManS for your institution, please share what you had to change in an issue. It helps decide what to make configurable next.
