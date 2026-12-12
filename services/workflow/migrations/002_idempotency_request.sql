-- Mã chống trùng gắn với nội dung yêu cầu, để cùng mã mà nội dung khác thì báo lỗi thay vì trả kết quả cũ.
ALTER TABLE idempotency ADD COLUMN request text NOT NULL DEFAULT '';
