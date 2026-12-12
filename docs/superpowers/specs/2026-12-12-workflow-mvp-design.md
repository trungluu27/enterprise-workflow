# Thiết kế MVP – Web quản lý quy trình cho doanh nghiệp nhỏ

Ngày: 12/12/2026. Nghiên cứu tham khảo: [phân tích 1Office và Base](../../phan-tich-nghiep-vu-1office-base.md).

Ký hiệu: **(Bạn chốt)** là điều chủ sản phẩm đã quyết. Mọi điểm khác là đề xuất của người thiết kế và có thể sửa.

## 1. Mục đích

Web riêng giúp doanh nghiệp nhỏ lẻ đưa đề xuất, phê duyệt và việc nhiều bước lên một chỗ. Bản đầu cần phục vụ được vài doanh nghiệp, làm càng sớm càng tốt. **(Bạn chốt)** 1Office và Base chỉ để tham khảo; sản phẩm không kết nối hay sao chép chúng. **(Bạn chốt)**

**Khách hàng giả định:** công ty thương mại, dịch vụ, thi công 15–50 người, một pháp nhân, không có IT. Chưa có khách thật để kiểm chứng.

**Đạt khi:**

- Kế toán chưa được đào tạo đưa được quy trình đầu tiên vào chạy trong 30 phút, bắt đầu từ một mẫu có sẵn.
- Giám đốc duyệt xong một phiếu trên điện thoại trong dưới 1 phút.

**Thất bại nếu:** nhiều tính năng nhưng khách vẫn phải nhờ cấu hình hộ.

### Học gì, cải thiện gì

| Từ nghiên cứu | Cách làm trong sản phẩm |
|---|---|
| 1Office: nút hành động tên tùy ý, sơ đồ tự nối dây | Giữ **(Bạn chốt)**. Mỗi nút thuộc một trong 3 loại cố định để hệ thống hiểu ý nghĩa |
| 1Office: trả lại bước trước, sơ đồ sống | Giữ; máy tính xem sơ đồ, điện thoại xem danh sách bước đã qua |
| 1Office: xử lý ngay ở trang chủ | Giữ |
| 1Office: dễ nối sót, khó tự thiết lập | Bước mới có sẵn nút đã nối, báo lỗi ngay trên khối, có chạy thử, có mẫu |
| 1Office: nhiều ô cấu hình mỗi bước | Mỗi bước chỉ hiện 5 mục: tên, ai làm, thời hạn, trường cần điền, nút bấm. Phần khác nằm trong "Nâng cao" |
| Base: tách Request và Workflow | Một khái niệm duy nhất: quy trình gồm bước *Duyệt* và bước *Làm việc* |
| Base: trả lại là duyệt lại từ đầu | Chỉ duyệt lại khi trường quan trọng thay đổi (mục 4.4) |
| 1Office: nhiều bước không có thời hạn | Bước mới có sẵn thời hạn 1 ngày làm việc |
| Việc tồn đọng lâu | Nhắc, báo người phụ trách, màn hình "Đang tắc ở đâu" |

## 2. Phạm vi

**Có trong MVP**

1. Đăng ký công ty, mời người dùng qua email hoặc đường dẫn, phòng ban, quản lý trực tiếp.
2. Thiết kế quy trình bằng bảng vẽ kéo thả, tự nối dây **(Bạn chốt)**; bắt đầu từ mẫu hoặc trang trắng; form; chạy thử; phát hành phiên bản.
3. Tạo phiếu, duyệt, làm việc, trả lại, từ chối, thu hồi, hủy, đổi người xử lý.
4. Bình luận, file đính kèm, lịch sử.
5. Thời hạn theo giờ làm việc, thông báo trong web làm trước, sau đó đến email **(Bạn chốt)**.
6. Trang chủ cá nhân, màn hình "Đang tắc ở đâu", xuất Excel, trang in.

**Không có trong MVP:** nhân sự, lương, chấm công, CRM, kho, chat, ký số, Zalo, ứng dụng di động riêng, quy trình lồng nhau, các nhánh chạy song song độc lập (tại một thời điểm phiếu chỉ ở một bước), ủy quyền khi vắng, việc lặp, API công khai, thu phí, AI, đăng nhập Google, nhiều pháp nhân, nhiều ngôn ngữ.

**Phải tránh:** biến thành ERP; bắt người dùng học thuật ngữ; lộ dữ liệu giữa các công ty.

## 3. Người dùng và quyền

Một người dùng thuộc một công ty. Email là duy nhất toàn hệ thống.

| Vai trò | Quyền |
|---|---|
| Quản trị | Quản lý công ty, người dùng, mọi quy trình và phiếu |
| Người tạo quy trình | Tạo quy trình; sửa quy trình mình phụ trách |
| Thành viên | Tạo phiếu được phép, xử lý việc được giao |

- Mỗi quy trình có một **người phụ trách** (phải là Quản trị hoặc Người tạo quy trình): xem mọi phiếu của quy trình, đổi người xử lý, hủy phiếu.
- Quy trình cho phép *mọi người* hoặc *một số phòng ban* tạo phiếu.
- Xem được phiếu: người tạo, người đang hoặc từng được giao, người theo dõi, người phụ trách, Quản trị.
- @nhắc tên trong bình luận sẽ thêm người đó vào danh sách theo dõi.
- Phòng ban một cấp, có tối đa một trưởng phòng. **Quản lý trực tiếp** lấy theo khai báo của người dùng; nếu trống thì lấy trưởng phòng (trừ khi chính họ là trưởng phòng).
- Công ty luôn phải còn ít nhất một Quản trị đang hoạt động.
- Người **được mời nhưng chưa tham gia** vẫn chọn được làm người xử lý, quản lý hoặc trưởng phòng. Việc chờ sẵn và hiện ra khi họ tham gia; trước đó họ chỉ nhận email mời, Quản trị có nút gửi lại. Khi phát hành, hệ thống cảnh báo những người chưa tham gia nhưng không chặn. Người phụ trách quy trình phải là người đã tham gia.
- Khóa một người chỉ thực hiện được sau khi chọn người nhận thay (đang hoạt động). Việc đang mở, vị trí trong quy trình, vai trò quản lý trực tiếp và trưởng phòng chuyển sang người này. Nếu người bị khóa phụ trách quy trình mà người nhận không đủ vai trò, màn hình khóa yêu cầu chọn thêm một người phụ trách mới; không tự nâng quyền. Mọi lựa chọn được kiểm tra trước khi khóa, việc chuyển chạy nền qua sự kiện.
- Mở khóa: bỏ bảng thay thế của người đó cho các việc phát sinh về sau; việc và vai trò đã bàn giao không tự quay lại.

## 4. Quy trình và phiếu

### 4.1 Quy trình (mẫu)

- Trạng thái: *Nháp*, *Đang dùng*, *Tạm dừng* (không tạo phiếu mới, phiếu cũ vẫn chạy).
- Mỗi lần phát hành tạo một **phiên bản bất biến**. Phiếu đang chạy giữ phiên bản cũ. Ngoại lệ duy nhất: khi khóa người dùng, hệ thống lưu bảng thay thế *người cũ → người nhận*, áp dụng lúc tìm người xử lý ở mọi phiên bản.
- Có mã ngắn (ví dụ TT). Mã phiếu: `TT-2026-0001`, đánh số theo quy trình và năm.
- Tiêu đề phiếu sinh từ mẫu, ví dụ `Thanh toán – {Nhà cung cấp} – {Số tiền}`.

**Form** – các loại trường: văn bản ngắn, văn bản dài, số, tiền (VNĐ), ngày, chọn một, người, file, bảng (cột văn bản/số/tiền/ngày, tự cộng cột tiền). Mỗi trường có:

- Bắt buộc hay không.
- Điền lúc tạo phiếu hoặc ở các bước được chỉ định; ngoài ra chỉ đọc.
- **Quan trọng** (đổi thì phải duyệt lại): mặc định bật cho trường tiền, bảng có cột tiền. Luôn bật và không tắt được với trường dùng trong điều kiện.
- Trường quan trọng chỉ có **đúng một nơi điền**: lúc tạo phiếu hoặc một bước duy nhất. Muốn sửa phải đưa phiếu quay về nơi đó, theo nút *Trả lại* hoặc vòng lặp đã vẽ.

**Sơ đồ** gồm các khối và đường nối có hướng. Đường nối được quay ngược, tạo vòng lặp.

| Khối | Quy tắc |
|---|---|
| Bắt đầu | Đúng một khối; đại diện cho người tạo gửi phiếu; một đường ra |
| Duyệt / Làm việc | Một bước giao cho người; mỗi nút bấm là một đường ra |
| Điều kiện | Các nhánh xét theo thứ tự, lấy nhánh đầu tiên đúng; luôn có nhánh *Còn lại* |
| Kết thúc | *Hoàn thành* hoặc *Từ chối*; có thể có nhiều khối |

Cấu hình của bước:

| Mục | Quy tắc |
|---|---|
| Ai làm | Người cụ thể (một hoặc nhiều), quản lý trực tiếp của người tạo, trưởng một phòng ban, người tạo phiếu (chỉ bước Làm việc) |
| Khi nhiều người | *Một người bất kỳ* (mặc định) hoặc *Tất cả* |
| Thời hạn | Số giờ hoặc ngày làm việc; mặc định 1 ngày; tắt được |
| Trường điền | Chọn từ form |
| Nút bấm | 1–6 nút, tên tùy ý, mỗi nút thuộc một loại bên dưới |

| Loại nút | Nối tới | Khi bấm |
|---|---|---|
| Đi tiếp | Bước, điều kiện hoặc kết thúc *Hoàn thành* bất kỳ, kể cả bước đã qua | Phải điền đủ trường bắt buộc |
| Trả lại | *Bắt đầu* (người tạo) hoặc một bước có đường dẫn tới bước hiện tại | Bắt buộc có lý do; không cần điền đủ trường |
| Từ chối | Kết thúc *Từ chối* (chỉ ở bước Duyệt) | Bắt buộc có lý do |

Điều kiện so sánh một trường số, tiền, tổng cột tiền (`=, ≠, >, ≥, <, ≤`) hoặc chọn một (`=, ≠`).

**Hỗ trợ khi vẽ:**

- Kéo khối từ thanh bên; thả lên một đường nối thì khối tự chèn vào giữa.
- Bước Duyệt mới có sẵn *Đồng ý*, *Trả lại* (đã nối về người tạo) và *Từ chối* (đã nối tới kết thúc). Bước Làm việc có sẵn *Hoàn thành* và *Trả lại*. Người dùng chỉ phải nối nút đi tiếp.
- Đường trả lại vẽ nét đứt, có nút ẩn/hiện để sơ đồ đỡ rối.
- Hoàn tác, làm lại, tự sắp xếp, phóng to/thu nhỏ, tự lưu nháp.
- Sửa sơ đồ cần màn hình từ 1024px; màn hình nhỏ chỉ xem.

**Kiểm tra trước khi phát hành** (lỗi hiện ngay trên khối, kèm cách sửa):

- Mọi nút và nhánh đều đã nối; mọi khối đến được từ *Bắt đầu*; từ mọi khối đều đến được một *Kết thúc*; có đường tới *Hoàn thành*.
- Không có vòng lặp chỉ gồm khối Điều kiện.
- Trường dùng trong điều kiện phải bắt buộc và nơi điền nằm trên **mọi** đường từ *Bắt đầu* tới điều kiện đó.
- Trường quan trọng có đúng một nơi điền; mọi bước có người làm.
- Bước *Tất cả* chỉ có một nút *Đi tiếp*, để không có hai người chọn hai hướng.

**Chạy thử:** chọn người tạo, nhập giá trị thử rồi bấm các nút như thật; sơ đồ sáng dần theo đường đi và hiện ai nhận việc. Không tạo dữ liệu thật.

### 4.2 Trạng thái phiếu

```mermaid
stateDiagram-v2
  [*] --> Nhap
  Nhap --> DangChay: Gửi
  DangChay --> CanBoSung: Trả lại cho người tạo
  CanBoSung --> DangChay: Gửi lại
  DangChay --> HoanThanh: Tới khối Hoàn thành
  DangChay --> TuChoi: Tới khối Từ chối
  DangChay --> DaHuy: Thu hồi hoặc hủy
  CanBoSung --> DaHuy: Thu hồi hoặc hủy
```

Việc (giao cho người) có trạng thái *Đang mở, Xong, Đã đóng*. "Quá hạn" là giá trị tính từ thời hạn, không phải trạng thái.

### 4.3 Hành động

| Hành động | Ai | Quy tắc |
|---|---|---|
| Bấm nút của bước (Đi tiếp, Trả lại, Từ chối) | Người được giao | Theo bảng loại nút ở mục 4.1; phiếu đi theo đường đã nối |
| Thu hồi | Người tạo | Chỉ khi chưa ai hoàn thành bước nào |
| Hủy | Người phụ trách, Quản trị | Bắt buộc có lý do |
| Đổi người xử lý | Người phụ trách, Quản trị | Thời hạn tính lại từ đầu |
| Tạo lại từ phiếu này | Người tạo | Chép dữ liệu sang phiếu nháp mới, không chép file |

Với bước *Một người bất kỳ*, khi một người xử lý thì việc của những người khác đóng lại. Với *Tất cả*, một lần trả lại hoặc từ chối đóng việc của những người còn lại.

### 4.4 Trả lại, gửi lại và vòng lặp

**Đi theo nút *Đi tiếp*:** đến bước nào thì bước đó phải xử lý, kể cả đã xử lý trước đây. Vòng lặp do người dùng vẽ (báo giá → thương lượng → báo giá lại) luôn chạy thật.

**Sau một lần *Trả lại*:**

1. Mỗi lần hoàn thành một bước, hệ thống lưu nút đã bấm và giá trị các trường quan trọng **đã có** lúc đó.
2. Khi bước nhận trả lại hoàn tất, hệ thống đi theo sơ đồ và tính lại mọi điều kiện. Gặp bước đã hoàn thành mà các giá trị đã lưu không đổi thì **giữ kết quả cũ** và đi tiếp theo nút đã bấm.
3. Hệ thống dừng và giao việc tại bước đầu tiên thuộc một trong các trường hợp: bước đã trả lại, bước chưa từng xong, bước có giá trị quan trọng đã đổi, hoặc bước đã đi qua một lần trong lượt này.
4. Từ bước đó trở đi là đi tiếp bình thường.
5. Với bước *Tất cả*, kết quả lưu theo từng người. Nếu giá trị quan trọng không đổi, chỉ người trả lại và người chưa xử lý nhận việc. Nếu chính bước đó là đích trả lại thì mọi người làm lại.
6. Lịch sử ghi rõ bước nào được giữ, bước nào phải làm lại và vì trường nào.

Trả lại lồng nhau (bước đang bổ sung lại trả tiếp về trước) dùng đúng quy tắc trên; có thể phải duyệt lại nhiều hơn mức tối thiểu. Đây là lựa chọn nghiêng về an toàn.

Một bước mở đến lần thứ 10 trong cùng một phiếu thì báo người phụ trách, không chặn.

Ví dụ: kế toán trả phiếu 30 triệu vì thiếu hóa đơn. Bổ sung file thì trưởng phòng không phải duyệt lại. Đổi số tiền thì phải duyệt lại.

Trả lại cho người tạo sẽ tạo một việc *Bổ sung* cho họ, thời hạn 1 ngày làm việc, được nhắc như mọi việc khác và hiện trong "Đang tắc ở đâu" ở dòng *Chờ bổ sung*.

### 4.5 Khi không tìm được người xử lý

- Áp dụng khi vị trí trống, hoặc khi người duyệt chính là người tạo phiếu.
- Với bước nhiều người, bỏ người tạo ra khỏi danh sách duyệt trước; chỉ dùng quy tắc dưới nếu không còn ai.
- Thứ tự thay thế: quản lý trực tiếp của người tạo → người phụ trách quy trình → Quản trị tham gia sớm nhất. Luôn bỏ qua chính người tạo ở bước Duyệt.
- Không còn ai thì hành động bị chặn kèm thông báo rõ. Không bao giờ tự duyệt.
- Mỗi lần thay thế được ghi vào lịch sử.

### 4.6 Thời hạn

- Mỗi công ty có ngày làm việc trong tuần, giờ bắt đầu/kết thúc và danh sách ngày nghỉ. Mặc định thứ 2–6, 8:00–17:00, nghỉ trưa 12:00–13:00, múi giờ Việt Nam. Một ngày làm việc bằng 8 giờ theo lịch mặc định.
- Thời hạn tính khi việc mở; sửa lịch không đổi việc đang mở.
- Nhắc người xử lý khi còn 25% thời hạn và khi quá hạn. Quá hạn thêm 1 ngày làm việc thì báo người phụ trách. Mỗi mốc gửi đúng một lần.

### 4.7 Thông báo

| Sự việc | Người nhận | Web | Email |
|---|---|---|---|
| Có việc mới, phiếu bị trả lại, được chuyển việc | Người được giao | Có | Có |
| Sắp hết hạn | Người được giao | Có | Không |
| Quá hạn | Người được giao | Có | Có |
| Quá hạn thêm 1 ngày làm việc | Người phụ trách | Có | Có |
| Phiếu hoàn thành, bị từ chối, bị hủy | Người tạo | Có | Có |
| Được nhắc tên | Người được nhắc | Có | Có |
| Bình luận mới | Người tạo, người theo dõi | Có | Không |
| Một bước mở lần thứ 10 | Người phụ trách | Có | Không |

- Không báo cho chính người vừa thực hiện thao tác.
- Mỗi người tắt được email công việc trong trang cá nhân; mặc định bật. Email tài khoản (mời, xác minh, đặt lại mật khẩu) không tắt được.
- Email công việc chỉ gửi tới địa chỉ đã xác minh của người đang hoạt động. Nội dung gồm mã, tiêu đề phiếu, bước đang chờ và nút *Mở phiếu*; không kèm file hay dữ liệu form khác. Phải đăng nhập mới xử lý được, không duyệt thẳng từ email.

### 4.8 Ba mẫu có sẵn

Ngưỡng tiền sửa được ngay khi dùng mẫu. Mẫu hỏi người dùng ai là giám đốc, kế toán, người mua hàng, hành chính (tùy mẫu), rồi điền sẵn vào các bước.

| Mẫu | Đường đi chính |
|---|---|
| Đề nghị thanh toán | Quản lý trực tiếp duyệt → Kế toán kiểm tra (Duyệt) → Điều kiện: ≥ 20 triệu thì Giám đốc duyệt → Kế toán chi tiền và tải chứng từ (Làm việc) |
| Mua hàng | Quản lý duyệt nhu cầu → Người mua nhập báo giá (Làm việc) → Điều kiện: tổng ≥ 20 triệu thì Giám đốc duyệt, có nút *Báo giá lại* trả về người mua → Người tạo xác nhận nhận hàng (Làm việc) |
| Nghỉ phép | Quản lý trực tiếp duyệt → Hành chính ghi nhận (Làm việc) |

Các nút *Trả lại* và *Từ chối* dùng mặc định ở mục 4.1.

Trường của từng mẫu (**đậm** là trường quan trọng; người dùng sửa được):

| Mẫu | Điền lúc tạo | Điền ở bước |
|---|---|---|
| Đề nghị thanh toán | Nội dung, **nhà cung cấp/người nhận**, **số tiền**, **hình thức** (chuyển khoản/tiền mặt), **số tài khoản và ngân hàng** (không bắt buộc), hạn thanh toán, chứng từ (file) | Chi tiền: ngày chi, chứng từ chi (file) |
| Mua hàng | Lý do, **bảng hàng cần mua** (tên, số lượng), ngày cần | Báo giá: **nhà cung cấp**, **bảng báo giá** (tên, số lượng, đơn giá, thành tiền – cột tiền được cộng là thành tiền), file báo giá. Nhận hàng: ngày nhận, ghi chú |
| Nghỉ phép | **Loại nghỉ**, **từ ngày**, **đến ngày**, **số ngày**, lý do | Không có |

MVP không tự tính thành tiền hay số ngày nghỉ; người dùng nhập tay.

## 5. Màn hình chính

Giao diện tiếng Việt, dùng tốt từ chiều rộng 360px.

**Trang chủ (điện thoại)**

```text
Việc của tôi (3)      Phiếu tôi tạo
-----------------------------------
TT-2026-0031           Quá hạn 2 giờ
Thanh toán – Điện lực – 24.500.000
Chờ bạn: Giám đốc duyệt
[ Đồng ý ]  [ Trả lại ]  [ Xem ]
```

Thẻ hiện nút *Đi tiếp* đầu tiên và *Trả lại*; các nút còn lại nằm trong chi tiết. Nút *Đi tiếp* bấm được ngay trên thẻ nếu bước không có trường phải điền; có hộp xác nhận hiện tiêu đề và số tiền. Ngược lại, nút mở chi tiết phiếu.

**Chi tiết phiếu**: dữ liệu form, các bước đã qua và bước đang chờ (ai, bao lâu), sơ đồ tô sáng vị trí hiện tại (máy tính; điện thoại mở riêng), file, bình luận, lịch sử, thanh nút cố định ở cuối màn hình.

**Tạo quy trình**: 3 thẻ *Thông tin cần điền → Sơ đồ → Chạy thử và phát hành*.

```text
┌ Khối ──────┐ ┌ Sơ đồ ─────────────────────────────┐ ┌ Cấu hình bước ┐
│ Duyệt      │ │ (Bắt đầu)─►[Quản lý duyệt]         │ │ Tên           │
│ Làm việc   │ │     ▲        │ Đồng ý              │ │ Ai làm        │
│ Điều kiện  │ │     ┆        ▼                     │ │ Thời hạn      │
│ Kết thúc   │ │     └┄┄┄[Kế toán kiểm tra]─► ...   │ │ Trường điền   │
└────────────┘ └────────────────────────────────────┘ │ Nút bấm       │
 Hoàn tác · Tự sắp xếp · Ẩn đường trả lại · 2 lỗi      └───────────────┘
```

**Đang tắc ở đâu** (Người phụ trách, Quản trị): mỗi quy trình liệt kê từng bước với số phiếu đang chờ, số quá hạn, phiếu chờ lâu nhất và người đang giữ. Bấm vào ra danh sách phiếu.

**Thông báo trong web**: chuông có số chưa đọc, số trên tiêu đề tab, danh sách thông báo mở thẳng tới phiếu; tự cập nhật trong vòng 30 giây khi đang mở web.

**Khác**: danh sách phiếu có lọc, tìm, xuất Excel (tối đa 5.000 dòng); quản lý người dùng, phòng ban, lịch làm việc. In phiếu bằng trang in của trình duyệt, người dùng tự lưu PDF.

## 6. Kiến trúc

### 6.1 Các cách đã cân nhắc

| Cách | Đánh đổi |
|---|---|
| A. 7–8 service nhỏ | Mở rộng từng phần, nhưng một lần duyệt trải qua nhiều service và quá nặng cho một người |
| **B. 3 service theo nghiệp vụ** | Ranh giới rõ, một người vận hành được; service quy trình lớn hơn các service khác |
| C. 3 service + Camunda | Có sẵn nhiều tính năng, nhưng thêm hệ thống nặng và quy tắc giữ kết quả duyệt khi trả lại vẫn phải tự viết |

Cách thiết kế quy trình cũng đã cân nhắc hai kiểu: khối thả vào luồng tự nối (dễ dùng, làm nhanh hơn) và bảng vẽ tự nối dây (linh hoạt hơn, tốn công hơn). **Chọn bảng vẽ tự nối dây (Bạn chốt).**

**Chọn 3 service (Bạn chốt).** Microservice là yêu cầu của chủ sản phẩm; một người làm cùng Claude. **(Bạn chốt)**

### 6.2 Thành phần

```mermaid
flowchart LR
  U[Trình duyệt] --> W[Web - Next.js]
  W --> I[Tài khoản - NestJS]
  W --> F[Quy trình - NestJS]
  I --> PI[(schema identity)]
  F --> PF[(schema workflow)]
  F --> S3[(Kho file S3)]
  I -- sự kiện --> Q[(Redis / BullMQ)]
  F -- sự kiện --> Q
  Q --> F
  Q --> N[Tác vụ nền - NestJS]
  N --> PN[(schema notification)]
  N --> M[Email qua SMTP]
  W --> N
```

| Service | Sở hữu |
|---|---|
| Tài khoản | Công ty, người dùng, phòng ban, vai trò, lịch làm việc, đăng nhập, lời mời |
| Quy trình | Mẫu, phiên bản, phiếu, việc, dữ liệu form, file, bình luận, lịch sử, quét thời hạn, báo cáo, Excel |
| Tác vụ nền | Thông báo trong web, gửi email, tùy chọn nhận email, nhật ký gửi; là nơi thêm Zalo sau MVP |

- Một máy chủ PostgreSQL, mỗi service một schema và một tài khoản riêng. Không service nào đọc schema của service khác.
- Web là cửa duy nhất ra internet; nó chuyển tiếp lệnh đến các service trong mạng nội bộ.
- TypeScript, monorepo pnpm, gói dùng chung cho kiểu dữ liệu sự kiện và API. Thư viện truy cập dữ liệu, giao diện và vẽ sơ đồ do người xây chọn (gợi ý React Flow cho sơ đồ).
- Chạy bằng Docker Compose trên một máy chủ. Môi trường phát triển có kho file và hộp thư giả lập.

### 6.3 Trao đổi giữa các service

- Service ghi dữ liệu và sự kiện vào bảng *outbox* trong cùng giao dịch, rồi một tiến trình đẩy sang hàng đợi. Người nhận bỏ qua sự kiện đã xử lý theo mã sự kiện.
- Service Quy trình giữ bản sao chỉ đọc của người dùng, phòng ban và lịch làm việc, cập nhật bằng sự kiện có số thứ tự phiên bản để bỏ bản cũ. Có lệnh đồng bộ lại toàn bộ. Nhờ vậy vẫn duyệt được khi service Tài khoản tạm dừng (trong thời gian phiên còn hạn).
- Tác vụ nền nhận đủ dữ liệu trong sự kiện (người nhận, email và tình trạng xác minh, tiêu đề, đường dẫn), không gọi ngược lại.
- Gửi email qua SMTP để đổi nhà cung cấp không phải sửa code. Email lỗi được thử lại và không ảnh hưởng đến việc duyệt. Mã trong email mời và đặt lại mật khẩu bị xóa khỏi dữ liệu sự kiện sau khi gửi.
- Sự kiện hỏng sau 5 lần thử vào hàng lỗi, có ghi log và cách chạy lại.

### 6.4 Engine quy trình

- Là hàm thuần: *(định nghĩa, trạng thái, hành động, bản sao tổ chức) → trạng thái mới + lịch sử + việc cần tạo*. Không truy cập cơ sở dữ liệu, dùng lại cho "Chạy thử".
- Định nghĩa là danh sách khối và đường nối. Bộ kiểm tra trước khi phát hành cũng là hàm thuần, dùng chung cho trình duyệt và máy chủ; máy chủ luôn kiểm tra lại.
- Chuỗi điều kiện và bước được giữ kết quả chạy hết trong một lần, có giới hạn số khối đi qua để không bao giờ treo.
- Mỗi hành động chạy trong một giao dịch, khóa dòng phiếu. Người đến sau nhận thông báo "Phiếu đã được [tên] xử lý" và màn hình tải lại.
- Mỗi lần bấm gửi kèm mã chống trùng; gửi lại cùng mã trả về kết quả cũ.
- Dữ liệu form lưu JSON, được kiểm tra ở máy chủ theo phiên bản quy trình.

### 6.5 Bảo mật và dữ liệu

- Mọi bảng nghiệp vụ có mã công ty và bật Row-Level Security của PostgreSQL. Mã công ty lấy từ phiên đăng nhập, không lấy từ dữ liệu gửi lên.
- Đăng nhập email + mật khẩu (băm Argon2id), giới hạn số lần thử. Người đăng ký công ty phải xác minh email trước khi mời người khác; các phần còn lại dùng được ngay.
- Mời người: gửi email chứa đường dẫn dùng một lần, hết hạn sau 7 ngày, thu hồi được. Quản trị cũng chép được một đường dẫn riêng để gửi qua Zalo; ai vào bằng đường dẫn chép tay thì cần xác minh email sau mới nhận email công việc.
- Quên mật khẩu: tự yêu cầu qua email, đường dẫn hết hạn sau 1 giờ. Màn hình không tiết lộ email có tồn tại hay không.
- Phiên ngắn 15 phút kèm mã gia hạn trong cookie HttpOnly; khóa người dùng thì không gia hạn được nữa, và service Quy trình chặn ngay khi nhận sự kiện khóa.
- File: tối đa 20MB, loại PDF, ảnh, Word, Excel; kiểm tra quyền rồi mới cấp đường dẫn tải 5 phút.
- Lịch sử chỉ được thêm, tài khoản ứng dụng không có quyền sửa/xóa.
- Sao lưu cơ sở dữ liệu và file hằng ngày, giữ 14 ngày, có thử khôi phục trước khi cho khách dùng.

## 7. Kiểm thử

- **Engine**: bảng kịch bản cho điều kiện, nhiều nút nhiều hướng, vòng lặp, một người/tất cả, trả lại lồng nhau, trường quan trọng đổi/không đổi, thiếu người duyệt, người tạo là người duyệt.
- **Kiểm tra sơ đồ**: nút chưa nối, khối không tới được, đường cụt, vòng lặp chỉ có điều kiện, trường điều kiện có thể chưa điền.
- **Tích hợp**: hai người duyệt cùng lúc; gửi trùng; sự kiện đến trùng hoặc sai thứ tự; công ty A không đọc được dữ liệu công ty B ở API, file và Excel.
- **Email**: máy chủ thư hỏng thì phiếu vẫn chạy và email được gửi lại; đúng người nhận; tôn trọng tùy chọn tắt; đường dẫn hết hạn hoặc đã dùng bị từ chối.
- **Đầu cuối**: ba mẫu có sẵn chạy trọn vẹn trên màn hình điện thoại và máy tính.
- **Người thật**: 2–3 người không rành kỹ thuật thử tạo quy trình, đo mốc 30 phút.

## 8. Thứ tự xây

Mỗi mốc phải chạy được và xem được:

1. **Khung**: 3 service + web chạy bằng một lệnh; luồng sự kiện giữa các service; đăng ký, đăng nhập, phòng ban, email mời/xác minh/đặt lại mật khẩu (hộp thư giả lập); cách ly công ty.
2. **Chạy phiếu**: engine chạy trên sơ đồ và mẫu Thanh toán tạo sẵn bằng dữ liệu; tạo, duyệt, trả lại, file, lịch sử, trang chủ.
3. **Tạo quy trình**: form, bảng vẽ kéo thả, kiểm tra lỗi, chạy thử, phát hành; đủ ba mẫu. Đây là mốc tốn công nhất.
4. **Không để việc tắc**: thời hạn, thông báo trong web rồi đến email công việc, "Đang tắc ở đâu", khóa và bàn giao người dùng.
5. **Sẵn sàng cho khách**: Excel, trang in, sao lưu, triển khai máy chủ, email thật với tên miền riêng (SPF, DKIM, DMARC), thử với người thật.

Sau mốc 2 chỉ **trình diễn bằng dữ liệu mẫu**, có thể xóa làm lại. Khách chỉ nhập dữ liệu thật sau mốc 5, khi đã có máy chủ, email thật và sao lưu.

## 9. Để người xây quyết định

Bố cục và màu sắc chi tiết, thư viện giao diện, ORM, cấu trúc thư mục trong từng service, tên sự kiện và API, nhà cung cấp máy chủ và email, câu chữ thông báo.

## 10. Rủi ro đã biết

- Khách hàng giả định chưa được kiểm chứng. Nên trình diễn bản sau mốc 2 cho 2–3 doanh nghiệp để lấy ý kiến.
- Bảng vẽ tự do khó dùng hơn với người không rành kỹ thuật, có thể không đạt mốc 30 phút. Giảm bằng mẫu, nút nối sẵn, báo lỗi và chạy thử; đo với người thật ở mốc 5.
- Người thiết kế có thể vẽ đường khiến số tiền đổi mà không quay lại bước Duyệt. Hệ thống chạy đúng sơ đồ và ghi lịch sử, không tự thêm bước duyệt.
- Email có thể vào thư rác hoặc không được đọc, nhất là với khách quen dùng Zalo. Thông báo trong web luôn là bản đầy đủ; Zalo là ưu tiên đầu tiên sau MVP.
- Chưa có các nhánh chạy song song độc lập. Chấp nhận trong MVP.
- Một máy chủ là một điểm hỏng. Chấp nhận với vài khách đầu, bù bằng sao lưu.
- Lưu dữ liệu cá nhân của nhân viên khách hàng: cần rà soát quy định pháp luật trước khi thu phí.
