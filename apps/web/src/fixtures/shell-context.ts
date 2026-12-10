import {
  BarChart3,
  Bell,
  BookCopy,
  BookOpen,
  Building2,
  CalendarDays,
  CalendarRange,
  FileCheck2,
  FileClock,
  FileSearch,
  FileText,
  Files,
  FolderKanban,
  GraduationCap,
  History,
  LayoutDashboard,
  Presentation,
  Settings2,
  ShieldCheck,
  UserPlus,
  UserRoundSearch,
  Users
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { SystemRole } from "@rtms/permissions";

export type UserRole = SystemRole;

export type AccountProfile = {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  roleLabel: string;
  unit: string;
  initials: string;
};

export type NavigationItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

export type RouteDefinition = {
  eyebrow: string;
  title: string;
  description: string;
  summaryTitle: string;
  summaryBody: string;
};

export const accountProfiles: AccountProfile[] = [
  {
    id: "leadership-nguyen-van-minh",
    username: "nvm_bgh",
    name: "GS. TS. Nguyễn Văn Bảo",
    role: "LEADERSHIP_APPROVAL_AUTHORITY",
    roleLabel: "Giám Đốc",
    unit: "Ban Giám Đốc",
    initials: "T"
  },
  {
    id: "staff-vu-lan",
    username: "vlan_qlkh",
    name: "TS. Trần Thị Mai",
    role: "RESEARCH_MANAGEMENT_HEAD",
    roleLabel: "Trưởng phòng quản lý khoa học",
    unit: "Trưởng phòng KHQS",
    initials: "P"
  },
  {
    id: "staff-huynh-dang-tien",
    username: "rmstaff1",
    name: "TS. Huỳnh Đặng Tiến",
    role: "RESEARCH_MANAGEMENT_STAFF",
    roleLabel: "Chuyên viên quản lý khoa học",
    unit: "Phòng KHQS",
    initials: "T"
  },
  {
    id: "oversight-vu-nhat-dinh",
    username: "deputysci",
    name: "Thiếu tướng PGS. TS. Lê Quang Khải",
    role: "SCIENCE_DEPUTY_DIRECTOR",
    roleLabel: "Phó Giám đốc phụ trách Khoa học",
    unit: "Ban Giám Đốc",
    initials: "Đ"
  },
  {
    id: "pi-pham-anh-tuan",
    username: "pi1_pi",
    name: "TS. Phạm Văn Dũng",
    role: "RESEARCHER_INTERNAL_USER",
    roleLabel: "Chủ nhiệm đề tài",
    unit: "Khoa Toán - Tin học",
    initials: "T"
  },
  {
    id: "reviewer-tran-thu-ha",
    username: "ttha_reviewer",
    name: "TS. Hoàng Minh Đức",
    role: "RESEARCHER_INTERNAL_USER",
    roleLabel: "Thành viên Hội đồng",
    unit: "Ban Quản lý KHQS",
    initials: "T"
  },
  {
    id: "admin-nguyen-quoc-bao",
    username: "nqbao_admin",
    name: "TS. Bùi Văn Khánh",
    role: "SYSTEM_ADMIN",
    roleLabel: "Quản trị hệ thống",
    unit: "Khoa Toán - Tin học",
    initials: "T"
  }
];

export const routeDefinitions: Record<string, RouteDefinition> = {
  "/dashboard": {
    eyebrow: "Điều hành",
    title: "Dashboard",
    description: "Tổng hợp các chỉ số, danh sách và tín hiệu cần xử lý theo vai trò đang đăng nhập.",
    summaryTitle: "Tổng hợp điều hành",
    summaryBody: "Chỉ số và danh sách trong phân hệ này được điều chỉnh theo vai trò, đơn vị và phạm vi nghiệp vụ hiện hành."
  },
  "/approvals": {
    eyebrow: "Phê duyệt",
    title: "Hồ sơ chờ phê duyệt",
    description: "Theo dõi các hồ sơ đã hoàn tất thẩm định và đang chờ quyết định của lãnh đạo.",
    summaryTitle: "Tầm nhìn phê duyệt",
    summaryBody: "Danh sách ưu tiên theo hạn xử lý, kết quả thẩm định và mức độ cần theo dõi để bảo đảm quyết định đúng tiến độ."
  },
  "/projects": {
    eyebrow: "Theo dõi đề tài",
    title: "Theo dõi đề tài",
    description: "Quan sát tiến độ, mốc báo cáo và các dấu hiệu cần can thiệp đối với đề tài đang thực hiện.",
    summaryTitle: "Điều phối tiến độ",
    summaryBody: "Phân hệ này tổng hợp trạng thái thực hiện, cảnh báo trễ hạn và các nhiệm vụ liên quan đến đề tài đã được phê duyệt."
  },
  "/projects/import": {
    eyebrow: "Quản lý đề tài",
    title: "Nhập đề tài các năm trước",
    description: "Số hoá và lưu trữ các đề tài từ những năm trước theo biểu mẫu chi tiết hoặc nhập hàng loạt từ tệp Excel (.xlsx).",
    summaryTitle: "Số hoá đề tài lưu trữ",
    summaryBody: "Chỉ Chuyên viên Phòng KHQS được phép nhập đề tài các năm trước thuộc phạm vi đơn vị quản lý và đính kèm hồ sơ lưu trữ gốc."
  },
  "/reports": {
    eyebrow: "Báo cáo",
    title: "Báo cáo tổng hợp",
    description: "Tổng hợp dữ liệu theo đợt, đơn vị, lĩnh vực và trạng thái để phục vụ điều hành.",
    summaryTitle: "Khung tổng hợp số liệu",
    summaryBody: "Báo cáo được cấu hình theo phạm vi dữ liệu hiện hành và sẵn sàng cho xuất biểu mẫu văn phòng."
  },
  "/proposals": {
    eyebrow: "Hồ sơ đề xuất",
    title: "Quản lý đề tài",
    description: "Tra cứu, lọc và xử lý hồ sơ đề tài theo đợt tiếp nhận và trạng thái nghiệp vụ.",
    summaryTitle: "Danh mục hồ sơ",
    summaryBody: "Thông tin được sắp xếp theo mã hồ sơ, đơn vị, chủ nhiệm, trạng thái và hạn xử lý để hỗ trợ xử lý nhanh."
  },
  "/intakes": {
    eyebrow: "Tiếp nhận",
    title: "Đợt tiếp nhận",
    description: "Quản lý khung thời gian, đơn vị áp dụng và yêu cầu hồ sơ của từng đợt tiếp nhận.",
    summaryTitle: "Điều phối đợt tiếp nhận",
    summaryBody: "Mốc thời gian, quy định và thành phần hồ sơ được quản lý tập trung để phục vụ công tác tiếp nhận."
  },
  "/reviews": {
    eyebrow: "Thẩm định",
    title: "Đánh giá hồ sơ",
    description: "Theo dõi tiến độ đánh giá, phân công hội đồng và tổng hợp nhận xét chuyên môn.",
    summaryTitle: "Tiến độ thẩm định",
    summaryBody: "Danh sách này ưu tiên các hồ sơ đang chờ nhận xét, quá hạn phân công và các phiên cần tổng hợp kết quả."
  },
  "/my-proposals": {
    eyebrow: "Hồ sơ cá nhân",
    title: "Hồ sơ của tôi",
    description: "Quản lý các hồ sơ đang chuẩn bị, đã nộp và cần bổ sung thuộc thẩm quyền của chủ nhiệm.",
    summaryTitle: "Hồ sơ theo dõi",
    summaryBody: "Người dùng có thể theo dõi nhanh tình trạng hồ sơ, thành phần cần cập nhật và các mốc cần xử lý tiếp theo."
  },
  "/my-projects": {
    eyebrow: "Triển khai đề tài",
    title: "Đề tài đang thực hiện",
    description: "Theo dõi tiến độ, milestone và báo cáo định kỳ của đề tài đang được giao chủ trì.",
    summaryTitle: "Tiến độ thực hiện",
    summaryBody: "Mỗi đề tài đều được hiển thị cùng mốc báo cáo, nhiệm vụ cần xử lý và các tài liệu liên quan."
  },
  "/periodic-reports": {
    eyebrow: "Báo cáo định kỳ",
    title: "Báo cáo định kỳ",
    description: "Tập trung các báo cáo sắp đến hạn, đã gửi và cần bổ sung trong kỳ báo cáo hiện hành.",
    summaryTitle: "Lịch báo cáo",
    summaryBody: "Tiến độ nộp báo cáo và các yêu cầu bổ sung được quản lý theo chu kỳ đề tài và đơn vị chủ trì."
  },
  "/my-tasks": {
    eyebrow: "Công việc",
    title: "Công việc của tôi",
    description: "Tổng hợp công việc được giao, ưu tiên xử lý và các hạn cần hoàn tất.",
    summaryTitle: "Theo dõi thực hiện",
    summaryBody: "Nhiệm vụ được gom theo hạn, mức ưu tiên và bản ghi liên quan để giúp sắp xếp thứ tự xử lý."
  },
  "/notifications": {
    eyebrow: "Thông báo",
    title: "Thông báo",
    description: "Theo dõi các thông báo nghiệp vụ, nhắc hạn và các cập nhật liên quan đến vai trò đăng nhập.",
    summaryTitle: "Kênh nhắc việc",
    summaryBody: "Thông báo trong hệ thống được sắp xếp theo mức độ ưu tiên và thời điểm phát sinh để dễ dàng theo dõi."
  },
  "/assigned-proposals": {
    eyebrow: "Phân công",
    title: "Hồ sơ được phân công",
    description: "Tập hợp các hồ sơ reviewer và thành viên hội đồng được giao xem xét.",
    summaryTitle: "Danh sách thẩm định",
    summaryBody: "Hồ sơ được sắp xếp theo hạn nhận xét, lĩnh vực và tình trạng hoàn thành để đảm bảo tiến độ đánh giá."
  },
  "/invitation-to-review": {
    eyebrow: "Phản biện chuyên gia",
    title: "Được mời phản biện",
    description: "Danh sách các hồ sơ đề xuất và hội đồng nghiệm thu đề tài bạn được mời tham gia phản biện, đánh giá.",
    summaryTitle: "Hồ sơ nhận xét",
    summaryBody: "Mỗi mục bao gồm hạn chấm, lời mời hội đồng và tình trạng nộp nhận xét theo phân công."
  },
  "/my-reviews": {
    eyebrow: "Nhận xét",
    title: "Đánh giá của tôi",
    description: "Quản lý tiến độ chấm điểm, nhận xét và kiến nghị đối với các hồ sơ đã được giao.",
    summaryTitle: "Hồ sơ nhận xét",
    summaryBody: "Mỗi mục bao gồm hạn chấm, kết quả tạm thời và tình trạng nộp nhận xét theo phân công."
  },
  "/council-schedule": {
    eyebrow: "Lịch hội đồng",
    title: "Lịch họp hội đồng",
    description: "Theo dõi lịch họp, thành phần tham gia và tài liệu cần chuẩn bị cho từng phiên hội đồng.",
    summaryTitle: "Lịch điều phối",
    summaryBody: "Kế hoạch họp hội đồng được sắp xếp theo thời gian và điểm họp để phục vụ công tác tham gia đúng lịch."
  },
  "/student-research": {
    eyebrow: "Sinh viên NCKH",
    title: "Sinh viên nghiên cứu khoa học",
    description: "Đợt nghiên cứu khoa học sinh viên hằng năm: đăng ký đề tài, nộp tài liệu, chấm điểm và xếp giải.",
    summaryTitle: "Đợt hằng năm",
    summaryBody: "Mỗi năm một đợt do một chuyên viên phụ trách; nhóm sinh viên nộp và thay tài liệu đến hạn cuối."
  },
  "/student-profile": {
    eyebrow: "Sinh viên NCKH",
    title: "Hồ sơ sinh viên",
    description: "Bổ sung mã sinh viên, lớp, số điện thoại và điểm tổng kết học kỳ trước.",
    summaryTitle: "Hồ sơ cá nhân",
    summaryBody: "Cần đủ thông tin này trước khi đăng ký hoặc tham gia đề tài Sinh viên NCKH."
  },
  "/registration-requests": {
    eyebrow: "Tài khoản nhà nghiên cứu",
    title: "Yêu cầu đăng ký",
    description: "Duyệt hoặc từ chối tài khoản tự đăng ký đã xác minh email.",
    summaryTitle: "Duyệt tài khoản",
    summaryBody: "QT, Trưởng ban và Chuyên viên QLKH chọn đơn vị quản lý khi duyệt; hồ sơ nhà khoa học được tạo cùng lúc."
  },
  "/users": {
    eyebrow: "Quản trị",
    title: "Người dùng",
    description: "Quản lý tài khoản, trạng thái hoạt động và gán vai trò cho người dùng hệ thống.",
    summaryTitle: "Danh mục tài khoản",
    summaryBody: "Danh sách tài khoản được đối chiếu theo đơn vị, vai trò và trạng thái để đảm bảo vận hành an toàn."
  },
  "/roles": {
    eyebrow: "Quản trị",
    title: "Vai trò",
    description: "Quản lý nhóm quyền và phạm vi nghiệp vụ được áp dụng cho từng vai trò hệ thống.",
    summaryTitle: "Khung phân quyền",
    summaryBody: "Vai trò và quyền được cấu hình nhất quán để hỗ trợ kiểm soát truy cập theo nghiệp vụ."
  },
  "/units": {
    eyebrow: "Quản trị",
    title: "Đơn vị",
    description: "Quản lý danh mục đơn vị và phạm vi tổ chức phục vụ phân quyền theo đơn vị.",
    summaryTitle: "Danh mục đơn vị",
    summaryBody: "Thông tin đơn vị được sử dụng làm căn cứ cho phân quyền, thống kê và báo cáo phạm vi dữ liệu."
  },
  "/catalogs": {
    eyebrow: "Quản trị",
    title: "Danh mục",
    description: "Quản lý các danh mục dùng chung phục vụ tiếp nhận, thẩm định, theo dõi và báo cáo.",
    summaryTitle: "Thông tin danh mục",
    summaryBody: "Danh mục được cập nhật tập trung để đảm bảo thuật ngữ và giá trị tham chiếu thống nhất toàn hệ thống."
  },
  "/system-settings": {
    eyebrow: "Quản trị",
    title: "Cấu hình hệ thống",
    description: "Theo dõi tham số vận hành và các tùy chỉnh nền phục vụ quản trị hệ thống.",
    summaryTitle: "Tình hình cấu hình",
    summaryBody: "Phân hệ này tập trung các tham số quản trị cốt lõi, sử dụng cho nhắc việc, thông báo và vận hành nội bộ."
  },
  "/documents": {
    eyebrow: "Văn bản & Biểu mẫu",
    title: "Văn bản & Biểu mẫu",
    description: "Hệ thống văn bản quy phạm, quy chế quản lý khoa học công nghệ và biểu mẫu hướng dẫn.",
    summaryTitle: "Kho tài liệu KH&CN",
    summaryBody: "Cung cấp các văn bản pháp lý, quy chế và biểu mẫu chuẩn phục vụ nghiên cứu viên và hội đồng."
  },
  "/conferences": {
    eyebrow: "Hội nghị khoa học",
    title: "Hội nghị khoa học",
    description: "Tạo hội nghị, giao chuyên viên phụ trách, mời nhà khoa học và theo dõi bài nộp.",
    summaryTitle: "Hội nghị khoa học",
    summaryBody: "Trưởng phòng KHQS tạo hội nghị và giao chuyên viên; chuyên viên mời khách, gửi thư, xếp chương trình và phát hành kỷ yếu."
  },
  "/my-conferences": {
    eyebrow: "Hội nghị khoa học",
    title: "Hội nghị của tôi",
    description: "Thư mời tham dự hội nghị, nộp tóm tắt và toàn văn báo cáo tham luận.",
    summaryTitle: "Hội nghị của tôi",
    summaryBody: "Nhận lời hoặc từ chối thư mời; báo cáo viên nộp tóm tắt và toàn văn trước hạn."
  },
  "/system-logs": {
    eyebrow: "Quản trị",
    title: "Nhật ký hệ thống",
    description: "Tra cứu nhật ký vận hành và các hành động quan trọng phục vụ theo dõi hệ thống.",
    summaryTitle: "Theo dõi nhật ký",
    summaryBody: "Nhật ký được tập hợp theo thời điểm và loại sự kiện để hỗ trợ vận hành và truy vết thông tin."
  }
};

export const navigationByRole: Record<UserRole, NavigationItem[]> = {
  LEADERSHIP_APPROVAL_AUTHORITY: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/proposals", label: "Giám sát hồ sơ đề xuất", icon: Files },
    { href: "/approvals", label: "Chờ tôi quyết định", icon: FileClock },
    { href: "/projects", label: "Theo dõi đề tài", icon: FolderKanban },
    { href: "/reports", label: "Báo cáo", icon: BarChart3 },
    { href: "/conferences", label: "Hội nghị khoa học", icon: Presentation },
    { href: "/my-conferences", label: "Hội nghị của tôi", icon: Presentation },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  RESEARCH_MANAGEMENT_HEAD: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/my-profile", label: "Lý lịch khoa học", icon: UserRoundSearch },
    { href: "/approvals", label: "Chờ tôi quyết định", icon: FileClock },
    { href: "/proposals", label: "Quản lý đề tài", icon: Files },
    { href: "/researcher-profiles", label: "Hồ sơ nhà khoa học", icon: UserRoundSearch },
    { href: "/intakes", label: "Đợt tiếp nhận", icon: CalendarRange },
    { href: "/student-research", label: "Sinh viên NCKH", icon: GraduationCap },
    { href: "/reviews", label: "Đánh giá hồ sơ", icon: FileSearch },
    { href: "/projects", label: "Theo dõi đề tài", icon: FolderKanban },
    { href: "/reports", label: "Báo cáo", icon: BarChart3 },
    { href: "/conferences", label: "Hội nghị khoa học", icon: Presentation },
    { href: "/my-conferences", label: "Hội nghị của tôi", icon: Presentation },
    { href: "/notifications", label: "Thông báo", icon: Bell },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  RESEARCH_MANAGEMENT_STAFF: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/my-profile", label: "Lý lịch khoa học", icon: UserRoundSearch },
    { href: "/proposals", label: "Quản lý đề tài", icon: Files },
    { href: "/researcher-profiles", label: "Hồ sơ nhà khoa học", icon: UserRoundSearch },
    { href: "/registration-requests", label: "Yêu cầu đăng ký", icon: UserPlus },
    { href: "/intakes", label: "Đợt tiếp nhận", icon: CalendarRange },
    { href: "/student-research", label: "Sinh viên NCKH", icon: GraduationCap },
    { href: "/reviews", label: "Đánh giá hồ sơ", icon: FileSearch },
    { href: "/projects", label: "Theo dõi đề tài", icon: FolderKanban },
    { href: "/reports", label: "Báo cáo", icon: BarChart3 },
    { href: "/conferences", label: "Hội nghị khoa học", icon: Presentation },
    { href: "/my-conferences", label: "Hội nghị của tôi", icon: Presentation },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  RESEARCHER_INTERNAL_USER: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/my-profile", label: "Lý lịch khoa học", icon: UserRoundSearch },
    { href: "/my-proposals", label: "Hồ sơ của tôi", icon: FileText },
    { href: "/my-projects", label: "Đề tài đang thực hiện", icon: FolderKanban },
    { href: "/my-conferences", label: "Hội nghị của tôi", icon: Presentation },
    { href: "/notifications", label: "Thông báo", icon: Bell },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  SYSTEM_ADMIN: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/users", label: "Người dùng", icon: Users },
    { href: "/registration-requests", label: "Yêu cầu đăng ký", icon: UserPlus },
    { href: "/roles", label: "Vai trò", icon: ShieldCheck },
    { href: "/units", label: "Đơn vị", icon: Building2 },
    { href: "/catalogs", label: "Danh mục", icon: BookCopy },
    { href: "/system-settings", label: "Cấu hình hệ thống", icon: Settings2 },
    { href: "/system-logs", label: "Nhật ký hệ thống", icon: History },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  RESEARCH_OVERSIGHT_AUTHORITY: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/my-proposals", label: "Hồ sơ của tôi", icon: FileText },
    { href: "/proposals", label: "Hồ sơ đề xuất", icon: Files },
    { href: "/projects", label: "Theo dõi đề tài", icon: FolderKanban },
    { href: "/reports", label: "Báo cáo", icon: BarChart3 },
    { href: "/conferences", label: "Hội nghị khoa học", icon: Presentation },
    { href: "/my-conferences", label: "Hội nghị của tôi", icon: Presentation },
    { href: "/notifications", label: "Thông báo", icon: Bell },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  EXTERNAL_RESEARCHER_USER: [],
  // Sinh viên chỉ dùng phân hệ Sinh viên NCKH.
  STUDENT_USER: [
    { href: "/student-research", label: "Sinh viên NCKH", icon: GraduationCap },
    { href: "/student-profile", label: "Hồ sơ sinh viên", icon: UserRoundSearch },
    { href: "/notifications", label: "Thông báo", icon: Bell },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  // PP theo dõi trong phạm vi, không có hàng đợi quyết định riêng.
  RESEARCH_MANAGEMENT_DEPUTY_HEAD: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/proposals", label: "Hồ sơ đang theo dõi", icon: Files },
    { href: "/projects", label: "Theo dõi đề tài", icon: FolderKanban },
    { href: "/reports", label: "Báo cáo", icon: BarChart3 },
    { href: "/conferences", label: "Hội nghị khoa học", icon: Presentation },
    { href: "/my-conferences", label: "Hội nghị của tôi", icon: Presentation },
    { href: "/notifications", label: "Thông báo", icon: Bell },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  // TB đọc hồ sơ/đề tài toàn học viện; không quản lý đợt tiếp nhận hay hồ sơ nhà khoa học (khớp menu theme workspace).
  RESEARCH_BOARD_HEAD: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/my-profile", label: "Lý lịch khoa học", icon: UserRoundSearch },
    { href: "/proposals", label: "Quản lý đề tài", icon: Files },
    { href: "/projects", label: "Theo dõi đề tài", icon: FolderKanban },
    { href: "/reports", label: "Báo cáo", icon: BarChart3 },
    { href: "/conferences", label: "Hội nghị khoa học", icon: Presentation },
    { href: "/my-conferences", label: "Hội nghị của tôi", icon: Presentation },
    { href: "/student-research", label: "Sinh viên NCKH", icon: GraduationCap },
    { href: "/registration-requests", label: "Yêu cầu đăng ký", icon: UserPlus },
    { href: "/notifications", label: "Thông báo", icon: Bell },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ],
  SCIENCE_DEPUTY_DIRECTOR: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/approvals", label: "Văn bản chờ tôi ký", icon: FileClock },
    { href: "/proposals", label: "Hồ sơ đề xuất", icon: Files },
    { href: "/projects", label: "Theo dõi đề tài", icon: FolderKanban },
    { href: "/reports", label: "Báo cáo", icon: BarChart3 },
    { href: "/conferences", label: "Hội nghị khoa học", icon: Presentation },
    { href: "/my-conferences", label: "Hội nghị của tôi", icon: Presentation },
    { href: "/notifications", label: "Thông báo", icon: Bell },
    { href: "/documents", label: "Văn bản & Biểu mẫu", icon: BookOpen }
  ]
};

export function getAccountById(accountId?: string | null) {
  return accountProfiles.find((account) => account.id === accountId) ?? null;
}

export function getNavigationItems(role: UserRole) {
  return navigationByRole[role === "EXTERNAL_RESEARCHER_USER" ? "RESEARCHER_INTERNAL_USER" : role];
}

export function getRouteDefinition(pathname: string) {
  return routeDefinitions[pathname] ?? null;
}
