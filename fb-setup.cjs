// Kết nối Facebook một lần: dán mã người dùng (đã gia hạn), công cụ lấy mã riêng của từng trang
// rồi cất vào phần bí mật của kho GitHub (FB_PAGE_TOKENS). Mã không hiện ra màn hình, không ghi vào kho.
// Chạy: node fb-setup.cjs   (cần GitHub CLI đã đăng nhập)
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const REPO = process.env.REPO || 'trungthucland6688-rgb/theo-doi-kenh';
const CURL = process.platform === 'win32' ? 'C:\\Windows\\System32\\curl.exe' : 'curl';
const GH = process.platform === 'win32' && fs.existsSync('C:\\Program Files\\GitHub CLI\\gh.exe') ? 'C:\\Program Files\\GitHub CLI\\gh.exe' : 'gh';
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
function graph(p, token, extra = []) {
  const h = path.join(tmp, 'h.txt'), o = path.join(tmp, 'o.json');
  fs.writeFileSync(h, 'Authorization: Bearer ' + token, { mode: 0o600 });
  try {
    execFileSync(CURL, ['-s', '--max-time', '30', '-H', '@' + h, ...extra, '-o', o, 'https://graph.facebook.com/' + p]);
    const j = JSON.parse(fs.readFileSync(o, 'utf8'));
    if (j.error) throw new Error(j.error.message);
    return j;
  } finally { fs.rmSync(h, { force: true }); fs.rmSync(o, { force: true }); }
}

(async () => {
  const tok = (await askHidden('Dán mã Facebook (đã bấm Extend Access Token) rồi Enter: ')).replace(/[\s"]/g, '');
  if (!tok) throw new Error('Chưa dán mã');
  let pages = [];
  try { pages = graph('me/accounts?fields=id,name,username,link,access_token&limit=100', tok).data || []; }
  catch (e) {
    const me = graph('me?fields=id,name,username,link', tok); // mã dán vào có thể là mã của một trang
    pages = [Object.assign({}, me, { access_token: tok })];
  }
  pages = pages.filter(p => p.access_token);
  if (!pages.length) throw new Error('Mã này không quản lý trang nào. Kiểm tra lại quyền pages_show_list và đã tích chọn các trang.');
  // Kiểm tra hạn của mã trang: 0 là không hết hạn
  const tf = path.join(tmp, 'it.txt'); fs.writeFileSync(tf, pages[0].access_token, { mode: 0o600 });
  let exp = 0; try { exp = graph('debug_token', tok, ['-G', '--data-urlencode', 'input_token@' + tf]).data.expires_at || 0; } catch (e) { /* bỏ qua */ }
  fs.rmSync(tf, { force: true });
  console.log('\nĐọc được ' + pages.length + ' trang:');
  for (const p of pages) console.log('  - ' + p.name);
  if (exp) console.log('\nChú ý: mã này sẽ hết hạn ngày ' + new Date(exp * 1000).toLocaleDateString('vi-VN') + '. Nên bấm Extend Access Token rồi chạy lại để dùng mãi.');
  const body = JSON.stringify(pages.map(p => ({ id: p.id, name: p.name || '', username: p.username || '', link: p.link || '', access_token: p.access_token })));
  const r = spawnSync(GH, ['secret', 'set', 'FB_PAGE_TOKENS', '-R', REPO], { input: body, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('Không cất được vào GitHub: ' + (r.stderr || '').trim());
  console.log('\nĐã cất mã ' + pages.length + ' trang vào phần bí mật của kho ' + REPO + '.');
  spawnSync(GH, ['workflow', 'run', 'collect.yml', '-R', REPO], { encoding: 'utf8' });
  console.log('Đã cho máy chủ cập nhật ngay. Khoảng 2 phút nữa mở app để xem.');
  clean();
})().catch(e => { console.error('\nLỗi: ' + e.message); clean(); process.exit(1); });
