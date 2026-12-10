# Quy Định Thiết Kế UX Cho RTMS

## 1. Mục Đích

Tài liệu này quy định các nguyên tắc UX/UI bắt buộc khi thiết kế hệ thống Research Topic Management System (RTMS).

RTMS là một module nghiệp vụ nằm trong hệ sinh thái website của đơn vị triển khai, vì vậy giao diện phải kế thừa nhận diện hiện có của website chính, đồng thời đáp ứng nhu cầu quản trị nội bộ với dữ liệu dày, nhiều vai trò và nhiều trạng thái xử lý.

Mục tiêu thiết kế:

- Đồng nhất với nhận diện thương hiệu của đơn vị triển khai.
- Tạo cảm giác chính thống, nghiêm túc, tin cậy, phù hợp môi trường quân y và học thuật.
- Ưu tiên hiệu quả thao tác, khả năng đọc dữ liệu, theo dõi trạng thái và xử lý công việc.
- Giảm sai sót trong các luồng nghiệp vụ quan trọng như nộp hồ sơ, đánh giá, phê duyệt, giao việc và theo dõi tiến độ.

## 2. Định Hướng Thị Giác

Phong cách thiết kế bắt buộc:

- Institutional admin dashboard.
- Professional, official, data-first.
- Gọn, rõ, dễ quét mắt, không trang trí quá mức.
- Phù hợp vai trò quản trị, chuyên viên, lãnh đạo, nhà nghiên cứu nội bộ,
  external researcher, chủ nhiệm đề tài, thành viên hội đồng và reviewer.

Cần tránh:

- Phong cách startup SaaS quá hiện đại không gắn với nhận diện nhà trường.
- Màu tím/cam làm chủ đạo nếu không có trong brand của website chính.
- Gradient mạnh, glassmorphism nặng, hiệu ứng bóng đổ quá dày.
- Hero/banner lớn trong màn hình nghiệp vụ nội bộ.
- Minh họa cảm tính, emoji icon, ảnh nền trang trí không có giá trị nghiệp vụ.

## 3. Màu Sắc

### 3.1 Nguyên Tắc Màu Sắc

Màu sắc của RTMS phải ưu tiên kế thừa nhận diện thương hiệu của đơn vị triển khai:

- Xanh lá đậm là màu nhận diện chính.
- Trắng và xám xanh nhạt là nền giao diện.
- Vàng huy hiệu chỉ dùng làm accent tiết chế.
- Đỏ, vàng, xanh dương, xanh lá chỉ dùng theo ý nghĩa trạng thái nghiệp vụ.

Không được dùng màu là dấu hiệu duy nhất để truyền tải trạng thái. Mọi trạng thái cần có nhãn văn bản, icon hoặc mô tả ngắn.

### 3.2 Bảng Màu Đề Xuất

| Vai trò màu | Mã màu đề xuất | Cách dùng |
| --- | --- | --- |
| Primary | `#145A37` | Nút chính, menu active, điểm nhấn chính |
| Primary dark | `#0F3F2A` | Header, sidebar, nền điều hướng |
| Primary soft | `#EAF5EF` | Nền phụ, hover nhẹ, block thông tin phụ |
| Accent gold | `#D6A51E` | Điểm nhấn gắn với huy hiệu, cảnh báo cấp thấp |
| Background | `#F7FAF8` | Nền trang quản trị |
| Surface | `#FFFFFF` | Bảng, form, panel, card nghiệp vụ |
| Text primary | `#10251B` | Tiêu đề, nội dung chính |
| Text secondary | `#52665A` | Mô tả, metadata, nội dung phụ |
| Border | `#DDE8E1` | Đường viền bảng, input, panel |

### 3.3 Màu Trạng Thái Nghiệp Vụ

| Trạng thái | Màu | Cách dùng |
| --- | --- | --- |
| Được duyệt, hoàn thành | Xanh lá | Badge thành công, kết quả đạt |
| Chờ xử lý, sắp đến hạn | Vàng amber | Cảnh báo sớm, việc cần theo dõi |
| Cần bổ sung, chờ phản hồi | Xanh dương | Yêu cầu bổ sung, đang chờ từ bên khác |
| Quá hạn, từ chối, lỗi | Đỏ | Lỗi nghiệp vụ, việc quá hạn, kết quả không đạt |
| Nháp, tạm dừng, hủy | Xám | Trạng thái trung tính hoặc ít ưu tiên |

## 4. Typography

Nguyên tắc chữ:

- Ưu tiên font sans-serif để đọc trên bảng, form và dashboard.
- Nếu website chính đã có font, RTMS phải dùng cùng font đó.
- Nếu chưa có font chính thức, có thể dùng `Source Sans 3`, `Noto Sans` hoặc font sans-serif tương đương.
- Không dùng font serif học thuật cho giao diện thao tác hằng ngày.
- Cỡ chữ nội dung tối thiểu nên từ `14px` đến `16px`.
- Tiêu đề trong panel, card, bảng không được quá lớn; chỉ dùng kích thước lớn cho tiêu đề trang.

## 5. Bố Cục Tổng Thể

RTMS là module nội bộ sau đăng nhập, nên bố cục cần phục vụ thao tác nghiệp vụ:

- Sidebar trái cho các module chính: Dashboard, Quản lý đề tài, Theo dõi đề tài, Giao việc, Báo cáo, Cấu hình.
- Topbar có tìm kiếm nhanh, thông báo, thông tin người dùng và vai trò hiện tại.
- Breadcrumb bắt buộc có trên các trang chi tiết hồ sơ, đề tài, công việc, báo cáo.
- Vùng nội dung chính cần ưu tiên việc cần xử lý, bộ lọc, KPI và danh sách dữ liệu.
- Không dùng carousel, hero image hoặc banner lớn trong các màn hình nghiệp vụ.

Khoảng cách và kích thước:

- Giữ mật độ thông tin vừa phải, ưu tiên scan nhanh.
- Card/panel nên có border radius nhỏ, tối đa `8px` nếu không có design system khác.
- Bóng đổ dùng nhẹ hoặc không dùng; ưu tiên border rõ ràng.
- Layout phải hoạt động tốt ở các kích thước `375px`, `768px`, `1024px`, `1440px`.

## 6. Responsive UI Cho Điện Thoại Và Máy Tính Bảng

RTMS phải được thiết kế theo hướng responsive từ đầu, vì người dùng có thể truy cập bằng điện thoại và máy tính bảng để xem việc cần xử lý, kiểm tra trạng thái, phê duyệt nhanh, đọc thông báo hoặc cập nhật tiến độ.

Các breakpoint tối thiểu phải được kiểm tra:

- Điện thoại nhỏ: `360px` đến `390px`.
- Điện thoại phổ biến: `390px` đến `430px`.
- Máy tính bảng dọc: khoảng `768px`.
- Máy tính bảng ngang hoặc laptop nhỏ: `1024px`.
- Desktop chuẩn: `1440px`.

Nguyên tắc layout:

- Mobile dùng bố cục một cột, ưu tiên nội dung và hành động quan trọng nhất.
- Tablet có thể dùng hai cột nếu đủ không gian, nhưng không ép bảng dữ liệu quá hẹp.
- Sidebar desktop phải chuyển thành drawer, bottom navigation hoặc menu thu gọn trên mobile/tablet.
- Topbar trên mobile chỉ giữ các hành động chính: menu, tìm kiếm, thông báo, tài khoản.
- Breadcrumb dài phải được rút gọn nhưng vẫn cho phép quay lại danh sách hoặc dashboard.
- Không để nội dung bị che bởi header, bottom bar, drawer hoặc action bar cố định.

Nguyên tắc bảng và danh sách:

- Trên desktop, ưu tiên bảng đầy đủ với nhiều cột.
- Trên tablet, ẩn bớt cột phụ và giữ các cột quan trọng như mã, tên, trạng thái, hạn xử lý, hành động.
- Trên mobile, dùng card list hoặc bảng scroll ngang trong container riêng; không tạo horizontal scroll toàn trang.
- Mỗi item mobile phải hiển thị tối thiểu: tên/mã, trạng thái, hạn xử lý, người phụ trách hoặc đơn vị, hành động chính.
- Bộ lọc nâng cao trên mobile nên đặt trong bottom sheet hoặc drawer, có nút áp dụng và xóa lọc rõ ràng.

Nguyên tắc form:

- Form mobile dùng một cột, input rộng toàn hàng.
- Các section dài cần có tiêu đề rõ và có thể thu gọn nếu phù hợp.
- Action chính như Lưu nháp, Nộp chính thức, Trình phê duyệt hoặc Phê duyệt nên nằm trong sticky action bar khi form dài; nhãn phải phân biệt rõ gửi trình và quyết định cuối.
- Không đặt quá nhiều nút ngang hàng trên mobile; dùng menu phụ cho hành động ít dùng.
- Vùng bấm của nút, tab, checkbox, radio, menu tối thiểu gần `44px`.

Nguyên tắc nội dung và tương tác:

- Text trong badge, nút, card không được tràn hoặc chồng lên nhau ở mobile.
- Biểu đồ trên mobile phải có chiều cao cố định hợp lý và tooltip dễ đọc bằng chạm.
- Modal trên mobile nên hiển thị như full-screen dialog hoặc bottom sheet nếu nội dung dài.
- File upload phải hỗ trợ thao tác chạm rõ ràng, hiển thị tiến trình và lỗi upload dễ thấy.
- Các trạng thái loading, empty, error phải có phiên bản mobile gọn, không chiếm quá nhiều chiều cao.

Không được coi mobile/tablet là bản phụ sau desktop. Mọi màn hình quan trọng như dashboard, danh sách hồ sơ, chi tiết đề tài, form nộp hồ sơ, phê duyệt và giao việc đều phải có thiết kế responsive rõ ràng trước khi triển khai.

## 7. Dashboard Điều Hành

Dashboard phải hiển thị theo vai trò và đúng phạm vi quyền của người dùng.

Thứ tự ưu tiên thông tin:

1. Việc cần xử lý ngay.
2. Hồ sơ chờ kiểm tra hoặc chờ phê duyệt.
3. Đề tài sắp đến hạn, chậm tiến độ hoặc có rủi ro.
4. Công việc quá hạn hoặc sắp đến hạn.
5. Chỉ số tổng hợp theo đơn vị, lĩnh vực, đợt tiếp nhận.

Yêu cầu thiết kế:

- KPI card nên gọn, nền trắng, border mỏng, nhấn bằng màu trạng thái.
- Biểu đồ dùng màu xanh chính làm nền, đỏ/vàng chỉ dùng cho cảnh báo.
- Các cảnh báo quan trọng phải có mức độ ưu tiên rõ ràng.
- Không để dashboard trở thành màn hình trang trí; mọi thành phần phải hỗ trợ ra quyết định hoặc hành động.

## 8. Bảng Dữ Liệu Và Danh Sách

Bảng dữ liệu là thành phần trung tâm của RTMS.

Mọi danh sách nghiệp vụ quan trọng cần có:

- Tìm kiếm theo từ khóa.
- Lọc theo đợt, đơn vị, lĩnh vực, năm học, trạng thái, hạn xử lý, người phụ trách.
- Sắp xếp theo ngày nộp, hạn xử lý, mức độ ưu tiên, trạng thái.
- Badge trạng thái nhất quán toàn hệ thống.
- Hành động nhanh phù hợp vai trò và trạng thái.
- Trạng thái rỗng, đang tải và lỗi tải dữ liệu.

Yêu cầu responsive:

- Desktop ưu tiên bảng đầy đủ.
- Mobile có thể dùng scroll ngang hoặc card list rút gọn.
- Không để bảng tràn viewport hoặc tạo horizontal scroll toàn trang.

## 9. Form Và Quy Trình Nghiệp Vụ

Form trong RTMS thường dài và có ý nghĩa pháp lý/nghiệp vụ, vì vậy cần thiết kế theo section rõ ràng:

- Thông tin chung.
- Đơn vị, chủ nhiệm, thành viên.
- Thời gian, kinh phí, lĩnh vực.
- Nội dung chuyên môn.
- Tài liệu đính kèm.
- Lịch sử xử lý và nhận xét.

Yêu cầu bắt buộc:

- Trường bắt buộc phải được đánh dấu rõ.
- Lỗi nhập liệu hiển thị inline gần trường sai.
- Validate trên blur hoặc khi người dùng rời khỏi section quan trọng.
- Nút chính và nút phụ phải rõ nghĩa: Lưu nháp, Nộp chính thức, Phê duyệt, Từ chối, Yêu cầu bổ sung.
- Các hành động quan trọng phải có xác nhận và nêu rõ hậu quả.
- Sau mỗi thao tác phải có loading, thành công hoặc lỗi rõ ràng.

## 10. Trạng Thái, Timeline Và Lịch Sử Xử Lý

Với các quy trình như nộp hồ sơ, kiểm tra, đánh giá, tổng hợp, phê duyệt, theo dõi tiến độ và nghiệm thu, giao diện cần có:

- Timeline hoặc stepper thể hiện trạng thái hiện tại.
- Lịch sử xử lý theo thời gian, người thực hiện và nội dung thay đổi.
- Nhận xét, điểm đánh giá, file liên quan và quyết định phải được liên kết trực tiếp vào mốc xử lý.
- Trạng thái tiếp theo nên rõ ràng để người dùng biết cần làm gì.

Không ẩn các thông tin truy vết quan trọng sau modal hoặc tooltip khó tìm.

## 11. Tệp Đính Kèm

Quản lý tệp cần rõ ràng và có khả năng truy vết:

- Hiện tên tệp, loại tệp, dung lượng, người tải lên, thời điểm tải lên.
- Có trạng thái upload, lỗi upload và hành động thử lại.
- Hỗ trợ xem trước nếu định dạng cho phép.
- Tài liệu quan trọng cần có version hoặc lịch sử thay thế.
- Nút tải xuống/xóa/thay thế chỉ hiện khi người dùng có quyền.

## 12. Điều Hướng Và Tìm Kiếm

Điều hướng phải giúp người dùng quay lại nhanh từ chi tiết về danh sách:

- Breadcrumb cho mọi trang chi tiết.
- Link trực tiếp từ dashboard đến danh sách đã lọc tương ứng.
- Tìm kiếm nhanh nên hỗ trợ mã hồ sơ, mã đề tài, tên đề tài, chủ nhiệm, đơn vị.
- Bộ lọc đang áp dụng phải hiện rõ và có thể xóa nhanh.

## 13. Accessibility

RTMS phải đạt tối thiểu mục tiêu WCAG AA cho các luồng chính.

Yêu cầu bắt buộc:

- Tất cả input có label hoặc accessible name.
- Tất cả nút và link có focus state rõ ràng.
- Không xóa outline nếu không có focus style thay thế.
- Các thành phần có click phải dùng button/link semantic khi có thể.
- Thông báo lỗi và cập nhật bất đồng bộ cần hỗ trợ screen reader bằng `aria-live` hoặc cơ chế tương đương.
- Không chặn paste trong các trường nhập liệu.
- Kích thước vùng bấm trên mobile tối thiểu gần `44px`.
- Tôn trọng `prefers-reduced-motion`.

## 14. Icon Và Hình Ảnh

Yêu cầu:

- Dùng một bộ icon thống nhất, ưu tiên Lucide hoặc Heroicons.
- Không dùng emoji làm icon UI.
- Logo/huy hiệu Học viện chỉ nên xuất hiện ở header, màn đăng nhập hoặc vị trí nhận diện cấp cao.
- Không lặp lại logo trong từng card/panel.
- Ảnh lễ nghi, ảnh sự kiện, carousel chỉ phù hợp với website công khai, không phù hợp màn hình quản trị nội bộ.

## 15. Người Dùng Đa Vai Trò Và Vai Trò Theo Hồ Sơ

Một người trong RTMS có thể vừa là chủ nhiệm đề tài này, vừa là thành viên đề tài khác, đồng thời giữ chức vụ lãnh đạo. Thiết kế phải tách bạch hai trục khác nhau và không được gộp làm một:

| Trục | Ví dụ | Quyết định điều gì | Số lượng mỗi người |
| --- | --- | --- | --- |
| Vai trò hệ thống | Lãnh đạo, chuyên viên quản lý khoa học, quản trị hệ thống | Người dùng mở được phân hệ và menu nào | Một |
| Vai trò theo hồ sơ | Chủ nhiệm, thành viên, thư ký, người đánh giá của **một** hồ sơ cụ thể | Trong hồ sơ đó người dùng làm được gì | Nhiều, theo từng hồ sơ |

Nguyên tắc bắt buộc:

- Dùng một không gian làm việc hợp nhất. Không làm nút chuyển vai trò và không bắt người dùng chọn "đang đóng vai gì" trước khi làm việc.
- Điều hướng bám theo vai trò hệ thống. Quyền thao tác bên trong một hồ sơ bám theo quan hệ của người dùng với chính hồ sơ đó.
- Không suy ra quyền trong hồ sơ từ vai trò hệ thống. Giao diện phải hiển thị theo dữ liệu quan hệ do backend trả về.
- Phân biệt vai trò bằng nhãn trong cùng một danh sách, không tách thành nhiều màn hình riêng cho từng vai.

Khu "Của tôi" dùng chung cho mọi người dùng:

- Luôn hiển thị bất kể vai trò hệ thống, vì việc tham gia đề tài có thể xảy ra với bất kỳ ai, kể cả lãnh đạo.
- Gom tối thiểu ba nhóm: hồ sơ tôi chủ nhiệm, hồ sơ tôi tham gia, việc đang chờ tôi xử lý.
- Mỗi mục phải kèm nhãn vai trò, trạng thái và hành động phù hợp ngữ cảnh.

Nhãn vai trò theo hồ sơ:

| Nhãn | Ý nghĩa |
| --- | --- |
| Chủ nhiệm | Sở hữu hồ sơ, được sửa và nộp theo trạng thái cho phép |
| Thành viên | Tham gia hồ sơ, được xem và thao tác trong phạm vi được giao |
| Người phê duyệt | Có thẩm quyền quyết định với hồ sơ, trừ hồ sơ mình tham gia |
| Người đánh giá | Được phân công chấm điểm và nhận xét hồ sơ |

Trong màn hình chi tiết hồ sơ:

- Hiển thị rõ vai trò của người đang xem với hồ sơ này, ngay đầu trang.
- Mở hoặc khóa hành động theo quan hệ với hồ sơ, không theo vai trò hệ thống.
- Nếu một người có nhiều quan hệ trên cùng hồ sơ, hiển thị quan hệ có quyền cao nhất và nêu các quan hệ còn lại.
- Với hồ sơ nhà khoa học, section tài khoản phải ưu tiên happy path kích hoạt:
  INTERNAL hiển thị email bắt buộc và thông báo tài khoản truy cập sẽ được tạo,
  EXTERNAL chỉ hiển thị email/tạo account khi checkbox `Tạo tài khoản truy cập hệ thống`
  được chọn; không hiển thị lý do hủy liên kết/cấp lại trong form tạo mới.
- Hồ sơ chưa có tài khoản hiển thị `Nhà khoa học này chưa có quyền truy cập DocManS.`
  và nút `Tạo tài khoản và gửi email kích hoạt`. Tài khoản chờ kích hoạt hiển thị
  email, trạng thái `Chờ kích hoạt`, hạn kích hoạt và nút `Gửi lại email kích hoạt`.
  Tài khoản active hiển thị email, username nếu đã cấu hình, role, trạng thái và
  hành động quản trị phù hợp. `Liên kết tài khoản đã có` là hành động phụ/nâng cao.
- Form chỉnh sửa và section `Nộp chính thức` chỉ hiển thị cho PI hiện tại. Các vai trò quản lý (TP, PP, TB, CV, Ban giám đốc) xem một bảng chỉ đọc riêng gồm thông tin đề tài, team, ngày bắt đầu/kết thúc và kinh phí dự kiến.
- Sau khi phiên bản nộp hiện tại đã được xác nhận đầy đủ, nút xác nhận vẫn hiện trong đúng workflow context nhưng bị disabled với lý do; không cho thao tác lặp.
- Hạn phản hồi bổ sung, hiệu lực phân công và hạn đánh giá dùng native date input, hiển thị ngày/tháng/năm và không yêu cầu giờ phút.

Chống xung đột lợi ích:

- Trên proposal mà người dùng có context workflow nhưng bị conflict hoặc state chặn, action liên quan phải hiển thị disabled kèm lý do bằng ngôn ngữ dễ hiểu.
- Nếu backend không cấp action vì người dùng không liên quan, UI bỏ toàn bộ section; không dựng thẻ workflow toàn cục trên trang hồ sơ nhà khoa học.
- Section review/phê duyệt chỉ dựng từ capability/assignment của chính proposal: `ACTION_NOT_GRANTED` thì bỏ section; bị conflict/state chặn thì hiển thị disabled kèm lý do từ backend.
- `Phiếu đánh giá của tôi` chỉ hiện với assignment đã nhận trên đúng proposal/vòng đánh giá (mọi vai trò trừ QT, khi được mời). Kiểm tra đầy đủ/yêu cầu bổ sung chỉ cho TB (`RESEARCH_BOARD_HEAD`, trong đơn vị) hoặc CV (`RESEARCH_MANAGEMENT_STAFF`) đang phụ trách hồ sơ, không bao giờ cho TP. `Phân công đánh giá`, tổng hợp kết quả, lập hội đồng IRB và lập tờ trình cho TP (`RESEARCH_MANAGEMENT_HEAD`)/TB trong đơn vị hoặc CV phụ trách, có kiểm tra xung đột. `Trình phê duyệt` là chuỗi tờ trình: CV lập → TB rà soát → TP duyệt → Ban giám đốc ký; trả lại ở bước nào cũng về người lập kèm lý do. `Phê duyệt`/`Từ chối` đề tài và kinh phí (và thanh lý) chỉ dành cho GĐ (`LEADERSHIP_APPROVAL_AUTHORITY`); GĐ hoặc PGĐ-KH (`SCIENCE_DEPUTY_DIRECTOR`) ký thành lập hội đồng, IRB, nghiệm thu, gia hạn, điều chỉnh. PP và PGĐ-TD chỉ theo dõi, không có nút duyệt/ký/trình.
- PI và người đánh giá không thấy nhật ký thao tác của hồ sơ (ẩn danh hai chiều).
- Danh sách việc chờ xử lý phải loại sẵn các hồ sơ mà người dùng bị loại trừ, và nói rõ đã loại trừ.

Cần tránh:

- Nút chuyển vai trò trên thanh công cụ.
- Tách "hồ sơ của tôi" và "tất cả hồ sơ" thành hai trang khác nhau chỉ để phân biệt vai trò.
- Hiển thị vai trò hệ thống ở vị trí mà người dùng sẽ hiểu nhầm là vai trò với hồ sơ đang xem.

## 16. Checklist Tuân Thủ Khi Thiết Kế

Trước khi chốt một màn hình UX/UI, cần kiểm tra:

- Màn hình có kế thừa màu xanh, trắng, vàng huy hiệu của nhận diện đơn vị triển khai không.
- Có phù hợp cảm giác chính thống, quân y, học thuật, nội bộ không.
- Có ưu tiên việc cần xử lý và trạng thái nghiệp vụ trước nội dung trang trí không.
- Bảng, form, bộ lọc, badge trạng thái có nhất quán với các màn hình khác không.
- Màu trạng thái có kèm text/icon để tránh phụ thuộc chỉ vào màu không.
- Các thao tác quan trọng có loading, xác nhận, thành công và lỗi không.
- Màn hình có đọc được và thao tác được trên mobile/tablet/desktop không.
- Mobile có bố cục một cột hợp lý, không tràn ngang toàn trang và không bị che bởi thanh cố định không.
- Tablet có bố cục tận dụng đủ không gian mà vẫn giữ được khả năng đọc bảng, form và dashboard không.
- Các breakpoint `360px`, `390px`, `430px`, `768px`, `1024px`, `1440px` đã được kiểm tra chưa.
- Có focus state, label, inline error và keyboard navigation cơ bản không.
- Có tránh hero, carousel, gradient mạnh, emoji icon và decoration không cần thiết không.
- Màn hình có nêu rõ vai trò của người đang xem với hồ sơ đang mở không.
- Hành động bị chặn do xung đột lợi ích có hiển thị kèm lý do thay vì bị ẩn không.
- Màn hình có tránh suy ra quyền trong hồ sơ từ vai trò hệ thống không.

## 17. Nguyên Tắc Khi Có Thiết Kế Mới

Khi thiết kế thêm màn hình hoặc tính năng mới:

- Ưu tiên dùng lại component và pattern đã có.
- Nếu cần thêm màu mới, phải gắn với ý nghĩa nghiệp vụ rõ ràng.
- Nếu cần thêm component mới, phải đảm bảo dùng được cho nhiều màn hình cùng loại.
- Không tạo phong cách riêng cho từng module nếu không có lý do nghiệp vụ mạnh.
- Bất kỳ màn hình nào cũng phải được đánh giá theo tài liệu này trước khi đưa vào thiết kế chi tiết.

## Scientific Management and Leadership capability presentation

Roles follow [`permission-matrix.md`](./permission-matrix.md) §7.
`RESEARCH_MANAGEMENT_HEAD` (TP): responsible-CV assignment/reassignment/revocation, unassigned and CV workload
filters, CV summary, tờ trình approval queue. `RESEARCH_BOARD_HEAD` (TB): responsible-CV assignment, tờ trình review
queue (forward to TP or return to author). `RESEARCH_MANAGEMENT_STAFF` (CV): assigned-record management plus
independent participation views. `RESEARCH_MANAGEMENT_DEPUTY_HEAD` (PP): unit-scope monitoring only.
`LEADERSHIP_APPROVAL_AUTHORITY` (GĐ): topic/funding and liquidation decision queue plus signature queue.
`SCIENCE_DEPUTY_DIRECTOR` (PGĐ-KH): signature queue only. `RESEARCH_OVERSIGHT_AUTHORITY` (PGĐ-TD): monitoring and
aggregate figures only, no per-record funding, signs nothing. Dashboards break down by nature (Quân sự / Dân sự /
Chưa phân loại) and responsible CV with an “unassigned” group. Render backend actions and access reasons; never derive
a decision or signature button from general oversight or record visibility.
Confidential reviewer fields are omitted unless exact disclosure policy allows them. Dashboard
showcases must be labelled demo; unavailable project/funding sources must not display invented
operational totals. Funding remains research metadata, never accounting.

## Golden Flow 4 — execution workspaces

Use the [Project Execution contract](contracts/project-execution.md) for PI,
assigned CV, TP/TB and BGĐ monitoring screens/actions (§7 of the permission matrix wins on conflict). Preserve the existing design
system. My Projects and project detail expose approved source, members, milestones,
reporting deadlines, immutable reports/evidence, requests and permitted history.
CV monitoring provides upcoming/overdue filters and administrative review;
CV appraises adjustments/extensions and drafts the tờ trình; TB reviews, TP approves,
and GĐ or PGĐ-KH signs. PGĐ-TD and PP see only authorized monitoring information.

Render actions from backend capabilities and explain blocked actions. Show loading,
empty, error and stale-context states; confirm submission/escalation/decisions in
accessible dialogs. Separate project-state badges from overdue/report/request flags.
Never offer generic status edits or direct changes to approved controlled fields.
No TP/TB/CV approval control for adjustments or extensions exists; only the BGĐ signature applies the change.

## Năm theme giao diện

QT chọn tại Cấu hình hệ thống (tham số `ui_theme`); mặc định là theme hiện tại (`classic`, điều hướng ngang).
Theme "Không gian làm việc" (`workspace`) dùng cùng bảng màu §3, đưa điều hướng sang sidebar trái theo §5, bỏ bóng
đổ panel và giảm radius còn `6px`. Riêng theme này: menu theo nhóm việc của từng vai trò (`getWorkspaceNavigation` trong
`apps/web/src/lib/navigation.ts`, đủ 10 vai trò và vai trò Sinh viên, không liệt kê Giao việc/Báo cáo vì chưa có nguồn dữ liệu thật); trang đầu
là "Việc cần xử lý" lấy từ API nghiệp vụ, việc tiếp theo suy ra từ `allowedActions` (`components/layout/workspace-home.tsx`,
`lib/proposal-next-step.ts`); trang có từ 4 panel trở lên có mục lục phần (`components/layout/section-nav.tsx`); chi tiết hồ sơ
đề xuất có khối tóm tắt đầu trang (tên, trạng thái, quan hệ của người xem, việc đang chờ); trường bị khóa hiện như văn bản,
nút bị khóa kém nổi bật; mobile có header một hàng và drawer theo nhóm. Theme không đổi quyền, workflow hay dữ liệu công bố.
Theme "Theo nhóm công việc" (`guided`) kế thừa sidebar đó, gom menu thành nhóm có tiêu đề
(Tổng quan, Việc của tôi, Đề xuất và đề tài, Nhà khoa học và tài khoản, Hệ thống — khai báo tại
`apps/web/src/lib/navigation.ts`), hiện vai trò cạnh tên người dùng, chữ nền `16px`, mục menu cao `44px`.
Dưới `901px` mọi theme dùng chung menu thu gọn. Quy tắc theme nằm cuối `apps/web/src/app/globals.css`
dưới `:root[data-theme]` (chung cho theme có sidebar) và `:root[data-theme="guided"]`; không thêm màu ngoài bảng màu.
Theme "Học viện" (`academy`) kế thừa sidebar và menu theo nhóm của `guided`; masthead và sidebar cùng nền `--primary-dark`
tạo khung chữ L, chữ menu trắng, radius `4px`, panel có viền đỉnh `3px` màu `--primary`, tiêu đề panel chữ hoa `14px`,
tiêu đề bảng nền `--primary-soft` gạch chân `--primary`. Vàng `--accent-gold` chỉ xuất hiện ở ba chỗ: vạch `3px` trên đỉnh
masthead, viền trái mục menu đang mở và vạch dưới tiêu đề trang. Quy tắc nằm dưới `:root[data-theme="academy"]`.
Theme "Chính quy — Trực quan" (`clarity`) dùng đầu trang trắng gọn một hàng (`56px`, chỉ nhận diện `--primary` trên đỉnh),
sidebar trái `252px` nền trung tính xanh nhạt (`#edf3ef`) với menu phân nhóm đầy đủ 11 vai trò (`getClarityNavigation`,
khôi phục `/approvals` cho TP và TB, ẩn `/system-logs` chưa có trang thực), ưu tiên tab "Việc cần xử lý" cho các vai trò tác nghiệp,
mục lục phần `SectionNav` có scroll-spy, bảng màu biểu đồ chuẩn Học viện (loại bỏ cam/hồng), bề mặt phẳng không viền cạnh bo góc,
bộ chọn theme có xem trước trực tiếp trước khi áp dụng, và nút chạm tối thiểu `40px` trên mobile. Quy tắc nằm dưới `:root[data-theme="clarity"]`.
