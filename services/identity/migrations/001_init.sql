CREATE TABLE companies (
  id uuid PRIMARY KEY,
  tenant_id uuid GENERATED ALWAYS AS (id) STORED,
  name text NOT NULL,
  calendar jsonb NOT NULL,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES companies (id),
  name text NOT NULL,
  head_id uuid,
  version int NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX departments_name ON departments (tenant_id, lower(name));
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES companies (id),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL,
  password_hash text,
  role text NOT NULL CHECK (role IN ('admin', 'designer', 'member')),
  status text NOT NULL CHECK (status IN ('pending', 'active', 'locked')),
  manager_id uuid REFERENCES users (id),
  department_id uuid REFERENCES departments (id),
  joined_at timestamptz,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (manager_id <> id)
);
CREATE INDEX users_tenant ON users (tenant_id);
ALTER TABLE departments ADD FOREIGN KEY (head_id) REFERENCES users (id);
-- Đường dẫn mời và đặt lại mật khẩu; chỉ lưu mã băm.
CREATE TABLE links (
  token_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES companies (id),
  user_id uuid NOT NULL REFERENCES users (id),
  kind text NOT NULL CHECK (kind IN ('invite', 'reset')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX links_user ON links (user_id);
CREATE TABLE refresh_tokens (
  token_hash text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES companies (id),
  user_id uuid NOT NULL REFERENCES users (id),
  family uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz
);
CREATE INDEX refresh_family ON refresh_tokens (family);
CREATE INDEX refresh_user ON refresh_tokens (user_id);
-- Không gắn công ty: đếm lần đăng nhập sai trước khi biết người dùng là ai.
CREATE TABLE login_failures (key text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX login_failures_key ON login_failures (key, at);

SELECT public.protect_tenant(t) FROM unnest(ARRAY['companies', 'departments', 'users', 'links', 'refresh_tokens']) t;
GRANT SELECT, INSERT, UPDATE, DELETE ON companies, departments, users, links, refresh_tokens, login_failures TO identity_app;
