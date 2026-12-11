/* Lớp chuyển đổi SQLite → Postgres (sqldb.ts). Chạy được không cần Postgres. */
import test from "node:test";
import assert from "node:assert/strict";
import { toPgParams, toPgSchema, isPostgresUrl } from "../src/sqldb.ts";

test("sqldb · ? → $n, bỏ qua dấu ? trong chuỗi, ép ::text cho tham số chỉ dùng để so NULL", () => {
  assert.equal(toPgParams("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?"), "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2");
  assert.equal(toPgParams("WHERE (? IS NULL OR kind = ?)"), "WHERE ($1::text IS NULL OR kind = $2)");
  assert.equal(toPgParams("WHERE ? IS NOT NULL"), "WHERE $1::text IS NOT NULL");
});

test("sqldb · lược đồ: số nguyên 64 bit, khoá tự tăng, số thực, trigger chặn sửa xoá", () => {
  const pg = toPgSchema(`CREATE TABLE IF NOT EXISTS a (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, score REAL);
CREATE TRIGGER IF NOT EXISTS a_no_update BEFORE UPDATE ON a BEGIN SELECT RAISE(ABORT, 'a is append-only'); END;
CREATE TRIGGER IF NOT EXISTS a_posted BEFORE DELETE ON a WHEN OLD.at > 0 BEGIN SELECT RAISE(ABORT, 'posted a is immutable'); END;`);
  assert.match(pg, /id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, score DOUBLE PRECISION/);
  assert.doesNotMatch(pg, /RAISE\(ABORT/);
  assert.match(pg, /CREATE TRIGGER a_no_update BEFORE UPDATE ON a FOR EACH ROW EXECUTE FUNCTION a_no_update_fn\(\)/);
  assert.match(pg, /IF OLD\.at > 0 THEN RAISE EXCEPTION 'posted a is immutable'/);
});

test("sqldb · nhận diện URL Postgres", () => {
  assert.ok(isPostgresUrl("postgres://aegis:x@db:5432/aegis_ekyc"));
  assert.ok(isPostgresUrl("postgresql://localhost/x"));
  assert.ok(!isPostgresUrl("/app/data/aegis.db"));
  assert.ok(!isPostgresUrl(":memory:"));
});
