/* Lõi dùng chung: đọc bảng tính, bóc số liệu TikTok/Facebook, tính chỉ số và điểm kênh.
   Chạy được cả trong trang (window.Core) lẫn Node (globalThis.Core) để kiểm thử. */
(function (G) {
  const SHEET_ID = '1gnWhF2VrVJlTU4wjyDfBhJDa8ooOIY3hcR-FyCm6JjA';
  const SHEET_CSV = 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/export?format=csv&gid=0';
  const SHEET_URL = 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/edit?gid=0';
  const DAY = 864e5;

  function parseCsv(text) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows;
  }

  function slug(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  /* Cắt theo ký tự thật (không tách đôi emoji), gộp khoảng trắng. */
  const cut = (s, n) => Array.from(String(s || '').replace(/\s+/g, ' ').trim()).slice(0, n || 160).join('');
  const platName = p => p === 'tt' ? 'TikTok' : 'Facebook';

  /* Bảng tính: cột A chỉ ghi nền tảng ở dòng đầu mỗi nhóm, các dòng sau kế thừa. */
  function readSheet(text) {
    const rows = parseCsv(String(text || '').replace(/^﻿/, ''));
    rows.shift();
    let plat = '';
    const out = [], issues = [], seen = {};
    for (const r of rows) {
      const [p, name, user, url, brand, purpose, owner, src, note] = r.map(x => (x || '').trim());
      if (p) { const pl = p.toLowerCase(); if (pl.includes('tiktok')) plat = 'tt'; else if (pl.includes('facebook')) plat = 'fb'; }
      if (!plat || (!name && !url)) continue;
      const host = /tiktok\.com/i.test(url) ? 'tt' : /facebook\.com|fb\.com/i.test(url) ? 'fb' : '';
      let k = plat + ':' + slug(user || name);
      if (seen[k]) k += '-' + (++seen[k]); else seen[k] = 1;
      const ch = { k, p: plat, n: name, u: user, url, b: brand || 'Khác', m: purpose, o: owner, s: src, note };
      if (host && host !== plat) {
        ch.bad = 'Dòng ' + platName(plat) + ' nhưng link là ' + platName(host);
        issues.push(name + ' (' + platName(plat) + '): link trong bảng tính là link ' + platName(host) + '.');
      }
      if (!url) issues.push(name + ' (' + platName(plat) + '): chưa có đường dẫn.');
      out.push(ch);
    }
    const byUrl = {};
    for (const c of out) if (c.url) (byUrl[c.p + c.url.toLowerCase().replace(/\/+$/, '')] ||= []).push(c);
    for (const list of Object.values(byUrl)) if (list.length > 1) {
      const msg = list.map(c => c.n).join(' và ') + ' (' + platName(list[0].p) + ') dùng chung một link.';
      issues.push(msg); list.forEach(c => { c.dup = 'Dùng chung link với kênh khác'; });
    }
    return { channels: out, issues };
  }

  function ttUser(ch) {
    const m = String(ch.url || '').match(/tiktok\.com\/@([^/?#]+)/i);
    return (m ? m[1] : ch.u || '').replace(/^@/, '').toLowerCase();
  }
  const ttEmbedUrl = ch => 'https://www.tiktok.com/embed/@' + encodeURIComponent(ttUser(ch));
  const fbPluginUrl = ch => 'https://www.facebook.com/plugins/page.php?href=' + encodeURIComponent(ch.url) +
    '&tabs=&width=340&height=200&small_header=false&locale=vi_VN';

  /* TikTok: trang nhúng hồ sơ công khai của TikTok (creator embed). */
  function parseTikTok(html) {
    const m = String(html).match(/<script[^>]*id="__FRONTITY_CONNECT_STATE__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return { ok: false, err: /_wafchallengeid|Please wait/.test(html) ? 'TikTok tạm chặn, sẽ thử lại' : 'Không đọc được trang' };
    let d; try { d = JSON.parse(m[1]); } catch (e) { return { ok: false, err: 'Không đọc được trang' }; }
    const src = Object.values((d.source && d.source.data) || {})[0] || {};
    const ui = src.userInfo;
    if (!ui || ui.followerCount == null) return { ok: false, err: src.isError ? 'Không tìm thấy kênh, kiểm tra lại username' : 'Kênh không có dữ liệu công khai' };
    const vids = (src.videoList || []).map(v => ({ id: String(v.id), d: cut(v.desc), v: +v.playCount || 0, cv: /^https:\/\//.test(v.coverUrl || '') ? v.coverUrl : undefined }));
    return { ok: true, f: +ui.followerCount || 0, h: +ui.heartCount || 0, fg: +ui.followingCount || 0, nick: ui.nickname || '', priv: !!ui.privateAccount, vids,
      avUrl: /^https:\/\//.test(ui.avatarThumbUrl || '') ? ui.avatarThumbUrl : undefined };
  }

  /* Facebook: khung Page Plugin chính thức; chỉ hiện với trang công khai, không giới hạn tuổi. */
  function parseFbPlugin(html) {
    const im = String(html).match(/<img[^>]+src="(https:\/\/[^"]*fbcdn\.net[^"]+)"/);
    const avUrl = im ? im[1].replace(/&amp;/g, '&') : undefined;
    const t = String(html).replace(/<script[\s\S]*?<\/script>/g, ' ');
    const num = s => +String(s).replace(/[.,\s]/g, '');
    const f = t.match(/([\d.,]+)\s*người theo dõi/);
    const l = t.match(/([\d.,]+)\s*lượt thích/);
    if (!f && !l) return { ok: false, err: 'Facebook ẩn số liệu với người ngoài' };
    return { ok: true, f: f ? num(f[1]) : num(l[1]), likes: l ? num(l[1]) : undefined, avUrl };
  }
  const fbRefresh = html => { const m = String(html).match(/http-equiv="refresh" content="0; URL=([^"]+)"/); return m ? 'https://www.facebook.com' + m[1].replace(/&amp;/g, '&') : ''; };

  /* Facebook Graph API (khi có mã truy cập trang): khớp trang theo username / id / tên. */
  function fbMatch(ch, pages) {
    const url = String(ch.url || '').toLowerCase();
    const idm = url.match(/[?&]id=(\d+)/);
    const um = url.match(/facebook\.com\/([^/?#]+)/);
    const uname = um && um[1] !== 'profile.php' ? um[1] : '';
    return pages.find(p => idm && p.id === idm[1]) ||
      pages.find(p => uname && (String(p.username || '').toLowerCase() === uname || String(p.link || '').toLowerCase().includes('/' + uname))) ||
      pages.find(p => slug(p.name) === slug(ch.n)) || null;
  }

  /* Bài đăng và reels Facebook từ Graph API → cùng dạng với video TikTok.
     Reels có lượt xem thật (views); bài thường dùng tổng tương tác. Bài trùng với một reel thì bỏ. */
  function fbItems(posts, reels, limit) {
    const out = [], seen = new Set();
    for (const r of (reels && reels.data) || []) {
      if (typeof r.views !== 'number') continue;
      seen.add(String(r.id));
      out.push({ id: String(r.id), d: cut(r.description), t: Date.parse(r.created_time) || 0, v: r.views, kind: 'video', url: 'https://www.facebook.com/reel/' + encodeURIComponent(r.id) });
    }
    for (const p of (posts && posts.data) || []) {
      const at = p.attachments && p.attachments.data && p.attachments.data[0];
      const tgt = at && at.target && at.target.id;
      if (tgt && seen.has(String(tgt))) continue;
      const isVideo = !!(at && /video/i.test(at.media_type || ''));
      const e = ((p.reactions && p.reactions.summary && p.reactions.summary.total_count) || 0) +
        ((p.comments && p.comments.summary && p.comments.summary.total_count) || 0) + ((p.shares && p.shares.count) || 0);
      out.push({ id: String(p.id), d: cut(p.message), t: Date.parse(p.created_time) || 0, e, v: e, kind: isVideo ? 'fbvideo' : 'post',
        url: /^https:\/\//.test(p.permalink_url || '') ? p.permalink_url : '' });
    }
    out.sort((a, b) => b.t - a.t);
    return limit ? out.slice(0, limit) : out;
  }
  const fbPosts = (posts, reels) => fbItems(posts, reels, 24);

  /* Đồng bộ Facebook qua Graph API.
     Lần đầu dùng mã người dùng (60 ngày) để lấy mã riêng của từng trang (không hết hạn nếu mã người dùng đã gia hạn)
     và giữ lại; khi mã người dùng hết hạn thì dùng các mã trang đã giữ.
     io: { user(path)|null, page(token, path), saved: [], save(list), expiry(token)→unix giây (0 = không hết hạn) } */
  const PAGE_FIELDS = 'id,name,username,link,followers_count,fan_count,picture.width(160).height(160)';
  const POSTS_Q = '/published_posts?fields=id,created_time,message,permalink_url,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),attachments{media_type,target}&limit=12';
  const REELS_Q = '/video_reels?fields=id,created_time,description,views&limit=25';
  async function fbSync(chs, io) {
    let saved = (io.saved || []).filter(s => s && s.id && s.access_token);
    let pages = null, userErr = '', expiresAt = 0, changed = false;
    if (io.user) {
      try { pages = (await io.user('me/accounts?fields=' + PAGE_FIELDS + ',access_token&limit=100')).data || []; }
      catch (x) {
        userErr = (x && x.message) || String(x);
        try { const me = await io.user('me?fields=' + PAGE_FIELDS); if (me && me.id) pages = [me]; } catch (y) { /* mã đã hết hạn */ }
      }
    }
    const userOk = !!(io.user && pages && pages.length);
    if (pages && pages.some(p => p.access_token)) {
      const byId = {};
      for (const s of saved) byId[s.id] = s;
      for (const p of pages) if (p.access_token) byId[p.id] = { id: p.id, name: p.name || '', username: p.username || '', link: p.link || '', access_token: p.access_token };
      saved = Object.values(byId); changed = true;
      if (io.expiry) { try { expiresAt = +(await io.expiry(pages.find(p => p.access_token).access_token)) || 0; } catch (x) { /* không kiểm tra được */ } }
    }
    if (!pages || !pages.length) {
      if (!saved.length) { if (io.user) throw new Error('Mã Facebook không dùng được' + (userErr ? ': ' + userErr : '')); return null; }
      pages = [];
      for (const s of saved) {
        try { pages.push(Object.assign({}, await io.page(s.access_token, s.id + '?fields=' + PAGE_FIELDS), { access_token: s.access_token })); }
        catch (x) { pages.push({ id: s.id, name: s.name, username: s.username, link: s.link, dead: true }); }
      }
    }
    let n = 0;
    for (const c of chs) {
      const p = fbMatch(c, pages);
      if (!p) { c.graphMiss = 'Mã chưa có quyền với trang này'; continue; }
      if (p.dead) { c.graphMiss = 'Mã của trang hết hiệu lực, cần kết nối lại'; continue; }
      const get = path => p.access_token ? io.page(p.access_token, path) : io.user(path);
      const posts = await get(p.id + POSTS_Q).catch(() => null);
      const videos = await get(p.id + REELS_Q).catch(() => null);
      Object.assign(c, { ok: true, graph: true, f: p.followers_count != null ? p.followers_count : (p.fan_count || 0), vids: fbPosts(posts, videos) });
      const pic = p.picture && p.picture.data && p.picture.data.url;
      if (/^https:\/\//.test(pic || '')) c.avUrl = pic;
      if (!posts) c.err = 'Chưa đọc được bài đăng';
      n++;
    }
    if (changed && io.save) await io.save(saved);
    return { n, of: chs.length, kept: saved.length, userOk, expiresAt };
  }

  const vidTime = id => { try { return Number(BigInt(id) >> 32n) * 1000; } catch (e) { return 0; } };
  const ttVideoUrl = (ch, id) => 'https://www.tiktok.com/@' + encodeURIComponent(ttUser(ch)) + '/video/' + id;

  function pad(n) { return String(n).padStart(2, '0'); }
  function dayKey(t) { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /* Phần ghi vào tài liệu ngày: điểm trong ngày + số cuối/đầu ngày cho từng kênh. */
  function snapParts(channels, t) {
    const last = {}, pt = { t, d: {} };
    for (const c of channels) {
      if (!c.ok || c.stale) continue;
      const v = {}; let vs = 0;
      for (const x of c.vids || []) { v[x.id] = x.v; vs += x.v; }
      last[c.k] = { f: c.f, h: c.h || 0, t, v };
      pt.d[c.k] = [c.f, c.h || 0, vs];
    }
    return { last, pt };
  }

  function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  const clamp = x => Math.max(0, Math.min(1, x));

  /* days: mảng tài liệu ngày, cũ → mới. manual: {k: [{t,f}]} số nhập tay. */
  function analyze(latest, days, manual, now) {
    now = now || Date.now();
    const today = dayKey(now);
    const prevDays = days.filter(d => d.date < today);
    const todayDoc = days.find(d => d.date === today);
    const yest = prevDays[prevDays.length - 1];
    const ago7 = dayKey(now - 7 * DAY);
    const base7 = [...prevDays].reverse().find(d => d.date <= ago7) || prevDays[0];
    const out = [];
    for (const c0 of (latest && latest.ch) || []) {
      const c = Object.assign({}, c0);
      const man = (manual && manual[c.k]) || [];
      if (!c.ok && man.length) { const m = man[man.length - 1]; c.f = m.f; c.fT = m.t; c.manual = true; }
      c.hasF = c.f != null && (c.ok || c.manual || c.stale);
      // Tăng follower
      const startToday = (yest && yest.last && yest.last[c.k]) || (todayDoc && todayDoc.first && todayDoc.first[c.k]);
      if (c.hasF && !c.manual && startToday) { c.dDay = c.f - startToday.f; c.dDayFull = !!(yest && yest.last && yest.last[c.k]); }
      const b7 = base7 && base7.last && base7.last[c.k];
      if (c.hasF && !c.manual && b7) { c.d7 = c.f - b7.f; c.d7Days = Math.max(1, Math.round((now - b7.t) / DAY)); }
      if (c.manual && man.length > 1) { const p = man[man.length - 2]; c.dMan = c.f - p.f; c.dManDays = Math.max(1, Math.round((man[man.length - 1].t - p.t) / DAY)); }
      // Video
      const baseV = (startToday && startToday.v) || {};
      const vids = (c.vids || []).map(v => {
        const t = v.t || vidTime(v.id);
        const gain = baseV[v.id] != null ? v.v - baseV[v.id] : (t >= new Date(today + 'T00:00:00').getTime() ? v.v : null);
        return Object.assign({}, v, { t, gain, url: c.p === 'tt' ? ttVideoUrl(c, v.id) : (v.url || '') });
      });
      // Video ghim: nằm đầu danh sách nhưng cũ hơn video ngay sau nó
      for (let i = 0; i < vids.length - 1 && i < 3; i++) {
        const later = vids.slice(i + 1).some(x => x.t > vids[i].t);
        if (later) vids[i].pin = true; else break;
      }
      vids.sort((a, b) => b.t - a.t);
      c.vids = vids;
      const normal = vids.filter(v => !v.pin);
      c.n7 = normal.filter(v => v.t >= now - 7 * DAY).length;
      c.n7Full = normal.length >= 12 && normal.every(v => v.t >= now - 7 * DAY);
      c.n24 = normal.filter(v => v.t >= now - DAY).length;
      c.lastPost = normal.length ? Math.max(...normal.map(v => v.t)) : 0;
      const old = normal.filter(v => v.t <= now - DAY);
      const pool = old.filter(v => v.t >= now - 30 * DAY);
      c.med = old.length ? Math.round(median((pool.length ? pool : old.slice(0, 5)).map(v => v.v))) : null;
      c.med30 = pool.length ? Math.round(median(pool.map(v => v.v))) : 0;
      c.gainToday = vids.reduce((s, v) => s + (v.gain > 0 ? v.gain : 0), 0);
      // Điểm (chỉ kênh có video)
      if (c.ok && normal.length) {
        const fb = c.p === 'fb';
        const sPost = 30 * clamp(c.n7 / 7);
        const sView = c.med30 ? 40 * clamp(Math.log10(Math.max(1, c.med30)) / (fb ? 4 : 5)) : 0;
        const sEff = c.med30 ? 30 * clamp(c.med30 / Math.max(c.f, 1000) / (fb ? 0.02 : 0.5)) : 0;
        const idle = c.lastPost < now - 14 * DAY;
        c.parts = { post: Math.round(sPost), view: Math.round(sView), eff: Math.round(sEff), idle };
        c.score = Math.round((sPost + sView + sEff) * (idle ? 0.7 : 1));
        c.grade = c.score >= 80 ? 'A' : c.score >= 65 ? 'B' : c.score >= 50 ? 'C' : 'D';
      }
      // Cờ cảnh báo
      // Cờ: ty = loại (để gộp), t = nhãn ngắn, d = chi tiết, fix = việc cần làm
      const flags = [];
      const F = (lv, ty, t, d, fix) => flags.push({ lv, ty, t, d: d || '', fix: fix || '' });
      if (c.bad) F('critical', 'badlink', 'Sai link', c.bad, 'Sửa link trong bảng tính.');
      if (c.dup) F('serious', 'dup', 'Trùng link', 'Dùng chung link với kênh khác', 'Sửa link trong bảng tính cho đúng từng trang.');
      if (c.ok && (c.p === 'tt' || c.graph) && !c.lastPost) F('serious', 'novid', 'Chưa có video');
      else if (c.ok && c.lastPost && c.lastPost < now - 7 * DAY) F('serious', 'idle', 'Ngừng đăng', Math.floor((now - c.lastPost) / DAY) + ' ngày');
      if (c.ok && c.med) {
        const hot = normal.filter(v => v.t >= now - 3 * DAY && v.v >= Math.max(3 * c.med, 1000));
        if (hot.length) F('good', 'hot', 'Đang lên', hot.length + ' video');
      }
      if (c.dDay < 0 && c.dDayFull) F('warning', 'drop', 'Giảm follower', String(c.dDay));
      if (!c.ok && !c.manual && !c.stale && !c.bad) {
        const e = c.err || '';
        if (/username|Không tìm thấy/i.test(e)) F('critical', 'user', 'Sai username', e, 'Kiểm tra username trong bảng tính.');
        else if (/tạm chặn|Lỗi mạng/i.test(e)) F('warning', 'temp', 'Tạm lỗi', e, 'Lần cập nhật sau sẽ thử lại.');
        else F('warning', 'nodata', 'Chưa có số liệu', e, c.p === 'fb' ? 'Trang chưa công khai số follower: cần kết nối mã Facebook.' : 'Kiểm tra kênh còn để công khai không.');
      }
      if (c.stale) F('warning', 'stale', 'Số cũ', 'Lần đọc gần nhất bị lỗi, đang hiện số trước đó');
      c.flags = flags;
      out.push(c);
    }
    return out;
  }

  const Core = { SHEET_CSV, SHEET_URL, DAY, parseCsv, slug, readSheet, ttUser, ttEmbedUrl, fbPluginUrl, parseTikTok, parseFbPlugin, fbRefresh, fbMatch, fbPosts, fbItems, fbSync, POSTS_Q, REELS_Q, vidTime, ttVideoUrl, dayKey, snapParts, analyze, median, platName };
  G.Core = Core;
  if (typeof module === 'object' && module.exports) module.exports = Core;
})(typeof window !== 'undefined' ? window : globalThis);
