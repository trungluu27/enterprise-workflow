-- Bản sao chỉ đọc từ service Tài khoản, cập nhật bằng sự kiện.
CREATE TABLE org_companies (tenant_id uuid PRIMARY KEY, name text NOT NULL, calendar jsonb NOT NULL, version int NOT NULL);
CREATE TABLE org_users (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, name text NOT NULL, email text NOT NULL, role text NOT NULL, status text NOT NULL,
  manager_id uuid, department_id uuid, joined_at timestamptz, version int NOT NULL
);
CREATE INDEX org_users_tenant ON org_users (tenant_id);
CREATE TABLE org_departments (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, name text NOT NULL, head_id uuid, version int NOT NULL, deleted boolean NOT NULL DEFAULT false);
CREATE INDEX org_departments_tenant ON org_departments (tenant_id);
CREATE TABLE substitutes (user_id uuid PRIMARY KEY, tenant_id uuid NOT NULL, replacement_id uuid NOT NULL);

CREATE TABLE templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused')),
  owner_id uuid NOT NULL,
  department_ids uuid[], -- NULL: mọi người tạo được phiếu
  draft jsonb NOT NULL,
  revision int NOT NULL DEFAULT 1,
  published_revision int,
  version_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX templates_code ON templates (tenant_id, code);
CREATE TABLE template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  template_id uuid NOT NULL REFERENCES templates (id),
  number int NOT NULL,
  definition jsonb NOT NULL,
  published_by uuid NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, number)
);
ALTER TABLE templates ADD FOREIGN KEY (version_id) REFERENCES template_versions (id);

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  template_id uuid NOT NULL REFERENCES templates (id),
  version_id uuid NOT NULL REFERENCES template_versions (id),
  code text,
  title text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('draft', 'running', 'needs_info', 'completed', 'rejected', 'cancelled')),
  creator_id uuid NOT NULL,
  draft_data jsonb NOT NULL DEFAULT '{}',
  state jsonb,
  node_id text,
  node_name text,
  node_since timestamptz,
  submitted_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tickets_code ON tickets (tenant_id, code);
CREATE INDEX tickets_recent ON tickets (tenant_id, submitted_at DESC);
CREATE INDEX tickets_creator ON tickets (creator_id, updated_at DESC);
CREATE INDEX tickets_open ON tickets (tenant_id, template_id, node_id) WHERE status IN ('running', 'needs_info');

CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL REFERENCES tickets (id),
  node_id text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('approve', 'work', 'supplement')),
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  due_at timestamptz,
  remind_at timestamptz,
  escalate_at timestamptz,
  reminded_at timestamptz,
  overdue_at timestamptz,
  escalated_at timestamptz
);
CREATE INDEX tasks_user_open ON tasks (user_id, due_at) WHERE status = 'open';
CREATE INDEX tasks_ticket ON tasks (ticket_id);
CREATE INDEX tasks_due ON tasks (remind_at) WHERE status = 'open' AND escalated_at IS NULL;

-- Người xem được phiếu ngoài người tạo, người phụ trách và Quản trị.
CREATE TABLE viewers (
  ticket_id uuid NOT NULL REFERENCES tickets (id),
  user_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  follows boolean NOT NULL DEFAULT false,
  PRIMARY KEY (ticket_id, user_id)
);
CREATE INDEX viewers_user ON viewers (user_id);
CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, ticket_id uuid NOT NULL REFERENCES tickets (id),
  user_id uuid NOT NULL, body text NOT NULL, file_ids uuid[] NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_ticket ON comments (ticket_id, created_at);
CREATE TABLE files (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, ticket_id uuid REFERENCES tickets (id), uploaded_by uuid NOT NULL,
  name text NOT NULL, mime text NOT NULL, size int NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_ticket ON files (ticket_id);
CREATE INDEX files_orphan ON files (created_at) WHERE ticket_id IS NULL;
CREATE TABLE history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tenant_id uuid NOT NULL, ticket_id uuid NOT NULL REFERENCES tickets (id),
  at timestamptz NOT NULL DEFAULT now(), type text NOT NULL, user_id uuid, node_id text, node_name text, button text, reason text,
  details jsonb
);
CREATE INDEX history_ticket ON history (ticket_id, id);
CREATE TABLE counters (tenant_id uuid NOT NULL, template_id uuid NOT NULL, year int NOT NULL, value int NOT NULL, PRIMARY KEY (template_id, year));
CREATE TABLE idempotency (
  tenant_id uuid NOT NULL, user_id uuid NOT NULL, key text NOT NULL, response jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

SELECT public.protect_tenant(t) FROM unnest(ARRAY[
  'org_companies', 'org_users', 'org_departments', 'substitutes', 'templates', 'template_versions', 'tickets', 'tasks', 'viewers',
  'comments', 'files', 'history', 'counters', 'idempotency']) t;
GRANT SELECT, INSERT, UPDATE, DELETE ON org_companies, org_users, org_departments, substitutes, templates, tickets, tasks, viewers,
  files, counters, idempotency TO workflow_app;
-- Phiên bản đã phát hành, bình luận và lịch sử: chỉ thêm, không sửa, không xóa.
GRANT SELECT, INSERT ON template_versions, comments, history TO workflow_app;
