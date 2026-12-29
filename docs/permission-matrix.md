# Permission Matrix - DocManSystem / RTMS

> Bản tiếng Việt: [`permission-matrix.vi.md`](./permission-matrix.vi.md). Sửa file này thì
> sửa cả bản tiếng Việt trong cùng thay đổi.

> **Cập nhật 18/10/2026 — 10 vai trò hệ thống.** Nguồn quyết định hiện hành là
> ma trận đối chiếu code API ngày 15/10/2026 (bản PDF nội bộ, không phát hành trong repo)
> và tài liệu thiết kế `docs/design/phan-cap-va-trinh-duyet.md` (hiện nằm trên nhánh
> `tuan/DocManS`, chưa merge vào `DocManS`). Khi mâu thuẫn, mục 7 của file này thắng.
>
> Các tài liệu liên quan trong `docs/` đã được đồng bộ sang mô hình 10 vai trò ngày
> 18/10/2026. Code và seed trên nhánh `main` đã có đủ 10 mã vai trò, và PGĐ-KH, PP,
> TB đã được cấp quyền theo mục 7 (xem [`development/auth-seed-users.md`](development/auth-seed-users.md)).
>
> **Cập nhật 17/11/2026 — D-045, vai trò thứ 11 `STUDENT_USER` (SV).** SV chỉ dùng phân hệ Sinh viên
> NCKH; mục "Sinh viên NCKH" cuối file là nguồn chuẩn cho phân hệ này và thay mô hình "giảng viên
> hướng dẫn đăng ký" trước đây ở §7.1 và §9.6. Các bảng 10 cột còn lại không đổi.

## 1. Purpose

This document is the detailed phase 1 permission matrix for DocManSystem / RTMS.
It defines role-based, data-scope, state-based, and audit expectations for
implementation, review, testing, and QA.

Use this document as the source of truth when implementing backend policies,
API guards, UI action visibility, dashboard queries, export queries, file access
flows, workflow transitions, and authorization test cases.

If PRD, requirements, story scope, roles, or workflow states change, this
document must be updated in the same change set.

## 2. Canonical System Roles

Each account has **exactly one** system role. Effective permission additionally
depends on the user's relationship with each
proposal/project (11 record-relationship types; 83 V1 authorization action codes per
the 15/10/2026 code audit).

| Abbr. | Vietnamese title | System role code | Group |
| --- | --- | --- | --- |
| QT | Quản trị hệ thống | `SYSTEM_ADMIN` | Platform |
| GĐ | Giám đốc Học viện | `LEADERSHIP_APPROVAL_AUTHORITY` | Ban giám đốc (BGĐ) |
| PGĐ-KH | Phó Giám đốc phụ trách Khoa học | `SCIENCE_DEPUTY_DIRECTOR` | Ban giám đốc |
| PGĐ-TD | Phó Giám đốc khác, chỉ theo dõi | `RESEARCH_OVERSIGHT_AUTHORITY` | Ban giám đốc |
| TP | Trưởng phòng KHQS | `RESEARCH_MANAGEMENT_HEAD` | Phòng KHQS |
| PP | Phó phòng KHQS | `RESEARCH_MANAGEMENT_DEPUTY_HEAD` | Phòng KHQS |
| TB | Trưởng ban QLKH (một người) | `RESEARCH_BOARD_HEAD` | Phòng KHQS |
| CV | Chuyên viên QLKH | `RESEARCH_MANAGEMENT_STAFF` | Phòng KHQS |
| NCV | Nhà nghiên cứu nội bộ | `RESEARCHER_INTERNAL_USER` | Researcher |
| NNB | Nhà nghiên cứu bên ngoài | `EXTERNAL_RESEARCHER_USER` | Researcher |
| SV | Sinh viên | `STUDENT_USER` | Student (Sinh viên NCKH only; added 2026-11-17) |

Role renames versus the former 7-role model: `SCIENTIFIC_MANAGEMENT_HEAD` →
`RESEARCH_MANAGEMENT_HEAD`, `SCIENTIFIC_MANAGEMENT_STAFF` → `RESEARCH_MANAGEMENT_STAFF`.
New roles: `SCIENCE_DEPUTY_DIRECTOR`, `RESEARCH_MANAGEMENT_DEPUTY_HEAD`,
`RESEARCH_BOARD_HEAD`. `RESEARCH_OVERSIGHT_AUTHORITY` now means only the other Deputy
Directors who monitor; it is no longer the Science Deputy Director.

### QT — System Administrator

- Platform administration only: accounts, roles, units, catalogs, configuration,
  researcher-profile provisioning/linking, scientific document management.
- Has no scientific CV, no business dashboard, cannot be assigned as reviewer,
  council or IRB member, and has no business decision authority.

### GĐ — Giám đốc Học viện

- The only role that approves topics (proposal) with their funding, and approves
  contract liquidation (thanh lý).
- Can also sign everything PGĐ-KH signs: evaluation/acceptance/IRB council
  establishment, IRB certificate, project extension and adjustment.
- Sees every project in the Academy and per-project funding; manages funding,
  disbursement and settlement.
- Academy-wide scope for proposal decisions (D-043): queue, decision package, files and
  approve/reject are not limited by unit; role, `HEAD_REVIEW`, state and
  conflict checks still apply.

### PGĐ-KH — Phó Giám đốc phụ trách Khoa học

- Signs council establishment (evaluation, acceptance, IRB), IRB certificate,
  project extension and adjustment (with or without funding change).
- Does not approve topics, topic funding or liquidation; does not manage funding.
- Sees every project in the Academy and per-project funding.

### PGĐ-TD — Phó Giám đốc khác, chỉ theo dõi

- Monitoring only: progress, counts and **aggregate** funding reports (note 7).
- Cannot view per-record funding and signs nothing.

### TP — Trưởng phòng KHQS

- Approves every submission dossier (tờ trình) before it goes to BGĐ.
- Giao đúng một CV phụ trách cho mỗi đợt tiếp nhận và đổi CV cả đợt hoặc từng hồ sơ (D-038);
  giao/chuyển/thu hồi CV phụ trách trên đề xuất và đề tài, coordinates every proposal.
- May also perform CV-level evaluation work (synthesis, drafting tờ trình; reviewer/council
  assignment and IRB council per QT configuration, on by default, note 8).
- Sees every project in the Academy; manages funding Academy-wide.
- Does not perform completeness checks or supplement requests.

### PP — Phó phòng KHQS

- Monitoring only (progress, counts). No step in the tờ trình
  flow and no approval, even when TP is absent.
- Sees per-project funding only for projects in which PP is PI/member (note 4).

### TB — Trưởng ban QLKH

- Reviews CV-authored tờ trình, then forwards to TP or returns to the author.
- Assigns/revokes the responsible CV (theo từng hồ sơ, D-038); performs completeness,
  supplement, synthesis and tờ trình drafting; reviewer/council
  assignment and IRB council per QT configuration (on by default, note 8).
- Sees every project in the Academy; manages funding Academy-wide.
- Approves or rejects self-registration requests Academy-wide (D-044), together with QT and CV.

### CV — Chuyên viên QLKH

- Works only on proposals/projects to which CV is currently assigned as responsible
  officer (note 3): completeness, supplement request, synthesis, drafting tờ trình
  (reviewer/council invitation and IRB council only when QT ticks the CV role, note 8), daily project operations (milestone
  setup, report review, appraising adjustment/extension, acceptance, products,
  drafting liquidation, project closing), funding within assignment.
- Creates/opens/closes intake periods; manages all researcher profiles;
  creates the yearly Sinh viên NCKH period and, as its responsible CV, approves, scores and
  closes student topics (D-045, section "Sinh viên NCKH").
- Never operates on records assigned to another CV.

### NCV — Nhà nghiên cứu nội bộ

- Creates, edits and submits proposals as PI; PI and member work on own projects.
- Reviewer, council member/secretary or IRB member only when assigned (notes 5, 6).
- Has no action in Sinh viên NCKH: the supervising lecturer is recorded as free text by the
  student leader (D-045).

### NNB — Nhà nghiên cứu bên ngoài

- Cannot create proposals, cannot see intake periods, cannot be PI.
- Participates only as reviewer, council/IRB member, council secretary or project
  member through an explicit record relationship.

### SV — Sinh viên

- Uses only Sinh viên NCKH (`/student-research`), notifications and Văn bản & Biểu mẫu.
- Cannot create, join, read or review research proposals/projects; has no researcher profile.
- Account comes only from student self-registration; QT cannot create one or change a role to/from SV.

### Record-Scoped Participation And Assignment Roles

Scientific work roles such as `PROPOSAL_PI`, `TOPIC_PI`, `TOPIC_SECRETARY`,
`TOPIC_MEMBER`, reviewer, council chair, council secretary, council member, IRB
member/secretary and responsible officer must be resolved in the context of a specific
proposal, approved topic, council, IRB dossier, review, task, or related business
record. A proposal has one `PROPOSAL_PI` derived from `ownerId`; its team contains only
`TOPIC_SECRETARY` and `TOPIC_MEMBER`.

Do not grant global access by assigning participation labels directly to a user
account. Backend authorization calculates effective permission from system role,
record relationship, assignment, workflow state, and
conflict policy.

| Role Type | Examples | Scope Boundary | Important Limits |
| --- | --- | --- | --- |
| Management responsibility | `PROPOSAL_MANAGEMENT_OFFICER`, `PROJECT_MANAGEMENT_OFFICER` (a CV) | One proposal/project | At most one active responsible CV per record; CV của đợt tiếp nhận tự áp dụng cho hồ sơ nộp trong đợt (TP giao hoặc CV mở đợt, D-038), TP/TB giao/chuyển/thu hồi theo từng hồ sơ; history/audit retained. |
| Proposal participation | `PROPOSAL_PI`, `TOPIC_SECRETARY`, `TOPIC_MEMBER` | One proposal | No access to unrelated proposals; PI is derived from `ownerId`. |
| Approved-topic participation | `TOPIC_PI`, `TOPIC_SECRETARY`, `TOPIC_MEMBER` | One approved topic | Depends on active relationship and workflow state. |
| Review assignment | Evaluation reviewer / evaluation council member | One proposal | Invited from any account with a scientific CV (every role except QT, including GĐ, PGĐ, TP, PP, TB, CV); must accept invitation; scores; reads that record. |
| Council / IRB membership | Chair, secretary, member, IRB member, IRB secretary | One council / IRB dossier | IRB members invited from any account with a scientific CV; council secretary writes synthesis/minutes but does not score. |
| Task assignment | Owner, assignee, collaborator | One task and linked record | Task access still depends on linked-record permission. |

## 3. External Researcher User Overlay

Apply this overlay to every row in addition to the system-role matrix:

| Capability | `EXTERNAL_RESEARCHER_USER` rule |
| --- | --- |
| Authentication and account context | May sign in only while active; the session exposes the external system role and never invents PI/member/reviewer authority. |
| Profile and account administration | No user, role, unit, profile, account-link, catalog, or configuration management. Own scientific CV self-update only. |
| Intake periods | Cannot see intake periods. |
| Proposal discovery and detail | Read only proposals with an explicit active reviewer/council/IRB assignment or project-member relationship. Same unit, name, or another record relationship does not grant access. |
| Proposal draft and submission | No create, edit, submit, or resubmit authority; never PI. |
| Review work | Read and submit only an explicitly assigned and accepted review package; council secretary of the record may write synthesis/minutes (note 6). |
| Project, task, and file work | Member milestone-progress updates and reads only where an active relationship grants the exact action. |
| Dashboard, search, export, notification, and history | Only records already visible through the same relationship/assignment policy. |

The backend rechecks role, relationship/assignment, workflow state,
conflict, and any applicable delegation contract at mutation time. Proposal
creation, submission, and resubmission never use delegation. UI capability data
never grants an action by itself.

## 4. Permission Legend

| Symbol / Permission | Meaning |
| --- | --- |
| ✓ | Allowed (superscript = condition note). |
| ◐n | Conditional, see note n. |
| Xem / Read | View only. |
| — / None | Denied. |
| Create / Update / Submit | Create, edit, or formally submit in an allowed workflow state. |
| Review | Review completeness, progress, evidence, scores, or business context. |
| Assign | Assign reviewers, council members, officers, task owners, or collaborators. |
| Approve/Reject / Ký | Authority decision that changes workflow outcome. |
| Manage | Full operational management within allowed scope. |
| Export | Generate or download report/export output within allowed scope. |
| Audit/View History | View workflow history, audit logs, or timeline records where allowed. |

## 5. Scope Rules

**Organization units do not decide permissions (decided 2026-12-25).** A unit only records where someone works and feeds filtering and statistics; it never blocks or grants any permission or decision, sign-in included (to block someone, lock the account). Permission depends on role, record relationship, assignment, state, tờ trình step and conflict of interest. "Scope" in the tables below means scope by role, relationship and assignment.

| Scope Rule | Definition |
| --- | --- |
| Platform scope | QT administrative data only; never business records. |
| Organization unit | Records where someone works; used for filtering and statistics only. Never a permission boundary. |
| Submitted scope (note 2) | Proposals already in workflow (submitted or later). |
| Academy-wide project scope | BGĐ (GĐ, PGĐ-KH), TP and TB view every project in the Academy; TP and TB manage funding Academy-wide. |
| Assigned officer scope (note 3) | Only records where the CV is the current responsible officer; past assignment grants nothing. |
| Own participation scope (note 4) | Only records where the user is PI or member. PP sees per-project funding only for such projects. |
| Reviewer / council / IRB assignment scope (note 5) | Only when assigned as reviewer, council or IRB member; reads that record. |
| Council secretary scope (note 6) | Secretary of the council of that record: synthesis and minutes, no scoring. |
| Aggregate-only scope (note 7) | PGĐ-TD dashboard: aggregate figures; per-project/proposal funding columns stay empty. |
| Conflict policy scope | Denied when the actor has a conflicting relationship on the same record (see §7.3). |

## 6. State Rules

| State Rule | Authorization Meaning |
| --- | --- |
| Draft | Proposal draft content may be created or updated only by its current PI (any role except QT/NNB); a `TOPIC_SECRETARY` may edit only the summary (also in *Needs supplement*) and upload attachments; no one else edits, and only the PI submits. |
| Open intake | Intake periods created/opened/closed by TP or CV; visible to every role except QT and NNB. TP mở đợt chưa có CV phụ trách thì bị chặn; CV mở đợt chưa có CV thì hệ thống gán chính CV đó làm CV phụ trách của đợt (D-038). |
| Closed intake | New submissions are blocked; read access is unchanged. |
| Submitted | Locked from draft edits; hệ thống áp dụng CV phụ trách của đợt tiếp nhận cho hồ sơ (D-038); "Chưa có người phụ trách" chỉ còn khi TP/TB thu hồi CV mà chưa giao lại. |
| Needs supplement | PI may revise only the requested content or files allowed by workflow. |
| Resubmitted | Returns to the responsible CV's workflow. |
| Under review | Assigned, accepted reviewers perform review actions; unrelated users cannot access review material. |
| Tờ trình in routing | CV drafts → TB reviews → TP approves → BGĐ signs. Return at any step goes back to the author with a mandatory reason. |
| Ready for approval | Only GĐ decides topic + funding approval. |
| Approved / Rejected | Approved-project creation may begin; decision history remains visible by scope. |
| Active project | Daily operations by the assigned CV; PI and members act per relationship. |
| Waiting report submission (derived flag) | PI submits the formal report; members update only milestones they are responsible for. |
| Report under review | Assigned CV reviews, accepts, or requests supplementation (no tờ trình). |
| Pending adjustment / extension | PI submits; assigned CV appraises and drafts tờ trình; TB → TP → GĐ or PGĐ-KH signs. Code state names `under_staff_review`, `under_staff_validation`, `ready_for_head_decision` belong to the former flow and must be synchronized with the code. |
| Liquidation | CV drafts liquidation minutes → TB → TP → only GĐ signs. |
| Completed/accepted | Mostly read-only except history, reporting, and allowed archival actions. |
| Task open/in progress/completed/cancelled | Depends on task state, assignee/collaborator scope, and linked-record permission. |

## 7. System-role matrix (authoritative)

Source: the 15/10/2026 API cross-check matrix (internal PDF, not published here). `—` means denied; a record relationship
never creates a new system role.

### 7.1 Function × role

| Chức năng | QT | GĐ | PGĐ-KH | PGĐ-TD | TP | PP | TB | CV | NCV | NNB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Quản trị và tài khoản** | | | | | | | | | | |
| Quản lý tài khoản, vai trò, đơn vị, danh mục, cấu hình | ✓ | — | — | — | — | — | — | — | — | — |
| Quản lý hồ sơ nhà khoa học (tạo, cấp hoặc liên kết tài khoản) | ✓ | — | — | — | ✓ | — | — | ✓ | — | — |
| Có lý lịch khoa học, tự cập nhật | — | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Quản lý văn bản khoa học | ✓ | — | — | — | ✓ | — | ✓ | ✓ | — | — |
| **Đợt tiếp nhận** | | | | | | | | | | |
| Tạo, mở, đóng đợt (TP mở đợt chưa có CV thì bị chặn; CV mở thì hệ thống gán chính CV đó, D-038) | — | — | — | — | ✓ | — | — | ✓ | — | — |
| Giao hoặc đổi CV phụ trách cho đợt tiếp nhận (D-038; CV mở đợt chưa có CV do hệ thống gán, không phải CV tự giao) | — | — | — | — | ✓ | — | — | — | — | — |
| Xem đợt đang mở | — | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| **Hồ sơ đề xuất** | | | | | | | | | | |
| Tạo, sửa, nộp đề xuất (tư cách chủ nhiệm) | — | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Xem hồ sơ | — | Xem² | Xem² | Xem | Xem | Xem | Xem | ◐3 | ◐4 | ◐5 |
| Giao hoặc thu hồi chuyên viên phụ trách hồ sơ (TP giao cho đợt tiếp nhận hoặc từng hồ sơ; TB theo từng hồ sơ, D-038) | — | — | — | — | ✓ | — | ✓ | — | — | — |
| Kiểm tra đầy đủ, yêu cầu bổ sung | — | — | — | — | — | — | ✓ | ◐3 | — | — |
| Phân công phản biện, lập hội đồng đánh giá (theo cấu hình QT⁸) | — | — | — | — | ✓ ⁸ | — | ✓ ⁸ | ◐3, 8 | — | — |
| Chấm phiếu đánh giá | — | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 |
| Tổng hợp, chốt, trình kết quả đánh giá | — | — | — | — | ✓ | — | ✓ | ◐3 | ◐6 | ◐6 |
| Xem tiến độ đánh giá | — | Xem | Xem | Xem | Xem | Xem | Xem | ◐3 | — | — |
| Lập hội đồng IRB (mời thành viên; theo cấu hình QT⁸), trình kết luận IRB | — | — | — | — | ✓ ⁸ | — | ✓ ⁸ | ◐3, 8 | — | — |
| Nhận xét IRB (thành viên), lập kết luận IRB (thư ký) | — | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 | ◐5 |
| **Tờ trình qua Phòng KHQS** | | | | | | | | | | |
| Lập tờ trình | — | — | — | — | ✓ | — | ✓ | ◐3 | — | — |
| Rà soát, trình Trưởng phòng (bước Trưởng ban) | — | — | — | — | — | — | ✓ | — | — | — |
| Duyệt, trình Ban giám đốc (bước Trưởng phòng) | — | — | — | — | ✓ | — | — | — | — | — |
| Ký thành lập hội đồng đánh giá, IRB, nghiệm thu; cấp giấy IRB; gia hạn, điều chỉnh | — | ✓ | ✓ | — | — | — | — | — | — | — |
| Phê duyệt đề tài và kinh phí; phê duyệt thanh lý | — | ✓ | — | — | — | — | — | — | — | — |
| **Đề tài đang thực hiện** | | | | | | | | | | |
| Xem và theo dõi đề tài | — | ✓ | ✓ | Xem | Xem | Xem | Xem | ◐3 | ◐4 | ◐4 |
| Xem chi tiết kinh phí từng đề tài | — | ✓ | ✓ | — | ✓ | ◐4 | ✓ | ◐3 | ◐4 | ◐4 |
| Ghi số liệu giải ngân, quyết toán (không ghi trực tiếp kinh phí được cấp) | — | ✓ | — | — | ✓ | — | ✓ | ◐3 | — | — |
| Lập đề nghị nâng kinh phí đề tài | — | — | — | — | — | — | ✓ | ◐3 | — | — |
| Duyệt (chuyển/trả lại) đề nghị nâng kinh phí | — | — | — | — | ✓ | — | ✓ (rà soát đề nghị do CV lập) | — | — | — |
| Ký đề nghị nâng kinh phí (kinh phí được cấp chỉ tăng khi ký) | — | ✓ | — | — | — | — | — | — | — | — |
| Giao hoặc thu hồi chuyên viên phụ trách đề tài | — | — | — | — | ✓ | — | ✓ | — | — | — |
| Nghiệp vụ hằng ngày: thiết lập mốc, xét báo cáo, thẩm định điều chỉnh, gia hạn, nghiệm thu, sản phẩm, lập thanh lý, đóng đề tài | — | — | — | — | — | — | — | ◐3 | — | — |
| Việc của chủ nhiệm: báo cáo, xin điều chỉnh hoặc gia hạn, nộp nghiệm thu, nộp sản phẩm | — | ◐4 | ◐4 | ◐4 | ◐4 | ◐4 | ◐4 | ◐4 | ◐4 | — |
| Cập nhật tiến độ mốc mình phụ trách (thành viên) | — | — | — | — | — | — | — | — | ◐4 | ◐4 |
| **Đề tài sinh viên NCKH** | | | | | | | | | | |
| Đăng ký đề tài, thêm thành viên, nộp tài liệu (Trưởng nhóm — vai trò SV, ngoài 10 cột này) | — | — | — | — | — | — | — | — | — | — |
| Lập đợt hằng năm | — | — | — | — | — | — | — | ✓ | — | — |
| Duyệt/từ chối đăng ký, chấm điểm, xếp giải, đóng đề tài (CV phụ trách đợt) | — | — | — | — | — | — | — | ◐ | — | — |
| Xem đề tài của đợt, đổi hạn / mở khoá (CV: chỉ CV phụ trách đợt) | — | — | — | — | ✓ | — | ✓ | ◐ | — | — |
| Giao lại CV phụ trách đợt | — | — | — | — | ✓ | — | — | — | — | — |
| **Tổng quan** | | | | | | | | | | |
| Dashboard nghiệp vụ, xuất Excel | — | ✓ | ✓ | ✓⁷ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

### 7.2 Condition notes

1. (Removed 2026-12-25: units do not limit permissions.)
2. Proposals already in workflow (submitted or later).
3. Only proposals/projects to which the CV is currently assigned as responsible officer.
4. Only proposals/projects where the user is PI or member. PP sees per-project funding
   only for projects PP participates in.
   For other projects PP does not see the `FUNDING_INCREASE` and `LIQUIDATION` tờ trình history, nor the
   liquidation report and decision note.
   Milestone progress: `0..99%`, by the PI or the member responsible for that milestone, while the
   project is executing; `100%` only when the linked report is accepted.
5. Only when assigned as reviewer, council member or IRB member; reads that record.
   Evaluation reviewers/council members and IRB members are invited
   from every account with a scientific CV (every role except QT); anyone invited to the
   evaluation council scores. Record participants cannot be invited. A council member
   or reviewer cannot sign or decide on that same record (§7.3, §8).
   *Changed 18/10/2026 by product decision; the PDF limited evaluation reviewers to
   NCV/NNB and scoring to CV/NCV/NNB.*
6. Council secretary of that record: drafts synthesis and minutes, does not score.
7. Not defined in the PDF legend. Per `docs/design/phan-cap-va-trinh-duyet.md` §5:
   PGĐ-TD sees aggregate figures only; per-project/proposal funding stays empty.
8. Evaluation, acceptance and IRB councils (including reviewer invitation): the roles allowed to form a council and invite members are configured by QT per council type (D-035); default TP and TB. CV can act only when QT ticks the CV role and the record is within the assigned scope³. QT only configures; it never forms a council or invites members.

### 7.3 General rules

- **Conflict of interest.** PI, member or reviewer of a proposal/project cannot use
  management authority on that same record (assignment, completeness check,
  synthesis, decision, funding). Ngoại lệ (D-038): TB hoặc CV phụ trách là PI/thành viên
  của hồ sơ vẫn được kiểm tra đầy đủ và yêu cầu bổ sung trên hồ sơ đó, chỉ cho hai thao tác
  này; TP vẫn không làm; các kiểm tra xung đột khác (phân công phản biện/hội đồng, chấm
  điểm, tổng hợp, tờ trình) giữ nguyên (trừ khi vai trò bật "Phụ trách" — D-041 phần 2). TP, PP, TB, CV đều có thể là PI/thành viên đề tài,
  kể cả CV của đợt trong đợt mình phụ trách.
- **Participant configuration (D-041).** QT configures TP, TB and CV separately (key
  `participant_policy`): "May be PI/member" (default on) and "View management data" (default
  off). Turning PI off only blocks new drafts and newly added members (proposal or project
  adjustment); existing proposals/projects continue. With View on, on a proposal the user
  participates in they see evaluation progress, council roster, reviewer identity, submitted
  reviews and the synthesis as if not participating, within the role's base read scope (CV must
  still be the current responsible officer). View is read-only (management actions open only with "Phụ trách" — D-041 phần 2): every management action stays
  blocked by the conflict rule above (except the existing D-038 exception: TB/responsible CV
  completeness check and supplement request); participants are still never invited as
  reviewer/council/IRB member and never score. Not applicable to PP, GĐ, PGĐ.
- **Phụ trách hồ sơ/đề tài mình tham gia (D-041 phần 2).** Cấu hình `participant_policy` có thêm
  cột "Phụ trách" (`manage`, mặc định tắt) cho TP, TB, CV. Bật thì vai trò đó được mọi thao tác
  quản lý trên hồ sơ đề xuất/đề tài mình là PI, thành viên hoặc thư ký: TP giao/thu hồi CV phụ
  trách, mời/thu hồi hội đồng, lập tờ trình, tổng hợp/chốt/lập tờ trình quyết định, nghiệp vụ
  CV phụ trách đề tài, ghi kinh phí. **TB/TP được xử lý (chuyển/trả) bước tờ trình của chính hồ
  sơ/đề tài mình tham gia** và nhận thông báo chờ xử lý. CV là người tham gia được giao làm CV
  phụ trách (đề xuất hoặc đề tài) khi vai trò CV bật Phụ trách. Bật Phụ trách kéo theo Xem.
  Không đổi: chỉ bỏ xung đột do tham gia; xung đột phản biện/đã chấm và ngữ cảnh không xác định
  vẫn chặn; người tham gia vẫn không được mời phản biện/hội đồng/IRB, không chấm điểm; vẫn cấm
  tự phân công chính mình và tự rà soát tờ trình do mình lập; quyết định của GĐ/PGĐ-KH không
  đổi. Mỗi mutation dùng ngoại lệ ghi audit `participant-waiver-used` (người thao tác, hồ sơ/đề
  tài, thao tác) trong cùng transaction.
- **Two-way anonymity.** Reviewers cannot view the record's action log. The PI may view both the submission history and the action log of their own record (decision 2026-11-13); reviewer and secretary names stay hidden in it.
- **Tờ trình flow.** CV drafts → TB reviews → TP approves → BGĐ signs. A TB-authored
  tờ trình goes straight to TP; a TP-authored one still passes the TB step. Return at
  any step goes back to the author (mandatory reason). TB/TP never review a tờ trình
  they authored.
- **Xem tờ trình theo hồ sơ nguồn (2026-11-13).** `GET /approval-submissions/subject` chỉ trả tờ trình cho người
  vừa thuộc vai trò Phòng KHQS/BGĐ, vừa đọc được chính hồ sơ/đề tài đó (hoặc là người lập tờ trình), và không xung
  đột lợi ích với hồ sơ. Không đủ điều kiện thì nhận danh sách rỗng, không phải 403.
- **Phân công CV phụ trách hồ sơ (2026-11-13).** TP chỉ phân công khi hồ sơ đã nộp (trạng thái trong quy trình);
  bản nháp chưa nộp không có CV phụ trách.
- **Tài khoản (2026-11-13).** Không hạ quyền hoặc vô hiệu `SYSTEM_ADMIN` đang hoạt động cuối cùng. Tài khoản
  `pending_approval`/`pending_email_verification` chỉ đổi trạng thái qua luồng duyệt đăng ký.
- **Tệp (2026-11-13).** Tải/sửa/xóa một tệp ngoài quyền đọc trả 404 như tệp không tồn tại, cho mọi loại hồ sơ.
- **Signatures.** Only GĐ signs topic approval, funding, funding increase and liquidation. GĐ or PGĐ-KH
  signs evaluation/acceptance/IRB council establishment, IRB certificate, extension
  and adjustment (including an adjustment that changes funding).
- **Proposal withdrawal, post-submission edit, reopen.** After submission the PI files a
  request; the assigned CV³ approves or rejects it. Reopen is a CV³ action with a
  mandatory reason. All are audited.
- **Duplicate researcher profiles.** A duplicate warning (raised by QT, TP or CV) is
  notified to TB and TP, who decide the merge; history is kept.
- **Reviewer identity.** TB and TP may view reviewer identity on a record; PI, members
  and other reviewers may not.
- **Undecidable adjustment/extension.** If no eligible TB/TP step actor or conflict-free
  signer exists, the PI withdraws the request to unblock the project.
- **Project view scope.** BGĐ, TP and TB see every project in the Academy; TP and TB
  manage funding Academy-wide.
- **PP** only monitors and has no step in the tờ trình flow.
- **NNB** creates no proposal and sees no intake period; participates as reviewer,
  IRB member or project member.
- **QT** only administers the platform: no scientific CV, no business dashboard,
  cannot be assigned as reviewer.
- Unit titles (Trưởng khoa, Chủ nhiệm Bộ môn, …) are display-only and grant no
  permission.
- Higher roles may see what lower roles see; lower roles never change a higher
  role's decision. The backend enforces every permission.

### 7.4 Tờ trình procedures

| Procedure | Starts from | BGĐ signer |
| --- | --- | --- |
| Evaluation council establishment | Council tờ trình after every member accepted | GĐ or PGĐ-KH |
| Topic and funding approval | Finalized evaluation package | GĐ only |
| IRB council / IRB certificate | IRB council proposal / IRB conclusion | GĐ or PGĐ-KH |
| Acceptance council | Acceptance council proposal | GĐ or PGĐ-KH |
| Project extension | CV appraisal of the extension request | GĐ or PGĐ-KH |
| Project adjustment (with or without funding change) | CV appraisal of the adjustment request | GĐ or PGĐ-KH |
| Contract liquidation | Draft liquidation minutes | GĐ only |
| Project funding increase | Funding-increase request by assigned CV or TB | GĐ only |

Small tasks the CV completes without routing: completeness confirmation, supplement
request, reviewer assignment, invitation follow-up, progress report review.

## 8. Contextual permission matrix (record-persona shorthand)

Columns are grouped by role; resolve them against §7 first. "Phòng KHQS" means TP/TB
for coordination and CV³ for record operations unless the cell names a role. "BGĐ"
means the signer from §7.4. Missing or denied cells are explicit `None`.

| Capability Group | QT | Phòng KHQS (TP / TB / CV) | BGĐ (GĐ / PGĐ-KH / PGĐ-TD) | Principal Investigator | Topic Team (Secretary / Member) | Reviewer / Council / IRB | Scope Rule | State Rule | Audit Required |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| User, role, organization administration | Manage | None | None | None | None | None | Platform scope | Any | Yes |
| Shared catalogs and configuration | Manage | Read | Read | Read where needed | Read where needed | Read where needed | Platform scope | Any | Yes for changes |
| Proposal intake period management | None | TP, CV: Manage; TB, PP: Read | Read open periods | Read applicable | None | None | Academy-wide | Draft, open intake, closed intake | Yes |
| Proposal draft creation and editing | None | No create/edit from management role; TP reads drafts Academy-wide (decision 2026-11-13) | None from management role | Create/Update own (any role except QT/NNB) | Secretary: summary only; Member: None | None | Own proposal scope | Draft | Yes |
| Proposal attachment upload/view/download | None | Read (TP/TB/PP, CV³); council minutes: not PP | Read (GĐ/PGĐ-KH², PGĐ-TD); council minutes: GĐ only | Create/Read own | Secretary: Create/Read; Member: Read | Read assigned | Record-level scope | Draft, needs supplement, under review | Yes for important file actions |
| Proposal formal submission | None | None | None | Submit own | None | None | Own proposal scope | Draft, open intake | Yes |
| Proposal completeness review | None | TB, CV³: Review | None | Read own | Read if participating | None | Assigned officer scope | Submitted, resubmitted | Yes |
| Supplement request | None | TB, CV³: Submit request | None | Read/respond | Read if participating | None | Assigned officer scope | Submitted, needs supplement | Yes |
| Proposal resubmission | None | Read | Read | Submit own | None | None | Own proposal scope | Needs supplement | Yes |
| Reviewer/council assignment | None | Roles configured by QT⁸ (default TP, TB): Assign with conflict check | Monitor progress | None | None | Accept/decline invitation | Assigned officer scope, conflict policy | Submitted, resubmitted, under review | Yes |
| Reviewer scoring and comments | None | Only via own council/reviewer assignment⁵ | Only via own council/reviewer assignment⁵ | None | None | Review/Submit assigned (any role except QT) | Reviewer assignment scope | Under review | Yes |
| Evaluation consolidation / Trình kết quả | None | TP, TB, CV³: Review/Update/Submit | Monitor progress | None | None | Council secretary: synthesis/minutes (note 6) | Conflict policy | Under review | Yes |
| Approval/rejection of topic and funding | None | Route only (TB → TP) | GĐ only: Approve/Reject | Read result | Read result if participating | None | Conflict policy | Ready for approval | Yes |
| Council / IRB / acceptance establishment | None | Draft and route | GĐ or PGĐ-KH: Sign | None | None | IRB member comments, IRB secretary drafts conclusion | IRB assignment scope | State-dependent | Yes |
| Ethics dossier & IRB review (Epic 22) | Configure `council_formation.IRB` (`memberCount` 5–15, default 5; `enforced: true`, allowed formation roles; default TP, TB) | Formation roles (default TP, TB; assigned CV³ if ticked, no project-member conflict unless D-041 `manage`): draft, invite/revoke (reason required), submit `IRB_COUNCIL`; TP, TB, CV³: `ethics-dossier.request-supplement` (`submitted` pre-formation, mandatory reason & future deadline), `irb-council.submit-certificate` (when finalized conclusion is `approved`) | GĐ or PGĐ-KH (not project member, not IRB member): Sign/Return/Reject `IRB_COUNCIL` at `LEADERSHIP`; Sign/Return `IRB_CERTIFICATE` at `LEADERSHIP` (return creates conclusion `revision + 1` for secretary; PGĐ-TD never signs or reads ethics dossier) | Create/Edit/Submit/Resubmit `ethics-dossier` (6 sections + required files, PI alone ticks commitment; resubmission resets commitment, increments `version`, pins prior files); read certificate & export `.docx` | Topic secretary: edit sections 1–5; Topic member: read dossier/certificate; `irb-rejected` blocks `acceptance-dossier.submit` (`ETHICS_IRB_REJECTED`) until a new round certificate is issued | Active account with scientific CV (never QT, never project member, 1 seat/person): `respond` (`accept`/`decline` with reason). Before establishment only project title/code, role, planned date & inviter are visible. After establishment & `accepted`: read ethics dossier/files (PP/PGĐ-TD/invited/declined/revoked denied); `council_chair`/`reviewer`/`committee_member` send immutable `IrbReview` (no scoring; `council_secretary` blocked 403); `council_secretary` finalizes `IrbConclusion` once all `reviewer`s submitted (DB triggers lock submitted reviews & finalized conclusions) | Assigned officer scope; Academy-wide for TP/TB/GĐ/PGĐ-KH; IRB seat scope across units | Ethics: `draft \| submitted \| supplement_requested`; IRB council: `draft → in_approval → established` (`superseded` on `rejected` resubmit); Conclusion: `draft → finalized`; Certificate issued once per approved round | Yes (audit + `ProjectHistory` + DB triggers) |
| Approved project creation and setup | None | CV³: Create/Setup; TP/TB assign officer | Read | Read own | Read if participating | None | Academy-wide | Approved | Yes |
| Milestone/checkpoint management | None | CV³: Manage | Read | Read/Update own allowed items | Member: update own milestone progress | None | Participation scope | Active project | Yes for changes |
| Progress report submission | None | Read | Read | Submit own | Contribution only | None | Own topic scope | Waiting report, active project | Yes |
| Progress report review/follow-up | None | CV³: Review/Accept/Request supplement | Read/Monitor | Read/respond | Read assigned | None | Assigned officer scope | Submitted report, delayed project | Yes |
| Project Adjustment / Extension request | None | CV³: Appraise and draft tờ trình; TB → TP route | GĐ or PGĐ-KH: Sign | Create/Submit/Withdraw own | None | None | Own topic scope; assigned officer scope | Active project | Yes |
| Acceptance/final review | None | Roles configured by QT⁸ for `ACCEPTANCE` (default TP/TB): invite/revoke council members (revoke needs a reason, rows kept); TP, TB or CV³: submit tờ trình `ACCEPTANCE_COUNCIL` (TB → TP → BGĐ) only when the structure (1 chair, 1 secretary and exactly `memberCount` − 2 committee members; `memberCount` 3–15) is complete and every member accepted; TP, TB or CV³ (not a project member): request supplement of the submitted dossier (`acceptance-dossier.request-supplement`, mandatory reason ≤ 2000 chars and future deadline) only before any tờ trình or council establishment — dossier `submitted → supplement_requested` (version +1), project `pending_acceptance → executing` | GĐ or PGĐ-KH: Sign council establishment (not a project member, not a council member; structure rechecked at signing; return/reject keeps the roster) | Submit acceptance dossier; edit and resubmit it after a supplement request (new snapshot version); no result action | Read assigned | Any role except QT with a scientific CV, not an active project member, one seat per person: accept/decline (decline needs a reason). After signing, accepted members read the acceptance dossier and its files (read-only). Only the chair records the result (`accepted`/`failed`) with a mandatory comment and an `ACCEPTANCE_MINUTES` file; the chair alone uploads/deletes minutes while no result exists; no "Phụ trách" waiver | Council seat scope, conflict policy | Pending acceptance → accepted/failed; supplement request: `pending_acceptance → executing`, back to `pending_acceptance` on resubmit | Yes |
| Funding view (per project) | None | TP, TB: all; CV³; PP⁴ | GĐ, PGĐ-KH: all; PGĐ-TD: aggregate only | Read own⁴ | Read⁴ | None | Academy-wide / assigned / own | Any | No for read |
| Funding management, disbursement, settlement | None | TP, TB: Academy-wide; CV³ | GĐ: Manage | None | None | None | Academy-wide / assigned | Active project. Direct ledger writes accept only `DISBURSEMENT` and `SETTLEMENT`; `GRANT` is never written directly (neither a new entry nor a revision by `entryId`): the approved amount changes only through a signed funding-increase request (next row). `FUNDING_VOUCHER` files: upload, edit and delete only by funding managers (GĐ, TP, TB, assigned CV³); blocked while the project is preparing or closed; a voucher attached to a funding record is pinned and cannot be deleted; funding records accept only `FUNDING_VOUCHER` files. Ledger: ΣDisbursement ≤ ΣGrant; ΣSettlement ≤ ΣDisbursement. | Yes |
| Funding increase request (quy tắc 2026-11-13) | None | TB (Academy-wide) or CV³: Create; TB reviews a CV-authored request; TP approves (forward/return with reason) | GĐ only: Sign/Reject (PGĐ-KH does not sign) | Read⁴ | Read⁴ | None | Academy-wide / assigned; participants of the project cannot author, review or sign ("Phụ trách" exception D-041 applies to authoring/review only) | Active project (not preparing, not closed). Tờ trình `FUNDING_INCREASE`: author → TB → TP → GĐ; TB-authored starts at TP. Increase only (amount > 0), one pending request per project. Signing atomically closes the tờ trình, marks the request `SIGNED` and appends one `GRANT` entry; return or rejection leaves the ledger unchanged. `GRANT` rows written directly before 2026-11-13 are kept as-is. | Yes |
| Liquidation | None | CV³: Draft; route | GĐ only: Sign | Read | Read | None | Assigned officer scope | Completed. CV enters thu hồi (recovered) ≤ ΣDisbursement; GĐ signs only when quyết toán + thu hồi = ΣDisbursement; signing freezes the figures and allocates the number `n/BBTL-<INSTITUTION_SHORT_NAME>/năm`. | Yes |
| Task creation and assignment | None | Create/Assign within scope | None | Create in own topic scope | None unless explicitly assigned | None | Task / linked record scope, conflict policy | Task states | Yes |
| Task status/progress update | None | Update scoped | Read | Update own/assigned | Update assigned | None | Task assignee/collaborator scope | Task states | Yes |
| Workflow history/timeline view | Audit/View History | Scoped | Scoped | Read own, reviewer names hidden | Read participating | None (two-way anonymity) | Same as source record | Any | No for read |
| Audit log search/view | Audit/View History | If authorized | If authorized | None | None | None | Platform scope | Any | No for read |
| Notifications | Manage templates | Read own; trigger by workflow | Read own | Read own | Read own | Read own | User-specific scope | Any | No for read |
| Dashboard view / Excel export | None | Scoped dashboard | GĐ, PGĐ-KH: authority dashboard; PGĐ-TD: aggregate⁷ | Own dashboard | Own dashboard | Own dashboard | Role and data scope | Any | Yes for export |
| Search/filter | Admin data only | Scoped | Scoped | Read own | Read participating | Read assigned | Role and data scope | Any | No for read |

**Hai tuỳ chọn của quản trị hệ thống cho người giữ ghế hội đồng IRB (mặc định tắt, tức là chặn):**

- `irb_member_can_sign_own_project`: khi tắt, Giám đốc/PGĐ KH đang giữ ghế (`invited`/`accepted`, vòng chưa `superseded`) không ký được tờ trình nào của đề tài đó (điều chỉnh, gia hạn, hội đồng nghiệm thu, thanh lý, nâng kinh phí). Tờ trình `IRB_COUNCIL`/`IRB_CERTIFICATE` của chính hội đồng vẫn luôn bị chặn, tuỳ chọn không mở được.
- `irb_observer_can_read_ethics_dossier`: khi tắt, Phó phòng và PGĐ theo dõi không đọc được hồ sơ đạo đức dù giữ ghế (trừ Phó phòng là chủ nhiệm đề tài), và không mời được họ vào hội đồng.

A participant cannot simultaneously be the responsible officer, reviewer, council
member, tờ trình reviewer/approver or final signer on the same record (ngoại lệ D-041 phần 2:
TP/TB/CV có vai trò bật "Phụ trách" được làm CV phụ trách và rà soát/duyệt tờ trình của hồ
sơ/đề tài mình tham gia; phản biện, hội đồng và người ký cuối không đổi). Reviewer and
final decision in the same round, and mutually exclusive council positions, are also
denied. Check on assignment creation/change, participant changes and again on
protected action execution. Reassignment atomically ends the prior officer, preserves
history/audit and prevents competing officers. Zero officers is a valid unassigned
state; unresolved officer context is a fail-closed error.

Validation must cover TP/TB, assigned/unassigned/revoked CV, CV with
participation only, PP read-only, PGĐ-TD aggregate-only, both orders of conflicting
assignments, concurrent reassignment, same-round decision conflict, tờ trình step
skipping and self-review, and identical filtering across list/detail/count/file/history.

## 9. Detailed Module Permission Matrix

Module tables use the same column groups as §8. Where a module row and §7 disagree,
§7 wins.

### 9.1 Identity, Roles, Organizations

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | Audit Required | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create/update user account | Manage | None | None | None | None | None | Platform scope | Yes | FR1, Story 1.3 |
| Activate/deactivate or lock account | Manage | None | None | None | None | None | Platform scope | Yes | FR1, Story 1.3 |
| Assign role (exactly one per account) | Manage | None | None | None | None | None | Platform scope | Yes | FR2, Story 1.3 |
| Assign organization/unit scope | Manage | None | None | None | None | None | Platform scope | Yes | FR3, FR6, Story 1.3 |
| Assign display-only unit title | Manage | None | None | None | None | None | Platform scope | Yes | Role hierarchy GĐ1 |
| Giao CV phụ trách cho đợt tiếp nhận (TP giao, đổi cả đợt hoặc từng hồ sơ) | None | TP | None | None | None | None | Academy-wide | Yes | D-038 |
| Self-register a researcher account by email (D-044) | None | None | None | None | None | None | Public, when `self_registration_enabled = true` | Yes | Story 13.11 |
| Request a password-reset link by username/email (self-service forgot password) | None | None | None | None | None | None | Public; only `active` accounts with an email receive mail; same generic response for every input; 5 requests/15 min per IP and per identifier; link valid 30 min, single use | Yes | Forgot password |
| Approve/reject self-registration request; choose management unit; switch NCV ↔ NNB (D-044) | Manage | TB, CV (not TP/PP) | None | None | None | None | Academy-wide | Yes | Story 13.11 |
| Load role-aware session context | Read own | Read own | Read own | Read own | Read own | Read own | Current user | No | FR4, FR5, FR6 |

### 9.2 Catalogs And Configuration

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | Audit Required | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| View shared catalogs | Read | Read | Read | Read where needed | Read where needed | Read where needed | Role and data scope | No | FR7, Story 1.4 |
| Create/update/soft delete catalog item | Manage | None | None | None | None | None | Platform scope | Yes | FR7, Story 1.4 |
| Configure system parameters / notification templates | Manage | None | None | None | None | None | Platform scope | Yes | FR8, FR41-FR43, Story 1.4 |
| Manage scientific documents | Manage | TP, TB, CV: Manage | None | None | None | None | Role scope | Yes | §7.1 |
| Evaluate permission primitive | Read policy result | Read policy result | Read policy result | Read policy result | Read policy result | Read policy result | Role, scope, and state context | No | FR6, FR6a, NFR7, NFR8, Story 1.4 |

### 9.3 Proposal Intake And Submission

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | State Rule | Audit Required | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create/update/open/close intake period (TP mở đợt chưa có CV thì bị chặn; CV mở thì hệ thống gán chính CV đó, D-038) | None | TP, CV | None | None | None | None | Academy-wide | Draft, open intake | Yes | FR9, Story 2.1 |
| List open intake periods | None | Read | Read | Read applicable (not NNB) | None | None | Academy-wide | Open intake | No | FR9, Story 2.1 |
| Create/update proposal draft | None | None from management role | None from management role | Own (any role except QT/NNB) | Secretary: summary only; Member: None | None | Own proposal scope | Open intake, draft | Yes | FR10, FR11, Story 2.2 |
| Upload proposal attachment | None | None | None | Create own | Secretary: Create; Member: None | None | Proposal relationship scope | Draft, needs supplement | Yes | FR12, FR36, Story 2.3 |
| View/download proposal attachment | None | TP/TB/PP, CV³ | GĐ/PGĐ-KH², PGĐ-TD | Read own | Read if participating | Read assigned⁵ | Record-level scope; council minutes (`COUNCIL_MINUTES`): only TP, TB, GĐ, assigned CV³ and the council secretary, none of them a participant | Any allowed state | Yes for important downloads | FR12, FR36, Story 2.3 |
| Check submission readiness | None | None | None | Read own | Read if participating | None | Own proposal scope | Draft | No | FR13, Story 2.3 |
| Submit proposal formally | None | None | None | Submit own | None | None | Own proposal scope; omit the submit section for non-PI viewers | Draft, open intake | Yes | FR14, FR22, Story 2.4 |
| Áp dụng CV của đợt cho hồ sơ nộp | System | TP: đổi CV cả đợt hoặc từng hồ sơ; TB: giao/chuyển/thu hồi theo hồ sơ | None | None | None | None | Đợt tiếp nhận của hồ sơ | Submitted, resubmitted | Yes | D-038 |
| View submission history | None | Scoped | Scoped | Read own | Read if participating | None | Same as proposal scope | Submitted or later | No | FR14, FR38, Story 2.4 |

### 9.4 Proposal Review, Supplement And Approval

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | State Rule | Audit Required | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Review proposal completeness | None | TB, CV³ | None | Read own | Read if participating | None | Assigned officer scope | Submitted, resubmitted | Yes | FR15, Story 3.1 |
| Request supplement | None | TB, CV³ | None | Read own request | Read if participating | None | Assigned officer scope | Submitted, needs supplement | Yes | FR15, Story 3.1 |
| Respond to supplement request | None | Read | None | Update/Submit own | None | None | Own proposal scope | Needs supplement | Yes | FR16, Story 3.1 |
| Invite/assign/revoke reviewer or council member | None | Roles configured by QT⁸ (default TP, TB) with conflict check | Monitor progress | None | None | Accept or decline (reason required) | Assigned officer scope, conflict policy | Submitted, resubmitted, under review | Yes | FR17, FR67a, Story 3.2 |
| Access assigned review package | None | Only via own assignment | Only via own assignment | None | None | Title/role/deadline before acceptance; full package after acceptance | Reviewer assignment scope | Under review | No | FR18, Story 3.2 |
| Submit score/comment/recommendation | None | Only via own assignment⁵ | Only via own assignment⁵ | None | None | Review/Submit assigned | Reviewer assignment scope | Under review | Yes | FR18, Story 3.3 |
| Consolidate, finalize, submit evaluation result | None | TP, TB, CV³ without conflict | Monitor progress | None | None | Council secretary⁶ | Academy-wide | Under review, ready for approval | Yes | FR19, Story 3.4 |
| Route evaluation package / council tờ trình | None | CV drafts → TB → TP | None | None | None | None | Academy-wide | Ready for approval | Yes | Role hierarchy GĐ2–GĐ3 |
| Sign evaluation council establishment | None | None | GĐ or PGĐ-KH | None | None | None | Conflict policy | Tờ trình at BGĐ | Yes | Role hierarchy GĐ3 |
| Approve/reject topic and funding | None | None | GĐ only, with conflict check | Read result | Read result if participating | None | Conflict policy | Ready for approval | Yes | FR21, FR22, FR67a, Story 3.5 |

Assignment and decision cells inherit the compatibility/multiplicity matrix and
reason codes in `docs/authorization-core-business-baseline.md#evaluation-position-compatibility-and-multiplicity`
Single, bulk, import, direct-API and administrative writes
must re-evaluate that policy inside the owning mutation.

`submitted` and `resubmitted` require current completeness evidence before the first
assignment opens `under_review`. Invalid or unresolved context denies.

#### 9.4.1 Read-Scope Contract

This table is a contract, not a completion claim; implementation gaps are
tracked in [GitHub issues](https://github.com/thanhdotien278/DocManS/issues).

| Rule | Decision | Where |
| --- | --- | --- |
| Reviewer read | Granted only by an accepted reviewer/council/IRB assignment on that one proposal while it is in the formal workflow; a revoked assignment stops granting immediately. Before acceptance only title, role, deadline and inviter are visible. | `canReadProposal`, `ProposalReviewAccessService` |
| Reviewer file read | Same assignment lookup as the proposal read. Upload still requires proposal ownership. | `FilesService.assertCanRead` |
| BGĐ read | GĐ/PGĐ-KH: submitted-or-later proposals (note 2); PGĐ-TD: read-only, no per-record funding. | Shared proposal/evaluation/file authorization |
| Topic decision | `LEADERSHIP_APPROVAL_AUTHORITY` plus scope, routed record through TB and TP, ready state and no conflict. PGĐ-KH, QT and reviewers grant no topic decision. | Shared decision mutation |
| Management evaluation actions | TP/TB; CV only on assigned records; completeness only TB/CV (D-038: TB/CV kiểm tra được cả hồ sơ mình là PI/thành viên); no conflict cho các thao tác khác. | Shared capability check |
| Decision/consolidation conflict | Participation and reviewer conflicts override role/scope; persisted evaluations keep the conflict after assignment revocation. | Shared conflict resolver |

Proposal detail UI renders review/approval sections only from the current proposal's
capability/assignment result: `ACTION_NOT_GRANTED` omits the section, conflict/state
denials remain visible and disabled with the backend reason. Supplement deadlines and
reviewer-assignment dates are whole Vietnam calendar days. The PI receives the
edit/submission workspace; management roles receive a read-only summary. Allowed
states per action are declared once in `apps/api/src/proposals-shared/proposal-workflow.ts`.
Researcher profile pages never host proposal workflow sections.

### 9.5 Approved Project Tracking

PI means active `TOPIC_PI`. CV means the current project officer; proposal-officer
access is not project authority. Every grant also requires active account, current
context, exact scope, workflow and conflict checks. Acceptance/council implementation
details remain in their governing stories.

| Action | PI | Assigned CV | TP / TB | PP | GĐ / PGĐ-KH | PGĐ-TD | State / invariant |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Create/confirm project | None | Current proposal officer creates; independently assigned project officer confirms setup | Assign project officer separately | None | None | None | Approved immutable source; no automatic officer copy |
| Assign/reassign/revoke project officer | None | None | Conflict-free | None | None | None | One current officer; history preserved |
| View project/milestones/history | Own | Read and operate only if assigned³ | All in Academy | All in Academy | All in Academy | All in Academy | Same filters for list/detail/count/files |
| Monitor deadlines | Own | Assigned³ | All | All | All | All | Overdue/report-due are derived flags, never workflow states |
| View per-project funding | Own⁴ | Assigned³ | All | Own participation only⁴ | All | Aggregate only | — |
| Record disbursement, settlement (no direct `GRANT` write) | None | Assigned³ | Academy-wide | None | GĐ only | None | Audited |
| Funding increase request | Read⁴ | Create | TB: create / review; TP: approve | None | GĐ only signs | None | `GRANT` total rises only on GĐ signature, atomically; audited |
| Plan milestones/members during setup | Read | `project.setup.configure` for initial milestones/checkpoints/responsibilities; confirm | Read | Read | Read | Read | Confirm setup before execution |
| Edit ordinary milestone/checkpoint after activation | Read | Assigned³: `project.plan.maintain` (title, description, due date, responsible member) while executing/paused | Read | Read | Read | Read | Not important, not completed, not linked to an important milestone; dates within the project period; history + audit (Story 6.2) |
| Update own milestone progress | Own | Read | Read | Read | Read | Read | Members (NCV/NNB) on milestones they own⁴ |
| Upload evidence | Own exact file grant | No PI-content overwrite | No PI-content overwrite | Metadata only | Metadata only | Metadata only | `project.evidence.contribute` for active member/secretary responsible for an open milestone; own unsubmitted file only; submitted links immutable |
| Create/edit/submit/resubmit progress report | Own | Read submitted | Read | Read | Read | Read | Submitted revisions/evidence locked; return permits a new revision |
| Review report / accept / request supplement | Read/respond | Review; accept or request supplement | Read | Read | Read | Read | No tờ trình needed; an accepted report does not accept the project or change the plan. Accept may record unresolved issues (visible to PI and active members). The internal management note is visible only to the assigned CV and TP who are not project participants |
| Draft/submit Project Adjustment or Extension | Own | None | None | None | None | None | Extension end date must be later |
| Appraise adjustment/extension, draft tờ trình | None | Assigned³ | Read | Read | Read | Read | Applies no change by itself |
| Review tờ trình (TB step) / approve to BGĐ (TP step) | None | None | TB then TP; return to author with reason | None | None | None | No step skipping; no self-review |
| Sign extension / adjustment (with or without funding change) | Read result | Read result | Read result | Read | GĐ or PGĐ-KH, conflict-free | None | Signature atomically applies the change |
| Withdraw Project Adjustment / Extension (`project.adjustment.withdraw`, `project.extension.withdraw`) | Own request only, active PI requester, required reason | Denied | Denied | Denied | Denied | Denied | Project `executing`/`paused`; non-terminal request → terminal `withdrawn`; members denied |
| Acceptance council, products, liquidation draft, closing | Submit acceptance dossier/products; resubmit after supplement request | Prepare and draft; request dossier supplement (TP/TB too) | Route | Read | Acceptance council: GĐ or PGĐ-KH; liquidation: GĐ only | Read | Via tờ trình flow |
| Import historical projects (`project.historical.import`) | None | CV only (`RESEARCH_MANAGEMENT_STAFF`): single entry, Excel template, preview, commit for any active unit; auto-assigned as `PROJECT_MANAGEMENT_OFFICER` unless conflicted | None | None | None | None | `origin = "historical_import"`, `proposalId = null`; audited (`import-historical-project`, `import-historical-projects-batch`) |
| Historical archive files (`project.historical-archive.manage`, `HISTORICAL_ARCHIVE`) | Read & download (active members) | Assigned³ CV: upload, update metadata, soft-delete even when project is `closed`/`accepted`/`failed` | Read & download | Read & download (within read scope) | Read & download | Read & download | Restricted to `origin = "historical_import"`; audited & recorded in `ProjectHistory` |

All mutations above are audited. FR23–30b map to implementation Epic 6 stories
6.1–6.7 and 6.10; member contributions remain distinct from formal PI submission under
Story 6.4. Plan/membership changes after activation go only through a typed Project
Adjustment, never direct edits. Code state names from the former Golden Flow 4
(`under_staff_review`, `under_staff_validation`, `ready_for_head_decision`) must be
reconciled with the tờ trình routing implemented on `tuan/DocManS`.

### 9.6 Student Research (Đề tài sinh viên NCKH)

Superseded on 2026-11-17 by D-045: topics are registered by a student leader (role SV), not by
a supervising lecturer, and are managed by the CV responsible for the yearly period rather than
by unit. The full action table is in the section "Sinh viên NCKH" at the end of this file.

### 9.7 Tasks

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | Audit Required | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create task (standalone or linked) | None | Create within scope | None | Create in own project scope | None unless delegated | None | Linked record scope | Yes | FR31, Story 5.1 |
| Assign task owner/collaborators | None | Assign within scope | None | Within own project if allowed | None unless delegated | None | Linked record scope, conflict policy | Yes | FR32, Story 5.1 |
| Update task status/progress/notes, attach evidence | None | Update scoped | Read | Update own/assigned | Update assigned | None unless task assigned | Task assignee/collaborator scope | Yes | FR33, FR36, Story 5.2 |
| View overdue/upcoming tasks | None | Read scoped | Read scoped | Read own/assigned | Read assigned | Read assigned if applicable | Role and data scope | No | FR34 |

### 9.8 Files

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | Audit Required | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Upload/replace important business file | None | Scoped where workflow allows | None | Own allowed files | Assigned allowed files | Assigned review file if workflow allows | Record-level scope | Yes | FR36, FR37 |
| View metadata / download | None | Scoped | Scoped (PGĐ-TD: no funding detail) | Own | Participating | Assigned | Record-level scope | Yes for downloads | FR36, FR37 |
| Soft delete file | None | Scoped if policy allows | None | Own allowed files | None unless delegated | None | Record-level scope | Yes | FR36, FR37 |

### 9.9 Audit Logs And Workflow History

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | Audit Required | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| View record action log / workflow history | Audit/View History | Scoped | Scoped | Read own, reviewer names hidden (decision 2026-11-13) | Read participating | None (two-way anonymity) | Same as source record | No | FR38, FR40 |
| View tờ trình step history | None | Scoped | Scoped | Read own record | Read participating | None | Same as source record | No | Role hierarchy GĐ2–GĐ3 |
| Search/export audit logs | Audit/Export | If authorized | If authorized | None | None | None | Platform scope | Yes or operational trace | FR39, FR40 |
| Create audit record from domain action | System generated | System generated | System generated | System generated | System generated | System generated | Same as source action | Yes | Audit-Log Requirements |

### 9.10 Notifications, Reminders And Work Queues

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Receive in-app/email notification | Read own | Read own (incl. next tờ trình step) | Read own (tờ trình awaiting signature) | Read own | Read own | Read own (invitations) | Recipient permission scope | FR41, FR42 |
| Configure templates / reminder jobs | Manage | None | None | None | None | None | Platform scope | FR41-FR43 |
| View work queue | None | TB: review queue; TP: approval queue; CV: assigned records | Awaiting approval/signature | Own | Own/assigned | Assigned review queue | Role, scope, assignment | FR44 |
| View tờ trình queue (`GET /api/v1/approval-submissions/queue`) | None | Lists only PENDING tờ trình the viewer may advance/return now (same check as the action: stage role, not self-authored, no conflict of interest); per-stage pending counts for CV/TB/TP/PP | Per-stage counts only (no actionable rows at TB/TP stages) | None | None | None | `resolveApprovalActions` + `canViewApproval` | No | FR71, FR78 (partial, Story 11.6) |

### 9.11 Dashboard, Search, Reports And Export

| Action | QT | Phòng KHQS | BGĐ | PI | Topic Team | Reviewer / Council | Scope Rule | Audit Required | Source Requirement |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| View business dashboard | None | Scoped; nature (Quân sự/Dân sự) and responsible-CV breakdown | GĐ/PGĐ-KH: scoped; PGĐ-TD: aggregate only⁷ | Own | Own | Own | Role and data scope | No | FR45, Story 7.2 |
| View system-admin dashboard (`GET /api/v1/admin/dashboard`: account status/role/unit counts, pending accounts, active sessions, login success/failure, admin/config change log; no business records; failed-login usernames shown only when they match an existing account) | Yes | None | None | None | None | None | `SYSTEM_ADMIN` only (`assertSystemAdmin`) | No | Admin dashboard |
| Drill down / search / filter | Admin data only | Scoped | Scoped | Own | Participating | Assigned | Same as target record scope | No | FR46, FR47 |
| View report | None | Scoped | Scoped (PGĐ-TD: aggregate funding only) | Own if report supports it | Own if report supports it | Assigned if report supports it | Role and data scope | No | FR49, Story 7.3 |
| Export Excel/PDF | None | Scoped | Scoped (PGĐ-TD: no per-record funding) | Own if allowed | Own if allowed | Assigned if allowed | Role and data scope | Yes | FR48, Story 7.3 |

### Việc của tôi (`/my-tasks`, `GET /api/v1/my-tasks`) — Story 14.1

Không có quyền mới: danh sách chỉ chứa việc mà người gọi đã được phép làm, lấy từ `allowedActions` của hồ sơ/đề tài, hàng đợi tờ trình và lời mời của chính người đó. `SYSTEM_ADMIN` và `STUDENT_USER` luôn nhận danh sách rỗng; menu ẩn mục này với đúng hai vai trò trên. PGĐ-TD và Phó phòng KHQS vẫn thấy mục này vì họ có thể là chủ nhiệm đề tài hoặc được mời phản biện. Việc "lập hội đồng đánh giá" hiện cho TP/TB và chuyên viên phụ trách hồ sơ, khi cấu hình `council_formation.EVALUATION` cho phép họ; ẩn khi tờ trình đang chờ duyệt hoặc hội đồng đã thành lập. Việc "phân công chuyên viên" chỉ hiện cho TP/TB và theo quyền phân công hiện hành, không lọc theo đơn vị.

## 10. Critical Negative Rules

- Frontend-only authorization is not sufficient; the backend enforces every protected action.
- One account holds exactly one system role; record relationships never create a system role.
- QT never receives business-record access, a scientific CV, a business dashboard or a reviewer assignment.
- `EXTERNAL_RESEARCHER_USER` is never PI, never sees intake periods and never creates proposals.
- PP and PGĐ-TD never approve, sign or route; PGĐ-TD never sees per-record funding.
- PGĐ-KH never approves topics, topic funding or liquidation.
- TP never performs completeness checks or supplement requests.
- CV never operates on proposals/projects assigned to another CV.
- No tờ trình skips a step; TB/TP never review a tờ trình they authored.
- Reviewers never see the record's action log. The PI sees the action log of their own record with reviewer identities hidden.
- Organization units never grant or block access to a record (§5).
- Reviewers, council and IRB members must not access unassigned records.
- Officer, reviewer, council or IRB assignment is denied when the candidate is PI,
  participant, `TOPIC_SECRETARY` or another excluded role on the same record. Ngoại lệ D-038:
  CV phụ trách đợt tiếp nhận có thể là PI/thành viên đề tài trong chính đợt mình phụ trách.
- A PI, member or reviewer never uses management authority (assignment, completeness,
  synthesis, decision, funding) on the same record; ngoại lệ D-038: TB/CV phụ trách tự kiểm
  tra đầy đủ và yêu cầu bổ sung hồ sơ của mình, chỉ cho hai thao tác này.
- The PI must not edit submitted proposals unless the workflow allows supplement or resubmission.
- File access must not be granted by object key alone.
- Direct status mutation is forbidden; transitions go through explicit domain actions.
- Sensitive actions fail closed when role, scope, relationship, assignment, conflict
  or state context cannot be resolved safely.
- Search results, dashboard totals, export files, notifications, audit views and file
  metadata must not leak unauthorized records.

## 11. Audit Requirements By Action

| Action | Audit Required | Minimum Context |
| --- | --- | --- |
| login / logout | Yes | actor, username, timestamp, result, request/session context |
| create/update/deactivate user | Yes | actor, target user, action, before/after status where feasible |
| assign role/scope/unit title | Yes | actor, target user, role, scope, title, timestamp |
| giao CV cho đợt tiếp nhận (D-038) | Yes | actor, intake period, CV cũ/mới, timestamp |
| create/update/open/close intake period | Yes | actor, intake period id/code, from/to status, timestamp |
| create/update proposal draft | Yes | actor, proposal id, changed section or safe summary, timestamp |
| upload/download/replace important file | Yes | actor, file id, target entity, action, timestamp, safe metadata |
| submit / resubmit proposal | Yes | actor, proposal id, from/to status, timestamp |
| request supplement | Yes | actor, proposal id, reason, due date, timestamp |
| assign/reassign/revoke responsible CV (thủ công hoặc áp dụng CV của đợt) | Yes | actor or system, record, old/new officer, đợt tiếp nhận, timestamp, reason |
| invite/accept/decline/revoke reviewer, council or IRB member | Yes | actor, record, member, role, decision, reason, timestamp |
| submit score/comment | Yes | actor, proposal id, review id, submitted status, timestamp |
| consolidate evaluation | Yes | actor, proposal id, evaluation summary id, timestamp |
| tờ trình submit/forward/return/approve/sign | Yes | actor, tờ trình id, procedure type, step, decision, reason, timestamp |
| approve/reject topic and funding | Yes | actor, target record, decision, from/to status, timestamp, note |
| create approved project / milestone change | Yes | actor, project id, milestone id, before/after state where feasible |
| submit progress report | Yes | actor, project id, report id, reporting period, timestamp |
| create/withdraw adjustment/extension request | Yes | actor, project id, request id, request type, reason, timestamp |
| sign adjustment/extension | Yes | actor, project id, request id, decision, timestamp |
| funding disbursement/settlement, funding increase (`submit-`/`approve-`/`reject-project-funding-increase`), liquidation, `approve-proposal-funding` | Yes | actor, project id, amount/document, decision, `liquidationNumber`, timestamp |
| create/assign task, update task status | Yes | actor, task id, assignees, linked record, from/to status, timestamp |
| export report | Yes | actor, report type, filters, scope, export format, timestamp |

## 12. Implementation Notes

- This file is the source of truth for permission implementation; §7 wins on conflict.
- The ten system role codes are those in §2 (`packages/permissions/src/system-roles.js`
  on `tuan/DocManS`). The `main` branch has all ten codes, and PGĐ-KH, PP and TB have
  the permissions in §7. An eleventh code, `STUDENT_USER`, was added
  on 2026-11-17 for Sinh viên NCKH only (D-045).
- Backend policies combine system role, record relationship, assignment,
  workflow state, tờ trình step, and conflict policy.
- Participation roles (`PROPOSAL_PI`, `TOPIC_PI`, `TOPIC_MEMBER`, `TOPIC_SECRETARY`,
  reviewer, council member/secretary, IRB member/secretary, responsible officer) are
  stored on the relevant relationship or assignment record, never inferred from the
  account role.
- Participation must be resolvable from the record to a user account; text-only
  entries cannot be used to evaluate conflict policy.
- The effective record relationship of the current user is returned with the record;
  the UI must not derive it from the system role.
- When conflict policy denies an action, the denial reason is available to the UI.
- UI button visibility is a UX hint only; backend checks are authoritative.
- API tests and manual QA include allowed and denied cases for every protected
  capability, and cross-scope leakage tests for aggregates, search, export,
  notifications and file metadata.
- Legacy roles removed: ADM, LD, VT, TBP, CB, HD, BC, and the former
  `SCIENTIFIC_MANAGEMENT_HEAD` / `SCIENTIFIC_MANAGEMENT_STAFF` codes.

## User Account assignment contract

Reviewer, council and IRB assignment (`proposal.review.assign`, including revocation)
follows these rules.

| Operation | Required checks | Evidence / disclosure |
| --- | --- | --- |
| Search eligible accounts | Roles configured by QT per council type⁸ (default TP/TB; assigned CV³ only if ticked); assignable state; current completeness evidence; active candidate; evaluation reviewers/council members and IRB members from any account with a scientific CV (never QT); no PI/team conflict or live duplicate | Account ID, display name, username, display-only unit title |
| Invite either duty | Recheck eligibility, proposal context, effective dates/deadline | Atomic invitation and audit |
| Accept / decline | Invitee only; decline requires reason; council tờ trình can be routed only when every member has accepted | Before acceptance only title, role, deadline and inviter |
| Read package/files or submit own review | Accepted assignment, no participation conflict, applicable state and disclosure; may cross unit boundaries | Own assignment and review only |
| Revoke either duty | Roles configured by QT⁸ (default TP/TB; assigned CV³ only if ticked), no actor conflict, assignable state, nonblank reason | Retain history and submitted reviews; immediately end access |

Council members who accepted can read the dossier only after BGĐ signs the council
establishment decision.

The acceptance council (Story 6.9) follows the same contract on `AcceptanceCouncilMember`:
formation roles come from QT config `ACCEPTANCE`; candidates are active accounts with a
scientific CV, never QT, never an active member of the project; invitation and listing are
allowed only while the project is `pending_acceptance` with a submitted dossier, no tờ trình
pending and the council not yet established. Accepted members read the acceptance dossier
only after GĐ or PGĐ-KH signs `ACCEPTANCE_COUNCIL`.

A supplement request (Story 6.9 part 3) returns the dossier to the PI: status
`supplement_requested` allows everything `draft` allows (sections, files, contributions,
submit with the same readiness). Existing council invitations are kept; invite, revoke,
respond and tờ trình lock while the project is `executing` and resume after resubmission.

## Researcher Profile completion — 2026-09-15

[Researcher Profile / Account / My Profile contract](contracts/researcher-profile-access.md)
remains the source for API/data fields, credential delivery, migration compatibility
and history retention.

- QT, TP and CV manage internal/external profiles
  independently of Accounts. Profile activation and account activation remain
  separate actions.
- Every role except QT has a scientific CV and self-updates it through My Profile.
- Account provisioning creates linked `PENDING_ACTIVATION` researcher accounts:
  INTERNAL profiles provision by default with required email; EXTERNAL profiles
  provision only when the manager checks `Tạo tài khoản truy cập hệ thống`.
- Activation uses hashed single-use tokens, expires exactly after 48 hours and sends
  only a setup-password link. No temporary password is generated, emailed, persisted,
  returned to staff or placed in audit.
- Login accepts either configured username or account email. Username is optional at
  provisioning, unique when set later by the linked user, and never inferred from email.
- My Profile uses the active Account's current link. Only own personal/scientific
  fields and own username are editable; type, status, linkage, email credential
  destination and role/scope remain administrative.
- Profile/link/account/activation/username/account-status audit is preserved with
  safe transactional change facts.

### Researcher profile action matrix

| Action | QT / TP / CV | Linked active account (any role except QT) | Other account |
| --- | --- | --- | --- |
| Directory/create/read/update/status | All profiles | No directory; own profile through My Profile | Deny |
| Publication/participation edits | All profiles | Own profile only | Deny |
| Account create/link/unlink/resend activation | All profiles, matching researcher account; email/context/reason as required | Deny | Deny |
| Own username update | Deny unless through explicit support flow | Own active linked account only | Deny |
| Own profile read/update | — | Current active linked profile; personal allowlist | Deny |
| History | Profile history | Own scientific/profile changes only | Deny |
| Normal features before activation | Deny | Deny | Deny |

These profile permissions do not widen any business-record permission in this matrix.

**Narrow exception — proposal member lookup (D-039, 2026-11-01):** a user allowed to create
proposal drafts may look up researcher profiles through
`GET /api/v1/research-proposals/member-candidates?keyword=` solely to pick research team
members. It matches on full name only (`fullNameKey`, at least 2 characters, at most 20
results), ACTIVE profiles only, every unit, INTERNAL and EXTERNAL. Results carry only `id`,
full name, academic rank, academic degree, organization and `hasAccount`; never email, phone
or other contact fields. This is not a directory: `GET /researcher-profiles` stays as above.

### Implementation scope

On `DocManS` the model is implemented on the existing proposal, intake,
researcher-profile, file and evaluation features. Approved projects, council/IRB
lifecycles, institutional dashboards, general search/report/export and
notification/My Work backends remain planned where no operational source exists
(tờ trình routing, council invitations and dashboard breakdowns exist on
`tuan/DocManS`). `PROJECT_MANAGEMENT_OFFICER` is a contract relationship, not a
persisted orphan assignment.
Dashboard showcase data is not an institutional report or proof of authorization.
Future source domains must apply the same scope, relationship, conflict and disclosure
checks before aggregates or drill-down. Dashboard filters include year, unit, level,
field and nature (Quân sự / Dân sự / Chưa phân loại) with a responsible-CV breakdown
and an "unassigned" group. Only GĐ gets topic/funding decision queues; GĐ and PGĐ-KH
get signature queues; TB gets the tờ trình review queue and TP the approval queue.
Proposal funding currently provides `budgetMetadata.amount` (requested funding); never
infer expenditure or add ledgers, payments, banking, invoices or ERP integration.

## Self-registration — D-044 (2026-11-10, Story 13.11)

- Anyone may self-register with any email when QT sets `self_registration_enabled = true`
  (default `false`); they choose a username and "Trong học viện" (NCV) or "Ngoài học viện" (NNB).
- Flow: `pending_email_verification` → (activation link, 48h, sets password) → `pending_approval`
  → approved `active` | rejected `rejected`; an unverified request past 48h becomes `expired`.
- QT, TB and CV approve or reject Academy-wide; TP, PP and others can
  neither see nor decide requests. The approver picks the management unit and may switch NCV ↔ NNB.
- The researcher profile is created at approval, not at registration, because the management unit
  is mandatory and is only chosen by the approver.
- Reject/expire is a soft release: the user row stays for audit, `credentialEmail` and
  `usernameKey` are cleared so they can be reused; original values live in audit facts.
- Login for a `pending_approval` account reveals the pending state only after the correct password.

- **Giao diện hệ thống (`ui_theme`).** Chỉ QT (`SYSTEM_ADMIN`) đổi qua `PUT /api/v1/config/system-parameters`
  (giá trị `classic` | `institutional` | `workbench`, có audit `update-system-parameter`). `GET /api/v1/ui-theme` đọc công khai,
  không cần phiên; thiếu hoặc sai giá trị thì trả `classic`.

## Văn bản & Biểu mẫu (`/documents`, `api/v1/scientific-documents`)

- Mọi tài khoản đã đăng nhập được xem danh sách, chi tiết và tải tệp của văn bản đang hiệu lực (`ACTIVE`);
  mỗi lượt tải ghi audit `download-scientific-document`.
- Chỉ QT, TP, TB và CV (`SYSTEM_ADMIN`, `RESEARCH_MANAGEMENT_HEAD`, `RESEARCH_BOARD_HEAD`,
  `RESEARCH_MANAGEMENT_STAFF`) được tải lên, sửa, thay tệp, xoá mềm và xem văn bản `INACTIVE`; không xét phạm vi đơn vị.
  Vai trò khác nhận 403. Mọi thay đổi ghi audit `create-` / `update-` / `delete-scientific-document`.
- Tệp theo cùng quy tắc với `modules/files` (đuôi, MIME, chữ ký nội dung, giới hạn `file_max_upload_mb`);
  thay tệp tạo object mới, bản cũ vẫn nằm trên MinIO.

## Sinh viên NCKH (`/student-research`, `api/v1/student-research`) — D-045 (2026-11-17)

The 10-role tables above (§7–§9) do not list SV; every cell for SV there is "Không".
Student research is a separate module with these rules.

**Student registration.** QT sets `student_registration_enabled = true` (default `false`,
independent of `self_registration_enabled`). `/register` asks "Sinh viên" or "Nhà khoa học" (a
researcher then picks inside/outside the academy). A student enters only họ tên, email, username and
a Hệ (`HVQY-HE-1..5`; the API rejects any other unit). An inside-academy researcher cannot pick the
`EXT` unit. Flow: `pending_email_verification` → activation link (48h, sets password) → `active`.
No approval step and no approver notification.

**Student profile** (`/student-profile`, `GET/PUT api/v1/student-research/profile`). After login the
student fills mã sinh viên (unique), lớp/khoá, số điện thoại and điểm tổng kết học kỳ trước (0–10);
all four are required to save. Without a profile the student cannot create a topic and the leader
cannot add them to a group (409 `STUDENT_PROFILE_INCOMPLETE`). A student invited by email without an
account still joins on activation and completes the profile afterwards.

**Period (đợt).** One per year (`year` unique). Max members per topic 1–5, leader included.

**Topic (đề tài).** Statuses: `pending_approval` → `approved` | `rejected` → (edit = resubmit)
`pending_approval`; `approved` → `closed`. One student is in at most one topic per period.
Effective deadline = topic `deadlineOverride`, else the period `submissionDeadline`.

| Action | TP | TB | CV phụ trách đợt | CV khác | Trưởng nhóm (SV) | Thành viên (SV) | SV khác / vai trò khác |
| --- | --- | --- | --- | --- | --- | --- | --- |
| List periods and download templates | Có | Có | Có | Có | Có | Có | SV: Có; khác: Không |
| Create period (becomes its officer) | Không | Không | — | Có | Không | Không | Không |
| Edit period title, max members, templates | Không | Không | Có | Không | Không | Không | Không |
| Change period deadline | Có | Có | Có | Không | Không | Không | Không |
| Reassign responsible CV | Có | Không | Không | Không | Không | Không | Không |
| See topics of the period, download their files | Có | Có | Có | Không | Own topic | Own topic | Không |
| Register a topic (registration form required, before deadline) | Không | Không | Không | Không | Có | — | SV chưa có đề tài trong đợt |
| Edit topic / resubmit; add or remove members (pending or rejected, before deadline) | Không | Không | Không | Không | Có | Không | Không |
| Leave the topic (own membership, not closed) | Không | Không | Không | Không | Không | Có | Không |
| Approve / reject (reason) registration | Không | Không | Có | Không | Không | Không | Không |
| Upload or replace registration form (not closed, before deadline) | Không | Không | Không | Không | Có | Không | Không |
| Upload or replace full / summary report (approved, before deadline) | Không | Không | Không | Không | Có | Không | Không |
| Set or clear a topic deadline override (unlock) | Có | Có | Có | Không | Không | Không | Không |
| Score (0–100), optional award, close | Không | Không | Có | Không | Không | Không | Không |
| Upload award evidence (closed with an award) | Không | Không | Có | Không | Có | Không | Không |

- Members are added by email or username. Only active SV accounts can be added; an email with
  no account gets an email invitation and joins when that email activates an SV account.
- Invitation emails are limited to 5 per leader per 15 minutes.
- Documents: `.doc`, `.docx`, `.pdf`. Award evidence: `.jpg`, `.png`, `.pdf`. Replacing keeps
  the previous version as a deleted `FileRecord`. These files are not served by `api/v1/files`.
- After closing, score, award and documents cannot be changed. Every mutation is audited.

---

## Báo cáo công tác KHQS & Số quyết định (`/reports`, `api/v1/khqs-reports`)

### 1. Trang báo cáo (`/reports`) và API `api/v1/khqs-reports/:year/:period`

- **Truy cập `/reports` (tab Kinh phí & Tiến độ)**: Ban Giám đốc (`LEADERSHIP_APPROVAL_AUTHORITY`, `SCIENCE_DEPUTY_DIRECTOR`, `RESEARCH_OVERSIGHT_AUTHORITY`), `RESEARCH_MANAGEMENT_HEAD`, `RESEARCH_BOARD_HEAD`, `RESEARCH_MANAGEMENT_DEPUTY_HEAD`, `RESEARCH_MANAGEMENT_STAFF`. Từ chối `RESEARCHER_INTERNAL_USER`, `EXTERNAL_RESEARCHER_USER`, `STUDENT_USER`, `SYSTEM_ADMIN`.
- **Giới hạn hiển thị kinh phí từng đề tài**: `RESEARCH_OVERSIGHT_AUTHORITY` (PGĐ-TD) và `RESEARCH_MANAGEMENT_DEPUTY_HEAD` (PP) chỉ xem báo cáo kinh phí tổng hợp (`BudgetSummaryPanel`) và không thấy cột/bộ lọc kinh phí từng hồ sơ, đề tài ở tab Tiến độ.
- **Báo cáo công tác KHQS định kỳ (`H1` / `FY`)**:

| Hành động | GĐ | PGĐ-KH | TP | TB | PGĐ-TD / PP / CV / NCV / NNB / SV / QT |
| --- | --- | --- | --- | --- | --- |
| Xem và xuất Word (`.docx`) / Excel (`KQ-1..KQ-6`) | Có | Có | Có | Có | Không (403) |
| Lưu nội dung báo cáo, biểu nhập tay (`KQ-3`, `KQ-4`, `KQ-6`) và ghi chú `overrides` | Không (403) | Không (403) | Có | Có | Không (403) |

- Dữ liệu `KQ-1`, `KQ-2` tổng hợp theo thời gian thực từ `ApprovedProject` (không gồm `preparing`) và `ProjectFundingRecord` (`latestFunding`); ghi nhận vào `KhqsPeriodicReport` kèm kiểm tra khóa lạc quan (`version`, trả 409 khi cũ) và `AuditLog`.

### 2. Bộ đếm số văn bản tự động & Xuất văn bản `.docx`

- Bảng `document_number_counters` cấp phát tuần tự nguyên tử theo `(scope, year)`:
  - Mã hồ sơ (`research-proposals.code`, `YYYY-UNIT-NNN`) cấp khi nộp lần đầu và kế thừa sang `ApprovedProject.code`.
  - Số quyết định phê duyệt đề tài (`ProposalDecision.decisionNumber`), thành lập Hội đồng đánh giá / Hội đồng IRB / Hội đồng nghiệm thu (`ApprovalSubmission.decisionNumber`, `IrbCouncil.establishmentDecisionNumber`, mẫu `<NNN>/QĐ-<INSTITUTION_SHORT_NAME>/<YYYY>`, `Thông tư 14/2022/TT-BQP`): nhập tay (kiểm tra trùng `@unique`, trả 409 `DECISION_NUMBER_TAKEN`) hoặc để trống để tự động cấp khi phê duyệt / ký thành lập; trả về `null` khi từ chối.
  - Số Giấy chứng nhận đạo đức (`IrbCertificate.certificateNumber`, mẫu `IRB-<INSTITUTION_SHORT_NAME>-<YYYY>-<NNN>`) cấp nguyên tử khi GĐ hoặc PGĐ-KH ký tờ trình `IRB_CERTIFICATE`, ràng buộc `UNIQUE`, hiệu lực từ ngày ký đến `ApprovedProject.endDate`.
  - Số biên bản thanh lý (`ProjectLiquidation.liquidationNumber`, mẫu `N/BBTL-<INSTITUTION_SHORT_NAME>/YYYY`) cấp qua `allocateLiquidationNumber`.

---

## Hội đồng Đạo đức trong nghiên cứu Y sinh học (IRB — Epic 22)

### 1. Tập action và cấu hình hội đồng
- **15 action IRB & Hồ sơ đạo đức** trong `packages/permissions/src/index.ts` (và `.js`) & `apps/api/src/approved-projects/project-capability-v1.ts`:
  - Hồ sơ đạo đức: `ethics-dossier.read`, `ethics-dossier.create`, `ethics-dossier.edit`, `ethics-dossier.submit`, `ethics-dossier.request-supplement`.
  - Hội đồng IRB: `irb-council.read`, `irb-council.invite`, `irb-council.revoke`, `irb-council.respond`, `irb-council.submit`, `irb-council.sign`, `irb-council.review`, `irb-council.conclude`, `irb-council.submit-certificate`, `irb-council.sign-certificate`.
- **Cấu hình `council_formation.IRB` (`enforced: true`)**: khoảng `5–15` thành viên (mặc định `5`: `1` Chủ tịch `council_chair`, `1` Thư ký `council_secretary`, `2` Phản biện `reviewer`, `memberCount - 4` Ủy viên `committee_member`). Vai trò lập mặc định `TP` và `TB`; `CV` phụ trách chỉ lập/mời khi QT tích chọn.

### 2. Quy tắc truy cập, che dữ liệu và tính bất biến
- **Che dữ liệu tiền thành lập**: trước khi hội đồng ở trạng thái `established`, người được mời chỉ thấy tên đề tài, mã đề tài, ngày họp dự kiến, vai trò được mời và người mời (`ethics-dossier.read` bị từ chối). Sau khi ký thành lập, chỉ thành viên có `invitationStatus = accepted` mới đọc được 6 mục và tệp `ethics_dossier`.
- **Chặn vai trò & xung đột**: `SYSTEM_ADMIN`, `STUDENT_USER`, người tham gia đề tài (`ApprovedProjectMember` hiệu lực / PI) không được mời vào hội đồng IRB; mỗi người tối đa 1 ghế/vòng; thành viên hội đồng IRB bị chặn tuyệt đối ở mọi bước xử lý tờ trình `IRB_COUNCIL` / `IRB_CERTIFICATE`; người từng phản biện đề xuất nguồn bị chặn tuyệt đối khi ký ở bước `LEADERSHIP`; thành viên đề tài bị chặn tuyệt đối khi ký ở bước `LEADERSHIP` và mặc định bị chặn ở bước rà soát `BOARD_REVIEW` / `HEAD_REVIEW` (trừ khi vai trò được bật ngoại lệ "Phụ trách" D-041, vốn không miễn trừ xung đột phản biện); `RESEARCH_OVERSIGHT_AUTHORITY` (PGĐ-TD) và `RESEARCH_MANAGEMENT_DEPUTY_HEAD` (PP) không đọc hồ sơ đạo đức (`ethics-dossier.read` và `finalizedConclusion` đều bị che) và không ký bất kỳ bước IRB nào. Ngoại lệ: Phó phòng là chủ nhiệm (PI) vẫn đọc hồ sơ đạo đức của chính đề tài mình. Không mời được người duy nhất không xung đột còn giữ bước `BOARD_REVIEW`, `HEAD_REVIEW` hoặc `LEADERSHIP` của tờ trình `IRB_COUNCIL` vào hội đồng (`400 ROUTING_ACTOR_UNAVAILABLE`): thành viên hội đồng không xử lý tờ trình lập chính hội đồng đó. Ngoài tờ trình của chính hội đồng, hai tuỳ chọn `irb_member_can_sign_own_project` và `irb_observer_can_read_ethics_dossier` (mặc định tắt) còn chặn người giữ ghế ký tờ trình khác của đề tài, và chặn Phó phòng/PGĐ theo dõi đọc hồ sơ đạo đức.
- **Đánh giá & Kết luận**: chỉ `council_chair`, `reviewer`, `committee_member` đã `accepted` gửi `IrbReview` (không chấm điểm; `council_secretary` bị chặn `403`). Chỉ `council_secretary` lập/chốt `IrbConclusion` sau khi **mọi `reviewer`** đã gửi nhận xét. Trigger PostgreSQL `protect_submitted_irb_review` và `protect_finalized_irb_conclusion` chặn mọi sửa/xoá ở tầng DB.
- **Tờ trình & Cấp Giấy chứng nhận**: `IRB_COUNCIL` và `IRB_CERTIFICATE` đi 4 bước `CV/TB/TP → TB → TP → GĐ/PGĐ-KH` (`LEADERSHIP`). Khi `IRB_CERTIFICATE` bị trả lại (ở bước `BOARD_REVIEW`, `HEAD_REVIEW` hoặc `LEADERSHIP`, bắt buộc lý do), hệ thống sinh bản `IrbConclusion` mới (`revision + 1`, trạng thái `draft`) cho Thư ký sửa và giữ nguyên bản cũ.
- **Yêu cầu bổ sung & Chặn nghiệm thu (`D-IRB-5`)**: hỗ trợ 3 nguồn (`staff_check`, `irb_conditional`, `irb_rejected`), bắt buộc lý do và hạn bổ sung ở tương lai; tự bỏ tích `commitment`, tăng `version` khi nộp lại và khoá xoá tệp thuộc phiên bản cũ. Kết luận `rejected` chặn `AcceptanceDossiersService.submit` (`400 ETHICS_IRB_REJECTED`) cho đến khi PI nộp lại phiên bản mới, lập vòng IRB mới (`roundNumber + 1`) và được cấp Giấy chứng nhận hợp lệ.

### 3. Hàng đợi, Thông báo và Dashboard (Story 22.7)
- **Hàng đợi `/approvals` (`GET /api/v1/approval-submissions/queue`)**: trả cả tờ trình ở bước `LEADERSHIP` (gồm `IRB_COUNCIL`, `IRB_CERTIFICATE` và các loại hợp lệ khác) khi `canSignApproval(actor, row.signer)` đúng, `actor` không phải người lập, `!actorConflicted` và `!hasProjectLeadershipConflict` (đồng bộ cùng `notifyApprovalStep`, `assertReadyForLeadership` và lọc thông báo `approval`); kèm `actionHref` điều hướng thẳng tới `/projects/[id]/irb-council` (hoặc `/projects/[id]/acceptance-council`).
- **Mục lời mời `/invitation-to-review` (`GET /api/v1/projects/irb-council/my-seats`)**: chỉ trả các ghế `invited` / `accepted` thuộc vòng chưa `superseded` của chính người gọi (loại ghế bị xung đột thành viên đề tài, che `projectStatus` trước khi hội đồng thành lập và không lộ dữ liệu hồ sơ y đức).
- **Thông báo (`NotificationsService`)**: thông báo mời cá nhân (`irb-council.invited`) chỉ hiển thị khi người xem còn ghế IRB hiệu lực; mọi thông báo `irb_council` khác và `irb_certificate` yêu cầu ghế `accepted` trên hội đồng `established` (chưa `revoked`, không xung đột thành viên đề tài) hoặc quyền `ethics-dossier.read` trên đề tài.
- **Dashboard (`/dashboard`, `DashboardService.getStats`)**: chỉ tổng hợp trạng thái hồ sơ y đức/IRB trên danh sách đề tài `actor` có `ethics-dossier.read` và đếm lời mời/nhận xét/kết luận IRB khả dụng của chính `actor`; các vai trò thiếu `ethics-dossier.read` (`PGĐ-TD`, `PP`) trả `irb: null` khi không có ghế IRB cá nhân hoặc `restricted: true` để UI chỉ hiển thị bộ đếm việc IRB cá nhân và ẩn toàn bộ phân rã số liệu hồ sơ y đức/IRB.

