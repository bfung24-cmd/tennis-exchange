/** CLI: replay the command log and compare with the database. Exit code 1 on any difference. */
import { createPool } from "../../shared/db";
import { verifyReplay } from "./replay";

const db = createPool();
verifyReplay(db)
  .then(async (r) => {
    console.log(r.ok ? "Replay matches the database exactly." : `Replay differs:\n${r.differences.slice(0, 50).join("\n")}`);
    const audit = await db.query("select * from exchange_audit()");
    for (const row of audit.rows) console.log(`${row.ok ? "PASS" : "FAIL"}  ${row.check_name}${row.ok ? "" : `: ${row.detail}`}`);
    await db.end();
    process.exit(r.ok && audit.rows.every((x) => x.ok) ? 0 : 1);
  })
  .catch(async (e) => {
    console.error(e);
    await db.end();
    process.exit(1);
  });
