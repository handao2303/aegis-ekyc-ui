/* Worker giữ một kết nối Postgres cho sqldb.ts. Nhận {sql, params}, trả {rows, rowCount} hoặc {error}
   rồi đánh thức luồng chính bằng Atomics.notify. Bản sao giống hệt ở server/src và services/reconciliation/src. */
import { workerData } from "node:worker_threads";
import pg from "pg";

const { url, port, shared } = workerData;
const flag = new Int32Array(shared);

// BIGINT (thời gian ms, số tiền minor unit) và NUMERIC (SUM, AVG) trả về dạng số thay vì chuỗi
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

const client = new pg.Client({ connectionString: url, application_name: "aegis" });
const ready = client.connect();

port.on("message", async ({ sql, params }) => {
  let reply;
  try {
    await ready;
    const r = params ? await client.query(sql, params) : await client.query(sql);
    const last = Array.isArray(r) ? r[r.length - 1] : r;
    reply = { rows: last?.rows ?? [], rowCount: last?.rowCount ?? 0 };
  } catch (e) {
    reply = { error: { message: e.message, code: e.code, table: e.table, detail: e.detail } };
  }
  port.postMessage(reply);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
