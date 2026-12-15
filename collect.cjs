// Bộ thu thập: đọc bảng tính, TikTok, Facebook bằng curl và cập nhật các tệp trong thư mục data/.
// GitHub chạy tệp này mỗi 30 phút (xem .github/workflows/collect.yml). Chạy tay: node collect.cjs
// Mã Facebook (tuỳ chọn, không bao giờ ghi ra data/):
//   FB_PAGE_TOKENS = JSON [{id,name,username,link,access_token}] mã riêng từng trang (không hết hạn)
//   FB_TOKEN       = mã người dùng hoặc mã người dùng hệ thống
process.env.TZ = process.env.TZ || 'Asia/Ho_Chi_Minh';
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const Core = require(path.join(__dirname, 'core.js'));
const DATA = path.join(__dirname, 'data'), DAYS = path.join(DATA, 'days');
fs.mkdirSync(DAYS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdk-'));
const CURL = process.platform === 'win32' ? 'C:\\Windows\\System32\\curl.exe' : 'curl';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const readJson = f => { try { return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; } catch (e) { return null; } };
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v));
let seq = 0;
function curl(url, extra = []) {
  const f = path.join(tmp, 'r' + (seq++) + '.html');
  execFileSync(CURL, ['-sL', '--compressed', '--max-time', '25', '-A', UA, '-H', 'Accept-Language: vi-VN,vi;q=0.9,en;q=0.8', ...extra, '-o', f, url], { stdio: ['ignore', 'ignore', 'pipe'] });
  try { return fs.readFileSync(f, 'utf8'); } finally { fs.rmSync(f, { force: true }); }
}
function withTemp(content, fn) {
  const f = path.join(tmp, 'h' + (seq++) + '.txt');
  fs.writeFileSync(f, content, { mode: 0o600 });
  try { return fn(f); } finally { fs.rmSync(f, { force: true }); }
}
function graphGet(p, hdrFile, extra = []) {
  const txt = curl('https://graph.facebook.com/' + p, ['-H', '@' + hdrFile, ...extra]);
  let j; try { j = JSON.parse(txt); } catch (e) { throw new Error('Facebook trả về dữ liệu lạ'); }
  if (j.error) throw new Error(j.error.message || 'Facebook từ chối');
  return j;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const prev = readJson(path.join(DATA, 'latest.json'));
  const prevBy = Object.fromEntries(((prev && prev.ch) || []).map(c => [c.k, c]));
  let sheet;
  try { sheet = Core.readSheet(curl(Core.SHEET_CSV)); if (!sheet.channels.length) throw new Error('Bảng tính trống'); }
  catch (x) {
    if (!prev) throw x;
    sheet = { channels: prev.ch.map(c => ({ k: c.k, p: c.p, n: c.n, u: c.u, url: c.url, b: c.b, m: c.m, o: c.o, s: c.s, note: c.note, bad: c.bad, dup: c.dup })), issues: prev.issues || [], sheetErr: x.message };
  }
  const chs = sheet.channels;

  // Facebook chính thức (nếu có mã)
  let fb = null;
  const tok = (process.env.FB_TOKEN || '').trim();
  let saved = []; try { saved = JSON.parse(process.env.FB_PAGE_TOKENS || '[]'); } catch (e) { saved = []; }
  if (tok || saved.length) {
    try {
      fb = await Core.fbSync(chs.filter(c => c.p === 'fb' && !c.bad && c.url), {
        saved,
        user: tok ? async p => withTemp('Authorization: Bearer ' + tok, h => graphGet(p, h)) : null,
        page: async (pt, p) => withTemp('Authorization: Bearer ' + pt, h => graphGet(p, h)),
        expiry: tok ? async pt => withTemp('Authorization: Bearer ' + tok, h => withTemp(pt, tf => graphGet('debug_token', h, ['-G', '--data-urlencode', 'input_token@' + tf]))).data.expires_at : null,
        save: null,
      });
    } catch (x) { fb = { n: 0, of: 0, err: x.message }; }
  }

  for (const c of chs) {
    if (c.ok) continue;
    let r;
    try {
      if (c.bad || !c.url) r = { ok: false, err: c.bad || 'Chưa có link' };
      else if (c.p === 'tt') r = Core.parseTikTok(curl(Core.ttEmbedUrl(c)));
      else {
        const jar = path.join(tmp, 'fb-cookie.txt'); fs.rmSync(jar, { force: true });
        let url = Core.fbPluginUrl(c), html = '';
        for (let i = 0; i < 3 && url; i++) { html = curl(url, ['-b', jar, '-c', jar]); url = Core.fbRefresh(html); }
        r = Core.parseFbPlugin(html);
        if (!r.ok && c.graphMiss) r.err = c.graphMiss;
      }
    } catch (x) { r = { ok: false, err: 'Lỗi mạng', tmp: true }; }
    const p = prevBy[c.k];
    if (!r.ok && p && p.ok && (r.tmp || /tạm chặn/.test(r.err || ''))) Object.assign(c, { ok: true, f: p.f, h: p.h, fg: p.fg, vids: p.vids, graph: p.graph, stale: true, err: r.err });
    else { delete r.tmp; Object.assign(c, r); }
    await sleep(700);
  }
  for (const c of chs) { delete c.graphMiss; delete c.nick; delete c.priv; for (const k in c) if (c[k] === undefined) delete c[k]; }

  const okN = chs.filter(c => c.ok && !c.stale).length;
  // Không đọc được kênh nào (mạng hỏng hoặc bị chặn): giữ nguyên số cũ, báo lỗi để lần sau thử lại
  if (!okN && prev) { console.log(JSON.stringify({ ok: 0, of: chs.length, skipped: true })); fs.rmSync(tmp, { recursive: true, force: true }); return; }

  const t = Date.now();
  const latest = { t, ch: chs, issues: sheet.issues, sheetErr: sheet.sheetErr || null, fb: fb ? { n: fb.n || 0, of: fb.of || 0, kept: fb.kept || 0, err: fb.err || null, exp: fb.expiresAt || 0 } : null, src: 'github' };
  writeJson(path.join(DATA, 'latest.json'), latest);

  // Tài liệu ngày: số đầu ngày, số mới nhất, các mốc trong ngày
  const date = Core.dayKey(t), part = Core.snapParts(chs, t);
  const dayF = path.join(DAYS, date + '.json');
  const day = readJson(dayF) || { date, first: {}, last: {}, pts: [] };
  for (const k in part.last) if (!day.first[k]) day.first[k] = part.last[k];
  Object.assign(day.last, part.last);
  day.pts = (day.pts || []).concat([part.pt]).slice(-120);
  writeJson(dayF, day);

  // Lịch sử gọn 400 ngày: follower cuối mỗi ngày (cho biểu đồ và so sánh 7 ngày)
  const hf = path.join(DATA, 'history.json');
  const hist = (readJson(hf) || []).filter(h => h.date !== date);
  const lastF = {}; for (const k in day.last) lastF[k] = { f: day.last[k].f, t: day.last[k].t };
  hist.push({ date, last: lastF });
  hist.sort((a, b) => a.date < b.date ? -1 : 1);
  writeJson(hf, hist.slice(-400));

  // Chỉ giữ 3 tệp ngày đầy đủ gần nhất (hôm nay, hôm qua, dự phòng)
  const keep = new Set(fs.readdirSync(DAYS).filter(f => f.endsWith('.json')).sort().slice(-3));
  for (const f of fs.readdirSync(DAYS)) if (f.endsWith('.json') && !keep.has(f)) fs.rmSync(path.join(DAYS, f));

  console.log(JSON.stringify({ date, ok: okN, of: chs.length, fb: latest.fb }));
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch(e => { console.error('Lỗi:', e.message); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
