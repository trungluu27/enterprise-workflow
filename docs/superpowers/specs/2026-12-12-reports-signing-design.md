# Thiết kế: báo cáo công việc, chữ ký, ủy quyền

Ngày 12/12/2026. Bổ sung cho [thiết kế MVP](2026-12-12-workflow-mvp-design.md). Lý do: đề bài yêu cầu "duyệt trình ký, lưu trình công việc và báo cáo công việc"; MVP thiếu phần báo cáo và phần ký. **(Bạn chốt)**: làm phần 1 và 2; tạm gác API/webhook và chữ ký số.

## 1. Thống kê cho quản lý

- Trang *Thống kê*, chọn khoảng thời gian (mặc định 30 ngày, tối đa 1 năm), lọc theo quy trình.
- Số phiếu gửi, hoàn thành, từ chối; thời gian trung bình để xong một phiếu.
- Theo người và phòng ban: số việc đã xử lý, tỷ lệ đúng hạn, thời gian xử lý trung bình, đang chờ, đang quá hạn.
- Theo bước: thời gian trung bình, số lần bị trả lại.
- Thời gian tính theo **giờ làm việc**. Tỷ lệ đúng hạn chỉ tính việc có thời hạn.
- Phạm vi xem: Quản trị xem tất cả; người phụ trách xem quy trình của mình; trưởng phòng và quản lý trực tiếp xem việc của nhân viên mình. Chỉ có con số, không lộ nội dung phiếu.

## 2. Báo cáo ngày/tuần

- Bật theo phòng ban: nộp hằng ngày hoặc hằng tuần, có giờ hạn nộp (và thứ trong tuần). Quản trị hoặc trưởng phòng cài.
- Người nộp: mọi người đang hoạt động trong phòng, trừ trưởng phòng.
- Hệ thống tự tạo báo cáo vào ngày làm việc; ngày nghỉ thì bỏ qua. Hạn của báo cáo tuần rơi vào ngày nghỉ thì lùi về ngày làm việc liền trước.
- Kỳ báo cáo tính từ hạn trước tới hạn này, nên hạn sáng thứ Hai là báo cáo cho tuần vừa qua. Việc làm sau khi đã nộp được tính vào kỳ sau.
- Đổi giờ hạn thì dời hạn cho cả phòng. Tắt báo cáo hoặc đổi ngày/tuần thì đóng báo cáo đang mở, giữ chữ đã viết và không nhắc. Người chuyển phòng giữa kỳ mang báo cáo chưa nộp sang phòng mới; người lên trưởng phòng thì thôi nợ.
- Nội dung: *đã làm, đang vướng, kế hoạch tiếp theo*. Phiếu đã xử lý trong kỳ được điền sẵn; người nộp bỏ bớt được, vì trưởng phòng có thể không có quyền xem phiếu đó.
- Tự lưu nháp. Sửa được tới hạn nộp. Quá hạn vẫn nộp được và ghi *nộp muộn*; nộp rồi mà đã quá hạn thì không sửa nữa.
- Nhắc trước hạn 1 giờ. Tới hạn báo người chưa nộp, và báo trưởng phòng một tin gộp.
- Trưởng phòng đọc cả phòng trên một trang, thấy ai đã nộp, ai chưa.

## 3. Ảnh chữ ký

- Mỗi người vẽ hoặc tải ảnh (PNG/JPG, tối đa 1 MB) trong *Tài khoản của tôi*.
- Khi gửi, gửi lại hoặc bấm nút *Đi tiếp*, phiếu ghi lại **đúng ảnh đang dùng lúc đó**; đổi hay xóa chữ ký không làm đổi phiếu cũ.
- Hiện trên bản in. Chỉ người xem được phiếu mới xem được ảnh chữ ký trên phiếu đó.
- Giao diện nói rõ đây là ảnh chữ ký, **không phải chữ ký số**.

## 4. Ủy quyền khi vắng

- Mỗi người chọn một người nhận ủy quyền, từ ngày đến ngày. Quản trị tạo hộ được. Các khoảng của một người không chồng nhau.
- Người được ủy quyền **xử lý thay**; việc vẫn thuộc người vắng. Nhờ vậy việc đang chờ cũng được xử lý, người vắng vẫn tự duyệt được, và hết hạn là tự trở lại bình thường.
- Người nhận ủy quyền được báo khi được chọn và khi bị hủy. Người nhận bị khóa thì ủy quyền tự hủy, báo người vắng và Quản trị.
- Quy tắc một người không thành hai chữ ký áp dụng cả khi đổi người xử lý, khóa người và gửi lại phiếu.
- Không làm thay khi: là người tạo phiếu ở bước Duyệt; hoặc cũng được giao trong chính bước đó (một người không thể thành hai chữ ký). Không ủy quyền tiếp cho người thứ ba. Việc *Bổ sung* không ủy quyền.
- Thông báo việc mới và nhắc hạn gửi cho cả hai. Lịch sử và bản in ghi "X thay Y".

## Để người xây quyết định

Dùng cấu trúc sẵn có: toàn bộ nằm trong service Quy trình, thông báo qua service Tác vụ nền.
