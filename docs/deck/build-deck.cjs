/**
 * Builds Courtside-System-Architecture.pptx from docs/courtside-architecture-spec.md.
 *
 * Usage (in a folder with pptxgenjs, react, react-dom, react-icons and sharp installed):
 *   node build-deck.cjs <output.pptx> <path to the pptx skill's scripts/apply_theme.js>
 */
const pptxgen = require("pptxgenjs");
const React = require("react");
const RDS = require("react-dom/server");
const sharp = require("sharp");
const fa = require("react-icons/fa");

const OUT = process.argv[2] || "Courtside-System-Architecture.pptx";
const APPLY_THEME = process.argv[3];

const THEME = {
  name: "Courtside",
  headFontFace: "Cambria",
  bodyFontFace: "Calibri",
  colors: {
    dk1: "1E2A23", lt1: "FFFFFF", dk2: "0E4D33", lt2: "FAF7EF",
    accent1: "0E4D33", accent2: "4E2A84", accent3: "B8923A", accent4: "7D857F",
    accent5: "EEE7F7", accent6: "E3EFE7", hlink: "4E2A84", folHlink: "7D857F",
  },
};
const HEX = THEME.colors;

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE";
pres.title = "Courtside: system architecture";
pres.author = "Courtside";
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
const C = pres.SchemeColor;
const INK = C.text1, FOREST = C.text2, WHITE = C.background1, IVORY = C.background2;
const PURPLE = C.accent2, GOLD = C.accent3, GREY = C.accent4, LAV = C.accent5, MINT = C.accent6;

// ---------------------------------------------------------------- layouts
pres.defineSlideMaster({
  title: "TITLE_DARK",
  background: { color: FOREST },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.8, y: 2.3, w: 8.0, h: 1.2, fontSize: 54, bold: true, color: WHITE, align: "left", valign: "bottom", fontFace: THEME.headFontFace, margin: 0 }, text: "" } },
    { placeholder: { options: { name: "subtitle", type: "body", x: 0.8, y: 3.65, w: 8.0, h: 1.2, fontSize: 20, color: MINT, align: "left", valign: "top", margin: 0 }, text: "" } },
  ],
});
pres.defineSlideMaster({
  title: "CONTENT",
  background: { color: IVORY },
  margin: [0.5, 0.5, 0.6, 0.5],
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.5, y: 0.3, w: 12.33, h: 0.7, fontSize: 30, bold: true, color: FOREST, align: "left", valign: "middle", fontFace: THEME.headFontFace, margin: 0 }, text: "" } },
    { text: { text: "Courtside · System architecture", options: { x: 0.5, y: 7.05, w: 5, h: 0.3, fontSize: 9, color: GREY, margin: 0, isTextBox: true } } },
  ],
  slideNumber: { x: 12.33, y: 7.05, w: 0.5, h: 0.3, fontSize: 9, color: GREY, align: "right" },
});

// ---------------------------------------------------------------- helpers
const STYLES = {
  impl: { fill: MINT, line: FOREST, dash: "solid", head: FOREST, text: INK },
  core: { fill: FOREST, line: FOREST, dash: "solid", head: WHITE, text: WHITE },
  opt: { fill: WHITE, line: GREY, dash: "dash", head: INK, text: INK },
  plan: { fill: LAV, line: PURPLE, dash: "dash", head: PURPLE, text: PURPLE },
  white: { fill: WHITE, line: FOREST, dash: "solid", head: FOREST, text: INK },
};

/** Rounded component box: bold header plus optional body lines (separated by \n). */
function box(s, kind, x, y, w, h, title, body, o = {}) {
  const st = STYLES[kind];
  const runs = [{ text: title, options: { bold: true, color: st.head, fontSize: o.ts || 11, breakLine: Boolean(body) } }];
  if (body) {
    const lines = body.split("\n");
    lines.forEach((l, i) => runs.push({ text: l, options: { color: st.text, fontSize: o.bs || 10, breakLine: i < lines.length - 1, italic: Boolean(o.italic) } }));
  }
  s.addText(runs, {
    shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.08, x, y, w, h,
    fill: { color: st.fill }, line: { color: st.line, width: 1, dashType: st.dash },
    margin: o.margin ?? [3, 5, 3, 5], align: o.align || "center", valign: o.valign || "middle",
    paraSpaceAfter: o.pa || 0, isTextBox: true, objectName: o.name || title,
  });
}

/** Hosting boundary or planned band, with a small-caps label at the top left. */
function container(s, label, x, y, w, h, o = {}) {
  const planned = o.planned;
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, {
    x, y, w, h, rectRadius: 0.1,
    fill: { color: planned ? LAV : WHITE },
    line: { color: planned ? PURPLE : FOREST, width: 1, dashType: planned ? "dash" : "solid" },
    objectName: `${label} container`,
  });
  s.addText(label, { x: x + 0.12, y: y + 0.06, w: o.lw || w - 0.24, h: 0.24, fontSize: 9, bold: true, charSpacing: 1.5, color: planned ? PURPLE : FOREST, margin: 0, isTextBox: true, objectName: `${label} label` });
}

const ARROWS = {
  api: [FOREST, 1.75, "solid"],
  db: [INK, 1.75, "solid"],
  async: [FOREST, 1.5, "dash"],
  plan: [PURPLE, 1.5, "dash"],
};
function arrow(s, x1, y1, x2, y2, style, o = {}) {
  const [color, width, dashType] = ARROWS[style];
  s.addShape(pres.shapes.LINE, {
    x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1),
    flipH: x2 < x1, flipV: y2 < y1,
    line: { color, width, dashType, endArrowType: o.noHead ? undefined : "triangle", beginArrowType: o.both ? "triangle" : undefined },
    objectName: o.name || `${style} arrow`,
  });
}

function label(s, text, x, y, w, h, o = {}) {
  s.addText(text, { x, y, w, h, fontSize: o.fs || 9, color: o.color || INK, italic: Boolean(o.italic), bold: Boolean(o.bold), align: o.align || "left", valign: o.valign || "middle", margin: 0, isTextBox: true, objectName: o.name || `label: ${String(text).slice(0, 30)}`, fontFace: o.font });
}

async function iconData(name, hex) {
  const svg = RDS.renderToStaticMarkup(React.createElement(fa[name], { size: 256 })).replace(/currentColor/g, `#${hex}`);
  const buf = await sharp(Buffer.from(svg)).resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  return "image/png;base64," + buf.toString("base64");
}
function iconCircle(s, data, x, y, d, fill, name) {
  s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: fill }, line: { color: fill }, objectName: `${name} icon circle` });
  s.addImage({ data, x: x + d * 0.24, y: y + d * 0.24, w: d * 0.52, h: d * 0.52, altText: `${name} icon`, objectName: `${name} icon` });
}
function stepDot(s, n, x, y, d = 0.32) {
  s.addText(String(n), { shape: pres.shapes.OVAL, x, y, w: d, h: d, fill: { color: GOLD }, line: { color: GOLD }, fontSize: 11, bold: true, color: WHITE, align: "center", valign: "middle", margin: 0, isTextBox: true, objectName: `step ${n} dot` });
}
function bullets(items, o = {}) {
  return items.map((t, i) => ({ text: t, options: { bullet: { indent: 12 }, breakLine: i < items.length - 1, fontSize: o.fs || 13, color: o.color || INK } }));
}

// ---------------------------------------------------------------- build
(async () => {
  const ICON = {
    cogW: await iconData("FaCog", HEX.lt1),
    linkW: await iconData("FaLink", HEX.lt1),
    lockW: await iconData("FaLock", HEX.lt1),
    dbGold: await iconData("FaDatabase", HEX.accent3),
    dbW: await iconData("FaDatabase", HEX.lt1),
    cloudW: await iconData("FaCloud", HEX.lt1),
    serverW: await iconData("FaServer", HEX.lt1),
    checkW: await iconData("FaCheckCircle", HEX.lt1),
    compassW: await iconData("FaCompass", HEX.lt1),
  };

  // ============================== SLIDE 1: Title
  pres.addSection({ title: "Introduction" });
  let s = pres.addSlide({ masterName: "TITLE_DARK", sectionTitle: "Introduction" });
  s.addText("Courtside", { placeholder: "title" });
  s.addText(
    [
      { text: "System architecture of a peer-to-peer tennis prediction exchange", options: { breakLine: true } },
      { text: "MVP · November 2026", options: { color: GOLD, bold: true } },
    ],
    { placeholder: "subtitle", paraSpaceAfter: 6 },
  );
  label(s, ["Next.js on Vercel · Supabase Postgres · Matching engine on Railway", "Simulated USDC balances. No wallets, smart contracts or token yet."].join("\n"), 0.8, 6.0, 7.8, 0.6, { fs: 12, color: MINT, valign: "top", name: "title footnote" });
  // Top-down tennis court (x9.2 y0.9 w3.3 h5.7)
  {
    const X = 9.2, Y = 0.9, W = 3.3, H = 5.7;
    const ft = H / 78; // 78 ft court length
    const alley = 4.5 * (W / 36);
    const line = (x, y, w, h, n) => s.addShape(pres.shapes.LINE, { x, y, w, h, line: { color: WHITE, width: 2 }, objectName: n });
    s.addShape(pres.shapes.RECTANGLE, { x: X, y: Y, w: W, h: H, fill: { color: FOREST }, line: { color: WHITE, width: 2.5 }, objectName: "court outline" });
    line(X + alley, Y, 0, H, "singles sideline left");
    line(X + W - alley, Y, 0, H, "singles sideline right");
    const mid = Y + H / 2;
    line(X + alley, mid - 21 * ft, W - 2 * alley, 0, "service line far");
    line(X + alley, mid + 21 * ft, W - 2 * alley, 0, "service line near");
    line(X + W / 2, mid - 21 * ft, 0, 42 * ft, "centre service line");
    line(X + W / 2, Y, 0, 0.12, "centre mark far");
    line(X + W / 2, Y + H - 0.12, 0, 0.12, "centre mark near");
    s.addShape(pres.shapes.LINE, { x: X - 0.2, y: mid, w: W + 0.4, h: 0, line: { color: GOLD, width: 4 }, objectName: "net" });
    s.addShape(pres.shapes.OVAL, { x: X + W * 0.68, y: Y + 1.25, w: 0.2, h: 0.2, fill: { color: "C9E265" }, line: { color: "C9E265" }, objectName: "tennis ball" });
  }
  s.addNotes(
    "Courtside is a peer-to-peer exchange for binary YES/NO contracts on who wins a tennis match. It works like a trading terminal, not a sportsbook: traders set prices against each other. " +
      "This MVP runs on three hosts: the Next.js app on Vercel, Supabase for Postgres, Auth, the RPC API and Realtime, and the matching engine on Railway. " +
      "Balances are simulated USDC. There are no wallets, smart contracts or token yet; those are covered at the end as planned work.",
  );

  // ============================== SLIDE 2: System architecture
  pres.addSection({ title: "Architecture" });
  s = pres.addSlide({ masterName: "CONTENT", sectionTitle: "Architecture" });
  s.addText("System architecture: browser, three hosts, one exchange", { placeholder: "title" });

  // Row 1
  container(s, "PRESENTATION LAYER — runs in the trader's browser", 0.5, 1.2, 6.9, 1.5);
  box(s, "impl", 0.7, 1.5, 2.03, 1.0, "Next.js 16 · React", "TypeScript · Tailwind CSS\nclient pages");
  box(s, "impl", 2.93, 1.5, 2.03, 1.0, "Pages", "Markets · Trading terminal\nIntelligence · Portfolio\nAdmin · Login");
  box(s, "impl", 5.16, 1.5, 2.04, 1.0, "supabase-js client", "Auth session · RLS reads\nRPC submits · Realtime");
  container(s, "VERCEL  host", 8.1, 1.2, 2.35, 1.5);
  box(s, "impl", 8.25, 1.5, 2.05, 1.0, "Next.js build", "Serves the app only.\nNo matching on Vercel.");
  arrow(s, 8.1, 2.05, 7.4, 2.05, "api", { name: "app bundle arrow" });
  label(s, "HTTPS\napp bundle", 7.45, 1.45, 0.62, 0.5, { fs: 9, align: "center" });

  // Row 2: Supabase
  container(s, "SUPABASE", 0.5, 3.4, 6.9, 2.4, { lw: 1.2 });
  box(s, "impl", 0.7, 3.7, 1.9, 0.85, "Supabase Auth", "email / magic link · JWT");
  box(s, "impl", 2.8, 3.7, 2.6, 0.85, "RPC API (PostgREST)", "place / cancel / modify order\nrequest_test_funds · admin_settle_market", { bs: 9.5 });
  box(s, "impl", 5.6, 3.7, 1.6, 0.85, "Realtime", "row change events");
  box(s, "impl", 0.7, 4.8, 6.5, 0.85, "PostgreSQL", "markets · orders · trades · accounts · positions · ledger · settlements · commands\nRLS on every table · market data public, private rows owner-only · append-only ledger and trades", { bs: 9.5 });
  arrow(s, 1.65, 4.55, 1.65, 4.8, "db", { name: "auth to postgres" });
  arrow(s, 4.1, 4.55, 4.1, 4.8, "db", { name: "rpc to postgres" });
  arrow(s, 6.4, 4.8, 6.4, 4.55, "async", { name: "postgres to realtime" });
  // Between rows
  arrow(s, 1.65, 2.7, 1.65, 3.7, "api", { name: "browser to auth" });
  label(s, "sign in · JWT", 1.75, 2.88, 1.0, 0.3);
  arrow(s, 3.6, 2.7, 3.6, 3.7, "api", { name: "browser to rpc" });
  label(s, "RPC calls + reads (HTTPS, JWT, RLS)", 3.7, 2.88, 2.4, 0.3);
  arrow(s, 6.4, 3.7, 6.4, 2.7, "async", { name: "realtime to browser" });
  label(s, "live updates", 6.5, 2.88, 0.85, 0.3);
  // Railway
  container(s, "RAILWAY — persistent host", 8.1, 3.4, 2.35, 2.4);
  box(s, "opt", 8.25, 3.72, 2.05, 0.85, "Market simulator", "optional · bots + tennis feed\nwrites commands, match_states", { bs: 9 });
  box(s, "core", 8.25, 4.75, 2.05, 0.9, "Matching engine", "Node · single writer\nin-memory order books");
  arrow(s, 7.2, 5.0, 8.25, 5.0, "async", { name: "commands to engine" });
  label(s, "commands", 7.35, 4.75, 0.8, 0.22, { align: "center" });
  arrow(s, 8.25, 5.42, 7.2, 5.42, "db", { name: "engine to postgres" });
  label(s, "1 txn / cmd", 7.3, 5.45, 0.9, 0.22, { align: "center" });

  // Row 3: planned band
  container(s, "FUTURE BLOCKCHAIN LAYER — planned · not built", 0.5, 6.05, 9.95, 0.85, { planned: true });
  const chips = ["Wallet connection", "USDC deposits / withdrawals", "L2 exchange contract", "On-chain collateral & settlement", "Oracle resolution"];
  chips.forEach((t, i) => box(s, "plan", 0.65 + i * 1.95, 6.36, 1.8, 0.42, t, null, { ts: 9.5, name: `planned chip ${t}` }));
  arrow(s, 9.3, 5.8, 9.3, 6.36, "plan", { name: "railway to blockchain band" });

  // Legend
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 10.75, y: 1.2, w: 2.08, h: 5.7, rectRadius: 0.1, fill: { color: WHITE }, line: { color: GREY, width: 0.75 }, objectName: "legend panel" });
  label(s, "LEGEND", 10.9, 1.3, 1.8, 0.25, { bold: true, color: FOREST });
  label(s, "Components", 10.9, 1.6, 1.8, 0.22, { bold: true, fs: 9.5 });
  [["impl", "Implemented"], ["core", "Implemented: exchange core"], ["opt", "Optional / demo tooling"], ["plan", "Planned, not built"]].forEach(([k, t], i) => {
    const y = 1.88 + i * 0.42;
    const st = STYLES[k];
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 10.9, y, w: 0.42, h: 0.28, rectRadius: 0.05, fill: { color: st.fill }, line: { color: st.line, width: 1, dashType: st.dash }, objectName: `legend swatch ${t}` });
    label(s, t, 11.4, y - 0.04, 1.38, 0.36, { fs: 9 });
  });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 10.9, y: 3.56, w: 0.42, h: 0.28, rectRadius: 0.05, fill: { color: WHITE }, line: { color: FOREST, width: 1 }, objectName: "legend swatch hosting" });
  label(s, "Hosting boundary", 11.4, 3.52, 1.38, 0.36, { fs: 9 });
  label(s, "Arrows", 10.9, 4.05, 1.8, 0.22, { bold: true, fs: 9.5 });
  [["api", "API request (HTTPS)"], ["db", "Database read / write"], ["async", "Async: notify / realtime"], ["plan", "Planned flow"]].forEach(([k, t], i) => {
    const y = 4.45 + i * 0.36;
    arrow(s, 10.9, y, 11.3, y, k, { name: `legend arrow ${t}` });
    label(s, t, 11.4, y - 0.15, 1.38, 0.3, { fs: 9 });
  });
  label(s, "Matching and settlement execute on Railway; Vercel only serves the UI.", 10.9, 5.95, 1.8, 0.8, { fs: 9, italic: true, color: FOREST, valign: "top" });
  s.addNotes(
    "Read top to bottom. The trader's browser loads the app from Vercel, which only serves the Next.js app: there are no API routes, server actions or matching there. " +
      "Everything else goes straight from the browser to Supabase: sign-in through Supabase Auth, orders and reads through PostgREST RPCs with the user's JWT, and live updates back through Realtime. " +
      "Row-level security is on every table. Market data such as markets and the live match feed is public, and the trade tape is anonymous; balances, orders and positions are visible only to their owner. " +
      "On Railway, the matching engine picks up queued commands and writes each result back in one transaction. It is the only writer of exchange state. The simulator is optional demo tooling that trades through the same queue. " +
      "The purple band is planned work and does not exist yet.",
  );

  // ============================== SLIDE 3: Order lifecycle
  s = pres.addSlide({ masterName: "CONTENT", sectionTitle: "Architecture" });
  s.addText("How an order travels: submit, queue, match, commit, confirm", { placeholder: "title" });
  const steps = [
    ["BROWSER", "Submit order", "Buy/Sell YES or NO. Limit GTC/IOC, or Market (sent as IOC). One client_order_id."],
    ["SUPABASE RPC", "place_order()", "Checks the JWT and order shape, inserts a commands row. A repeat returns the same command."],
    ["POSTGRES", "Queue + notify", "Trigger sends NOTIFY exchange_commands. The engine also polls every 500 ms."],
    ["RAILWAY ENGINE", "Match", "execute(cmd) on the in-memory books, strictly in command id order."],
    ["POSTGRES", "Commit atomically", "One transaction: rows, trades, journals, result, seq. Memory advances only after commit."],
    ["BROWSER", "Confirm + refresh", "Polls the command for its result and shows a toast. Realtime refreshes the view."],
  ];
  const CW = 1.88, GAP = (12.33 - 6 * CW) / 5;
  steps.forEach(([host, title, desc], i) => {
    const x = 0.5 + i * (CW + GAP), y = 1.25, core = i === 3;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: CW, h: 1.75, rectRadius: 0.08, fill: { color: core ? FOREST : WHITE }, line: { color: FOREST, width: 1 }, objectName: `step ${i + 1} card` });
    stepDot(s, i + 1, x + 0.12, y + 0.12);
    label(s, host, x + 0.5, y + 0.14, CW - 0.58, 0.28, { fs: 8.5, bold: true, color: core ? MINT : GREY });
    label(s, title, x + 0.12, y + 0.5, CW - 0.24, 0.3, { fs: 12, bold: true, color: core ? WHITE : FOREST, font: THEME.headFontFace });
    label(s, desc, x + 0.12, y + 0.82, CW - 0.24, 0.88, { fs: 10, color: core ? WHITE : INK, valign: "top" });
    if (i < 5) arrow(s, x + CW + 0.02, y + 0.875, x + CW + GAP - 0.02, y + 0.875, "api", { name: `step ${i + 1} to ${i + 2}` });
  });
  // Bottom cards
  const cardX = [0.5, 4.665, 8.83];
  const card = (i, title, ic, name) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: cardX[i], y: 3.25, w: 4.0, h: 3.65, rectRadius: 0.08, fill: { color: WHITE }, line: { color: FOREST, width: 1 }, objectName: `${name} card` });
    iconCircle(s, ic, cardX[i] + 0.2, 3.42, 0.5, FOREST, name);
    label(s, title, cardX[i] + 0.82, 3.42, 3.0, 0.5, { fs: 16, bold: true, color: FOREST, font: THEME.headFontFace });
  };
  card(0, "Matching engine", ICON.cogW, "Matching engine");
  s.addText(bullets([
    "CLOB per contract: YES and NO books",
    "Price-time priority across both books",
    "Fills at the maker's price; taker improvement refunded",
    "Partial fills: GTC rests, IOC cancels",
    "Cancel / modify (cutting size keeps priority)",
    "Self-trade prevention; sells need contracts held",
  ]), { x: 0.65, y: 4.05, w: 3.7, h: 2.7, valign: "top", paraSpaceAfter: 5, margin: 0, isTextBox: true, objectName: "matching bullets" });

  card(1, "Three ways a trade executes", ICON.linkW, "Trade types");
  [
    ["TRANSFER", "BUY YES @ p meets SELL YES ≤ p", "Existing contracts change hands"],
    ["MINT", "BUY YES @ p meets BUY NO ≥ 100 − p", "Two buyers fund a new pair with $1"],
    ["MERGE", "SELL YES @ p meets SELL NO ≤ 100 − p", "A pair is burned; the $1 is split"],
  ].forEach(([chip, rule, effect], i) => {
    const y = 4.08 + i * 0.75;
    box(s, "impl", 4.82, y + 0.08, 1.05, 0.42, chip, null, { ts: 10, name: `${chip} chip` });
    label(s, [{ text: rule, options: { bold: true, breakLine: true } }, { text: effect }], 6.0, y, 2.55, 0.6, { fs: 11, valign: "middle", name: `${chip} rule` });
  });
  label(s, "Prices are whole cents 1–99. A winning contract pays $1, a losing one $0.", 4.82, 6.33, 3.7, 0.45, { fs: 10, italic: true, color: FOREST, valign: "top" });

  card(2, "Collateral and accounting", ICON.lockW, "Collateral");
  s.addText(bullets([
    "Buys reserve price × qty; sells reserve contracts",
    "Released on cancel, size cut, IOC remainder or price improvement",
    "$1 collateral per YES/NO pair",
    "Balanced double-entry journals",
    "Average-cost positions; realized and unrealized P&L",
    "Safety checks after every command; a breach rolls back (full audit at startup)",
  ]), { x: 8.98, y: 4.05, w: 3.7, h: 2.75, valign: "top", paraSpaceAfter: 4, margin: 0, isTextBox: true, objectName: "accounting bullets" });
  s.addNotes(
    "One order, end to end. The browser calls place_order with the user's JWT. The RPC only checks who is calling and that the order is well formed, then queues a command; a repeated client_order_id returns the original command, so a double click is never queued twice. " +
      "A Postgres trigger wakes the engine with NOTIFY, and the engine also polls every 500 milliseconds. The engine matches the order in memory, strictly in command order, then writes everything it changed in one transaction. Memory only moves forward once that commit succeeds; if it fails, the command is marked FAILED and nothing changes. " +
      "A Market order in the UI is sent as an IOC limit order at the worst price needed to fill. " +
      "After every command the engine runs fast safety checks, such as no negative balances and every journal balancing. The full audit runs when the engine starts and on demand from the admin page.",
  );

  // ============================== SLIDE 4: Data layer
  pres.addSection({ title: "Data and infrastructure" });
  s = pres.addSlide({ masterName: "CONTENT", sectionTitle: "Data and infrastructure" });
  s.addText("Data layer: Supabase Postgres as the system of record", { placeholder: "title" });
  // Info card
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.5, y: 1.2, w: 3.6, h: 1.6, rectRadius: 0.08, fill: { color: FOREST }, line: { color: FOREST }, objectName: "postgres info card" });
  s.addImage({ data: ICON.dbGold, x: 0.68, y: 1.34, w: 0.36, h: 0.36, altText: "database icon", objectName: "database icon" });
  label(s, "Supabase PostgreSQL", 1.14, 1.32, 2.85, 0.4, { fs: 15, bold: true, color: WHITE, font: THEME.headFontFace });
  label(s, [
    { text: "Schema, RLS policies and RPCs live in supabase/migrations. Browsers read through RLS; only the engine writes exchange state.", options: { breakLine: true } },
    { text: "Solid arrow = foreign key · dashed = kept by the engine and the audit", options: { italic: true, color: MINT } },
  ], 0.68, 1.75, 3.3, 0.98, { fs: 10, color: WHITE, valign: "top" });

  // MARKETS
  container(s, "MARKETS", 4.4, 1.2, 8.43, 1.6);
  box(s, "impl", 4.6, 1.62, 1.75, 0.83, "match_states", "live score · fair value");
  box(s, "impl", 6.8, 1.62, 1.55, 0.83, "markets", "match · status · prices");
  box(s, "impl", 8.8, 1.62, 1.75, 0.83, "settlements", "winner · score");
  box(s, "impl", 11.0, 1.62, 1.65, 0.83, "settlement_payouts", "$1 / $0 per holder", { ts: 10 });
  arrow(s, 6.8, 2.03, 6.35, 2.03, "db", { name: "markets to match_states" });
  label(s, "1 : 1", 6.35, 1.62, 0.45, 0.25, { align: "center" });
  arrow(s, 8.35, 2.03, 8.8, 2.03, "db", { name: "markets to settlements" });
  label(s, "1 : 1", 8.35, 1.62, 0.45, 0.25, { align: "center" });
  arrow(s, 10.55, 2.03, 11.0, 2.03, "db", { name: "settlements to payouts" });
  label(s, "1 : n", 10.55, 1.62, 0.45, 0.25, { align: "center" });

  // USERS & BALANCES
  container(s, "USERS & BALANCES", 0.5, 3.25, 3.6, 2.85);
  box(s, "impl", 0.7, 3.6, 3.2, 0.55, "auth.users", "Supabase Auth identities");
  box(s, "impl", 0.7, 4.52, 3.2, 0.6, "traders", "humans + bots · created at sign-up");
  box(s, "impl", 0.7, 5.45, 3.2, 0.55, "accounts", "available / reserved cash");
  arrow(s, 1.3, 4.15, 1.3, 4.52, "db", { name: "auth.users to traders" });
  label(s, "0..1 : 1 (bots have no login)", 1.4, 4.2, 2.4, 0.26);
  arrow(s, 1.3, 5.12, 1.3, 5.45, "db", { name: "traders to accounts" });
  label(s, "1 : 1", 1.4, 5.16, 1.0, 0.26);

  // TRADING
  container(s, "TRADING", 4.4, 3.25, 4.4, 2.85);
  box(s, "impl", 4.6, 3.6, 1.7, 0.75, "commands", "queue of every action");
  box(s, "impl", 6.9, 3.6, 1.7, 0.75, "orders", "open + history");
  box(s, "impl", 4.6, 4.75, 1.7, 0.75, "positions", "per outcome · avg cost");
  box(s, "impl", 6.9, 4.75, 1.7, 0.75, "trades", "fills · append-only");
  arrow(s, 6.3, 3.98, 6.9, 3.98, "async", { name: "commands to orders (logical)" });
  label(s, "engine\napplies", 6.32, 3.55, 0.56, 0.4, { fs: 8.5, align: "center" });
  arrow(s, 7.75, 4.35, 7.75, 4.75, "db", { name: "orders to trades" });
  label(s, "1 : n", 7.25, 4.42, 0.45, 0.26, { fs: 8.5, align: "right" });
  label(s, "Browsers only call RPCs; they cannot insert into these tables.", 4.6, 5.62, 4.0, 0.36, { fs: 9.5, italic: true, color: FOREST });

  // LEDGER & AUDIT
  container(s, "LEDGER & AUDIT", 9.1, 3.25, 3.73, 2.85);
  box(s, "impl", 9.3, 3.6, 3.33, 0.6, "ledger_journals", "one per cash event · must balance");
  box(s, "impl", 9.3, 4.55, 3.33, 0.6, "ledger_lines", "signed amounts per account");
  box(s, "impl", 9.3, 5.4, 1.58, 0.6, "activity", "user history");
  box(s, "impl", 11.05, 5.4, 1.58, 0.6, "engine_state", "seq · heartbeat");
  arrow(s, 10.2, 4.2, 10.2, 4.55, "db", { name: "journals to lines" });
  label(s, "1 : n", 10.3, 4.25, 0.6, 0.26);

  // Cross arrows
  arrow(s, 7.575, 2.45, 7.575, 3.6, "db", { name: "markets to orders" });
  label(s, "market", 7.66, 2.88, 0.7, 0.26);
  arrow(s, 3.9, 4.82, 4.6, 4.82, "db", { name: "traders to trading" });
  label(s, "trader", 3.95, 4.5, 0.6, 0.26);
  arrow(s, 8.6, 5.12, 9.3, 3.95, "async", { name: "trades to journals (logical)" });
  label(s, "1 : 1, audited", 7.85, 4.42, 0.9, 0.26, { fs: 8.5, align: "right" });

  // Guarantee chips
  const guarantees = ["RLS: market data public, private rows owner-only", "Public book + trade tape: anonymous", "Append-only ledger + trades", "Deferred trigger: journals balance", "Idempotency: (trader, client_order_id)", "Collateral = $1 × pairs"];
  const GW = (12.33 - 5 * 0.12) / 6;
  guarantees.forEach((t, i) => box(s, "core", 0.5 + i * (GW + 0.12), 6.35, GW, 0.55, t, null, { ts: 9.5, name: `guarantee ${t}` }));
  s.addNotes(
    "Postgres is the system of record. There are 14 tables in four groups. Users and balances: Supabase Auth identities, traders (people and simulated bots) and their cash accounts. Markets: each match, its live feed and its settlement. Trading: the command queue, orders, trades and positions. Ledger and audit: double-entry journals and lines, user activity and the engine's own state. " +
      "Solid arrows are real foreign keys. The two dashed ones, commands to orders and trades to journals, are kept by the engine and checked by the audit rather than by the schema. " +
      "Browsers can't write to any table; they can only call RPCs that queue commands. Market data is public, and everything private, including trader profiles, is owner-only under row-level security. The public order book shows price levels only, and the trade tape is anonymous except for your own side, so no one can see who placed an order or who traded.",
  );

  // ============================== SLIDE 5: Infrastructure
  s = pres.addSlide({ masterName: "CONTENT", sectionTitle: "Data and infrastructure" });
  s.addText("Infrastructure: what runs where, and which secrets it holds", { placeholder: "title" });
  const hosts = [
    {
      name: "Vercel", role: "Frontend hosting", icon: ICON.cloudW,
      runs: ["Next.js 16 production build", "Client pages; page shells prerendered", "No API routes, server actions or matching"],
      chips: [["CONFIG · public", "NEXT_PUBLIC_SUPABASE_URL"], ["CONFIG · public", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]],
      note: "Without these two variables, the deploy runs the in-browser demo.",
    },
    {
      name: "Railway", role: "Persistent services", icon: ICON.serverW,
      runs: ["Matching engine: Node 22, Docker (services/Dockerfile), one instance", "Extra replicas wait on the advisory lock", "Optional market simulator (same image)"],
      chips: [["SECRET", "DATABASE_URL"], ["CONFIG · required", "DATABASE_SSL_CA"], ["CONFIG · optional", "ENGINE_INSTANCE · SIM_SPEED"]],
      note: "postgres role (bypasses RLS) over a session connection on port 5432. No Railway config in the repo yet.",
    },
    {
      name: "Supabase", role: "Managed database and API", icon: ICON.dbW,
      runs: ["PostgreSQL: 14 tables, RLS, RPC functions", "Auth: email password and magic link", "Realtime on 8 tables"],
      chips: [["CONFIG", "Site URL = Vercel domain"], ["CONFIG", "supabase init · link · db push"]],
      note: "Never run supabase/tests/local-supabase-shim.sql on Supabase.",
    },
  ];
  hosts.forEach((h, i) => {
    const x = 0.5 + i * (3.95 + 0.24), y = 1.2;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 3.95, h: 4.55, rectRadius: 0.08, fill: { color: WHITE }, line: { color: FOREST, width: 1 }, objectName: `${h.name} card` });
    iconCircle(s, h.icon, x + 0.2, y + 0.2, 0.62, FOREST, h.name);
    label(s, h.name, x + 0.98, y + 0.18, 2.8, 0.38, { fs: 18, bold: true, color: FOREST, font: THEME.headFontFace });
    label(s, h.role, x + 0.98, y + 0.55, 2.8, 0.28, { fs: 11, italic: true, color: GREY });
    label(s, "RUNS", x + 0.2, y + 1.0, 1.0, 0.22, { fs: 9, bold: true, color: FOREST });
    s.addText(bullets(h.runs, { fs: 11 }), { x: x + 0.2, y: y + 1.24, w: 3.55, h: 1.15, valign: "top", paraSpaceAfter: 3, margin: 0, isTextBox: true, objectName: `${h.name} runs` });
    label(s, "CONFIG / SECRETS", x + 0.2, y + 2.45, 2.0, 0.22, { fs: 9, bold: true, color: FOREST });
    h.chips.forEach(([kind, val], j) => {
      const cy = y + 2.72 + j * 0.42;
      const secret = kind === "SECRET";
      s.addText([
        { text: `${kind}  `, options: { fontSize: 7.5, bold: true, color: secret ? GOLD : GREY } },
        { text: val, options: { fontSize: 9, fontFace: "Courier New", color: INK } },
      ], { shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.05, x: x + 0.2, y: cy, w: 3.55, h: 0.34, fill: { color: MINT }, line: { color: secret ? GOLD : MINT, width: 1 }, margin: [0, 5, 0, 5], valign: "middle", isTextBox: true, objectName: `${h.name} chip ${val}` });
    });
    label(s, h.note, x + 0.2, y + 4.0, 3.55, 0.48, { fs: 9.5, italic: true, color: FOREST, valign: "top" });
  });
  label(s, "Browser → Supabase over HTTPS (PostgREST, Auth, Realtime) · Railway → Supabase over a verified-TLS Postgres session connection · Browser → Vercel for the app bundle", 0.5, 5.9, 12.33, 0.3, { fs: 10.5, color: INK, name: "connections line" });
  label(s, "Not built yet:", 0.5, 6.42, 1.2, 0.4, { fs: 10.5, bold: true, color: PURPLE });
  ["Heartbeat alerting", "Scheduled exchange audit", "RPC rate limits", "Engine snapshots", "WebSocket order gateway"].forEach((t, i) => box(s, "plan", 1.75 + i * 2.2, 6.42, 2.05, 0.4, t, null, { ts: 10, name: `not built ${t}` }));
  s.addNotes(
    "Three hosts, each with a narrow job. Vercel serves the Next.js app and holds only public configuration: the Supabase URL and publishable key. Without them it runs the self-contained demo. " +
      "Railway runs the matching engine as a long-lived Docker container. It is the only place a real secret lives: DATABASE_URL, a privileged Postgres connection that bypasses row-level security. It also needs Supabase's CA certificate, which is public, because the services always verify the database's TLS certificate. The simulator is optional and runs from the same image. The repo has no Railway config file yet, so Railway would build from services/Dockerfile. " +
      "Supabase runs Postgres, Auth, the RPC API and Realtime. " +
      "The purple items are operational work that isn't built yet. Today the only rate limit is on test funds, at most once an hour.",
  );

  // ============================== SLIDE 6: Future blockchain layer
  pres.addSection({ title: "Roadmap" });
  s = pres.addSlide({ masterName: "CONTENT", sectionTitle: "Roadmap" });
  s.addText("Future blockchain layer: match off-chain, settle on-chain", { placeholder: "title" });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.5, y: 1.2, w: 4.3, h: 5.0, rectRadius: 0.08, fill: { color: FOREST }, line: { color: FOREST }, objectName: "today card" });
  iconCircle(s, ICON.checkW, 0.7, 1.4, 0.5, GOLD, "Built today");
  label(s, "TODAY · BUILT", 1.35, 1.38, 3.2, 0.26, { fs: 10, bold: true, color: GOLD });
  label(s, "Off-chain exchange with simulated USDC", 1.35, 1.62, 3.3, 0.6, { fs: 15, bold: true, color: WHITE, font: THEME.headFontFace, valign: "top" });
  s.addText(bullets([
    "Test funds via request_test_funds (external:faucet)",
    "Collateral in Postgres market collateral accounts",
    "Settlement by admin RPC",
    "No wallets, deposits, smart contracts or token",
  ], { fs: 13, color: WHITE }), { x: 0.7, y: 2.45, w: 3.9, h: 2.3, valign: "top", paraSpaceAfter: 6, margin: 0, isTextBox: true, objectName: "today bullets" });
  label(s, "Carries over: matching engine, order book rules, $1-per-pair collateral model, double-entry ledger.", 0.7, 4.45, 3.9, 0.9, { fs: 12, italic: true, color: MINT, valign: "top" });

  iconCircle(s, ICON.compassW, 5.2, 1.18, 0.42, PURPLE, "Planned");
  label(s, "PLANNED · NOT BUILT", 5.72, 1.2, 4.0, 0.38, { fs: 11, bold: true, color: PURPLE });
  box(s, "plan", 5.2, 1.8, 2.0, 1.0, "Trader wallet", "wagmi/viem or embedded");
  box(s, "core", 8.0, 1.8, 2.0, 1.0, "Matching engine", "existing · off-chain");
  box(s, "plan", 10.8, 1.8, 2.03, 2.9, "L2 exchange contract", "CTF-style\n\nHolds USDC collateral\nMints / burns YES-NO pairs\nPays $1 / $0", { valign: "top", margin: [8, 6, 4, 6] });
  arrow(s, 7.2, 2.3, 8.0, 2.3, "plan", { name: "wallet to engine" });
  label(s, "EIP-712\nsigned order", 7.22, 1.78, 0.76, 0.42, { fs: 8.5, align: "center", color: PURPLE });
  arrow(s, 10.0, 2.3, 10.8, 2.3, "plan", { name: "engine to contract" });
  label(s, "matched\ntrades", 10.02, 1.78, 0.76, 0.42, { fs: 8.5, align: "center", color: PURPLE });
  box(s, "plan", 8.0, 3.05, 2.0, 1.15, "Resolution oracle", "optimistic oracle or signed results feed · dispute window", { bs: 9.5 });
  arrow(s, 10.0, 3.62, 10.8, 3.62, "plan", { name: "oracle to contract" });
  label(s, "resolves", 10.02, 3.35, 0.76, 0.24, { fs: 8.5, align: "center", color: PURPLE });
  // Elbow: wallet down, then right to the contract (two-headed overall)
  arrow(s, 6.2, 4.45, 6.2, 2.8, "plan", { name: "deposits elbow up" });
  arrow(s, 6.2, 4.45, 10.8, 4.45, "plan", { name: "deposits elbow right" });
  label(s, "USDC deposits and withdrawals", 6.35, 4.5, 3.0, 0.28, { fs: 9.5, color: PURPLE });
  box(s, "opt", 5.2, 5.1, 3.7, 1.1, "Native token: open question", "Mentioned as a possibility, but the current plan is USDC-only collateral with no native token.", { valign: "top", margin: [6, 8, 4, 8], align: "left", bs: 10.5 });
  box(s, "white", 9.13, 5.1, 3.7, 1.1, "Before real money", "Legal review per jurisdiction · licensed live-data provider · production monitoring and audits", { valign: "top", margin: [6, 8, 4, 8], align: "left", bs: 10.5 });
  s.addNotes(
    "Today the whole exchange is off-chain: test funds come from a faucet account in the ledger, collateral sits in Postgres, and an admin settles each market. " +
      "The plan keeps matching off-chain. Traders would sign orders with EIP-712 from a wallet; the existing engine matches them; and a CTF-style contract on an L2 would hold the USDC collateral, mint and burn YES/NO pairs and pay out one dollar or zero. An oracle with a dispute window would resolve results. " +
      "None of this is built. A native token is only an open question; the current plan is USDC only. Before any real money there needs to be legal review per jurisdiction, a licensed live-data provider, and production monitoring and audits.",
  );

  await pres.writeFile({ fileName: OUT });
  if (APPLY_THEME) {
    const { applyTheme } = require(APPLY_THEME);
    await applyTheme(OUT, THEME);
  }
  console.log("wrote", OUT);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
