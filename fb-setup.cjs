// Kết nối Facebook: dán mã người dùng (đã gia hạn). Công cụ lấy mã riêng của từng trang có trong bảng tính,
// gộp với các trang đã kết nối trước đó (có thể từ tài khoản khác) và cất vào phần bí mật của kho GitHub (FB_PAGE_TOKENS).
// Mã không hiện ra màn hình, không ghi vào kho. Bản sao các mã trang nằm ở ~/.theo-doi-kenh/facebook-pages.json (chỉ máy này đọc được).
// Chạy: node fb-setup.cjs   (cần GitHub CLI đã đăng nhập)
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const Core = require(path.join(__dirname, 'core.js'));
const REPO = process.env.REPO || 'trungthucland6688-rgb/theo-doi-kenh';
const CURL = process.platform === 'win32' ? 'C:\\Windows\\System32\\curl.exe' : 'curl';
const GH = process.platform === 'win32' && fs.existsSync('C:\\Program Files\\GitHub CLI\\gh.exe') ? 'C:\\Program Files\\GitHub CLI\\gh.exe' : 'gh';
const HOME = path.join(os.homedir(), '.theo-doi-kenh'), SAVED = path.join(HOME, 'facebook-pages.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fbsetup-'));
const clean = () => fs.rmSync(tmp, { recursive: true, force: true });

function askHidden(q) {
  return new Promise(res => {
    process.stdout.write(q);
    const stdin = process.stdin; let s = '';
    stdin.setRawMode && stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    const on = ch => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { stdin.setRawMode && stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', on); process.stdout.write('\n'); return res(s.trim()); }
        if (c === '\u0003') { clean(); process.exit(1); }
        if (c === '\u007f' || c === '\b') { s = s.slice(0, -1); continue; }
        s += c; process.stdout.write('*');
      }
    };
    stdin.on('data', on);
  });
}
function get(url, extra = []) {
  const o = path.join(tmp, 'o.txt');
  try { execFileSync(CURL, ['-sL', '--max-time', '30', ...extra, '-o', o, url]); return fs.readFileSync(o, 'utf8'); }
  finally { fs.rmSync(o, { force: true }); }
}
function graph(p, token, extra = []) {
  const h = path.join(tmp, 'h.txt');
  fs.writeFileSync(h, 'Authorization: Bearer ' + token, { mode: 0o600 });
  try {
    const j = JSON.parse(get('https://graph.facebook.com/' + p, ['-H', '@' + h, ...extra]));
    if (j.error) throw new Error(j.error.message);
    return j;
  } finally { fs.rmSync(h, { force: true }); }
}

(async () => {
  const chs = Core.readSheet(get(Core.SHEET_CSV)).channels.filter(c => c.p === 'fb' && !c.bad && c.url);
  if (!chs.length) throw new Error('Bảng tính chưa có trang Facebook nào có link');
  const tok = (await askHidden('Dán mã Facebook (đã bấm Extend Access Token) rồi Enter: ')).replace(/[\s"]/g, '');
  if (!tok) throw new Error('Chưa dán mã');

  // Các trang mã này quản lý (kể cả trang trong Business), hoặc chính trang nếu dán mã của một trang
  let pages = [], url = 'me/accounts?fields=id,name,username,link,access_token&limit=100';
  try {
    for (let i = 0; i < 10 && url; i++) {
      const j = graph(url, tok);
      pages = pages.concat(j.data || []);
      url = j.paging && j.paging.next ? j.paging.next.replace('https://graph.facebook.com/', '') : '';
    }
  } catch (e) {
    const me = graph('me?fields=id,name,username,link', tok);
    pages = [Object.assign({}, me, { access_token: tok })];
  }
  pages = pages.filter(p => p.access_token);

  // Chỉ giữ trang có trong bảng tính
  const hit = new Map(), miss = [];
  for (const c of chs) { const p = Core.fbMatch(c, pages); if (p) hit.set(p.id, { p, c }); else miss.push(c); }
  console.log('\nMã này quản lý ' + pages.length + ' trang. Trong bảng tính có ' + chs.length + ' trang Facebook.');
  if (!hit.size) {
    console.log('\nKhông trang nào trong bảng tính thuộc tài khoản này. Chưa lưu gì.');
    console.log('Hãy lấy mã bằng tài khoản Facebook đang quản lý các trang Scavi & Ray / Danny, hoặc nhờ quản trị trang thêm tài khoản của anh vào trang.');
    clean(); process.exit(1);
  }

  // Hạn của mã trang: 0 là không bao giờ hết hạn
  const first = [...hit.values()][0].p, tf = path.join(tmp, 'it.txt');
  fs.writeFileSync(tf, first.access_token, { mode: 0o600 });
  let exp = 0; try { exp = graph('debug_token', tok, ['-G', '--data-urlencode', 'input_token@' + tf]).data.expires_at || 0; } catch (e) { /* bỏ qua */ }
  fs.rmSync(tf, { force: true });

  // Gộp với các trang đã kết nối trước (có thể từ tài khoản khác)
  let saved = []; try { saved = JSON.parse(fs.readFileSync(SAVED, 'utf8')); } catch (e) { saved = []; }
  const byId = Object.fromEntries(saved.filter(s => s && s.id && s.access_token).map(s => [s.id, s]));
  for (const { p } of hit.values()) byId[p.id] = { id: p.id, name: p.name || '', username: p.username || '', link: p.link || '', access_token: p.access_token };
  const all = Object.values(byId);
  const body = JSON.stringify(all);
  const r = spawnSync(GH, ['secret', 'set', 'FB_PAGE_TOKENS', '-R', REPO], { input: body, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('Không cất được vào GitHub: ' + (r.stderr || '').trim());
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(SAVED, body, { mode: 0o600 });

  console.log('\nĐã kết nối lần này:');
  for (const { p, c } of hit.values()) console.log('  ✓ ' + c.n + (p.name && p.name !== c.n ? ' (' + p.name + ')' : ''));
  const savedIds = new Set(all.map(s => s.id));
  const still = miss.filter(c => !Core.fbMatch(c, all));
  if (still.length) {
    console.log('\nChưa có quyền với:');
    for (const c of still) console.log('  ✗ ' + c.n);
    console.log('Lấy thêm mã bằng tài khoản quản lý các trang này rồi chạy lại lệnh, các trang đã kết nối vẫn được giữ.');
  }
  if (exp) console.log('\nChú ý: mã trang sẽ hết hạn ngày ' + new Date(exp * 1000).toLocaleDateString('vi-VN') + '. Nên bấm Extend Access Token rồi chạy lại để dùng mãi.');
  else console.log('\nMã trang không có hạn, không cần làm lại.');
  console.log('Tổng cộng ' + savedIds.size + ' trang đã cất vào phần bí mật của GitHub.');
  spawnSync(GH, ['workflow', 'run', 'collect.yml', '-R', REPO], { encoding: 'utf8' });
  console.log('Đã cho máy chủ cập nhật ngay. Khoảng 2 phút nữa mở app để xem.');
  clean();
})().catch(e => { console.error('\nLỗi: ' + e.message); clean(); process.exit(1); });
