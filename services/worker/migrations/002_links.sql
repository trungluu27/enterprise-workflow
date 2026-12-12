-- Thông báo không gắn với phiếu, ví dụ nhắc nộp báo cáo.
ALTER TABLE notifications ALTER COLUMN ticket_id DROP NOT NULL, ALTER COLUMN ticket_code DROP NOT NULL, ADD COLUMN link text;
