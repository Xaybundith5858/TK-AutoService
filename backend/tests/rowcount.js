// นับแถวทุกตาราง (อ่านอย่างเดียว) : node tests/rowcount.js <db>
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const mysql = require('mysql2/promise');
(async () => {
  const db = process.argv[2];
  const c = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT || 3306, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: db });
  await c.query('SET SESSION TRANSACTION READ ONLY');
  const [ts] = await c.query('SELECT table_name t FROM information_schema.tables WHERE table_schema = ? AND table_type = "BASE TABLE" ORDER BY 1', [db]);
  let total = 0; const per = {};
  for (const { t } of ts) { const [[r]] = await c.query(`SELECT COUNT(*) n FROM \`${t}\``); per[t] = r.n; total += r.n; }
  console.log(JSON.stringify({ db, tables: ts.length, total, per }));
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
