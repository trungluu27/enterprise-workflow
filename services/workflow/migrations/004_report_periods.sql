-- Kỳ báo cáo tính từ hạn trước tới hạn này; báo cáo không còn phải nộp được đóng lại chứ không xóa.
ALTER TABLE work_reports ADD COLUMN covers_from timestamptz, ADD COLUMN closed_at timestamptz;
UPDATE work_reports SET covers_from = period_start::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh';
ALTER TABLE work_reports ALTER COLUMN covers_from SET NOT NULL;
-- Mỗi phòng, mỗi kỳ chỉ báo trưởng phòng một lần.
CREATE TABLE report_notices (
  department_id uuid NOT NULL, period_end date NOT NULL, tenant_id uuid NOT NULL, PRIMARY KEY (department_id, period_end)
);
SELECT public.protect_tenant('report_notices');
GRANT SELECT, INSERT ON report_notices TO workflow_app;
