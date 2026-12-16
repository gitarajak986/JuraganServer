const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || "";
const DB_FILE = path.join(__dirname, "orders.json");

if (!ADMIN_PASSWORD) {
  console.error("ADMIN_PASSWORD belum diisi. Server dihentikan.");
  process.exit(1);
}

function loadOrders() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch { return []; }
}
function saveOrders(list) {
  fs.writeFileSync(DB_FILE, JSON.stringify(list, null, 2));
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const rp = n => "Rp" + Number(n).toLocaleString("id-ID");

function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "Content-Type": type + "; charset=utf-8" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
function readBody(req, limit = 10_000) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", c => { data += c; if (data.length > limit) { reject(new Error("Body terlalu besar")); req.destroy(); } });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error("JSON tidak valid")); } });
  });
}
function checkAuth(req) {
  const h = req.headers.authorization || "";
  if (!h.startsWith("Basic ")) return false;
  const [user, pass] = Buffer.from(h.slice(6), "base64").toString().split(":");
  const okUser = user === "admin";
  const a = Buffer.from(pass || ""), b = Buffer.from(ADMIN_PASSWORD);
  const okPass = a.length === b.length && crypto.timingSafeEqual(a, b);
  return okUser && okPass;
}

async function notifyTelegram(text) {
  if (!TG_TOKEN || !TG_CHAT) { console.log("[telegram dilewati, token/chat belum diisi]\n" + text); return; }
  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: "HTML" })
    });
    if (!r.ok) console.error("Telegram gagal:", r.status, await r.text());
  } catch (e) { console.error("Telegram error:", e.message); }
}

const CATALOG = {
  "Mobile Legends": { zone: true, items: { "86 Diamond": 20000, "172 Diamond": 39000, "257 Diamond": 58000, "344 Diamond": 77000, "514 Diamond": 115000 } },
  "Free Fire":      { zone: false, items: { "100 Diamond": 15000, "310 Diamond": 45000, "520 Diamond": 72000, "1060 Diamond": 145000 } },
  "PUBG Mobile":    { zone: false, items: { "60 UC": 15000, "325 UC": 75000, "660 UC": 145000 } }
};
const PAYMENTS = { "QRIS": 0, "Transfer VA": 2500, "E-Wallet": 1000 };

function validateOrder(b) {
  const uid = String(b.uid || "").trim();
  const zone = String(b.zone || "").trim();
  const game = String(b.game || "").trim();
  const item = String(b.item || "").trim();
  const pay = String(b.pay || "").trim();

  if (!Object.hasOwn(CATALOG, game)) return "Game tidak dikenal.";
  const g = CATALOG[game];
  if (!Object.hasOwn(g.items, item)) return "Nominal tidak tersedia untuk game ini.";
  if (!Object.hasOwn(PAYMENTS, pay)) return "Metode pembayaran tidak tersedia.";
  if (!/^\d{6,12}$/.test(uid)) return "ID pemain harus 6–12 angka.";
  if (g.zone && !/^\d{3,6}$/.test(zone)) return "Zona harus 3–6 angka.";

  const price = g.items[item] + PAYMENTS[pay];
  return { game, item, price, uid, zone: g.zone ? zone : "", pay };
}

const ADMIN_HTML = `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin pesanan</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;padding:16px;background:#f7f3e8;color:#11263a}
h1{font-size:1.3rem}
table{width:100%;border-collapse:collapse;font-size:.9rem;background:#fffdf6}
th,td{border:1px solid #d9d0b8;padding:6px 8px;text-align:left;vertical-align:top}
button{margin:2px;padding:5px 8px;border:1px solid #11263a;background:#fff;border-radius:6px;cursor:pointer}
.st{font-weight:600}
</style></head><body>
<h1>Pesanan masuk</h1>
<div style="margin-bottom:10px"><button onclick="load()">Muat ulang</button></div>
<div style="overflow-x:auto"><table><thead><tr><th>Waktu</th><th>ID</th><th>Game</th><th>Nominal</th><th>ID pemain</th><th>Total</th><th>Status</th><th>Ubah</th></tr></thead>
<tbody id="rows"></tbody></table></div>
<script>
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const rp=n=>"Rp"+Number(n).toLocaleString("id-ID");
async function load(){
  const r=await fetch("/api/admin/orders");
  if(!r.ok){document.getElementById("rows").innerHTML="<tr><td colspan=8>Gagal memuat. Cek login.</td></tr>";return;}
  const list=await r.json();
  document.getElementById("rows").innerHTML=list.slice().reverse().map(o=>
    "<tr><td>"+esc(new Date(o.createdAt).toLocaleString("id-ID"))+"</td>"+
    "<td>"+esc(o.id)+"</td><td>"+esc(o.game)+"</td><td>"+esc(o.item)+"</td>"+
    "<td>"+esc(o.uid)+(o.zone?" ("+esc(o.zone)+")":"")+"</td>"+
    "<td>"+rp(o.price)+"</td><td class=st>"+esc(o.status)+"</td><td>"+
    ["dibayar","sukses","gagal"].map(s=>"<button onclick=\\"setStatus('"+o.id+"','"+s+"')\\">"+s+"</button>").join("")+
    "</td></tr>"
  ).join("") || "<tr><td colspan=8>Belum ada pesanan.</td></tr>";
}
async function setStatus(id,status){
  await fetch("/api/admin/orders/"+encodeURIComponent(id),{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status})});
  load();
}
load();
</script></body></html>`;

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }

  if (req.method === "POST" && url.pathname === "/api/orders") {
    try {
      const body = await readBody(req);
      const v = validateOrder(body);
      if (typeof v === "string") return send(res, 400, { error: v });

      const order = {
        id: "JD" + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString("hex").toUpperCase(),
        ...v,
        status: "pending",
        createdAt: new Date().toISOString()
      };
      const list = loadOrders();
      list.push(order);
      saveOrders(list);

      await notifyTelegram(
        `<b>PESANAN BARU</b>\n` +
        `ID: <code>${esc(order.id)}</code>\n` +
        `Game: ${esc(order.game)}\n` +
        `Nominal: ${esc(order.item)}\n` +
        `ID pemain: <code>${esc(order.uid)}</code>${order.zone ? ` (Zona <code>${esc(order.zone)}</code>)` : ""}\n` +
        `Bayar via: ${esc(order.pay)}\n` +
        `Total: ${rp(order.price)}\n` +
        `Status: PENDING\n\n` +
        `Setelah uang masuk, ubah status di halaman admin.`
      );
      return send(res, 201, { id: order.id, status: order.status });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }

  if (req.method === "GET" && url.pathname === "/admin") {
    if (!checkAuth(req)) {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="admin"' });
      return res.end("Login diperlukan");
    }
    return send(res, 200, ADMIN_HTML, "text/html");
  }

  if (req.method === "GET" && url.pathname === "/api/admin/orders") {
    if (!checkAuth(req)) return send(res, 401, { error: "unauthorized" });
    return send(res, 200, loadOrders());
  }

  if (req.method === "PATCH" && url.pathname.startsWith("/api/admin/orders/")) {
    if (!checkAuth(req)) return send(res, 401, { error: "unauthorized" });
    const id = decodeURIComponent(url.pathname.split("/").pop());
    const { status } = await readBody(req).catch(() => ({}));
    if (!["pending", "dibayar", "sukses", "gagal"].includes(status)) return send(res, 400, { error: "status tidak valid" });

    const list = loadOrders();
    const order = list.find(o => o.id === id);
    if (!order) return send(res, 404, { error: "pesanan tidak ditemukan" });

    order.status = status;
    order.updatedAt = new Date().toISOString();
    saveOrders(list);

    if (status === "sukses" || status === "gagal") {
      await notifyTelegram(`Pesanan <code>${esc(id)}</code> ditandai <b>${status.toUpperCase()}</b>.`);
    }
    return send(res, 200, order);
  }

  if (req.method === "GET" && url.pathname === "/api/products") {
    return send(res, 200, {
      games: Object.entries(CATALOG).map(([name, g]) => ({
        name,
        zone: g.zone,
        items: Object.entries(g.items).map(([n, p]) => ({ n, p }))
      })),
      pays: Object.entries(PAYMENTS).map(([name, fee]) => ({ name, fee }))
    });
  }

  send(res, 404, { error: "tidak ditemukan" });
});

server.listen(PORT, () => console.log(`Server jalan di http://localhost:${PORT}  (admin: /admin)`));
