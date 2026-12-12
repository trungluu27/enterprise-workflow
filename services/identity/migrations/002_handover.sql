-- Ghi lại người nhận bàn giao để đồng bộ lại được khi cần.
ALTER TABLE users ADD COLUMN replaced_by uuid REFERENCES users (id), ADD COLUMN owner_after uuid REFERENCES users (id);
