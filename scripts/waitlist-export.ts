/** Prints the waitlist as CSV: `bun run waitlist:export > waitlist.csv` */
import { createStore } from "../server/store";

const store = createStore();
const rows = await store.listWaitlist();
console.log("email,source,created_at");
for (const r of rows) console.log([r.email, r.source ?? "", r.created_at].map((v) => `"${v.replaceAll('"', '""')}"`).join(","));
store.close();
