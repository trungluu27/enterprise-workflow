-- Người thực sự xử lý, khác user_id khi làm thay theo ủy quyền.
ALTER TABLE tasks ADD COLUMN done_by uuid;
CREATE INDEX tasks_closed ON tasks (tenant_id, closed_at) WHERE status = 'done';
CREATE INDEX tickets_finished ON tickets (tenant_id, finished_at);

-- Ảnh chữ ký không bao giờ bị sửa; đổi chữ ký là thêm dòng mới, phiếu cũ vẫn trỏ tới ảnh cũ.
CREATE TABLE signatures (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, user_id uuid NOT NULL, mime text NOT NULL, size int NOT NULL,
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX signatures_active ON signatures (user_id) WHERE active;
ALTER TABLE history ADD COLUMN signature_id uuid REFERENCES signatures (id);

CREATE TABLE delegations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid NOT NULL, delegate_id uuid NOT NULL,
  starts_on date NOT NULL, ends_on date NOT NULL, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz, CHECK (user_id <> delegate_id), CHECK (ends_on >= starts_on)
);
CREATE INDEX delegations_user ON delegations (user_id) WHERE cancelled_at IS NULL;
CREATE INDEX delegations_delegate ON delegations (delegate_id) WHERE cancelled_at IS NULL;

CREATE TABLE report_settings (
  department_id uuid PRIMARY KEY, tenant_id uuid NOT NULL, enabled boolean NOT NULL,
  frequency text NOT NULL CHECK (frequency IN ('day', 'week')), due_time text NOT NULL, due_weekday int NOT NULL CHECK (due_weekday BETWEEN 1 AND 7),
  enabled_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE work_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid NOT NULL, department_id uuid NOT NULL,
  period_start date NOT NULL, period_end date NOT NULL, due_at timestamptz NOT NULL,
  done text NOT NULL DEFAULT '', blocked text NOT NULL DEFAULT '', plan text NOT NULL DEFAULT '',
  excluded uuid[] NOT NULL DEFAULT '{}', -- phiếu người nộp không muốn đưa vào
  items jsonb, -- chốt lúc nộp
  submitted_at timestamptz, updated_at timestamptz, reminded_at timestamptz, missed_at timestamptz,
  UNIQUE (user_id, period_start, period_end)
);
CREATE INDEX work_reports_team ON work_reports (department_id, period_start);
CREATE INDEX work_reports_waiting ON work_reports (due_at) WHERE submitted_at IS NULL AND missed_at IS NULL;

SELECT public.protect_tenant(t) FROM unnest(ARRAY['signatures', 'delegations', 'report_settings', 'work_reports']) t;
GRANT SELECT, INSERT, UPDATE, DELETE ON delegations, report_settings, work_reports TO workflow_app;
GRANT SELECT, INSERT, UPDATE (active) ON signatures TO workflow_app;
