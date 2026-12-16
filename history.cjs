// Dữ liệu dài hạn từ 1/11/2026:
//  - Kho video data/vids.json: mọi video TikTok (qua yt-dlp) và bài, reel Facebook (qua Graph) từ 1/11, kèm số liệu mới nhất.
//  - Lịch sử Facebook theo ngày trong data/history.json: follower (page_follows), lượt xem video (page_video_views), tương tác.
// TikTok không cung cấp follower theo ngày trong quá khứ, nên follower TikTok chỉ có từ ngày app bắt đầu chạy.
// Chạy 6 giờ một lần trong workflow:  node history.cjs --due  (thoát 0 nếu đến hạn)  rồi  node history.cjs
process.env.TZ = process.env.TZ || 'Asia/Ho_Chi_Minh';
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const Core = require(path.join(__dirname, 'core.js'));
const SINCE = '2026-11-01', SINCE_T = new Date(SINCE + 'T00:00:00').getTime(), EVERY = 6 * 3600e3;
const DATA = path.join(__dirname, 'data'), VF = path.join(DATA, 'vids.json'), HF = path.join(DATA, 'history.json');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const vidsDoc = readJson(VF, { t: 0, ch: {} });

if (process.argv.includes('--due')) process.exit(Date.now() - (vidsDoc.t || 0) >= EVERY ? 0 : 1);

const CURL = process.platform === 'win32' ? 'C:\\Windows\\System32\\curl.exe' : 'curl';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdkh-'));
const cut = (s, n) => Array.from(String(s || '').replace(/\s+/g, ' ').trim()).slice(0, n).join('');
function graph(p, tok) {
  const h = path.join(tmp, 'h'), o = path.join(tmp, 'o');
  fs.writeFileSync(h, 'Authorization: Bearer ' + tok, { mode: 0o600 });
  try {
    execFileSync(CURL, ['-s', '--max-time', '40', '-H', '@' + h, '-o', o, 'https://graph.facebook.com/v21.0/' + p.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '')]);
    const j = JSON.parse(fs.readFileSync(o, 'utf8'));
    if (j.error) throw new Error(j.error.message);
    return j;
  } finally { fs.rmSync(h, { force: true }); fs.rmSync(o, { force: true }); }
}
function allPages(first, tok, stop) {
  let out = [], url = first;
  for (let i = 0; i < 20 && url; i++) {
    const j = graph(url, tok);
    out = out.concat(j.data || []);
    if (stop && (j.data || []).some(stop)) break;
    url = j.paging && j.paging.next ? j.paging.next : '';
  }
  return out;
}

const latest = readJson(path.join(DATA, 'latest.json'), null);
if (!latest) { console.log('Chưa có latest.json'); process.exit(0); }
const chs = latest.ch.filter(c => !c.bad && c.url);
const report = { tt: 0, fb: 0, err: [] };

// TikTok: danh sách video đầy đủ bằng yt-dlp (chỉ chạy được trên máy chủ, không bị phần mềm diệt virus chặn)
for (const c of chs.filter(c => c.p === 'tt' && c.ok)) {
  const r = spawnSync('yt-dlp', ['--flat-playlist', '-J', '--playlist-end', '300', '--extractor-args', 'tiktok:api_hostname=api22-normal-c-useast2a.tiktokv.com',
    'https://www.tiktok.com/@' + Core.ttUser(c)], { encoding: 'utf8', timeout: 180000, maxBuffer: 64 << 20 });
  let e = [];
  try { e = (JSON.parse(r.stdout || 'null') || {}).entries || []; } catch (x) { e = []; }
  const list = e.filter(x => x && x.id && x.timestamp && x.timestamp * 1000 >= SINCE_T).map(x => ({
    id: String(x.id), t: x.timestamp * 1000, d: cut(x.title || x.description, 100), v: +x.view_count || 0,
    l: +x.like_count || 0, cm: +x.comment_count || 0, sh: +x.repost_count || 0,
  }));
  if (e.length) { vidsDoc.ch[c.k] = list; report.tt++; }
  else report.err.push(c.n + ': không đọc được danh sách video TikTok');
}

// Facebook: bài, reel từ 1/11 và lịch sử theo ngày từ Page Insights
let pages = [];
try { pages = JSON.parse(process.env.FB_PAGE_TOKENS || 'null') || readJson(path.join(os.homedir(), '.theo-doi-kenh', 'facebook-pages.json'), []); } catch (e) { pages = []; }
const hist = readJson(HF, []);
const byDate = Object.fromEntries(hist.map(h => [h.date, h]));
const today = Core.dayKey(Date.now());
const since = Math.floor(SINCE_T / 1000), until = Math.floor(Date.now() / 1000);
for (const c of chs.filter(c => c.p === 'fb')) {
  const p = Core.fbMatch(c, pages);
  if (!p || !p.access_token) continue;
  try {
    const old = it => Date.parse(it.created_time) < SINCE_T;
    const reels = allPages(p.id + '/video_reels?fields=id,created_time,description,views&limit=50', p.access_token, old).filter(x => !old(x));
    const posts = allPages(p.id + Core.POSTS_Q.replace('&limit=12', '&limit=50') + '&since=' + since, p.access_token);
    vidsDoc.ch[c.k] = Core.fbItems({ data: posts }, { data: reels }).filter(x => x.t >= SINCE_T);
    const ins = graph(p.id + '/insights?metric=page_follows,page_video_views,page_post_engagements&period=day&since=' + since + '&until=' + until, p.access_token);
    const series = {};
    for (const m of ins.data || []) for (const v of m.values || []) {
      const date = new Date(Date.parse(v.end_time) - Core.DAY).toISOString().slice(0, 10);
      (series[date] = series[date] || {})[m.name] = v.value;
    }
    for (const date in series) {
      if (date < SINCE || date >= today) continue;
      const s = series[date], h = byDate[date] || (byDate[date] = { date, last: {} });
      const prev = h.last[c.k] || {};
      h.last[c.k] = Object.assign({}, prev, {
        f: prev.f != null ? prev.f : s.page_follows,
        t: prev.t || new Date(date + 'T23:59:00').getTime(),
        g: typeof s.page_video_views === 'number' ? s.page_video_views : prev.g,
        e: typeof s.page_post_engagements === 'number' ? s.page_post_engagements : prev.e,
      });
      if (h.last[c.k].f == null) delete h.last[c.k].f;
    }
    report.fb++;
  } catch (x) { report.err.push(c.n + ': ' + x.message); }
}

vidsDoc.t = Date.now();
fs.writeFileSync(VF, JSON.stringify(vidsDoc));
const outHist = Object.values(byDate).sort((a, b) => a.date < b.date ? -1 : 1).slice(-400);
fs.writeFileSync(HF, JSON.stringify(outHist));
fs.rmSync(tmp, { recursive: true, force: true });
const nv = Object.values(vidsDoc.ch).reduce((s, l) => s + l.length, 0);
console.log(JSON.stringify({ tiktok: report.tt, facebook: report.fb, video: nv, ngay: outHist.length, tu: outHist[0] && outHist[0].date, loi: report.err }));
