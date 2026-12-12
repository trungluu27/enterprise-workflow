CREATE TABLE notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, body text NOT NULL);
SELECT public.protect_tenant('notes');
GRANT SELECT, INSERT, UPDATE, DELETE ON notes TO platform_test_app;
