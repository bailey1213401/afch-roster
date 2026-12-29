/* 응급실 근무표 홈페이지
 * 편성·검사 로직은 core.js (구글 시트의 Code.gs와 같은 파일)를 그대로 씁니다.
 * 저장: Supabase (로그인한 사람만) 또는 시험 모드(이 PC 브라우저에만).
 */
(function () {
  'use strict';
  const CFG = window.APP_CONFIG || {};
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TYPES = ['RN', 'AN'];
  const CODE_LIST = ['D', 'C', '1', '1비', 'E', 'E비', 'eE', 'LE', 'N', '휴', '정', '정A', '정P', '청', '보', '공', '포', '교', '훈', '장', 'TS', '파', '입', '역', '출'];
  const META_FONT = { a: '#1155cc', 1: '#cc0000', 2: '#0b5394', 3: '#38761d' };
  const RN_GROUP_LIST = ['시니어', '중간', '막내', '실습'];
  const AN_GROUP_LIST = ['주무관', '의무병'];

  // ---------------------------------------------------------------- 버전 표시
  // 고칠 때마다 올림 (월.일-번호). 위쪽 "AFCH Duty · by Friday" 옆에 앱·서버(read-photo) 버전이 보임
  const APP_VER = '12.29-1';
  // 다음 달 준비 ③의 [RN 붙여넣기]·[AN 붙여넣기] 버튼: 사진 읽기가 잘 돼서 숨김 (2026-12-09). 다시 쓰려면 true
  const PREP_PASTE = false;
  (function showVer() {
    const badge = $('#appTitle') && $('#appTitle').nextElementSibling;
    if (!badge || $('#verTag')) return;
    const tag = document.createElement('span');
    tag.id = 'verTag'; tag.title = '앱(app.js)과 서버(read-photo) 버전. 새로 올린 뒤 숫자가 바뀌었는지 보세요.';
    tag.style.cssText = 'font:11px/1.2 system-ui,sans-serif;color:#667;margin-left:6px;white-space:nowrap';
    tag.textContent = '앱 ' + APP_VER + ' · 서버 …';
    badge.after(tag);
    if (!CFG.SUPABASE_URL) { tag.textContent = '앱 ' + APP_VER; return; }
    fetch(CFG.SUPABASE_URL + '/functions/v1/read-photo?ver=1', { headers: { apikey: CFG.SUPABASE_ANON_KEY || '', Authorization: 'Bearer ' + (CFG.SUPABASE_ANON_KEY || '') }, cache: 'no-store' })
      .then(r => r.json()).then(j => { tag.textContent = '앱 ' + APP_VER + ' · 서버 ' + ((j && j.ver) || '옛 버전'); })
      .catch(() => { tag.textContent = '앱 ' + APP_VER + ' · 서버 옛 버전'; });
  })();

  // ---------------------------------------------------------------- 저장소
  // 🧪 테스트 모드 (주소 끝 ?test=1): 실제 데이터를 복사해 이 브라우저에만 저장하고 마음껏 눌러 봄. Friday(사진·글 읽기)는 실제로 돌아감
  const TEST = /[?&]test=1(&|$)/.test(location.search);
  const TEST_P = 'afch-test:';
  function makeStore() {
    const real = makeRealStore();
    if (TEST && real) return makeLocal(TEST_P, real);
    return real || makeLocal('afch-roster:', null);
  }
  function makeRealStore() {
    if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase) {
      const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
      sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') setTimeout(() => pwDialog(true), 0); });
      return {
        local: false,
        sb,
        async setPassword(pw) { const { error } = await sb.auth.updateUser({ password: pw }); if (error) throw error; },
        async resetMail(email) {
          const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
          if (error) throw error;
        },
        async session() { const { data } = await sb.auth.getSession(); return data.session; },
        async login(email, pw) { const { error } = await sb.auth.signInWithPassword({ email, password: pw }); if (error) throw error; },
        async logout() { await sb.auth.signOut(); },
        async load(key) {
          const { data, error } = await sb.from('roster_kv').select('value,updated_at').eq('key', key).maybeSingle();
          if (error) throw error;
          return data ? { value: data.value, at: data.updated_at } : null;
        },
        async save(key, value, at, by) {
          const now = new Date().toISOString();
          if (at) {
            const { data, error } = await sb.from('roster_kv').update({ value, updated_at: now, updated_by: by })
              .eq('key', key).eq('updated_at', at).select('updated_at');
            if (error) throw error;
            if (!data || !data.length) { const e = new Error('conflict'); e.conflict = true; throw e; }
            return data[0].updated_at;
          }
          const { data, error } = await sb.from('roster_kv').insert({ key, value, updated_at: now, updated_by: by }).select('updated_at');
          if (error) { if (error.code === '23505') { const e = new Error('conflict'); e.conflict = true; throw e; } throw error; }
          return data[0].updated_at;
        },
        async log(by, key, note) { await sb.from('roster_log').insert({ by, key, note }); },
        async logs(n) {
          const { data, error } = await sb.from('roster_log').select('at,by,key,note').order('id', { ascending: false }).limit(n);
          if (error) throw error; return data;
        },
        async snaps() {
          const { data, error } = await sb.from('roster_kv').select('key,updated_at,updated_by,label:value->>label')
            .like('key', 'snap:%').order('updated_at', { ascending: false }).limit(200);
          if (error) throw error;
          return data.map(r => ({ key: r.key, at: r.updated_at, by: r.updated_by, label: r.label }));
        },
        async feedbacks() {
          const { data, error } = await sb.from('roster_kv').select('key,updated_at,info:value->info')
            .like('key', 'fb:%').order('key', { ascending: false }).limit(200);
          if (error) throw error;
          return data.map(r => ({ key: r.key, at: r.updated_at, info: r.info || {} }));
        },
        async asks() {
          const { data, error } = await sb.from('roster_kv').select('key,updated_at,value')
            .like('key', 'ask:%').order('key', { ascending: false }).limit(100);
          if (error) throw error;
          return data.map(r => ({ key: r.key, at: r.updated_at, v: r.value || {} }));
        },
        async inbox(month) {
          const { data, error } = await sb.from('roster_wish_inbox').select('*').eq('month', month).order('id', { ascending: true });
          if (error) throw error; return data;
        },
        // 신청 화면 💬 담당자에게 한마디 (wish_msg.sql)
        async msgs() { const { data, error } = await sb.from('roster_wish_msg').select('*').order('id', { ascending: false }).limit(200); if (error) throw error; return data; },
        async msgDone(id, by, v) { const { error } = await sb.from('roster_wish_msg').update({ done: v, done_by: v ? by : null }).eq('id', id); if (error) throw error; },
        async msgDelete(id) { const { error } = await sb.from('roster_wish_msg').delete().eq('id', id); if (error) throw error; },
        // 신청 화면 💬 채팅 (wish_chat.sql)
        async chats() { const { data, error } = await sb.from('roster_wish_chat').select('*').order('id', { ascending: false }).limit(150); if (error) throw error; return data.reverse(); },
        async chatSend(name, text) { const { data, error } = await sb.from('roster_wish_chat').insert({ name, text }).select('id,at,name,text').single(); if (error) throw error; return data; },
        async chatHide(id, by, v) { const { error } = await sb.from('roster_wish_chat').update({ hidden: v, hidden_by: v ? by : null }).eq('id', id); if (error) throw error; },
        async chatDelete(id) { const { error } = await sb.from('roster_wish_chat').delete().eq('id', id); if (error) throw error; },
        // 채팅 차단 (wish_chat2.sql)
        async blocks() { const { data, error } = await sb.from('roster_chat_block').select('*').order('id', { ascending: false }); if (error) throw error; return data; },
        async block(kind, value, note, by) { const { error } = await sb.from('roster_chat_block').upsert({ kind, value, note, by }, { onConflict: 'kind,value' }); if (error) throw error; },
        async unblock(id) { const { error } = await sb.from('roster_chat_block').delete().eq('id', id); if (error) throw error; },
        async inboxDone(id, by) { const { error } = await sb.from('roster_wish_inbox').update({ done: true, done_by: by }).eq('id', id); if (error) throw error; },
        async inboxUndone(id) { const { error } = await sb.from('roster_wish_inbox').update({ done: false, done_by: null }).eq('id', id); if (error) throw error; },
        async inboxDelete(id) { const { error } = await sb.from('roster_wish_inbox').delete().eq('id', id); if (error) throw error; },
        // 원티드 초기화·되돌리기 (wish_reset.sql)
        async inboxDeleteMonth(month) { const { error } = await sb.from('roster_wish_inbox').delete().eq('month', month); if (error) throw error; },
        async inboxRestore(rows) {
          if (!rows.length) return;
          const { error } = await sb.from('roster_wish_inbox').upsert(rows.map(r => ({ id: r.id, at: r.at, month: r.month, name: r.name, items: r.items, memo: r.memo, done: !!r.done, done_by: r.done_by || null })), { onConflict: 'id', ignoreDuplicates: true });
          if (error) throw error;
        },
        async wishBaks() {
          const { data, error } = await sb.from('roster_kv').select('key,value').like('key', 'wishbak:%').order('key', { ascending: false }).limit(10);
          if (error) throw error; return (data || []).map(r => ({ key: r.key, v: r.value || {} }));
        },
        async getNames(month) {
          const { data, error } = await sb.from('roster_wish_names').select('names').eq('month', month).maybeSingle();
          if (error) throw error; return data ? data.names : null;
        },
        async publishNames(month, names, by) {
          const { error } = await sb.from('roster_wish_names').upsert({ month, names, updated_at: new Date().toISOString(), updated_by: by });
          if (error) throw error;
        },
        // 원티드 마감 (wish_deadline.sql). 명단을 공개한 달에만 정할 수 있음
        async getDeadline(month) {
          const { data, error } = await sb.from('roster_wish_names').select('deadline,names,updated_at,updated_by').eq('month', month).maybeSingle();
          if (error) throw error;
          return data ? { published: true, deadline: data.deadline, at: data.updated_at, by: data.updated_by || '', n: Array.isArray(data.names) ? data.names.filter(x => x && x.name).length : 0 } : { published: false, deadline: null };
        },
        async setDeadline(month, iso) {
          const { data, error } = await sb.from('roster_wish_names').update({ deadline: iso }).eq('month', month).select('month');
          if (error) throw error; if (!data || !data.length) throw new Error('먼저 [원티드 링크 만들기 · 명단 공개]를 눌러 주세요');
        },
        // Friday 대화 기록 (ai_chat.sql)
        async chatAdd(row) { const { data, error } = await sb.from('roster_ai_chat').insert(row).select('id'); if (error) throw error; return data[0].id; },
        async chatMark(id, patch) { const { error } = await sb.from('roster_ai_chat').update(patch).eq('id', id); if (error) throw error; },
        async chatList(n) {
          const { data, error } = await sb.from('roster_ai_chat').select('*').order('id', { ascending: false }).limit(n);
          if (error) throw error; return data;
        },
        // 최신 근무표 공지 (roster_notice.sql). 원티드 페이지에서 누구나 봄
        async noticeGet(month) {
          const { data, error } = await sb.from('roster_notice').select('type,at,by').eq('month', month);
          if (error) throw error; return data || [];
        },
        async noticeFull(month) {   // 공지한 표 내용까지 (공지 뒤 바뀐 칸 비교용)
          const { data, error } = await sb.from('roster_notice').select('type,at,by,data').eq('month', month);
          if (error) throw error; return data || [];
        },
        async noticeSet(month, type, data, by) {
          const { error } = await sb.from('roster_notice').upsert({ month, type, data, at: new Date().toISOString(), by });
          if (error) throw error;
        },
        async noticeDel(month, type) { const { error } = await sb.from('roster_notice').delete().eq('month', month).eq('type', type); if (error) throw error; },
      };
    }
    return null;
  }
  function makeLocal(P, real) {
    const get = k => { try { return JSON.parse(localStorage.getItem(P + k)); } catch (e) { return null; } };
    const put = (k, v) => { try { localStorage.setItem(P + k, JSON.stringify(v)); } catch (e) { alert('브라우저에 저장하지 못했습니다: ' + e.message); } };
    return {
      local: true,
      test: !!real, real, sb: real ? real.sb : undefined,   // 테스트 모드: 저장은 이 브라우저, Friday 호출·로그인은 실제 계정
      async setPassword() { throw new Error('시험 모드에는 비밀번호가 없습니다'); },
      async resetMail() { throw new Error('시험 모드에는 비밀번호가 없습니다'); },
      async session() { return real ? real.session() : { user: { email: '시험 모드' } }; },
      async login(email, pw) { if (real) await real.login(email, pw); }, async logout() {},
      async load(key) { return get(key); },
      async save(key, value) { const at = new Date().toISOString(); put(key, { value, at }); return at; },
      async log(by, key, note) { const l = get('__log') || []; l.unshift({ at: new Date().toISOString(), by, key, note }); put('__log', l.slice(0, 500)); },
      async logs(n) { return (get('__log') || []).slice(0, n); },
      async snaps() {
        const out = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(P + 'snap:') === 0) { const v = get(k.slice(P.length)); if (v) out.push({ key: k.slice(P.length), at: v.at, by: v.value.by, label: v.value.label }); }
        }
        return out.sort((a, b) => (a.at < b.at ? 1 : -1));
      },
      async feedbacks() {
        const out = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(P + 'fb:') === 0) { const v = get(k.slice(P.length)); if (v) out.push({ key: k.slice(P.length), at: v.at, info: v.value.info || {} }); }
        }
        return out.sort((a, b) => (a.key < b.key ? 1 : -1));
      },
      async asks() {
        const out = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(P + 'ask:') === 0) { const v = get(k.slice(P.length)); if (v) out.push({ key: k.slice(P.length), at: v.at, v: v.value || {} }); }
        }
        return out.sort((a, b) => (a.key < b.key ? 1 : -1));
      },
      async inbox(month) { return (get('inbox') || []).filter(x => x.month === month); },
      async msgs() { return (get('wishmsg') || []).slice().reverse(); },
      async msgDone(id, by, v) { const l = get('wishmsg') || []; l.forEach(x => { if (x.id === id) { x.done = v; x.done_by = v ? by : null; } }); put('wishmsg', l); },
      async msgDelete(id) { put('wishmsg', (get('wishmsg') || []).filter(x => x.id !== id)); },
      async chats() { return (get('wishchat') || []).slice(-150); },
      async chatSend(name, text) { const l = get('wishchat') || [], r = { id: Date.now(), at: new Date().toISOString(), name, text, hidden: false }; l.push(r); put('wishchat', l.slice(-300)); return r; },
      async chatHide(id, by, v) { const l = get('wishchat') || []; l.forEach(x => { if (x.id === id) { x.hidden = v; x.hidden_by = v ? by : null; } }); put('wishchat', l); },
      async chatDelete(id) { put('wishchat', (get('wishchat') || []).filter(x => x.id !== id)); },
      async blocks() { return (get('chatblock') || []).slice().reverse(); },
      async block(kind, value, note, by) { const l = (get('chatblock') || []).filter(x => !(x.kind === kind && x.value === value)); l.push({ id: Date.now(), at: new Date().toISOString(), kind, value, note, by }); put('chatblock', l); },
      async unblock(id) { put('chatblock', (get('chatblock') || []).filter(x => x.id !== id)); },
      async inboxDone(id, by) { const l = get('inbox') || []; l.forEach(x => { if (x.id === id) { x.done = true; x.done_by = by; } }); put('inbox', l); },
      async inboxUndone(id) { const l = get('inbox') || []; l.forEach(x => { if (x.id === id) { x.done = false; x.done_by = null; } }); put('inbox', l); },
      async inboxDelete(id) { put('inbox', (get('inbox') || []).filter(x => x.id !== id)); },
      async inboxDeleteMonth(month) { put('inbox', (get('inbox') || []).filter(x => x.month !== month)); },
      async inboxRestore(rows) { const l = get('inbox') || []; rows.forEach(r => { if (!l.some(x => x.id === r.id)) l.push(r); }); put('inbox', l); },
      async wishBaks() {
        const out = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(P + 'wishbak:') === 0) { const v = get(k.slice(P.length)); if (v) out.push({ key: k.slice(P.length), v: v.value || {} }); }
        }
        return out.sort((a, b) => (a.key < b.key ? 1 : -1)).slice(0, 10);
      },
      async getNames(month) { return get('names:' + month) || null; },
      async publishNames(month, names) { put('names:' + month, names); },
      async getDeadline(month) { return get('names:' + month) ? { published: true, deadline: localStorage.getItem(P + 'wishdl:' + month) || null } : { published: false, deadline: null }; },
      async setDeadline(month, iso) {
        if (!get('names:' + month)) throw new Error('먼저 [원티드 링크 만들기 · 명단 공개]를 눌러 주세요');
        if (iso) localStorage.setItem(P + 'wishdl:' + month, iso); else localStorage.removeItem(P + 'wishdl:' + month);
      },
      async chatAdd(row) { const l = get('chat') || []; const id = Date.now(); l.unshift(Object.assign({ id, at: new Date().toISOString(), by: '시험 모드', applied: false, fb_sent: false }, row)); put('chat', l.slice(0, 500)); return id; },
      async chatMark(id, patch) { const l = get('chat') || []; l.forEach(x => { if (x.id === id) Object.assign(x, patch); }); put('chat', l); },
      async chatList(n) { return (get('chat') || []).slice(0, n); },
      async noticeGet(month) { return TYPES.map(t => { const v = get('notice:' + month + ':' + t); return v && { type: t, at: v.at, by: v.by }; }).filter(Boolean); },
      async noticeFull(month) { return TYPES.map(t => { const v = get('notice:' + month + ':' + t); return v && { type: t, at: v.at, by: v.by, data: v.data }; }).filter(Boolean); },
      async noticeSet(month, type, data, by) { put('notice:' + month + ':' + type, { month, type, data, at: new Date().toISOString(), by }); },
      async noticeDel(month, type) { localStorage.removeItem(P + 'notice:' + month + ':' + type); },
    };
  }
  const store = makeStore();

  // ---------------------------------------------------------------- 상태
  const S = { user: '', tab: 'RN', config: null, rosters: {}, wishes: [], at: {}, check: {}, dirty: {}, saving: false };

  function defaultConfig() {
    const d = new Date(); d.setMonth(d.getMonth() + 1);
    return {
      year: d.getFullYear(), month: d.getMonth() + 1, extraOff: 0, holidays: [],
      need: { rnDay: [5, 4], rnEve: [6, 5], rnEveMin: [6, 5], rnNight: [3, 3], rnNightMin: [3, 3], anDay: [2, 2], anEve: [3, 3], anNight: [1, 1] },
      pairs: [], duty: [], exceptions: [],
    };
  }
  const monthKey = () => S.config.year + '-' + String(S.config.month).padStart(2, '0');

  // ---------------------------------------------------------------- 대한민국 공휴일 (자동)
  // 예전에는 [설정]에 사람이 공휴일을 적어야만 휴일이 됐음 → 2027년 1월 1일이 평일로 잡힘(2026-12-10).
  // 이제 아래 표(한국천문연구원 월력 자료, 대체공휴일·선거일 포함)를 자동으로 쓰고, [설정]의 공휴일은 "추가"(임시공휴일 등)로만 씀.
  // 표에 없는 해로 넘어가면 설정·근무표에 경고가 뜸 → 그 전에 다음 해 줄을 추가하세요 (astro.kasi.re.kr 월력요항).
  const KR_HOLIDAYS = {
    2026: { '01-01': '1월 1일', '02-16': '설날', '02-17': '설날', '02-18': '설날', '03-01': '3·1절', '03-02': '대체공휴일(3·1절)',
      '05-05': '어린이날', '05-24': '부처님오신날', '05-25': '대체공휴일(부처님오신날)', '06-03': '지방선거', '06-06': '현충일',
      '08-15': '광복절', '08-17': '대체공휴일(광복절)', '09-24': '추석', '09-25': '추석', '09-26': '추석',
      '10-03': '개천절', '10-05': '대체공휴일(개천절)', '10-09': '한글날', '12-25': '성탄절' },
    2027: { '01-01': '1월 1일', '02-06': '설날', '02-07': '설날', '02-08': '설날', '02-09': '대체공휴일(설날)', '03-01': '3·1절',
      '05-01': '노동절', '05-03': '대체공휴일(노동절)', '05-05': '어린이날', '05-13': '부처님오신날', '06-06': '현충일',
      '07-17': '제헌절', '07-19': '대체공휴일(제헌절)', '08-15': '광복절', '08-16': '대체공휴일(광복절)',
      '09-14': '추석', '09-15': '추석', '09-16': '추석', '10-03': '개천절', '10-04': '대체공휴일(개천절)',
      '10-09': '한글날', '10-11': '대체공휴일(한글날)', '12-25': '성탄절', '12-27': '대체공휴일(성탄절)' },
    2028: { '01-01': '1월 1일', '01-26': '설날', '01-27': '설날', '01-28': '설날', '03-01': '3·1절', '04-12': '국회의원선거',
      '05-01': '노동절', '05-02': '부처님오신날', '05-05': '어린이날', '06-06': '현충일', '07-17': '제헌절', '08-15': '광복절',
      '10-02': '추석', '10-03': '추석·개천절', '10-04': '추석', '10-05': '대체공휴일(개천절)', '10-09': '한글날', '12-25': '성탄절' },
  };
  const holTableHas = y => !!KR_HOLIDAYS[y];
  // 그 달의 공휴일 {일: 이름} = 자동 표 + [설정]에 추가한 날
  function holidaysOf(y, m) {
    const out = {}, mm = String(m).padStart(2, '0'), t = KR_HOLIDAYS[y] || {};
    Object.keys(t).forEach(k => { if (k.slice(0, 2) === mm) out[+k.slice(3)] = t[k]; });
    (S.config.holidays || []).forEach(h => { const s = String(h.date || '').trim(); if (s.slice(0, 7) === y + '-' + mm) out[+s.slice(8)] = h.name || '공휴일'; });
    return out;
  }

  function monthDays(yy, mm) {   // 인자 없으면 지금 근무표 달
    const y = yy || S.config.year, m0 = (mm || S.config.month) - 1;
    const n = new Date(y, m0 + 1, 0).getDate();
    const hol = {}, hm = holidaysOf(y, m0 + 1);
    Object.keys(hm).forEach(d => { hol[y + '-' + String(m0 + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0')] = hm[d]; });
    const days = [];
    for (let d = 1; d <= n; d++) {
      const dt = new Date(y, m0, d), w = dt.getDay();
      const iso = y + '-' + String(m0 + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      // [설정]·근무표에서 "평일로" 바꾼 날(workdays)은 토·일·공휴일이라도 평일
      const work = (S.config.workdays || []).indexOf(iso) >= 0;
      const manual = (S.config.holidays || []).some(h => String(h.date || '').trim() === iso);
      days.push({ day: d, weekday: w, holiday: !work && (w === 0 || w === 6 || !!hol[iso]), holName: work ? '평일로 바꿈' : (hol[iso] || ''), changed: work || manual, iso });
    }
    return days;
  }
  const offTargetOf = days => days.filter(x => x.holiday).length + (Number(S.config.extraOff) || 0);

  function parseExceptions(type) {
    return (S.config.exceptions || []).filter(r => r.type === type && r.name && r.allowed).map(r => {
      const toks = String(r.when || '').split(/[,·\s]+/).filter(Boolean);
      const wd = toks.map(x => WEEKDAY_KO.indexOf(x.replace('요일', ''))).filter(x => x >= 0);
      const kind = toks.indexOf('평일') >= 0 ? '평일' : toks.indexOf('휴일') >= 0 ? '휴일' : '';
      return { type, name: r.name, from: r.from || '', to: r.to || '', when: r.when || '',
        weekdays: wd.length ? wd : [0, 1, 2, 3, 4, 5, 6], kind,
        allowed: String(r.allowed).replace(/\s/g, '').replace(/오프/g, '휴'), memo: r.memo || '' };
    });
  }

  // 일직 횟수 = [규칙·예외] 표 + 표에 없는 RN 선임. 직책이 선임이면 먼저 있던 선임(김지현)과 같은 횟수(없으면 월 1회)
  // 그 달 휴일에 설 수 있는 날이 하나도 없는 선임(파견·긴 휴가·월말 전입)은 빼 둠
  function dutyRows(type) {
    const rows = (S.config.duty || []).filter(r => r.type === type && r.name).map(r => {
      const base = Number(r.base) || 0; return { type, name: r.name, base, max: Math.max(base, Number(r.max) || base), memo: r.memo || '' };
    });
    if (type !== 'RN') return rows;
    const days = monthDays(), chiefs = S.rosters[type].staff.filter(p => p.role === '선임' && p.name), rowOf = p => rows.find(r => sameName(p.name, r.name));
    const same = chiefs.map(rowOf).find(Boolean) || { base: 1, max: 1 };
    const add = chiefs.filter(p => !rowOf(p) && days.some((x, d) => {
      const c = p.codes[d] || '', from = p.codes.indexOf('입'), to = Math.max(p.codes.indexOf('출'), p.codes.indexOf('역'));
      return x.holiday && d > from && (to < 0 || d < to) && (c === '' || c === '휴' || isWork(c));
    }));
    return rows.concat(add.map(p => ({ type, name: p.name, base: same.base, max: same.max, memo: '선임 공통', auto: true })));
  }

  /** core.js 함수가 받는 입력 모양으로 만듦 */
  function buildInput(type) {
    const days = monthDays();
    const ro = S.rosters[type];
    const staff = ro.staff.map((p, k) => ({
      row: LAYOUT.firstStaffRow + k, group: p.group, role: p.role, name: p.name,
      prev: (p.prev || []).slice(0, 5).concat(['', '', '', '', '']).slice(0, 5),
      codes: p.codes.slice(0, days.length).concat(Array(days.length).fill('')).slice(0, days.length),
    }));
    const prefs = [];
    (S.wishes || []).forEach(w => {
      if (w.miss) return;   // 미반영으로 정한 원티드는 자동 편성이 지키지 않음
      const name = w.name && findStaffName(staff, String(w.name).trim());
      const d = parseInt(w.day, 10) - 1;
      const code = String(w.code || '').trim() === '오프' ? '휴' : String(w.code || '').trim();
      if (!name || isNaN(d) || d < 0 || d >= days.length || (w.kind !== '희망' && w.kind !== '금지') || !code) return;
      prefs.push({ name, d, kind: w.kind, code, rank: parseInt(w.rank, 10) || 0, src: '홈페이지', origin: '', boost: missCount(name) });
    });
    const excepts = expandExceptions(parseExceptions(type), S.config.year, S.config.month - 1, days);
    return {
      type, days, staff, need: S.config.need, offTarget: offTargetOf(days), prefs,
      pairs: (S.config.pairs || []).filter(r => r.type === type && r.a && r.b).map(r => [r.a, r.b]),
      duty: dutyRows(type),
      excepts,
    };
  }

  // ---------------------------------------------------------------- 불러오기·저장
  const keyOf = { config: 'config', RN: 'roster:RN', AN: 'roster:AN', wishes: 'wishes', prep: 'prep' };

  async function loadAll() {
    busy('불러오는 중…');
    try {
      const [c, rn, an, w, ro, pr] = await Promise.all(['config', 'roster:RN', 'roster:AN', 'wishes', 'roles', 'prep'].map(k => store.load(k).catch(() => null)));
      S.roles = ro ? ro.value : null;
      S.prep = pr ? pr.value : null; S.at.prep = pr ? pr.at : null;
      S.config = c ? c.value : defaultConfig(); S.at.config = c ? c.at : null;
      S.rosters.RN = rn ? rn.value : { month: '', staff: [] }; S.at.RN = rn ? rn.at : null;
      S.rosters.AN = an ? an.value : { month: '', staff: [] }; S.at.AN = an ? an.at : null;
      S.wishes = w ? (w.value.list || []) : []; S.at.wishes = w ? w.at : null;
      TYPES.forEach(t => normalizeRoster(S.rosters[t]));
      S.check = {}; S.dirty = {};
    } finally { idle(); }
    render();
    loadFbCount().then(() => { if (S.fbOpen) render(); });
    loadAsks();
  }

  function normalizeRoster(ro) {
    ro.staff = ro.staff || [];
    ro.staff.forEach(p => {
      p.prev = (p.prev || []).concat(['', '', '', '', '']).slice(0, 5);
      p.codes = (p.codes || []).concat(Array(31).fill('')).slice(0, 31);
      p.meta = (p.meta || []).concat(Array(31).fill('')).slice(0, 31);
    });
  }

  let saveTimer = null;
  function markDirty(part) { S.dirty[part] = true; clearTimeout(saveTimer); saveTimer = setTimeout(flush, 700); }

  async function flush() {
    if (S.saving) { saveTimer = setTimeout(flush, 500); return; }
    const parts = Object.keys(S.dirty).filter(k => S.dirty[k]);
    if (!parts.length) return;
    S.saving = true;
    try {
      for (const part of parts) {
        S.dirty[part] = false;
        const val = part === 'wishes' ? { list: S.wishes } : part === 'config' ? S.config : part === 'prep' ? S.prep : S.rosters[part];
        try {
          S.at[part] = await store.save(keyOf[part], val, S.at[part], S.user);
        } catch (e) {
          if (e.conflict) {
            alert('다른 사람이 먼저 고친 내용이 있습니다. 최신 내용을 다시 불러옵니다.\n(방금 고친 칸은 다시 입력해 주세요)');
            await loadAll(); return;
          }
          S.dirty[part] = true;
          toast('저장 실패: ' + e.message);
        }
      }
    } finally { S.saving = false; }
  }

  function log(key, note) { store.log(S.user, key, note).catch(() => {}); }
  window.addEventListener('beforeunload', e => { if (Object.values(S.dirty).some(Boolean)) { flush(); e.preventDefault(); e.returnValue = ''; } });

  // ---------------------------------------------------------------- 화면 공통
  // 기다림 창: 해피너스가 통통 뛰고·갸웃거리고·손 흔들며 "작동 중"을 보여 줌 (index.html은 그대로, 여기서 끼워 넣음)
  (function addBusyMascot() {
    const st = document.createElement('style');
    st.textContent = '#overlay{z-index:80}' +
      '#overlay .box{min-width:240px}' +
      '.bm-wrap{height:104px;display:flex;align-items:flex-end;justify-content:center;margin:-6px 0 6px}' +
      '.bm-img{width:84px;height:84px;object-fit:contain;transform-origin:50% 100%;animation:bmMove 3.6s ease-in-out infinite}' +
      '.bm-shadow{width:54px;height:8px;border-radius:50%;background:rgba(224,69,123,.18);margin:2px auto 8px;animation:bmShadow 3.6s ease-in-out infinite}' +
      '.bm-dots span{display:inline-block;width:7px;height:7px;margin:0 3px;border-radius:50%;background:#e0457b;animation:bmDot 1.2s ease-in-out infinite}' +
      '.bm-dots span:nth-child(2){animation-delay:.2s}.bm-dots span:nth-child(3){animation-delay:.4s}' +
      // 0~33% 통통 두 번 · 33~66% 갸웃갸웃 · 66~100% 손 흔들듯 흔들기
      '@keyframes bmMove{0%{transform:translateY(0) scale(1,1)}6%{transform:translateY(0) scale(1.08,.92)}11%{transform:translateY(-20px) scale(.96,1.04)}17%{transform:translateY(0) scale(1.06,.94)}' +
      '22%{transform:translateY(-14px)}28%{transform:translateY(0) scale(1.04,.96)}33%{transform:translateY(0)}' +
      '40%{transform:rotate(-12deg)}48%{transform:rotate(-12deg)}55%{transform:rotate(10deg)}62%{transform:rotate(10deg)}66%{transform:rotate(0)}' +
      '70%{transform:rotate(-7deg)}74%{transform:rotate(7deg)}78%{transform:rotate(-7deg)}82%{transform:rotate(7deg)}86%{transform:rotate(-4deg)}90%,100%{transform:rotate(0)}}' +
      '@keyframes bmShadow{0%,33%,100%{transform:scale(1);opacity:1}11%{transform:scale(.6);opacity:.5}22%{transform:scale(.75);opacity:.65}}' +
      '@keyframes bmDot{0%,80%,100%{transform:translateY(0);opacity:.35}40%{transform:translateY(-6px);opacity:1}}' +
      '@media (prefers-reduced-motion:reduce){.bm-img,.bm-shadow{animation:none}}';
    document.head.appendChild(st);
    const box = document.querySelector('#overlay .box'); if (!box) return;
    box.insertAdjacentHTML('afterbegin', '<div class="bm-wrap"><img class="bm-img" src="mascot.png" alt="" onerror="this.onerror=null;this.src=\'mascot.svg\'"></div><div class="bm-shadow"></div>');
    box.insertAdjacentHTML('beforeend', '<div class="bm-dots" style="margin-top:10px"><span></span><span></span><span></span></div>');
  })();
  // 작업 중(사진 분석·자동 편성 등): 걸린 시간을 숫자로 보여 주고, 폰 화면이 꺼지지 않게 함 (화면이 꺼지면 폰이 작업을 멈춤)
  let busyT0 = 0, busyTimer = null, wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        const w = await navigator.wakeLock.request('screen');
        if (!busyTimer) { w.release(); return; }   // 그 사이 작업이 끝남
        wakeLock = w; w.addEventListener('release', () => { if (wakeLock === w) wakeLock = null; });
      } else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
    } catch (e) { /* 지원 안 하는 브라우저·절전 모드: 그냥 둠 */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && busyTimer) keepAwake(true); });
  // eta: { key, sec } 를 주면 "남은 시간"을 보여 줌. 걸린 시간을 이 기기에 기억해 다음부터 그 시간으로 예상
  let busyEta = null;
  const fmtS = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  function etaSave() {
    if (!busyEta) return;
    const s = Math.round((Date.now() - busyEta.t0) / 1000);
    if (s >= 5) try { const k = 'afch-dur:' + busyEta.key, old = Number(localStorage.getItem(k)) || 0; localStorage.setItem(k, String(old ? Math.round(old * 0.5 + s * 0.5) : s)); } catch (e) { /* 무시 */ }
    busyEta = null;
  }
  function busy(text, sub, eta) {
    $('#overlayText').textContent = text; $('#overlaySub').textContent = sub || ''; $('#overlay').classList.remove('hidden');
    etaSave();   // 새 작업 문구가 뜨면 앞 작업의 예상 시간은 끝
    if (eta) {
      let saved = 0; try { saved = Number(localStorage.getItem('afch-dur:' + eta.key)) || 0; } catch (e) { /* 무시 */ }
      busyEta = { key: eta.key, sec: saved || eta.sec, t0: Date.now() };
    }
    if (busyTimer) return;
    busyT0 = Date.now();
    let el = $('#overlayTime');
    if (!el) { el = document.createElement('div'); el.id = 'overlayTime'; el.style.cssText = 'font-size:20px;font-weight:700;margin-top:8px;font-variant-numeric:tabular-nums;color:var(--accent)'; $('#overlay .box').appendChild(el); }
    const tick = () => {
      const s = Math.floor((Date.now() - busyT0) / 1000);
      const keep = '<div class="note" style="font-size:12px;font-weight:400;margin-top:2px">' + (wakeLock ? '화면이 꺼지지 않게 켜 두는 중입니다.' : '끝날 때까지 화면을 켜 두세요.') + '</div>';
      if (busyEta) {
        const used = (Date.now() - busyEta.t0) / 1000, left = Math.ceil(busyEta.sec - used);
        const pct = Math.min(100, used / busyEta.sec * 100);
        el.innerHTML = (left > 0 ? '남은 시간 약 ' + fmtS(left) : '거의 끝났습니다… (+' + fmtS(-left) + ')') +
          '<div style="width:220px;height:8px;background:var(--head);border-radius:4px;overflow:hidden;margin:6px auto 2px"><div style="height:100%;width:' + pct + '%;background:var(--accent)"></div></div>' +
          '<div class="note" style="font-size:12px;font-weight:400">' + fmtS(Math.floor(used)) + ' 지남</div>' + keep;
        return;
      }
      el.innerHTML = s < 2 ? '' : '⏱ ' + fmtS(s) + ' 지남' + keep;
    };
    tick(); busyTimer = setInterval(tick, 1000);
    keepAwake(true);
  }
  function idle() {
    $('#overlay').classList.add('hidden');
    etaSave();
    clearInterval(busyTimer); busyTimer = null;
    const el = $('#overlayTime'); if (el) el.innerHTML = '';
    keepAwake(false);
  }
  function toast(msg) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }
  // 되돌리기 버튼이 붙은 알림 (8초)
  function undoToast(msg, fn) {
    const t = document.createElement('div'); t.className = 'toast'; t.style.pointerEvents = 'auto';
    t.innerHTML = esc(msg) + ' <button style="margin-left:8px;padding:2px 10px">↩ 되돌리기</button>';
    t.querySelector('button').onclick = () => { t.remove(); fn(); };
    document.body.appendChild(t); setTimeout(() => t.remove(), 8000);
  }

  // 근무표 날짜 아래 "휴일/평일" 칸을 눌러 바꿈. 바꾸면 휴무 기준·필요 인원·1/D 코드·규칙 검사가 모두 그 기준을 따름
  function dayKindToggle(d) {
    const x = monthDays()[d]; if (!x) return;
    const c = S.config; c.holidays = c.holidays || []; c.workdays = c.workdays || [];
    const label = c.month + '/' + x.day + '(' + WEEKDAY_KO[x.weekday] + ')';
    const wi = c.workdays.indexOf(x.iso), hi = c.holidays.findIndex(h => String(h.date || '').trim() === x.iso);
    let undoFn;
    if (x.holiday) {
      if (hi >= 0) { const old = c.holidays.splice(hi, 1)[0]; undoFn = () => c.holidays.splice(hi, 0, old); }   // 직접 넣은 휴일 → 뺌
      else { c.workdays.push(x.iso); undoFn = () => { const i = c.workdays.indexOf(x.iso); if (i >= 0) c.workdays.splice(i, 1); }; }   // 토·일·공휴일 → 평일로
    } else {
      if (wi >= 0) { c.workdays.splice(wi, 1); undoFn = () => c.workdays.splice(wi, 0, x.iso); }   // 평일로 바꿨던 날 → 원래(휴일)로
      else { c.holidays.push({ date: x.iso, name: '지정 휴일' }); undoFn = () => { const i = c.holidays.findIndex(h => h.date === x.iso); if (i >= 0) c.holidays.splice(i, 1); }; }
    }
    const now = monthDays()[d].holiday ? '휴일' : '평일';
    const after = () => { markDirty('config'); TYPES.forEach(t => { S.check[t] = null; }); render(); };
    log('config', label + ' → ' + now + '로 바꿈 (휴무 기준 ' + offTargetOf(monthDays()) + '개)');
    after();
    undoToast(label + '을(를) ' + now + '로 바꿨습니다. 휴무 기준 ' + offTargetOf(monthDays()) + '개. [규칙 검사]를 다시 눌러 주세요.', () => {
      undoFn(); log('config', label + ' 휴일/평일 바꾼 것 되돌림'); after(); toast(label + ' 되돌렸습니다');
    });
  }

  const TABS = [
    ['todo', '⭐ 할 일'], ['prep', '다음 달 준비'], ['RN', 'RN 근무표'], ['AN', 'AN 근무표'], ['check', '검사결과'], ['wish', '원티드'],
    ['rules', '규칙·예외'], ['logic', '편성 로직'], ['settings', '설정'], ['ver', '버전 기록'], ['log', '변경 기록'], ['fb', '피드백'], ['friday', 'Friday 기록'], ['help', '사용 설명서'],
  ];

  function render() {
    $('#monthLabel').textContent = S.config.year + '년 ' + S.config.month + '월';
    if (S.tab === 'friday' && !isAdmin()) S.tab = 'RN';
    if (S.tab === 'todo' && !canPrep()) S.tab = 'RN';
    $('#tabs').innerHTML = TABS.filter(([k]) => (k !== 'friday' || isAdmin()) && (k !== 'todo' || canPrep())).map(([k, l]) => '<button data-tab="' + k + '" class="' + (S.tab === k ? 'on' : '') + '">' + l +
      (k === 'fb' && S.fbOpen ? ' <span class="badge">' + S.fbOpen + '</span>' : '') +
      (k === 'prep' && prepOn() ? ' <span class="badge">진행 중</span>' : '') + '</button>').join('');
    const v = $('#view');
    if (S.tab === 'todo') v.innerHTML = todoView();
    else if (S.tab === 'prep') { v.innerHTML = prepView(); setTimeout(loadPrepCount, 0); }
    else if (S.tab === 'RN' || S.tab === 'AN') v.innerHTML = rosterView(S.tab);
    else if (S.tab === 'check') v.innerHTML = checkView();
    else if (S.tab === 'wish') v.innerHTML = wishView();
    else if (S.tab === 'rules') v.innerHTML = rulesView();
    else if (S.tab === 'logic') v.innerHTML = logicView();
    else if (S.tab === 'settings') v.innerHTML = settingsView();
    else if (S.tab === 'log') { v.innerHTML = '<div class="card">불러오는 중…</div>'; logView(); }
    else if (S.tab === 'help') v.innerHTML = helpView();
    else if (S.tab === 'ver') { v.innerHTML = '<div class="card">불러오는 중…</div>'; verView(); }
    else if (S.tab === 'fb') { v.innerHTML = '<div class="card">불러오는 중…</div>'; fbView(); }
    else if (S.tab === 'friday') { v.innerHTML = '<div class="card">불러오는 중…</div>'; fridayView(); }
    renderAskBar();
    if (tour.on) placeTour();
    if (pres.me) { presMove(); presDraw(); }
    if (S.tab === 'wish') S.chatNew = 0;
    if (typeof chatBadge === 'function') chatBadge();
  }

  $('#tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (!b) return; S.tab = b.dataset.tab; closePicker(); render(); });

  // ---------------------------------------------------------------- 사용 설명서
  function helpView() {
    const sec = (t, body) => '<div class="card help"><h2>' + t + '</h2>' + body + '</div>';
    return '<div class="bar"><button class="primary" data-act="tour">▶ 따라하기 (화면을 눌러 가며 배우기)</button>' +
      '<span class="note">처음이면 따라하기를 먼저 해 보세요. 언제든 위쪽 [따라하기] 버튼으로 다시 볼 수 있습니다.</span></div>' +
      sec('한 달 근무표 만드는 순서',
        '<ol>' +
        '<li><b>설정</b> 탭: 연도·월, 공휴일, 필요 인원, 추가 휴무를 확인합니다. [간호에게 확인 요청]으로 "이번 달 최종인가요?", "다음 달 명단 최신인가요?"를 물을 수 있습니다 (화면 위쪽 띠로 뜨고, 간호가 예/아니요·메모로 답함).</li>' +
        '<li><b>RN/AN 근무표</b> 탭 → [인원 편집]: 전입·전출, 그룹(시니어·중간·막내·실습), 직책(선임·차선임)을 맞춥니다.</li>' +
        '<li><b>꼭 들어줘야 하는 것</b>(휴가·교육·확정된 원티드)은 근무표 칸을 눌러 <b>직접 넣습니다</b>. 원티드면 [원티드 순위]도 고릅니다. 이 칸은 자동 편성이 절대 바꾸지 않습니다.</li>' +
        '<li><b>원티드</b> 탭 → [○○년 ○월 원티드 받기]: 나온 링크(또는 단톡방 문구)를 단톡방에 올립니다. 모인 원티드는 [표에 넣기]로 원티드 표에 넣습니다. 순위가 높을수록 더 잘 지켜 줍니다.</li>' +
        '<li><b>규칙·예외</b> 탭: 같이 근무하면 안 되는 짝, 일직 횟수, 대학원·임부 같은 개인 예외를 적습니다.</li>' +
        '<li>근무표 탭에서 <b>[RN 자동 편성]</b> / <b>[AN 자동 편성]</b>을 누릅니다. 남은 시간이 표시되고, 끝날 때까지 창을 닫지 마세요.</li>' +
        '<li>끝나면 <b>점검 결과</b> 창이 뜹니다. 마음에 안 드는 줄에 체크하고 이유를 적어 <b>[관리자에게 보내기]</b>를 누르면, 관리자가 [피드백] 탭에서 보고 편성 규칙을 고칩니다.</li>' +
        '<li><b>[규칙 검사]</b>로 빨간 테두리 칸을 확인하고, 칸을 눌러 손으로 고칩니다. 원티드를 바꿨으면 다시 자동 편성을 돌려도 됩니다 (손으로 넣은 칸은 그대로).</li>' +
        '<li><b>[xlsx 내려받기]</b> → RN·AN·원티드·검사결과·편성 로직 5개 탭이 든 파일. 문제 칸은 빨강(위반)·주황(주의)으로 나오고, 엑셀에서 근무를 고치면 위반·통계·원티드 결과가 바로 바뀝니다. <b>[내려받기만]</b> 또는 <b>[내려받고 메일 보내기]</b>(받는 주소는 바꿀 수 있음, 여러 명은 쉼표)를 고릅니다.</li>' +
        '</ol>') +
      sec('칸 고치기',
        '<ul><li>칸을 누르면 코드 단추가 뜹니다. 누르면 바로 저장됩니다.</li>' +
        '<li>원티드로 확정된 칸은 <b>원티드 순위</b>(1·2·3)를 먼저 고르고 코드를 누르세요. 글자 색이 바뀝니다.</li>' +
        '<li>[지우기]는 빈 칸으로 만듭니다. 빈 칸은 다음 자동 편성 때 채워집니다.</li>' +
        '<li><b>[붙여넣기로 입력]</b>: 국방망 PC 등에서 고친 근무표를 한 번에 넣습니다. 엑셀에서 표를 복사해 붙여 넣거나, 사진만 있으면 Claude에게 사진을 보내 받은 글자를 붙여 넣으세요. [미리 보기]로 바뀌는 칸을 확인한 뒤 넣습니다 (넣기 전 버전 자동 저장).</li>' +
        '<li>맨 왼쪽 회색 5칸은 <b>지난달 마지막 5일</b>입니다. 연속 근무·밤번 뒤 휴무 검사에 쓰입니다.</li></ul>') +
      sec('글자색·배경색 뜻',
        '<div class="legend" style="font-size:13px">' +
        '<span><b style="color:#1155cc">D</b>파란 글씨 = 자동 편성 (다시 돌리면 바뀜)</span>' +
        '<span><b>D</b>검정 = 직접 넣은 칸 (안 바뀜)</span>' +
        '<span><b style="color:#cc0000">휴</b>빨강 = 원티드 1순위</span><span><b style="color:#0b5394">휴</b>남색 = 2순위</span><span><b style="color:#38761d">휴</b>초록 = 3순위</span>' +
        '<span><b style="color:#ff0000;font-weight:700">N</b>밤번</span>' +
        '<span><b style="background:#ffff00">1</b>콜대기·청</span><span><b style="background:#c9daf8">정</b>휴가</span><span><b style="background:#b6d7a8">교</b>교육·입/출/역</span><span><b style="background:#999999">파</b>파견</span>' +
        '</div>') +
      sec('원티드 탭 vs 근무표 칸에 직접 넣기',
        '<ul><li><b>근무표 칸에 직접</b> = 무조건 지킴. 확정된 휴가·휴무·근무.</li>' +
        '<li><b>원티드 탭</b> = 가능하면 지킴. 다른 규칙(필요 인원, 밤번 간격 등)과 부딪히면 못 들어줄 수 있습니다. 1순위 &gt; 금지 &gt; 2순위 &gt; 3순위 순으로 지킵니다.</li>' +
        '<li>원티드 탭 코드는 D·E·N·휴, 여러 개면 쉼표(예: 휴,N). "금지"는 그날 그 근무를 빼 달라는 뜻입니다.</li>' +
        '<li>원티드를 고친 뒤에는 자동 편성을 다시 돌려야 반영됩니다.</li>' +
        '<li><b>신청 링크</b>는 로그인 없이 열립니다 (구글 폼 대신). 신청 페이지 위쪽 [👀 모두의 원티드] 탭에서 모두의 원티드(사유·하고 싶은 말 포함)와 겹치는 날(⚠)을 볼 수 있습니다. 같은 사람이 여러 번 내면 "여러 번 냄"으로 표시되니 마지막 것만 넣고 나머지는 삭제하세요.</li>' +
        '<li>다음 달 원티드는 미리 받아 둘 수 있고, [다음 달 근무표 시작] 뒤에 표에 넣을 수 있습니다.</li></ul>') +
      sec('다음 달 준비 (명단·원티드·최종본을 한 화면에서)',
        '<ol><li><b>다음 달 준비</b> 탭 → [○월 준비 시작]: 이번 달 명단에서 전출·전역자를 뺀 다음 달 명단이 만들어집니다.</li>' +
        '<li><b>사진 올리기</b>: ① <b>[명단 사진 올리기]</b>, ③ <b>[RN 사진 올리기]·[AN 사진 올리기]</b>로 올리면 Friday가 읽어 미리 보기를 띄웁니다. 확인 후 넣습니다. (테스트 창에서 넣은 것은 실제 근무표에 저장되지 않습니다)</li>' +
        '<li><b>① 명단·grade</b>: 전입자 추가, grade 변경, 삭제. "말로 입력" 칸에 "박서준 10~14일 교육"처럼 적으면 기간이 들어갑니다.</li>' +
        '<li><b>② 원티드 받기</b> → [원티드 링크 만들기 · 명단 공개]: 신청 페이지 이름 목록이 올라가고 단톡방 문구가 복사됩니다.</li>' +
        '<li><b>③ 이번 달 최종본</b>: [RN/AN 사진 올리기]로 RN·AN을 넣습니다. 마지막 5일이 다음 달 "전월 말"이 됩니다.</li>' +
        '<li>다 되면 [다음 달 근무표 시작]으로 넘어갑니다. 준비 담당자로 지정된 사람과 관리자만 고칠 수 있습니다.</li></ol>') +
      sec('Friday (AI 비서)',
        '<ul><li><b>💬 Friday에게 말하기</b> (RN/AN 근무표 탭): "15일 N이 한 명 부족해", "김지현 20일 휴로", "이재영 일직 한 번만"처럼 말하면 바꿀 칸을 분홍 테두리로 보여 줍니다. [이대로 넣기]를 눌러야 들어갑니다. 편성 방식 자체를 바꾸는 요청은 관리자에게 피드백으로 보냅니다.</li>' +
        '<li><b>❓ Friday에게 묻기</b> (화면 맨 위, 어느 탭에서나): 사용법을 물으면 답하고 [그 메뉴로 가기]로 데려다줍니다.</li>' +
        '<li><b>📷 사진으로 입력</b> (RN/AN 근무표 탭): 손으로 고친 근무표 사진을 올리고 똑바로 세운 뒤 [읽기]를 누르면 Friday가 읽고 표의 합계와 맞춰 봅니다. 안 맞는 사람만 확인하고 [확인하고 넣기]를 누르세요. 넣은 뒤 [↩ 되돌리기]도 됩니다.</li>' +
        '<li><b>사진 읽기</b> (다음 달 준비): 명단·최종본 사진을 Friday가 읽어 미리 보기를 보여 줍니다.</li>' +
        '<li>Friday 대화는 근무표 편성 로직 발전을 위해 관리자(윤성님)에게 전달됩니다. 한 달 사용 한도가 있어 넘으면 다음 달까지 멈춥니다.</li></ul>') +
      sec('자동 편성이 지키는 것',
        '<p class="note" style="margin-top:0">자세한 순서와 점수는 <b>편성 로직</b> 탭에 있습니다. 요약하면:</p>' +
        '<ul><li>무조건: RN 매일 밤번에 시니어(선임 그룹) 1명</li><li>최우선: 근무 시간대별 필요 인원, 휴일 그룹 구성</li>' +
        '<li>반드시: D→E→N 순서, 밤번 뒤 2일 휴무, 밤번 사이 ' + NIGHT_GAP + '일 이상, 4일 이상 연속 근무 뒤 휴무 2일, 휴무 개수, 휴일 1비·E비</li>' +
        '<li>되도록: 원티드, 밤번·휴일 근무 고르게</li></ul>' +
        '<p class="note">위반이 남으면 한 번 더 돌리거나 손으로 고치세요. 돌릴 때마다 결과가 조금씩 다릅니다.</p>') +
      sec('여럿이 같이 쓸 때',
        '<ul><li>고친 내용은 바로 저장되어 다른 사람 화면에도 반영됩니다. 다른 사람이 고친 걸 보려면 위쪽 <b>[새로고침]</b>을 누르세요.</li>' +
        '<li>두 사람이 동시에 같은 표를 고치면 먼저 저장된 쪽이 남고, 늦은 쪽에는 "다시 불러옵니다" 안내가 뜹니다. 방금 고친 칸만 다시 넣으면 됩니다.</li>' +
        '<li>누가(아이디) 언제 어느 칸을 무엇에서 무엇으로 바꿨는지는 <b>변경 기록</b> 탭에 남습니다.</li></ul>') +
      sec('버전 기록 (실수했을 때 되돌리기)',
        '<ul><li>창을 열고 처음 고치려고 하면 <b>"지금 상태를 버전으로 저장할까요?"</b> 창이 뜹니다. [버전 저장하고 고치기]를 누르면 고치기 전 상태가 저장됩니다.</li>' +
        '<li>자동 편성·자동 편성 지우기·백업 덮어쓰기·다음 달 시작 직전에는 묻지 않고 <b>자동으로</b> 저장됩니다.</li>' +
        '<li>중요한 수기 조정을 끝냈으면 <b>버전 기록</b> 탭에서 메모를 적고 [지금 상태를 버전으로 저장]을 눌러 두세요.</li>' +
        '<li>실수했으면 <b>버전 기록</b> 탭에서 원하는 시각의 [되돌리기]. 설정·RN·AN·원티드가 모두 그때로 돌아갑니다. 되돌리기 직전 상태도 자동 저장되니 되돌린 것을 다시 되돌릴 수 있습니다.</li>' +
        '<li>버전은 근무표와 같은 저장소(Supabase)에 저장되고, 로그인한 사람만 볼 수 있습니다.</li></ul>') +
      sec('다음 달로 넘어갈 때',
        '<ul><li><b>설정 → [다음 달 근무표 시작]</b>: 지금 달은 보관되고, 같은 인원으로 빈 근무표가 만들어집니다. 이번 달 마지막 5일은 "전월 말"로 옮겨집니다.</li>' +
        '<li>원티드 표는 비워집니다. 전출·전역(출·역)한 사람은 자동으로 빠지고, 전입자는 [인원 편집]으로 넣으세요.</li>' +
        '<li>만약을 위해 가끔 <b>설정 → [백업 파일 내려받기]</b>를 해 두세요. 백업 파일에는 이름이 들어 있으니 공용 PC에 두지 마세요.</li></ul>') +
      sec('잘 안 될 때',
        '<ul><li><b>"계속할까요?" 창 없이 아무 일도 안 일어남</b>: 확인 창을 막는 브라우저입니다. 크롬이나 엣지로 여세요.</li>' +
        '<li><b>자동 편성 중 멈춘 것 같음</b>: 남은 시간이 0이 될 때까지 기다리세요. 창을 닫거나 새로고침하면 처음부터 다시 해야 합니다.</li>' +
        '<li><b>다른 사람이 고친 게 안 보임</b>: [새로고침]을 누르세요.</li>' +
        '<li><b>로그인이 안 됨</b>: 아이디(이메일)와 비밀번호를 확인하세요. 계정은 관리자가 Supabase에서 만듭니다.</li>' +
        '<li><b>비밀번호 바꾸기</b>: 로그인 뒤 위쪽 [비밀번호 변경]. 처음 받은 임시 비밀번호는 꼭 바꿔 주세요.</li>' +
        '<li><b>비밀번호를 잊음</b>: 로그인 화면에 이메일을 넣고 [비밀번호를 잊었어요] → 메일의 링크를 누르면 새 비밀번호를 정하는 창이 뜹니다. 메일이 안 오면 관리자에게 초기화를 부탁하세요.</li></ul>');
  }

  // ---------------------------------------------------------------- 따라하기
  const TOUR = [
    { tab: 'RN', sel: '#tabs', title: '위쪽 탭', text: '근무표, 원티드, 검사결과, 설정 등이 탭으로 나뉘어 있습니다. 누르면 화면이 바뀝니다.' },
    { tab: 'RN', sel: 'table.grid td.cell[data-d]', title: '칸 고치기', text: '근무표 칸을 누르면 코드 단추가 뜹니다. 지금 아무 칸이나 눌러 보세요 (닫기를 누르면 그대로).<br>확정된 원티드는 [원티드 순위]를 고르고 코드를 누르면 색 글씨로 들어가고, 자동 편성이 바꾸지 않습니다.' },
    { tab: 'RN', sel: '.legend', title: '글자색 뜻', text: '파란 글씨 = 자동 편성, 검정 = 직접 넣음, 빨강·남색·초록 = 원티드 1·2·3순위.<br>자동 편성을 다시 돌리면 <b>파란 글씨만</b> 바뀝니다.' },
    { tab: 'RN', sel: '[data-act="staff"]', title: '인원 편집', text: '전입·전출, 그룹(시니어·중간·막내), 선임·차선임을 여기서 고칩니다.' },
    { tab: 'wish', sel: '#view .card', title: '원티드 받기', text: '받을 달을 고르면 신청 링크가 나옵니다. [단톡방 문구 복사]를 눌러 단톡방에 붙여 넣으세요.<br>낸 원티드는 아래 "받은 원티드"에 모이고, [표에 넣기]를 누르면 원티드 표로 들어갑니다.' },
    { tab: 'wish', sel: '#wishTable', title: '원티드 표', text: '자동 편성이 실제로 쓰는 목록입니다. 칸을 바로 고치면 저장됩니다.<br>[줄 추가]로 직접 넣을 수도 있습니다.' },
    { tab: 'rules', sel: '#view', title: '규칙·예외', text: '같이 근무하면 안 되는 짝, 일직 횟수, 대학원·임부 같은 개인 예외를 적습니다. 다음 자동 편성부터 적용됩니다.' },
    { tab: 'RN', sel: '[data-act="generate"]', title: '자동 편성', text: '누르면 파란 글씨 칸을 지우고 새로 짭니다 (약 1분, 남은 시간 표시). 직접 넣은 칸과 원티드는 그대로입니다.<br>끝나면 점검 결과 창이 뜨고, 마음에 안 드는 줄은 체크해서 <b>관리자에게 보낼</b> 수 있습니다.' },
    { tab: 'RN', sel: '[data-act="check"]', title: '규칙 검사', text: '문제가 있는 칸에 빨간 테두리가 생깁니다. 마우스를 올리면 이유가 보입니다.' },
    { tab: 'check', sel: '#view', title: '검사결과', text: 'RN·AN 문제를 한눈에 봅니다. 줄을 누르면 해당 근무표로 갑니다.' },
    { tab: 'RN', sel: '[data-act="xlsx"]', title: 'xlsx 내려받기', text: 'RN·AN·원티드·검사결과·편성 로직 5개 탭이 든 파일이 받아집니다. 메일에 첨부하세요.' },
    { tab: 'settings', sel: '#view .card:nth-of-type(4)', title: '다음 달 시작', text: '한 달이 끝나면 여기서 다음 달 근무표를 시작합니다. 지금 달은 보관됩니다.' },
    { tab: 'ver', sel: '#view', title: '버전 기록', text: '실수했을 때 되돌리는 곳입니다. 자동 편성 직전 등에는 자동으로 저장되고, 직접 메모를 달아 저장할 수도 있습니다.<br>[되돌리기]를 누르면 그때 상태로 돌아갑니다.' },
    { tab: 'log', sel: '#view', title: '변경 기록', text: '누가(아이디) 언제 어느 칸을 바꿨는지 한 줄씩 남습니다.' },
    { tab: 'fb', sel: '#view', title: '피드백', text: '자동 편성 뒤 [관리자에게 보내기]로 들어온 의견이 모입니다. 관리자가 보고 편성 규칙을 고칩니다. 새 것이 있으면 탭에 숫자가 뜹니다.' },
    { tab: 'RN', sel: '#btnReload', title: '새로고침', text: '다른 사람이 고친 내용을 불러옵니다. 여럿이 같이 쓸 때 눌러 주세요.' },
    { tab: 'help', sel: '#tabs button[data-tab="help"]', title: '끝', text: '자세한 설명은 [사용 설명서] 탭에 있습니다. 위쪽 [따라하기] 버튼으로 언제든 다시 볼 수 있습니다.' },
  ];
  const tour = { on: false, i: 0, spot: null, box: null };
  function startTour() {
    closePicker();
    tour.on = true; tour.i = 0;
    if (!tour.spot) {
      tour.spot = document.createElement('div'); tour.spot.className = 'tour-spot'; document.body.appendChild(tour.spot);
      tour.box = document.createElement('div'); tour.box.className = 'tour-box'; document.body.appendChild(tour.box);
      tour.box.addEventListener('click', e => {
        const b = e.target.closest('[data-tour]'); if (!b) return;
        const a = b.dataset.tour;
        if (a === 'end') endTour();
        else { tour.i += a === 'next' ? 1 : -1; if (tour.i >= TOUR.length) endTour(); else showTour(); }
      });
      window.addEventListener('resize', () => { if (tour.on) placeTour(); });
      window.addEventListener('scroll', () => { if (tour.on) placeTour(); }, true);
    }
    showTour();
  }
  function endTour() {
    tour.on = false;
    if (tour.spot) { tour.spot.style.display = 'none'; tour.box.style.display = 'none'; }
    try { localStorage.setItem('afch-roster:tourDone', '1'); } catch (e) { /* 저장 안 돼도 됨 */ }
  }
  function showTour() {
    const st = TOUR[tour.i];
    if (S.tab !== st.tab) { S.tab = st.tab; closePicker(); render(); }
    const t = document.querySelector(st.sel) || $('#view');
    t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    tour.box.innerHTML = '<div class="tour-step">' + (tour.i + 1) + ' / ' + TOUR.length + '</div><div class="tour-title">' + st.title + '</div><div>' + st.text + '</div>' +
      '<div class="bar" style="margin:12px 0 0"><button data-tour="end">그만</button><span class="sp"></span>' +
      (tour.i ? '<button data-tour="prev">이전</button>' : '') +
      '<button class="primary" data-tour="next">' + (tour.i === TOUR.length - 1 ? '끝내기' : '다음') + '</button></div>';
    tour.spot.style.display = 'block'; tour.box.style.display = 'block';
    placeTour();
  }
  function placeTour() {
    if (!tour.on) return;
    const st = TOUR[tour.i];
    const t = document.querySelector(st.sel) || $('#view');
    const r = t.getBoundingClientRect(), pad = 4;
    const vh = window.innerHeight, vw = window.innerWidth;
    const top = Math.max(0, r.top - pad), left = Math.max(0, r.left - pad);
    const h = Math.min(vh - top, r.height + pad * 2), w = Math.min(vw - left, r.width + pad * 2);
    Object.assign(tour.spot.style, { top: top + 'px', left: left + 'px', width: w + 'px', height: h + 'px' });
    const bw = Math.min(340, vw - 16);
    tour.box.style.width = bw + 'px';
    const bh = tour.box.offsetHeight;
    let bt = top + h + 10, bl = Math.min(vw - bw - 8, Math.max(8, left));
    if (h > vh * 0.5) { bt = Math.min(vh - bh - 8, Math.max(8, top) + 60); bl = vw - bw - 24; }   // 큰 영역은 오른쪽 위에
    else {
      if (bt + bh > vh - 8) bt = top - bh - 10;
      if (bt < 8) bt = Math.max(8, vh - bh - 8);
    }
    tour.box.style.top = bt + 'px'; tour.box.style.left = bl + 'px';
  }

  // ---------------------------------------------------------------- 근무표
  function cellStyle(code, meta) {
    const bg = CODE_COLORS[code] || '';
    let color = META_FONT[meta] || '#000000', weight = '';
    if (code === 'N') { color = N_FONT; weight = 'font-weight:700;'; }
    return (bg ? 'background:' + bg + ';' : '') + 'color:' + color + ';' + weight;
  }

  function checkIndex(type) {
    const idx = { cell: {}, name: {}, day: {} };
    (S.check[type] || []).forEach(f => {
      const k = f.row - LAYOUT.firstStaffRow;
      const put = (o, key) => { (o[key] = o[key] || []).push(f); };
      if (f.row === LAYOUT.weekdayRow) put(idx.day, f.col - LAYOUT.firstDayCol);
      else if (f.col === LAYOUT.nameCol) put(idx.name, k);
      else if (f.col >= LAYOUT.prevCol) put(idx.cell, k + ':' + (f.col - LAYOUT.firstDayCol));
    });
    return idx;
  }
  const lvClass = list => (list.some(f => f.level === '위반') ? 'bad' : 'warn');
  const tip = list => esc(list.map(f => '[' + f.level + '] ' + f.rule + ': ' + f.msg).join('\n'));

  function rosterView(type) {
    const ro = S.rosters[type];
    const days = monthDays();
    const n = days.length;
    const ci = checkIndex(type);
    const found = S.check[type];
    const hardN = found ? found.filter(f => f.level === '위반').length : 0;
    const warnN = found ? found.length - hardN : 0;
    ntcLoad();
    let h = ntcWarn([type]) + '<div class="bar">' +
      '<button data-act="check" data-type="' + type + '">규칙 검사</button>' +
      '<button data-act="clearAuto" data-type="' + type + '">자동 편성 지우기</button>' +
      '<button class="primary" data-act="generate" data-type="' + type + '">' + type + ' 자동 편성</button>' +
      '<button class="primary" data-act="chat" data-type="' + type + '" title="예: 15일 N이 한 명 부족해 / 김지현 20일 휴로 / 이재영 일직 한 번만">💬 Friday에게 말하기</button>' +
      '<button data-act="staff" data-type="' + type + '">인원 편집</button>' +
      '<button data-act="paste" data-type="' + type + '" title="엑셀에서 복사한 표나, 사진을 Claude가 읽어 준 글자를 붙여 넣어 한 번에 입력">붙여넣기로 입력</button>' +
      '<button data-act="photo" data-type="' + type + '" title="고친 근무표 사진을 올리면 Friday가 읽어 바뀌는 칸을 보여 줍니다">📷 사진으로 입력</button>' +
      '<button data-act="xlsx">xlsx 내려받기</button>' +
      (isAdmin() ? '<button data-act="notice" data-type="' + type + '" title="지금 표를 원티드 신청 화면의 [📅 근무표]에 올립니다">📢 공지하기</button>' : '') +
      '<span class="sp"></span>' +
      (found ? '<span><span class="lv-위반">위반 ' + hardN + '</span> · <span class="lv-주의">주의 ' + warnN + '</span></span>' : '<span class="note">규칙 검사를 누르면 문제 칸에 빨간 테두리가 생깁니다</span>') +
      '</div>';
    h += '<div class="legend" style="margin-bottom:8px">' +
      '<span><b style="color:#1155cc">D</b>파란 글씨 = 자동 편성</span><span><b>D</b>검정 = 직접 입력</span>' +
      '<span><b style="color:#cc0000">휴</b>원티드 1순위</span><span><b style="color:#0b5394">휴</b>2순위</span><span><b style="color:#38761d">휴</b>3순위</span>' +
      '<span>칸을 누르면 코드를 고를 수 있습니다</span></div>';
    // 공휴일 자료가 없는 해면 휴일이 토·일만 잡히므로 크게 알림 (2027년 1월 1일 평일 사고 재발 방지)
    if (!holTableHas(S.config.year)) h += '<div class="card lv-위반" style="padding:8px 12px">⚠ ' + S.config.year + '년 공휴일 자료가 없어 <b>토·일만 휴일</b>로 잡혀 있습니다. [설정] → 공휴일에서 이 달 공휴일을 직접 넣어 주세요.</div>';
    if (!ro.staff.length) return h + '<div class="card">아직 인원이 없습니다. [인원 편집]으로 사람을 넣거나 [설정]에서 데이터를 가져오세요.</div>';

    h += '<div class="mobile-hint">표를 손가락으로 좌우·위아래로 밀어 보세요 → (이름 칸은 고정)</div>';
    h += '<div class="gridwrap"><table class="grid"><thead>';
    // 1행 날짜
    h += '<tr><th class="stick" style="min-width:52px">그룹</th><th class="stick2" style="left:52px;min-width:150px">이름</th>';
    for (let i = 0; i < 5; i++) h += '<th class="note">' + (i - 5) + '</th>';
    days.forEach((x, d) => { const c = ci.day[d]; h += '<th class="' + (x.holiday ? 'hol ' : '') + (c ? 'bad' : '') + '"' + (c ? ' title="' + tip(c) + '"' : '') + '>' + x.day + '</th>'; });
    h += '<th>휴무</th><th>N</th><th>휴일</th></tr>';
    // 2행 요일
    h += '<tr><th class="stick"></th><th class="stick2" style="left:52px">전월 말 →</th>';
    for (let i = 0; i < 5; i++) h += '<th></th>';
    days.forEach(x => { h += '<th class="' + (x.holiday ? 'hol' : '') + '"' + (x.holName ? ' title="' + esc(x.holName) + '"' : '') + '>' + WEEKDAY_KO[x.weekday] + '</th>'; });
    h += '<th></th><th></th><th></th></tr>';
    // 3행 평일·휴일
    h += '<tr><th class="stick"></th><th class="stick2" style="left:52px"></th>';
    for (let i = 0; i < 5; i++) h += '<th></th>';
    // 눌러서 휴일↔평일 바꾸기 (바꾼 날은 점선 테두리 + ✎)
    days.forEach((x, d) => { h += '<th class="' + (x.holiday ? 'hol' : '') + '" data-act="dayKind" data-d="' + d + '" style="font-size:11px;cursor:pointer;' + (x.changed ? 'outline:2px dashed #e07a00;outline-offset:-2px;' : '') + '" title="' + esc((x.holName ? x.holName + ' · ' : '') + '눌러서 ' + (x.holiday ? '평일' : '휴일') + '로 바꾸기') + '">' + (x.holiday ? '휴일' : '평일') + (x.changed ? '✎' : '') + '</th>'; });
    h += '<th></th><th></th><th></th></tr></thead><tbody>';

    let lastGroup = null;
    ro.staff.forEach((p, k) => {
      const nameIss = ci.name[k];
      h += '<tr class="' + (lastGroup !== null && p.group !== lastGroup ? 'grp' : '') + '">';
      lastGroup = p.group;
      h += '<td class="stick">' + esc(p.group) + '</td>';
      h += '<td class="stick2 ' + (nameIss ? lvClass(nameIss) : '') + '" style="left:52px"' + (nameIss ? ' title="' + tip(nameIss) + '"' : '') + '>' +
        esc(p.name) + (p.role ? ' <span class="cnt">' + esc(p.role) + '</span>' : '') + '</td>';
      for (let i = 0; i < 5; i++) {
        const c = p.prev[i] || '', iss = ci.cell[k + ':' + (i - 5)];
        h += '<td class="cell prev ' + (iss ? lvClass(iss) : '') + '" data-k="' + k + '" data-p="' + i + '"' + (iss ? ' title="' + tip(iss) + '"' : '') + ' style="' + (c === 'N' ? 'color:' + N_FONT + ';font-weight:700' : '') + '">' + esc(c) + '</td>';
      }
      let off = 0, nN = 0, hw = 0;
      for (let d = 0; d < n; d++) {
        const c = p.codes[d] || '', m = p.meta[d] || '', x = days[d], iss = ci.cell[k + ':' + d];
        if (isOffDay(c, x.holiday)) off++;
        if (c === 'N') nN++;
        if (x.holiday && isHolidayWork(c)) hw++;
        h += '<td class="cell ' + (x.holiday ? 'hol ' : '') + (iss ? lvClass(iss) : '') + '" data-k="' + k + '" data-d="' + d + '"' +
          (iss ? ' title="' + tip(iss) + '"' : '') + ' style="' + cellStyle(c, m) + '">' + esc(c) + '</td>';
      }
      h += '<td class="cnt">' + off + '</td><td class="cnt">' + nN + '</td><td class="cnt">' + hw + '</td></tr>';
    });
    // 일별 집계
    const sumRow = (label, fn, needFn) => {
      let r = '<tr class="sum"><td class="stick"></td><td class="stick2" style="left:52px">' + label + '</td><td colspan="5"></td>';
      for (let d = 0; d < n; d++) {
        const cnt = ro.staff.filter(p => p.group !== '실습' && fn(p.codes[d] || '')).length;
        const need = needFn(days[d]);
        r += '<td class="' + (days[d].holiday ? 'hol ' : '') + (need && cnt < need ? 'short' : '') + '">' + cnt + '</td>';
      }
      return r + '<td colspan="3"></td></tr>';
    };
    const nd = S.config.need, H = x => (x.holiday ? 1 : 0);
    if (type === 'RN') {
      h += sumRow('낮번 (D·C·1·1비)', isDayShift, x => nd.rnDay[H(x)]);
      h += sumRow('초번 (E 계열)', isEveShift, x => nd.rnEveMin[H(x)]);
      h += sumRow('밤번 (N)', c => c === 'N', x => Math.min(nd.rnNight[H(x)], (nd.rnNightMin || nd.rnNight)[H(x)]));
    } else {
      h += sumRow('낮번', isDayShift, x => nd.anDay[H(x)]);
      h += sumRow('초번', isEveShift, x => nd.anEve[H(x)]);
      h += sumRow('밤번', c => c === 'N', x => nd.anNight[H(x)]);
    }
    h += '</tbody></table></div>';
    return h;
  }

  // 칸 고르기
  let pickerEl = null;
  function closePicker() { if (pickerEl) { pickerEl.remove(); pickerEl = null; if (pres.me) presMove(null); } }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePicker(); });

  $('#view').addEventListener('click', e => {
    const act = e.target.closest('[data-act]');
    if (act) { onAction(act.dataset.act, act); return; }
    const td = e.target.closest('td.cell');
    if (td && gridType()) { if (editAsked) openPicker(td); else beforeEdit().then(() => { if (document.body.contains(td)) openPicker(td); }); return; }
  });

  // 지금 화면의 근무표 종류: RN·AN 탭, 또는 [⭐ 할 일]의 RN·AN 편성 단계
  function gridType() { return S.tab === 'RN' || S.tab === 'AN' ? S.tab : S.tab === 'todo' && S.todoType ? S.todoType : ''; }
  function openPicker(td) {
    closePicker();
    const type = gridType(), k = Number(td.dataset.k);
    if (!type) return;
    const isPrev = td.dataset.p !== undefined;
    const d = isPrev ? Number(td.dataset.p) : Number(td.dataset.d);
    const p = S.rosters[type].staff[k];
    const cur = isPrev ? p.prev[d] : p.codes[d];
    const curMeta = isPrev ? '' : p.meta[d];
    if (pres.me) presMove(type + ':' + k + ':' + (isPrev ? 'p' : 'd') + d);
    const el = document.createElement('div');
    el.className = 'picker';
    el.innerHTML = '<div class="title">' + esc(p.name) + ' · ' + (isPrev ? '전월 ' + (d - 5) + '일' : (d + 1) + '일') + ' (지금: ' + esc(cur || '빈 칸') + ')</div>' +
      '<div class="codes">' + CODE_LIST.map(c => '<button data-code="' + esc(c) + '" style="' + cellStyle(c, '') + '">' + esc(c) + '</button>').join('') + '</div>' +
      (isPrev ? '' : '<div class="row"><span class="note">원티드 순위</span>' +
        ['', '1', '2', '3'].map(r => '<label><input type="radio" name="rk" value="' + r + '"' + ((curMeta === r || (r === '' && (curMeta === '' || curMeta === 'a'))) ? ' checked' : '') + '> ' + (r ? r + '순위' : '없음') + '</label>').join(' ') + '</div>') +
      '<div class="row"><button data-code="">지우기 (빈 칸)</button><span class="sp"></span><button data-close="1">닫기</button></div>';
    document.body.appendChild(el);
    const r = td.getBoundingClientRect();
    const left = Math.max(4, Math.min(window.innerWidth - el.offsetWidth - 8, r.left - 120));
    const top = r.bottom + 6 + 280 > window.innerHeight ? Math.max(4, r.top - 290) : r.bottom + 6;
    el.style.left = left + 'px'; el.style.top = top + 'px';
    el.addEventListener('click', ev => {
      if (ev.target.closest('[data-close]')) { closePicker(); return; }
      const b = ev.target.closest('button[data-code]');
      if (!b) return;
      const code = b.dataset.code;
      const rk = el.querySelector('input[name=rk]:checked');
      const meta = code && rk ? rk.value : '';
      setCell(type, k, d, isPrev, code, meta);
      closePicker();
    });
    pickerEl = el;
  }
  document.addEventListener('mousedown', e => { if (pickerEl && !pickerEl.contains(e.target) && !e.target.closest('td.cell')) closePicker(); });

  function setCell(type, k, d, isPrev, code, meta) {
    const p = S.rosters[type].staff[k];
    const old = isPrev ? p.prev[d] : p.codes[d];
    if (isPrev) p.prev[d] = code; else { p.codes[d] = code; p.meta[d] = code ? meta : ''; }
    log(type, p.name + ' ' + (isPrev ? '전월 ' + (d - 5) : (d + 1)) + '일 ' + (old || '빈칸') + ' → ' + (code || '빈칸') + (meta ? ' (' + meta + '순위)' : ''));
    markDirty(type);
    if (S.check[type]) S.check[type] = checkRoster(buildInput(type));
    render();
  }

  // ---------------------------------------------------------------- 버튼
  const EDIT_ACTS = ['staff', 'addWish', 'delWish', 'addRule', 'delRule', 'addHoliday', 'delHoliday', 'inboxAdd', 'inboxAll', 'todoWishIn', 'todoWishUndo', 'wishSend', 'wishUnsend', 'decLow', 'decUndo', 'todoUndo'];
  async function onAction(act, el) {
    const type = el.dataset.type;
    if (EDIT_ACTS.indexOf(act) >= 0 && !editAsked) await beforeEdit();
    if (act === 'check') { runCheck(type); render(); toast(type + ' 검사: 위반 ' + S.check[type].filter(f => f.level === '위반').length + '건'); }
    else if (act === 'snapNow') {
      const label = ($('#snapLabel') && $('#snapLabel').value.trim()) || '직접 저장';
      busy('버전 저장 중…'); try { if (await snapshot(label)) toast('버전을 저장했습니다.'); } finally { idle(); }
      render();
    }
    else if (act === 'snapRestore') restoreSnap(el.dataset.key);
    else if (act === 'clearAuto') {
      if (!confirm(type + ' 근무표에서 자동 편성(파란 글씨) 칸만 지웁니다. 직접 넣은 칸과 원티드는 그대로입니다.')) return;
      busy('버전 저장 중…'); try { await snapshot(type + ' 자동 편성 지우기 직전'); } finally { idle(); }
      const n = clearAuto(type); log(type, '자동 편성 지우기 (' + n + '칸)'); markDirty(type); S.check[type] = null; render();
    }
    else if (act === 'generate') generate(type, GEN_SEC);
    else if (act === 'fbReload') fbView();
    else if (act === 'fbDone') fbSetDone(el.dataset.key, el.dataset.done === '1');
    else if (act === 'fbCopy') fbCopy();
    else if (act === 'frReload') fridayView();
    else if (act === 'frCopy') frCopy();
    else if (act === 'frFilter') { S.frFilter = el.dataset.f || ''; fridayView(); }
    else if (act === 'fbJson') fbJson();
    else if (act === 'staff') staffEditor(type);
    else if (act === 'paste') pasteDialog(type);
    else if (act === 'chat') chatDialog(type);
    else if (act === 'photo') photoDialog(type, el.dataset.what);
    else if (/^(prep|role)/.test(act)) prepAction(act, el);
    else if (act === 'xlsx') exportXlsx();
    else if (act === 'notice') noticeDialog(type);
    else if (act === 'ntcRepub') {
      const t = el.dataset.type, s = ntcState(t);
      if (!confirm(S.config.month + '월 ' + t + ' 근무표를 지금 모습으로 다시 공지할까요?' + (s && s.ch ? '\n\n바뀐 칸 ' + s.ch.length + '개가 간호사 화면에 반영됩니다.' : ''))) return;
      await ntcPub([t], '다시 공지'); render();
    }
    else if (act === 'checkAll') { TYPES.forEach(runCheck); render(); }
    else if (act === 'goto') { S.tab = el.dataset.type; render(); }
    else if (act === 'addWish') { S.wishes.push({ name: '', day: '', kind: '희망', code: '휴', rank: 3, note: '' }); markDirty('wishes'); render(); }
    else if (act === 'delWish') { const i = Number(el.dataset.i); const w = S.wishes.splice(i, 1)[0]; log('wishes', '원티드 삭제: ' + w.name + ' ' + w.day + '일 ' + w.kind + ' ' + w.code); markDirty('wishes'); render(); }
    else if (act === 'addRule') { addRuleRow(el.dataset.list); }
    else if (act === 'delRule') { S.config[el.dataset.list].splice(Number(el.dataset.i), 1); markDirty('config'); render(); }
    else if (act === 'dayKind') dayKindToggle(Number(el.dataset.d));
    else if (act === 'addHoliday') { S.config.holidays.push({ date: '', name: '' }); markDirty('config'); render(); }
    else if (act === 'delHoliday') { S.config.holidays.splice(Number(el.dataset.i), 1); markDirty('config'); render(); }
    else if (act === 'tour') startTour();
    else if (act === 'inboxMonth') { S.inboxMonth = el.dataset.m; S.inboxPicked = true; render(); }
    else if (act === 'inboxReload') loadInbox();
    else if (act === 'wishReset') wishReset();
    else if (act === 'wishText') wishTextRead(el.dataset.only === '1');
    else if (act === 'wishTextSkip') { const src = S.dec ? S.dec.inbox : []; await friMark(wishTexts(src), 0, 0); log('wishes', 'Friday: 바뀐 3순위 글은 안 읽고 둠'); render(); }
    else if (act === 'wishSend') wishSend(false);
    else if (act === 'wishUnsend') wishUnsend();
    else if (/^dec[A-Z]/.test(act)) decAction(act, el);
    else if (act === 'msgDone' || act === 'msgDel' || act === 'msgAll') msgAct(act, el.dataset.id, el.dataset.v);
    else if (/^chat(All|Reload|Send|Hide|Del|Block|Unblock)$/.test(act)) chatAct(act, el.dataset.id, el.dataset.v, el);
    else if (act === 'wishUndo') wishUndo(el.dataset.key);
    else if (act === 'wishMiss') wishMiss(Number(el.dataset.i));
    else if (act === 'wishHit') wishHit(Number(el.dataset.i));
    else if (act === 'missDel') missDel(el.dataset.id);
    else if (act === 'copyLink') copyText(wishLink(S.inboxMonth), '링크를 복사했습니다.');
    else if (act === 'copyMsg') {
      const mk = S.inboxMonth, pub = !S.wishPub || S.wishPub[mk] !== false;   // 마감·공개 여부는 loadInbox에서 미리 읽어 둠
      copyText(wishMsg(mk), pub ? '단톡방 문구를 복사했습니다.' : '복사했습니다. 단, 아직 명단 공개 전이라 신청이 닫혀 있습니다 — [다음 달 준비] ②에서 링크를 만들어 주세요.');
    }
    else if (act === 'inboxAdd') inboxAdd([el.dataset.id]);
    else if (act === 'testOpen') {
      const w = window.open('', 'afch-test');   // 팝업 차단을 피하려고 먼저 창을 열고, 복사가 끝나면 주소를 넣음
      busy('테스트용으로 복사하는 중…');
      try { await flush(); const n = await testCopy(store); if (w) w.location.href = location.pathname + '?test=1'; else location.href = location.pathname + '?test=1'; toast('테스트 창을 열었습니다 (원티드 ' + n + '건 복사).'); }
      catch (e) { if (w) w.close(); toast('테스트 모드를 열지 못했습니다: ' + e.message); } finally { idle(); }
    }
    else if (act === 'inboxAll') await inboxAllAdd();
    else if (/^todo/.test(act)) todoAction(act, el);
    else if (act === 'inboxDel') {
      const x = (S.inbox || []).find(r => String(r.id) === String(el.dataset.id)); if (!x) return;
      if (!confirm(x.name + '님이 낸 원티드를 받은 목록에서 지웁니다. (아래 표에 이미 넣은 줄은 그대로)')) return;
      try { await store.inboxDelete(x.id); log('wishes', '받은 원티드 삭제: ' + x.name); } catch (e) { toast('삭제 실패: ' + e.message); }
      loadInbox();
    }
    else if (act === 'askQuick') { const f = $('#askText'); if (f) { f.value = askQuickText(el.dataset.q); f.focus(); } }
    else if (act === 'askSend') askSend();
    else if (act === 'askAnswer') askAnswer(el.dataset.key, el.dataset.ok === '1');
    else if (act === 'askClose') askClose(el.dataset.key);
    else if (act === 'askReload') loadAsks(true);
    else if (act === 'newMonth') newMonth();
    else if (act === 'importJson') $('#importFile').click();
    else if (act === 'exportJson') exportJson();
  }

  function runCheck(type) { S.check[type] = checkRoster(buildInput(type)); return S.check[type]; }

  function clearAuto(type) {
    let n = 0;
    S.rosters[type].staff.forEach(p => p.meta.forEach((m, d) => { if (m === 'a') { p.codes[d] = ''; p.meta[d] = ''; n++; } }));
    return n;
  }

  // 자동 편성 전에 꼭 지킬 원티드를 빈 칸에 먼저 넣음 (구글 시트 때와 같은 규칙):
  //  휴가·교육·인사(정·청·교 등)는 순위와 상관없이, 근무·휴무는 1·2순위만. 3순위 근무·휴무는 편성이 되도록 맞춤.
  //  이미 글자가 있는 칸(직접 넣은 칸)은 건드리지 않음. 글자색 = 순위(빨강·파랑·초록). 되돌리기는 편성 직전 버전으로.
  function pinWishes(type) {
    const ro = S.rosters[type], days = monthDays();
    let n = 0;
    (S.wishes || []).forEach(w => {
      if (w.kind !== '희망' || w.miss) return;   // 미반영으로 정한 원티드는 넣지 않음 (⑤ 원티드 결정하기)
      const code0 = String(w.code || '').trim() === '오프' ? '휴' : String(w.code || '').trim();
      const d = parseInt(w.day, 10) - 1, rank = parseInt(w.rank, 10) || 0;
      if (!code0 || code0.indexOf(',') >= 0 || isNaN(d) || d < 0 || d >= days.length || !isPinned(code0, rank)) return;
      const name = findStaffName(ro.staff, String(w.name || '').trim()); if (!name) return;
      const p = ro.staff.find(s => s.name === name); if (!p || p.codes[d]) return;
      p.codes[d] = codeForDay(code0, days[d].holiday); p.meta[d] = String(rank || 3); n++;
    });
    return n;
  }
  // 원티드를 표에 넣을 때 바로 RN·AN 근무표 빈 칸에도 넣음 (편성 전에도 근무표에서 보이게)
  function pinAll() {
    let n = 0;
    TYPES.forEach(t => { if (!S.rosters[t] || !S.rosters[t].staff) return; const k = pinWishes(t); if (k) { n += k; markDirty(t); S.check[t] = null; log(t, '원티드 ' + k + '칸 근무표에 넣음'); } });
    return n;
  }

  const GEN_SEC = 60;   // 자동 편성 시간(초). 바꾸려면 이 숫자만 고치기
  const GEN_RUNS = 4;   // 동시에 짜 볼 개수 (컴퓨터 코어 수에 맞춰 줄어듦)
  const mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

  async function generate(type, sec) {
    // 이미 짠 표에 빈 줄이 남은 사람(전입자 등)이 있으면: 나머지는 그대로 두고 빈 칸만 채울 수 있음
    const nd0 = monthDays().length, free0 = p => buildModel(Object.assign(buildInput(type), { staff: buildInput(type).staff.filter(x => x.name === p.name) })).people[0].free.filter(Boolean).length;
    const autoN = S.rosters[type].staff.reduce((s, p) => s + p.meta.slice(0, nd0).filter(m => m === 'a').length, 0);
    const empty = autoN ? S.rosters[type].staff.filter(p => free0(p) > 0) : [];
    let only = false;
    if (empty.length && empty.length < S.rosters[type].staff.length) {
      const k = await ask(type + ' 자동 편성', '빈 칸이 있는 사람: <b>' + esc(empty.map(p => p.name).join(', ')) + '</b><br><span class="note">[빈 칸만 채우기]는 다른 사람 근무를 하나도 바꾸지 않습니다. [전체 다시 짜기]는 자동 편성(파란 글씨) 칸을 모두 다시 짭니다. 직접 넣은 칸과 원티드는 둘 다 그대로입니다. (지금 상태는 버전으로 자동 저장)</span>', ['빈 칸만 채우기', '전체 다시 짜기', '취소']);
      if (k !== 0 && k !== 1) return;
      only = k === 0;
    } else if (!confirm(type + ' 자동 편성을 합니다 (약 ' + mmss(sec) + ').\n\n자동 편성(파란 글씨) 칸을 지우고 다시 짭니다.\n직접 넣은 칸(검정)과 원티드(색 글씨)는 그대로 둡니다.\n(지금 상태는 버전으로 자동 저장됩니다)')) return;
    busy('버전 저장 중…'); try { await snapshot(type + ' 자동 편성 직전'); if (!S.missLoaded) await loadMiss(); } finally { idle(); }
    if (!only) clearAuto(type);
    const pinned = pinWishes(type);
    const input = buildInput(type);
    // 같은 시간 동안 여러 개를 동시에 짜 보고, 규칙 위반이 가장 적은 것을 고름 (돌릴 때마다 결과가 크게 달라서)
    const K = Math.max(1, Math.min(GEN_RUNS, (navigator.hardwareConcurrency || 2) - 1));
    const ws = [];
    try { for (let k = 0; k < K; k++) ws.push(new Worker('worker.js')); } catch (e) { if (!ws.length) { alert('이 브라우저에서는 자동 편성을 돌릴 수 없습니다: ' + e.message); return; } }
    const t0 = Date.now();
    busy(type + ' 자동 편성 중…');
    const tick = () => {
      const used = (Date.now() - t0) / 1000, left = Math.max(0, Math.ceil(sec - used));
      const pct = Math.min(100, used / sec * 100);
      $('#overlaySub').innerHTML = '<div style="font-size:22px;font-weight:700;color:var(--accent);margin:8px 0 6px">' +
        (left > 0 ? '남은 시간 ' + mmss(left) : '마무리 중…') + '</div>' +
        '<div style="width:220px;height:8px;background:var(--head);border-radius:4px;overflow:hidden;margin:0 auto 6px"><div style="height:100%;width:' + pct + '%;background:var(--accent)"></div></div>' +
        '창을 닫지 마세요.';
    };
    tick();
    const timer = setInterval(tick, 500);
    const results = [];
    let left = ws.length, lastErr = '';
    const ro = S.rosters[type];
    const apply = r => { let n = 0; ro.staff.forEach((p, k) => r.free[k].forEach((isFree, d) => { if (isFree) { p.codes[d] = r.codes[k][d]; p.meta[d] = 'a'; n++; } })); return n; };
    const finish = () => {
      clearInterval(timer); idle();
      if (!results.length) { alert('자동 편성 실패: ' + lastErr); render(); return; }
      // 결과마다 규칙 검사를 돌려 위반이 가장 적은 것 (같으면 점수가 낮은 것)
      let best = null;
      results.forEach(r => {
        apply(r);
        const hard = r.hard = runCheck(type).filter(f => f.level === '위반').length;
        if (!best || hard < best.hard || (hard === best.hard && r.penalty < best.r.penalty)) best = { r, hard };
      });
      const n = apply(best.r);
      const found = runCheck(type);
      const hard = found.filter(f => f.level === '위반').length;
      const tried = results.map(r => r.hard).join('·');
      log(type, (only ? '빈 칸만 ' : '') + '자동 편성 ' + sec + '초 × ' + results.length + '개 (위반 ' + tried + ' 중 가장 적은 것) · 원티드 고정 ' + pinned + '칸 + 자동 ' + n + '칸, 위반 ' + hard + '건');
      markDirty(type); render();
      resultDialog(type, found, { sec, cells: n, penalty: best.r.penalty, iterations: best.r.iterations, tried });
    };
    ws.forEach(w => {
      const done = r => { w.terminate(); if (r) results.push(r); if (--left === 0) finish(); };
      w.onmessage = ev => {
        const r = ev.data;
        if (!r.ok) { lastErr = r.error; done(null); return; }
        done(r);
      };
      w.onerror = ev => { lastErr = ev.message; done(null); };
      w.postMessage({ input, seconds: sec });
    });
  }

  // 편성 끝 → 점검 결과 + 관리자에게 피드백 보내기
  function resultDialog(type, found, stats) {
    const list = found.slice().sort((a, b) => (a.level === b.level ? 0 : a.level === '위반' ? -1 : 1));
    const hard = list.filter(f => f.level === '위반').length;
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(640px,94vw);max-height:90vh;display:flex;flex-direction:column">' +
      '<h2 style="margin:0 0 6px;font-size:16px">' + type + ' 자동 편성 끝 · 점검 결과</h2>' +
      '<div style="margin-bottom:6px"><span class="lv-위반">위반 ' + hard + '</span> · <span class="lv-주의">주의 ' + (list.length - hard) + '</span>' +
      ' <span class="note">(자동으로 채운 칸 ' + stats.cells + '개' + (stats.tried && stats.tried.indexOf('·') > 0 ? ' · ' + stats.tried.split('·').length + '개를 짜 봤고 위반 ' + stats.tried + '건 중 가장 적은 것' : '') + ')</span></div>' +
      '<p class="note" style="margin:0 0 6px">마음에 안 드는 줄에 체크하고, 아래에 이유를 적어 <b>관리자에게 보내기</b>를 누르세요. 관리자가 [피드백] 탭에서 모아 보고 편성 규칙을 고칩니다.</p>' +
      '<div style="overflow:auto;flex:1 1 auto;min-height:60px;border:1px solid var(--line);border-radius:6px">' +
      (list.length ? '<table class="list" style="min-width:0"><thead><tr><th style="width:34px"></th><th>수준</th><th>규칙</th><th>대상</th><th>날짜</th><th>내용</th></tr></thead><tbody>' +
        list.map((x, i) => '<tr><td><input type="checkbox" data-i="' + i + '" style="width:18px;height:18px"></td><td class="lv-' + x.level + '" style="white-space:nowrap">' + x.level + '</td><td>' + esc(x.rule) + '</td><td>' + esc(x.target) + '</td><td style="white-space:nowrap">' + esc(x.day) + '</td><td>' + esc(x.msg) + '</td></tr>').join('') +
        '</tbody></table>' : '<div class="note" style="padding:12px">규칙 검사에서 걸린 것이 없습니다. 그래도 이상한 곳이 있으면 아래에 적어 보내 주세요.</div>') +
      '</div>' +
      '<textarea id="fbMemo" rows="3" placeholder="아쉬운 점 (예: 김OO 3일 N 다음 날 D는 피해야 함 / 주말 휴무가 한 사람에게 몰림)" style="width:100%;margin-top:8px;border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:inherit"></textarea>' +
      '<div class="err" id="fbErr"></div>' +
      '<div class="bar" style="margin:10px 0 0;justify-content:flex-end">' +
      '<button data-b="close">닫기</button><button data-b="check">검사결과 탭 보기</button><button class="primary" data-b="send">관리자에게 보내기</button></div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', async e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      if (b.dataset.b === 'close') { el.remove(); return; }
      if (b.dataset.b === 'check') { el.remove(); S.tab = 'check'; render(); return; }
      const picked = [...el.querySelectorAll('input[type=checkbox]:checked')].map(c => list[Number(c.dataset.i)]);
      const memo = el.querySelector('#fbMemo').value.trim();
      if (!picked.length && !memo) { el.querySelector('#fbErr').textContent = '마음에 안 드는 줄에 체크하거나, 아쉬운 점을 적어 주세요.'; return; }
      b.disabled = true;
      if (await sendFeedback(type, picked, memo, { ...stats, hard, warn: list.length - hard })) { el.remove(); toast('관리자에게 보냈습니다. 고마워요!'); }
      else b.disabled = false;
    });
  }

  async function sendFeedback(type, items, memo, stats) {
    const at = new Date().toISOString();
    const key = 'fb:' + at + ':' + Math.random().toString(36).slice(2, 6);
    const ro = S.rosters[type];
    const value = {
      info: { type, month: monthKey(), by: S.user, at, memo, items: items.map(x => ({ level: x.level, rule: x.rule, target: x.target, day: x.day, msg: x.msg })), stats, done: false },
      roster: { staff: ro.staff.map(p => ({ group: p.group, name: p.name, prev: p.prev, codes: p.codes, meta: p.meta })) },
    };
    try {
      await store.save(key, value, null, S.user);
      log('feedback', type + ' 편성 피드백 보냄 (' + items.length + '줄)');
      S.fbOpen = (S.fbOpen || 0) + 1; render();
      return true;
    } catch (e) { toast('보내지 못했습니다: ' + e.message); return false; }
  }

  // ---------------------------------------------------------------- 피드백 (관리자용)
  async function loadFbCount() {
    try { const l = await store.feedbacks(); S.fbOpen = l.filter(x => !x.info.done).length; S.fbList = l; } catch (e) { /* 무시 */ }
  }
  function fbText(x) {
    const i = x.info;
    return '■ ' + new Date(i.at || x.at).toLocaleString('ko-KR') + ' · ' + (i.by || '') + ' · ' + (i.type || '') + ' ' + (i.month || '') +
      (i.stats ? ' · 위반 ' + i.stats.hard + ' 주의 ' + i.stats.warn : '') + '\n' +
      (i.memo ? '  메모: ' + i.memo + '\n' : '') +
      (i.items || []).map(t => '  - [' + t.level + '] ' + t.rule + ' / ' + t.target + ' / ' + t.day + ' / ' + t.msg).join('\n');
  }
  async function fbView() {
    try {
      const l = await store.feedbacks();
      S.fbList = l; S.fbOpen = l.filter(x => !x.info.done).length;
      if (S.tab !== 'fb') return;
      const open = l.filter(x => !x.info.done), done = l.filter(x => x.info.done);
      const row = x => {
        const i = x.info;
        return '<tr><td>' + esc(new Date(i.at || x.at).toLocaleString('ko-KR')) + '<br><span class="note">' + esc(i.by || '') + '</span></td>' +
          '<td>' + esc(i.type || '') + '<br><span class="note">' + esc(i.month || '') + '</span></td>' +
          '<td>' + (i.memo ? '<b>' + esc(i.memo) + '</b><br>' : '') +
          (i.items || []).map(t => '<span class="lv-' + esc(t.level) + '">' + esc(t.level) + '</span> ' + esc(t.rule) + ' · ' + esc(t.target) + ' · ' + (t.day ? esc(t.day) + ' · ' : '') + esc(t.msg)).join('<br>') + '</td>' +
          '<td><button data-act="fbDone" data-key="' + esc(x.key) + '" data-done="' + (i.done ? '0' : '1') + '">' + (i.done ? '다시 열기' : '처리 완료') + '</button></td></tr>';
      };
      const table = rows => '<table class="list"><thead><tr><th style="width:150px">보낸 때·사람</th><th style="width:70px">근무표</th><th>내용</th><th style="width:100px"></th></tr></thead><tbody>' + rows + '</tbody></table>';
      $('#view').innerHTML = '<div class="card"><h2>편성 피드백 · 안 본 것 ' + open.length + '건</h2>' +
        '<p class="note">자동 편성이 끝난 뒤 점검 결과 창에서 [관리자에게 보내기]로 들어온 내용입니다. 근무표를 고친 게 아니라 <b>편성 규칙(코드)을 고칠 때 참고</b>하는 용도입니다.<br>' +
        '[복사]를 눌러 Claude에게 붙여넣으면 규칙을 고친 core.js를 만들어 줍니다. 그때 [JSON 내려받기] 파일(그때의 편성 결과 포함)을 같이 주면 더 정확합니다.</p>' +
        '<div class="bar"><button data-act="fbReload">새로 받은 것 보기</button><button data-act="fbCopy">안 본 것 복사</button><button data-act="fbJson">안 본 것 JSON 내려받기</button></div>' +
        (open.length ? table(open.map(row).join('')) : '<p class="note">새 피드백이 없습니다.</p>') + '</div>' +
        (done.length ? '<div class="card"><h2>처리 완료 ' + done.length + '건</h2>' + table(done.map(row).join('')) + '</div>' : '');
      $('#tabs').querySelector('[data-tab=fb]').innerHTML = '피드백' + (S.fbOpen ? ' <span class="badge">' + S.fbOpen + '</span>' : '');
    } catch (e) { $('#view').innerHTML = '<div class="card err">피드백을 불러오지 못했습니다: ' + esc(e.message) + '</div>'; }
  }
  async function fbSetDone(key, done) {
    const row = await store.load(key).catch(() => null);
    if (!row) { toast('불러오지 못했습니다.'); return; }
    row.value.info.done = done; row.value.info.doneBy = done ? S.user : '';
    try { await store.save(key, row.value, row.at, S.user); log('feedback', '피드백 ' + (done ? '처리 완료' : '다시 열기')); }
    catch (e) { toast(e.conflict ? '다른 사람이 먼저 바꿨습니다. 다시 불러옵니다.' : '저장 실패: ' + e.message); }
    fbView();
  }
  function fbCopy() {
    const open = (S.fbList || []).filter(x => !x.info.done);
    if (!open.length) { toast('복사할 피드백이 없습니다.'); return; }
    copyText('[근무표 자동 편성 피드백 ' + open.length + '건]\n' + open.map(fbText).join('\n\n'), open.length + '건을 복사했습니다.');
  }
  async function fbJson() {
    const open = (S.fbList || []).filter(x => !x.info.done);
    if (!open.length) { toast('내려받을 피드백이 없습니다.'); return; }
    busy('불러오는 중…');
    try {
      const full = [];
      for (const x of open) { const r = await store.load(x.key).catch(() => null); if (r) full.push(r.value); }
      download('편성 피드백 ' + stamp() + '.json', new Blob([JSON.stringify({ format: 'afch-feedback-1', config: S.config, feedbacks: full }, null, 1)], { type: 'application/json' }));
    } finally { idle(); }
  }

  // ---------------------------------------------------------------- Friday 기록 (관리자용, ai_chat.sql)
  const FR_FILTERS = [['', '전체'], ['applied', '넣음'], ['not', '안 넣음'], ['fb', '피드백 보냄'], ['err', '오류']];
  function frState(x) { return x.error ? 'err' : x.applied ? 'applied' : 'not'; }
  function frPlanText(p) {
    if (!p) return '';
    const out = [];
    (p.cells || []).forEach(c => out.push(c.name + ' ' + c.day + '일 → ' + (c.code || '빈칸')));
    (p.duty || []).forEach(r => out.push('일직 ' + r.name + ' 원칙 ' + r.base + ' 최대 ' + r.max));
    (p.exceptions || []).forEach(r => out.push('예외 ' + r.name + ' ' + (r.from || '') + '~' + (r.to || '') + ' ' + (r.when || '매일') + ' ' + r.allowed));
    (p.pairs || []).forEach(r => out.push('같이 근무 금지 ' + r.a + '·' + r.b));
    return out.join(' / ');
  }
  function frText(x) {
    const help = x.type === 'help';
    return '■ ' + new Date(x.at).toLocaleString('ko-KR') + ' · ' + (x.by || '') + ' · ' + (help ? '묻기' : x.type || '') + ' ' + (x.month || '') +
      ' · ' + (x.error ? '오류' : x.applied ? (help ? '메뉴로 감' : '넣음') : (help ? '안내만' : '안 넣음')) + (x.fb_sent ? ' · 피드백 보냄' : '') + '\n' +
      '  요청: ' + x.q + '\n' + (x.error ? '  오류: ' + x.error : '  답: ' + (x.reply || '').replace(/\n/g, ' ') +
      (x.plan && x.plan.go ? '\n  안내한 메뉴: ' + ((GO[x.plan.go] || {}).label || x.plan.go) : '') +
      (frPlanText(x.plan) ? '\n  제안: ' + frPlanText(x.plan) : '') + (x.plan && x.plan.feedback ? '\n  못 하는 것: ' + x.plan.feedback : ''));
  }
  async function fridayView() {
    try {
      const l = await store.chatList(500);
      S.frList = l;
      if (S.tab !== 'friday') return;
      const f = S.frFilter || '';
      const shown = l.filter(x => !f || (f === 'fb' ? x.fb_sent : frState(x) === f));
      const cnt = k => l.filter(x => !k || (k === 'fb' ? x.fb_sent : frState(x) === k)).length;
      const krw = l.reduce((a, x) => a + (Number(x.krw) || 0), 0);
      const people = new Set(l.map(x => x.by)).size;
      const row = x => '<tr><td>' + esc(new Date(x.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) +
        '<br><span class="note">' + esc(x.by || '') + '</span></td>' +
        '<td>' + (x.type === 'help' ? '❓ 묻기' : esc(x.type || '')) + '<br><span class="note">' + esc(x.month || '') + '</span></td>' +
        '<td><b>' + esc(x.q) + '</b><br>' + (x.error ? '<span class="err">오류: ' + esc(x.error) + '</span>'
          : esc(x.reply || '').replace(/\n/g, '<br>') + (frPlanText(x.plan) ? '<div class="note">제안: ' + esc(frPlanText(x.plan)) + '</div>' : '') +
            (x.plan && x.plan.feedback ? '<div class="note" style="color:#8a5a00">못 하는 것: ' + esc(x.plan.feedback) + '</div>' : '')) + '</td>' +
        '<td style="white-space:nowrap">' + (x.error ? '<span class="lv-위반">오류</span>' : x.applied ? '<span style="color:#2e7d32">✓ ' + (x.type === 'help' ? '메뉴로 감' : '넣음') + '</span>' : '<span class="note">안 넣음</span>') +
        (x.fb_sent ? '<br><span class="note">피드백 보냄</span>' : '') + (x.krw ? '<br><span class="note">약 ' + Math.round(x.krw) + '원</span>' : '') + '</td></tr>';
      $('#view').innerHTML = '<div class="card"><h2>Friday 기록 · ' + l.length + '건</h2>' +
        '<p class="note">간호들이 💬 Friday에게 한 말과 Friday의 답입니다 (최근 500건, ' + people + '명 · 약 ' + Math.round(krw).toLocaleString() + '원). ' +
        '<b>안 넣음</b>·<b>오류</b>·<b>못 하는 것</b>이 많은 요청이 편성 로직·Friday를 고칠 곳입니다. [보이는 것 복사]를 눌러 Claude에게 붙여넣으세요.</p>' +
        '<div class="bar">' + FR_FILTERS.map(([k, t]) => '<button data-act="frFilter" data-f="' + k + '" class="' + (f === k ? 'primary' : '') + '">' + t + ' ' + cnt(k) + '</button>').join('') +
        '<span class="sp"></span><button data-act="frReload">새로고침</button><button data-act="frCopy">보이는 것 복사</button></div>' +
        (shown.length ? '<table class="list"><thead><tr><th style="width:130px">때·사람</th><th style="width:70px">근무표</th><th>요청 · Friday 답</th><th style="width:90px">결과</th></tr></thead><tbody>' +
          shown.map(row).join('') + '</tbody></table>' : '<p class="note">아직 기록이 없습니다.</p>') + '</div>';
    } catch (e) {
      $('#view').innerHTML = '<div class="card err">Friday 기록을 불러오지 못했습니다: ' + esc(e.message) + '<br><span class="note">Supabase에 ai_chat.sql을 아직 안 돌렸다면 먼저 돌려 주세요.</span></div>';
    }
  }
  function frCopy() {
    const f = S.frFilter || '';
    const shown = (S.frList || []).filter(x => !f || (f === 'fb' ? x.fb_sent : frState(x) === f));
    if (!shown.length) { toast('복사할 기록이 없습니다.'); return; }
    copyText('[Friday 대화 기록 ' + shown.length + '건]\n' + shown.map(frText).join('\n\n'), shown.length + '건을 복사했습니다.');
  }

  // ---------------------------------------------------------------- 확인 요청 (관리자 → 간호)
  // roster_kv 'ask:<시각>:<임의>' = { q, by, at, answer: { ok, memo, by, at } | null, closed }
  // 답이 없는 요청은 모든 화면 위쪽 띠에 뜨고, 답이 오면 [확인함]을 누를 때까지 띠에 남습니다.
  function nextMonthLabel() { const c = S.config; return c.month === 12 ? (c.year + 1) + '년 1월' : c.year + '년 ' + (c.month + 1) + '월'; }
  function askQuickText(q) {
    const c = S.config;
    if (q === 'final') return '지금 사이트에 있는 ' + c.year + '년 ' + c.month + '월 RN·AN 근무표가 최종인가요? (아니면 고칠 곳을 메모에 적어 주세요)';
    if (q === 'staff') return nextMonthLabel() + ' 명단(전입·전출·파견·휴가·교육)이 최신인가요? 바뀐 것이 있으면 메모에 적어 주세요.';
    return '';
  }
  async function loadAsks(show) {
    try { S.asks = await store.asks(); }
    catch (e) { if (show) toast('확인 요청을 불러오지 못했습니다: ' + e.message); return; }
    renderAskBar();
    if (S.tab === 'settings') { const box = $('#askCard'); if (box) box.outerHTML = askCard(); }
    if (show) toast('새로 불러왔습니다.');
  }
  setInterval(() => { if (S.config && document.visibilityState === 'visible') loadAsks(); }, 120000);

  function askWhen(at) { return new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function renderAskBar() {
    let bar = $('#askBar');
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'askBar';
      $('#view').parentNode.insertBefore(bar, $('#view'));
      bar.addEventListener('click', e => { const a = e.target.closest('[data-act]'); if (a) onAction(a.dataset.act, a); });
    }
    const l = (S.asks || []).filter(x => !x.v.closed);
    if (!l.length) { bar.innerHTML = ''; return; }
    bar.innerHTML = l.map(x => {
      const v = x.v, a = v.answer;
      const head = '<div class="note">' + esc(askWhen(v.at || x.at)) + ' · ' + esc(v.by || '') + '</div><div style="font-weight:700;margin:2px 0 6px">' + esc(v.q) + '</div>';
      if (!a) {
        return '<div class="askbox open">' + '<b>확인 요청</b>' + head +
          '<div class="bar"><input data-askmemo="' + esc(x.key) + '" placeholder="메모 (아니요면 고칠 곳·바뀐 명단)" style="flex:1;min-width:200px">' +
          '<button class="primary" data-act="askAnswer" data-key="' + esc(x.key) + '" data-ok="1">예, 맞습니다</button>' +
          '<button data-act="askAnswer" data-key="' + esc(x.key) + '" data-ok="0">아니요</button></div></div>';
      }
      return '<div class="askbox ' + (a.ok ? 'yes' : 'no') + '"><b>확인 요청 답변: ' + (a.ok ? '예 ✓' : '아니요') + '</b>' + head +
        (a.memo ? '<div>메모: <b>' + esc(a.memo) + '</b></div>' : '') +
        '<div class="bar"><span class="note">' + esc(askWhen(a.at)) + ' · ' + esc(a.by || '') + ' 답함</span><span class="sp"></span>' +
        '<button data-act="askClose" data-key="' + esc(x.key) + '">확인함 (띠 닫기)</button></div></div>';
    }).join('');
  }
  function askCard() {
    const l = S.asks || [];
    const st = x => x.v.closed ? '닫음' : !x.v.answer ? '<span class="lv-주의">답 기다림</span>' : x.v.answer.ok ? '예 ✓' : '<span class="lv-위반">아니요</span>';
    return '<div class="card" id="askCard"><h2>간호에게 확인 요청</h2>' +
      '<p class="note">보내면 로그인한 모든 사람의 화면 위쪽에 질문 띠가 뜹니다. 간호가 [예]/[아니요]와 메모로 답하면 여기와 띠에 보입니다. (2분마다 새로 확인)</p>' +
      '<div class="bar"><button data-act="askQuick" data-q="final">' + S.config.month + '월 최종인가요?</button>' +
      '<button data-act="askQuick" data-q="staff">' + esc(nextMonthLabel().replace(/^\d+년 /, '')) + ' 명단 최신인가요?</button></div>' +
      '<div class="bar" style="margin-top:6px"><input id="askText" placeholder="질문을 적거나 위 단추를 누르세요" style="flex:1;min-width:240px">' +
      '<button class="primary" data-act="askSend">보내기</button><button data-act="askReload">새로 보기</button></div>' +
      (l.length ? '<table class="list" style="margin-top:8px"><thead><tr><th style="width:120px">보낸 때</th><th>질문</th><th style="width:90px">상태</th><th>답·메모</th></tr></thead><tbody>' +
        l.slice(0, 30).map(x => '<tr><td>' + esc(askWhen(x.v.at || x.at)) + '<br><span class="note">' + esc(x.v.by || '') + '</span></td><td>' + esc(x.v.q) + '</td><td>' + st(x) + '</td><td>' +
          (x.v.answer ? esc(x.v.answer.memo || '') + '<br><span class="note">' + esc(askWhen(x.v.answer.at)) + ' · ' + esc(x.v.answer.by || '') + '</span>' : '') +
          (!x.v.closed ? ' <button data-act="askClose" data-key="' + esc(x.key) + '">닫기</button>' : '') + '</td></tr>').join('') +
        '</tbody></table>' : '<p class="note">보낸 요청이 없습니다.</p>') + '</div>';
  }
  async function askSend() {
    const f = $('#askText'), q = f ? f.value.trim() : '';
    if (!q) { toast('질문을 적어 주세요.'); return; }
    const at = new Date().toISOString();
    const key = 'ask:' + at + ':' + Math.random().toString(36).slice(2, 6);
    try { await store.save(key, { q, by: S.user, at, answer: null, closed: false }, null, S.user); log('ask', '확인 요청: ' + q); toast('보냈습니다.'); }
    catch (e) { toast('보내지 못했습니다: ' + e.message); return; }
    loadAsks();
  }
  async function askUpdate(key, fn, note) {
    const row = await store.load(key).catch(() => null);
    if (!row) { toast('불러오지 못했습니다.'); return; }
    fn(row.value);
    try { await store.save(key, row.value, row.at, S.user); log('ask', note); }
    catch (e) { toast(e.conflict ? '다른 사람이 먼저 바꿨습니다. 다시 불러옵니다.' : '저장 실패: ' + e.message); }
    loadAsks();
  }
  function askAnswer(key, ok) {
    const m = document.querySelector('[data-askmemo="' + key + '"]'), memo = m ? m.value.trim() : '';
    if (!ok && !memo && !confirm('메모 없이 [아니요]로 답할까요? 고칠 곳이나 바뀐 명단을 적어 주면 좋습니다.')) return;
    askUpdate(key, v => { v.answer = { ok, memo, by: S.user, at: new Date().toISOString() }; }, '확인 요청 답: ' + (ok ? '예' : '아니요') + (memo ? ' / ' + memo : ''));
  }
  function askClose(key) { askUpdate(key, v => { v.closed = true; v.closedBy = S.user; }, '확인 요청 닫음'); }

  // 인원 편집
  function staffEditor(type) {
    closePicker();
    const ro = S.rosters[type];
    const groups = type === 'RN' ? RN_GROUP_LIST : AN_GROUP_LIST;
    const roles = ['', '선임', '차선임'];
    const rows = ro.staff.map((p, k) => '<tr data-k="' + k + '"><td>' + (k + 1) + '</td>' +
      '<td><select data-f="group">' + groups.concat(groups.indexOf(p.group) < 0 && p.group ? [p.group] : []).map(g => '<option' + (g === p.group ? ' selected' : '') + '>' + esc(g) + '</option>').join('') + '</select></td>' +
      '<td><select data-f="role">' + roles.map(g => '<option value="' + g + '"' + (g === p.role ? ' selected' : '') + '>' + (g || '-') + '</option>').join('') + '</select></td>' +
      '<td><input data-f="name" value="' + esc(p.name) + '"></td>' +
      '<td style="white-space:nowrap"><button data-mv="-1">↑</button> <button data-mv="1">↓</button> <button class="danger" data-del="1">삭제</button></td></tr>').join('');
    $('#view').innerHTML = '<div class="card"><h2>' + type + ' 인원 편집</h2>' +
      '<p class="note">이름은 "계급 이름(기수)" 그대로 써도 됩니다. 원티드·예외 표는 이름 뒷부분(예: 안선영)으로도 찾습니다. 전입자는 [사람 추가]에서 자리와 전입일을 고르면 됩니다. 전출·전역은 사람을 지우지 말고 근무표 칸에 출·역을 넣으세요.</p>' +
      '<table class="list"><thead><tr><th>#</th><th>그룹</th><th>직책</th><th>이름</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="bar" style="margin-top:10px"><button id="stAdd">사람 추가</button><span class="sp"></span><button class="primary" id="stDone">완료</button></div></div>';
    const tb = $('#view tbody');
    tb.addEventListener('change', e => {
      const tr = e.target.closest('tr'); const f = e.target.dataset.f; if (!tr || !f) return;
      const p = ro.staff[Number(tr.dataset.k)]; const old = p[f]; p[f] = e.target.value.trim();
      log(type, '인원 ' + f + ': ' + old + ' → ' + p[f]); markDirty(type);
    });
    tb.addEventListener('click', e => {
      const tr = e.target.closest('tr'); if (!tr) return; const k = Number(tr.dataset.k);
      if (e.target.dataset.mv) {
        const j = k + Number(e.target.dataset.mv); if (j < 0 || j >= ro.staff.length) return;
        const t = ro.staff[k]; ro.staff[k] = ro.staff[j]; ro.staff[j] = t; markDirty(type); staffEditor(type);
      } else if (e.target.dataset.del) {
        if (!confirm(ro.staff[k].name + ' 줄을 지웁니다. 이 달 근무 칸도 함께 지워집니다.')) return;
        log(type, '인원 삭제: ' + ro.staff[k].name); ro.staff.splice(k, 1); markDirty(type); staffEditor(type);
      }
    });
    $('#stAdd').onclick = () => staffAdd(type, groups);
    $('#stDone').onclick = () => { S.check[type] = null; render(); };
  }

  // 사람 추가: 이름·그룹·자리·전입일을 한 번에. 전입일 칸에 '입'이 들어가고 자동 편성은 그 다음 날부터 채움
  function staffAdd(type, groups) {
    const ro = S.rosters[type], nd = monthDays().length;
    const el = document.createElement('div'); el.className = 'overlay'; el.style.zIndex = 65;
    const row = (lab, x) => '<label style="display:block;margin-bottom:10px"><b>' + lab + '</b><br>' + x + '</label>';
    el.innerHTML = '<div class="box" style="text-align:left;width:min(420px,92vw)"><h2 style="margin:0 0 10px;font-size:16px">' + type + ' 사람 추가</h2>' +
      row('이름', '<input id="saName" placeholder="예: 대위 홍길동" style="width:100%">') +
      row('그룹', '<select id="saGroup" style="width:100%">' + groups.map(g => '<option>' + esc(g) + '</option>').join('') + '</select>') +
      row('자리', '<select id="saPos" style="width:100%"></select>') +
      row('전입일', '<select id="saDay" style="width:100%"><option value="0">없음 (1일부터 근무)</option>' + Array(nd).fill(0).map((x, i) => '<option value="' + (i + 1) + '">' + (i + 1) + '일 전입' + (i + 2 <= nd ? ' → ' + (i + 2) + '일부터 근무' : '') + '</option>').join('') + '</select>') +
      '<p class="note" style="margin:0">전입일 칸에 \'입\'이 들어가고, 근무는 다음 날부터 짜입니다.</p><div class="err" id="saErr"></div>' +
      '<div class="bar" style="margin:14px 0 0;justify-content:flex-end"><button data-b="close">취소</button><button class="primary" data-b="ok">추가</button></div></div>';
    document.body.appendChild(el);
    const q = s => el.querySelector(s);
    const pos = () => {   // 기본 자리 = 그 그룹의 맨 아래
      const g = q('#saGroup').value; let last = ro.staff.length - 1;
      ro.staff.forEach((p, i) => { if (p.group === g) last = i; });
      q('#saPos').innerHTML = '<option value="-1">맨 위</option>' + ro.staff.map((p, i) => '<option value="' + i + '"' + (i === last ? ' selected' : '') + '>' + esc(p.name) + ' 바로 아래 (' + esc(p.group) + ')</option>').join('');
    };
    pos(); q('#saGroup').onchange = pos; q('#saName').focus();
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      if (b.dataset.b === 'close') { el.remove(); return; }
      const name = q('#saName').value.trim(), d = Number(q('#saDay').value);
      if (!name) { q('#saErr').textContent = '이름을 적어 주세요.'; return; }
      if (staffAll().some(x => x.name === name || bareName(x.name) === bareName(name))) { q('#saErr').textContent = '이미 명단에 있는 이름입니다.'; return; }
      const p = { group: q('#saGroup').value, role: '', name, prev: ['', '', '', '', ''], codes: Array(31).fill(''), meta: Array(31).fill('') };
      if (d) p.codes[d - 1] = '입';
      ro.staff.splice(Number(q('#saPos').value) + 1, 0, p);
      log(type, '인원 추가: ' + name + ' (' + p.group + (d ? ', ' + d + '일 전입' : '') + ')');
      S.check[type] = null; markDirty(type); el.remove(); staffEditor(type);
      undoToast(name + ' 추가했습니다. [완료] 뒤 [' + type + ' 자동 편성] → [빈 칸만 채우기]를 누르면 이 사람 근무만 짜입니다.', () => {
        const i = S.rosters[type].staff.indexOf(p); if (i < 0) { toast('되돌릴 사람이 없습니다.'); return; }
        S.rosters[type].staff.splice(i, 1); log(type, '인원 추가 되돌림: ' + name); S.check[type] = null; markDirty(type);
        if ($('#stAdd')) staffEditor(type); else render();
      });
    });
  }

  // ---------------------------------------------------------------- 붙여넣기로 입력 (엑셀 복사 / 사진을 Claude가 읽어 준 글자)
  const SKIP_WORDS = /^(선임|차선임|시니어|중간|막내|실습|주무관|의무병|\(.*\))$/;
  const BLANK = /^(|-|·|\.|_|\?)$/;
  const bareName = n => String(n).replace(/\(.*?\)/g, ' ').trim().split(/\s+/).pop() || '';
  function normCode(t) {
    if (CODE_LIST.indexOf(t) >= 0) return t;
    if (/^(오프|off|o)$/i.test(t)) return '휴';
    const hit = CODE_LIST.filter(c => c.toLowerCase() === t.toLowerCase());
    return hit.length === 1 ? hit[0] : null;
  }
  /** 붙여 넣은 글자를 읽어 바뀔 칸 목록을 만듦. 바로 고치지 않음. */
  function parsePaste(type, text, startDay, withPrev) {
    const ro = S.rosters[type], n = monthDays().length;
    const bares = ro.staff.map(p => bareName(p.name));
    const people = [], errors = [], seen = {};
    text.split(/\r?\n/).forEach((line, li) => {
      if (!line.trim()) return;
      const cells = line.indexOf('\t') >= 0 ? line.split('\t').map(s => s.trim()) : line.trim().split(/\s+/);
      // 이름 칸 찾기: 줄 안에서 인원 이름(계급·기수 뺀 이름)이 든 첫 칸
      let at = -1, k = -1;
      for (let c = 0; c < cells.length && at < 0; c++) {
        const hits = bares.map((b, i) => (b && cells[c].indexOf(b) >= 0 ? i : -1)).filter(i => i >= 0);
        if (hits.length === 1) { at = c; k = hits[0]; }
        else if (hits.length > 1) { const ex = hits.filter(i => ro.staff[i].name === cells[c] || bares[i] === cells[c]); if (ex.length === 1) { at = c; k = ex[0]; } }
      }
      if (k < 0) { errors.push((li + 1) + '번째 줄: 이름을 찾지 못함 → ' + line.slice(0, 30)); return; }
      if (seen[k]) { errors.push((li + 1) + '번째 줄: ' + ro.staff[k].name + ' 줄이 두 번 있음 (뒤의 것 무시)'); return; }
      seen[k] = 1;
      let rest = cells.slice(at + 1);
      while (rest.length && SKIP_WORDS.test(rest[0])) rest.shift();
      const p = ro.staff[k], ch = [], bad = [], unk = {};
      if (withPrev) {
        rest.splice(0, 5).forEach((t, i) => {
          if (BLANK.test(t)) return;
          const c = normCode(t); if (!c) { bad.push('전월 ' + (i - 5) + ': ' + t); return; }
          if ((p.prev[i] || '') !== c) ch.push({ prev: true, d: i, from: p.prev[i] || '', to: c });
        });
      }
      rest.forEach((t, i) => {
        const d = startDay - 1 + i;
        if (d >= n) { if (!BLANK.test(t)) bad.push((d + 1) + '일: 이 달에 없는 날'); return; }
        if (t === '?') { unk[d] = 1; return; }
        if (BLANK.test(t)) return;
        const c = normCode(t); if (!c) { bad.push((d + 1) + '일: ' + t); unk[d] = 1; return; }
        if ((p.codes[d] || '') !== c) ch.push({ d, from: p.codes[d] || '', to: c });
      });
      people.push({ k, name: p.name, ch, bad, unk, count: rest.length });
    });
    return { people, errors };
  }
  function pasteDialog(type, preset) {
    closePicker();
    preset = preset || {};
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(720px,95vw);max-height:92vh;display:flex;flex-direction:column">' +
      '<h2 style="margin:0 0 6px;font-size:16px">' + type + ' 근무표 붙여넣기로 입력</h2>' +
      '<p class="note" style="margin:0 0 6px">한 줄에 한 사람: <b>이름 다음에 1일부터 코드</b>를 차례로 (칸 사이는 탭이나 띄어쓰기). 엑셀에서 표를 복사해 그대로 붙여 넣어도 됩니다.<br>' +
      '사진만 있으면 Claude에게 사진을 보내 "붙여넣기용 글자"를 받아 넣으세요. (사진은 [사진으로 입력]으로 관리자 메일에 보낼 수 있습니다) 빈 칸·-·? 는 그대로 둡니다. 넣은 칸은 <b>직접 입력(검정)</b>이 됩니다.</p>' +
      '<textarea id="pasteText" rows="9" placeholder="예)\n김지현\tD\tD\t휴\t휴\tE ...\n윤은재\tD\tC\t휴\tN\tN ..." style="width:100%;border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:12px/1.4 Consolas,monospace;white-space:pre"></textarea>' +
      '<div class="bar" style="margin:8px 0 0"><label>첫 코드 = <input id="pasteStart" type="number" min="1" max="31" value="1" style="width:56px">일</label>' +
      '<label><input id="pastePrev" type="checkbox"> 이름 뒤에 전월 말 5칸이 먼저 있음</label><span class="sp"></span><button id="pastePreview" class="primary">미리 보기</button></div>' +
      '<div id="pasteOut" style="overflow:auto;flex:1 1 auto;min-height:0;margin-top:8px"></div>' +
      '<div class="bar" style="margin:10px 0 0;justify-content:flex-end"><button id="pasteClose">닫기</button><button id="pasteApply" class="primary" disabled>이대로 넣기</button></div></div>';
    document.body.appendChild(el);
    let parsed = null;
    const preview = () => {
      parsed = parsePaste(type, $('#pasteText').value, Math.max(1, Number($('#pasteStart').value) || 1), $('#pastePrev').checked);
      const total = parsed.people.reduce((a, x) => a + x.ch.length, 0);
      let h = '<div style="margin-bottom:6px"><b>' + parsed.people.length + '명 · 바뀌는 칸 ' + total + '개</b> <span class="note">아래를 사진·원본과 비교해 보고 넣으세요.</span></div>';
      if (parsed.errors.length) h += '<div class="err" style="margin-bottom:6px">' + parsed.errors.map(esc).join('<br>') + '</div>';
      // 근무표 모양 표: 사람 = 줄, 1일~말일 = 칸. 바뀌는 칸은 굵은 테두리, 못 읽은 칸(?)은 노랑
      const ro = S.rosters[type], days = monthDays();
      const td = 'border:1px solid var(--line);padding:2px 0;text-align:center;min-width:26px;font-size:12px;';
      const sticky = 'position:sticky;left:0;background:var(--bg,#fff);z-index:1;';
      h += '<div class="note" style="margin-bottom:4px"><span style="outline:2px solid #e0457b;outline-offset:-2px;padding:0 4px">굵은 테두리</span> = 바뀌는 칸 · ' +
        '<span style="background:#fff3a0;padding:0 4px">?</span> = 못 읽은 칸 (그대로 둠) · 흐린 글자 = 지금 그대로</div>' +
        '<div style="overflow:auto;max-width:100%"><table style="border-collapse:collapse;white-space:nowrap"><thead><tr><th style="' + td + sticky + 'min-width:70px">이름</th>' +
        days.map((x, d) => '<th style="' + td + (x.holiday || x.weekend ? 'color:#c62828;' : '') + '">' + (d + 1) + '</th>').join('') + '</tr></thead><tbody>' +
        parsed.people.map(x => {
          const p = ro.staff[x.k], to = {};
          x.ch.forEach(c => { if (!c.prev) to[c.d] = c.to; });
          return '<tr><td style="' + td + sticky + 'text-align:left;padding:2px 4px">' + esc(bareName(x.name)) + '</td>' +
            days.map((_, d) => {
              if (to[d] !== undefined) return '<td style="' + td + cellStyle(to[d], '') + 'font-weight:700;outline:2px solid #e0457b;outline-offset:-2px">' + esc(to[d]) + '</td>';
              if (x.unk[d]) return '<td style="' + td + 'background:#fff3a0">?</td>';
              const c = p.codes[d] || '';
              return '<td style="' + td + cellStyle(c, '') + 'opacity:.45">' + esc(c) + '</td>';
            }).join('') + '</tr>' +
            (x.bad.length ? '<tr><td colspan="' + (days.length + 1) + '" class="err" style="font-size:12px">' + esc(x.name) + ' 못 읽은 칸: ' + x.bad.map(esc).join(', ') + '</td></tr>' : '');
        }).join('') + '</tbody></table></div>';
      const prevCh = parsed.people.filter(x => x.ch.some(c => c.prev));
      if (prevCh.length) h += '<div class="note" style="margin-top:6px">전월 말 칸: ' + prevCh.map(x => esc(bareName(x.name)) + ' ' + x.ch.filter(c => c.prev).map(c => '전월' + (c.d - 5) + ' ' + esc(c.to)).join(' ')).join(' · ') + '</div>';
      $('#pasteOut').innerHTML = h;
      $('#pasteApply').disabled = !total;
    };
    $('#pastePreview').onclick = preview;
    const done = () => { el.remove(); if (preset.then) preset.then(); };
    $('#pasteClose').onclick = done;
    if (preset.text) {
      $('#pasteText').value = preset.text;
      // 사진에서 읽은 경우: 글자 칸은 숨기고 표를 크게 (필요하면 [읽은 글자 보기]로 고칠 수 있음)
      const raw = [$('#pasteText'), $('#pasteText').previousElementSibling, $('#pasteStart').closest('.bar')];
      raw.forEach(x => { x.style.display = 'none'; });
      if (preset.note) $('#pasteOut').insertAdjacentHTML('beforebegin', '<div class="note" style="margin-top:6px">' + preset.note +
        ' <a href="#" id="pasteRaw">읽은 글자 보기·고치기</a></div>');
      const rawBtn = $('#pasteRaw');
      if (rawBtn) rawBtn.onclick = e => { e.preventDefault(); raw.forEach(x => { x.style.display = ''; }); rawBtn.remove(); };
      preview();
    } else $('#pasteText').focus();
    $('#pasteApply').onclick = async () => {
      if (!parsed) return;
      $('#pasteApply').disabled = true;
      await applyPaste(type, parsed.people, '붙여넣기', () => el.remove());
      if (preset.then) setTimeout(preset.then, 2500);
    };
  }
  /** 읽은 칸을 근무표에 넣음 (붙여넣기·사진 공통). people: [{ k, ch: [{ d, from, to, prev }] }]. 직전 버전 저장 + ↩ 되돌리기 */
  async function applyPaste(type, people, how, close) {
    busy('버전 저장 중…'); try { await snapshot(type + ' ' + how + ' 입력 직전'); } finally { idle(); }
    const ro = S.rosters[type], P = S.prep, back = [];
    const oldPrep = P && !P.done ? { pasted: (P.pasted || {})[type], prev: P.steps.prev } : null;
    let n = 0;
    people.forEach(x => {
      const p = ro.staff[x.k];
      x.ch.forEach(c => {
        const a = c.prev ? p.prev : p.codes;
        back.push({ p, d: c.d, prev: c.prev, old: a[c.d] || '', meta: c.prev ? '' : p.meta[c.d] || '', to: c.to });
        a[c.d] = c.to; if (!c.prev) p.meta[c.d] = ''; n++;
      });
      if (x.ch.length) log(type, how + ' 입력: ' + p.name + ' ' + x.ch.map(c => (c.prev ? '전월' + (c.d - 5) : (c.d + 1)) + '일 ' + (c.from || '빈칸') + '→' + c.to).join(', '));
    });
    const recheck = () => { markDirty(type); if (S.check[type]) S.check[type] = checkRoster(buildInput(type)); };
    recheck();
    // 다음 달 준비 중이면 ③에 "넣음" 기록. RN·AN 둘 다 넣으면 ③ 자동 완료
    if (oldPrep) {
      (P.pasted = P.pasted || {})[type] = { by: S.user, at: new Date().toISOString(), n };
      if (!P.steps.prev && TYPES.every(t => P.pasted[t])) { P.steps.prev = { by: S.user, at: new Date().toISOString() }; log('prep', '준비 단계 prev 자동 완료 (RN·AN 최종본 넣음)'); }
      markDirty('prep');
    }
    // 넣은 근무표 탭으로 가서 넣은 칸을 잠깐 반짝여 보여 줌
    S.tab = type; close(); render();
    flashCells(people.flatMap(x => x.ch.filter(c => !c.prev).map(c => [x.k, c.d])));
    undoToast(type + ' ' + S.config.month + '월 근무표에 ' + n + '칸을 넣었습니다.', () => {
      if (S.rosters[type] !== ro) { toast('그 사이 근무표가 새로 불러와져 여기서는 되돌릴 수 없습니다. [버전 기록]에서 되돌려 주세요.'); return; }
      // 넣은 뒤 다시 고친 칸은 건드리지 않음
      let k = 0;
      back.forEach(b => { const a = b.prev ? b.p.prev : b.p.codes; if (a[b.d] !== b.to) return; a[b.d] = b.old; if (!b.prev) b.p.meta[b.d] = b.meta; k++; });
      if (oldPrep && S.prep === P) {
        if (oldPrep.pasted) P.pasted[type] = oldPrep.pasted; else delete P.pasted[type];
        if (oldPrep.prev) P.steps.prev = oldPrep.prev; else delete P.steps.prev;
        markDirty('prep');
      }
      log(type, how + ' 입력 되돌림: ' + k + '칸'); recheck(); render(); toast(k + '칸을 넣기 전으로 되돌렸습니다.');
    });
  }
  function flashCells(list) {
    const els = list.map(([k, d]) => document.querySelector('#view td.cell[data-k="' + k + '"][data-d="' + d + '"]')).filter(Boolean);
    if (!els.length) return;
    els[0].scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    els.forEach(e => { e.style.transition = 'box-shadow .3s'; e.style.boxShadow = 'inset 0 0 0 3px #e0457b'; });
    setTimeout(() => els.forEach(e => { if (document.body.contains(e)) e.style.boxShadow = ''; }), 4000);
  }

  // ---------------------------------------------------------------- 말로 고치기 (Claude가 요청을 "바꿀 칸·규칙"으로 바꿔 줌. 넣는 건 사람이 누름)
  function chatContext(type) {
    const ro = S.rosters[type], days = monthDays(), W = '일월화수목금토';
    const head = '날짜\t' + days.map(x => x.day + W[x.weekday] + (x.holiday ? '휴' : '')).join('\t');
    const rows = ro.staff.map(p => p.name + '(' + (p.group || '') + ')\t' + days.map((_, d) => p.codes[d] || '·').join('\t'));
    const need = S.config.need || {}, pre = type === 'RN' ? 'rn' : 'an';
    const cnt = (codes, d) => ro.staff.filter(p => codes.indexOf(p.codes[d]) >= 0).length;
    const line = (label, codes, key) => label + '\t' + days.map((x, d) => cnt(codes, d) + '/' + ((need[pre + key] || [])[x.holiday ? 1 : 0] || '-')).join('\t');
    const rules = [];
    dutyRows(type).forEach(r => rules.push('일직 횟수: ' + r.name + ' 원칙 ' + r.base + ' 최대 ' + r.max + (r.memo ? ' (' + r.memo + ')' : '')));
    (S.config.exceptions || []).filter(r => r.type === type && r.name).forEach(r => rules.push('예외 근무: ' + r.name + ' ' + (r.from || '') + '~' + (r.to || '') + ' ' + (r.when || '매일') + ' 가능 ' + r.allowed + (r.memo ? ' (' + r.memo + ')' : '')));
    (S.config.pairs || []).filter(r => r.type === type && r.a && r.b).forEach(r => rules.push('같이 근무 금지: ' + r.a + ' · ' + r.b));
    return {
      table: [head].concat(rows, [line('낮번 인원/필요', DAY_CODES, 'Day'), line('초번 인원/필요', EVE_CODES, 'Eve'), line('밤번 인원/필요', ['N'], 'Night')]).join('\n'),
      rules: rules.join('\n'),
    };
  }
  /** Claude가 준 계획을 검사해 실제로 넣을 수 있는 것만 남김 */
  function checkPlan(type, plan) {
    const ro = S.rosters[type], n = monthDays().length, out = { cells: [], duty: [], exceptions: [], pairs: [], bad: [] };
    const who = name => { const nm = findStaffName(ro.staff, String(name || '').trim()); return nm ? ro.staff.findIndex(p => p.name === nm) : -1; };
    (plan.cells || []).forEach(c => {
      const k = who(c.name), d = Number(c.day) - 1, code = String(c.code || '');
      if (k < 0) return out.bad.push(c.name + ': 이름을 못 찾음');
      if (!(d >= 0 && d < n)) return out.bad.push(c.name + ' ' + c.day + '일: 날짜가 이상함');
      if (code && CODE_LIST.indexOf(code) < 0) return out.bad.push(c.name + ' ' + c.day + '일: 모르는 코드 ' + code);
      if ((ro.staff[k].codes[d] || '') !== code) out.cells.push({ k, d, from: ro.staff[k].codes[d] || '', to: code });
    });
    (plan.duty || []).forEach(r => { if (who(r.name) >= 0) out.duty.push({ type, name: ro.staff[who(r.name)].name, base: Math.max(0, r.base | 0), max: Math.max(r.base | 0, r.max | 0), memo: r.memo || '말로 고치기' }); else out.bad.push(r.name + ': 이름을 못 찾음'); });
    (plan.exceptions || []).forEach(r => { if (who(r.name) >= 0 && r.allowed) out.exceptions.push({ type, name: ro.staff[who(r.name)].name, from: r.from || '', to: r.to || '', when: r.when || '', allowed: r.allowed, memo: r.memo || '말로 고치기' }); else out.bad.push(r.name + ': 예외를 넣을 수 없음'); });
    (plan.pairs || []).forEach(r => { if (who(r.a) >= 0 && who(r.b) >= 0) out.pairs.push({ type, a: ro.staff[who(r.a)].name, b: ro.staff[who(r.b)].name, memo: r.memo || '말로 고치기' }); else out.bad.push(r.a + '·' + r.b + ': 이름을 못 찾음'); });
    return out;
  }
  function planHtml(type, v) {
    const ro = S.rosters[type], days = monthDays();
    let h = '';
    if (v.cells.length) {
      const ks = [...new Set(v.cells.map(c => c.k))], to = {};
      v.cells.forEach(c => { to[c.k + ':' + c.d] = c.to; });
      const td = 'border:1px solid var(--line);padding:2px 0;text-align:center;min-width:26px;font-size:12px;';
      const sticky = 'position:sticky;left:0;background:var(--bg,#fff);z-index:1;';
      h += '<div style="overflow:auto;max-width:100%;margin:6px 0"><table style="border-collapse:collapse;white-space:nowrap"><thead><tr><th style="' + td + sticky + 'min-width:60px">이름</th>' +
        days.map((x, d) => '<th style="' + td + (x.holiday ? 'color:#c62828;' : '') + '">' + (d + 1) + '</th>').join('') + '</tr></thead><tbody>' +
        ks.map(k => '<tr><td style="' + td + sticky + 'text-align:left;padding:2px 4px">' + esc(bareName(ro.staff[k].name)) + '</td>' + days.map((_, d) => {
          const t = to[k + ':' + d];
          if (t !== undefined) return '<td style="' + td + cellStyle(t, '') + 'font-weight:700;outline:2px solid #e0457b;outline-offset:-2px">' + esc(t || '빈') + '</td>';
          const c = ro.staff[k].codes[d] || ''; return '<td style="' + td + cellStyle(c, '') + 'opacity:.45">' + esc(c) + '</td>';
        }).join('') + '</tr>').join('') + '</tbody></table></div>' +
        '<div class="note">' + v.cells.map(c => esc(bareName(ro.staff[c.k].name)) + ' ' + (c.d + 1) + '일 ' + esc(c.from || '빈칸') + '→<b>' + esc(c.to || '빈칸') + '</b>').join(' · ') + '</div>';
    }
    const li = [];
    v.duty.forEach(r => li.push('일직 횟수: ' + esc(r.name) + ' 원칙 ' + r.base + '번, 최대 ' + r.max + '번'));
    v.exceptions.forEach(r => li.push('예외 근무: ' + esc(r.name) + ' ' + esc((r.from || '처음') + '~' + (r.to || '끝')) + ' ' + esc(r.when || '매일') + ' → ' + esc(r.allowed) + '만'));
    v.pairs.forEach(r => li.push('같이 근무 금지: ' + esc(r.a) + ' · ' + esc(r.b)));
    if (li.length) h += '<div style="margin-top:6px"><b>규칙·예외에 추가</b><ul style="margin:4px 0">' + li.map(x => '<li>' + x + '</li>').join('') + '</ul></div>';
    if (v.bad.length) h += '<div class="err">넣을 수 없는 것: ' + v.bad.map(esc).join(', ') + '</div>';
    return h;
  }
  function chatDialog(type) {
    closePicker();
    S.chat = S.chat || {}; const log1 = S.chat[type] = S.chat[type] || [];
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(720px,96vw);max-height:94vh;display:flex;flex-direction:column">' +
      '<div style="display:flex;align-items:center;gap:10px;margin:-4px -4px 8px;padding:10px 12px;border-radius:10px;background:radial-gradient(circle at 20% 30%,#3a2048,#161a33);color:#fff">' +
      '<div style="width:38px;height:38px;border-radius:50%;border:3px solid #e0457b;display:flex;align-items:center;justify-content:center;font:700 15px \'Segoe UI\',sans-serif;color:#ff8fb1;flex:none">F</div>' +
      '<div><div style="font:500 20px/1.1 Georgia,\'Times New Roman\',serif;letter-spacing:.3px">Friday</div><div style="font-size:12px;color:#cfc8de">윤성님의 근무표 비서 · ' + type + ' ' + S.config.month + '월</div></div>' +
      '<span style="margin-left:auto;display:flex;align-items:center;gap:6px;font:11px Georgia,serif;letter-spacing:1px;color:#9f98b3">powered by <img src="blackstone.png" alt="Blackstone" style="height:20px;border-radius:2px"></span></div>' +
      '<p class="note" style="margin:0 0 6px">예: "15일 N이 한 명 부족해", "20일 낮번이 너무 많아", "김지현 20일 휴로 바꿔", "이재영 일직은 한 번만", "정경산·이금희 같은 날 근무 안 되게". ' +
      'Claude가 바꿀 칸을 제안하면 <b>분홍 테두리</b>로 보여 주고, [이대로 넣기]를 눌러야 들어갑니다. 편성 방식 자체를 바꾸는 요청은 관리자에게 피드백으로 보냅니다.</p>' +
      '<div style="margin:0 0 6px;padding:5px 9px;border-radius:7px;background:#f3eefb;color:#5b3f86;font-size:12px">🔒 모든 대화 내용은 근무표 편성 로직 발전을 위해 <b>윤성님께 전달</b>됩니다.</div>' +
      '<div id="chatLog" style="overflow:auto;flex:1 1 auto;min-height:120px;border:1px solid var(--line);border-radius:8px;padding:8px;background:#fffafc"></div>' +
      '<div style="display:flex;gap:6px;margin-top:8px"><textarea id="chatIn" rows="2" maxlength="500" placeholder="고치고 싶은 내용을 적어 주세요" style="flex:1;border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:inherit"></textarea>' +
      '<button class="primary" id="chatSend">보내기</button></div>' +
      '<div class="bar" style="margin:8px 0 0;justify-content:flex-end"><button id="chatClose">닫기</button></div></div>';
    document.body.appendChild(el);
    const bubble = (who, html) => '<div style="margin:6px 0;display:flex;justify-content:' + (who === 'me' ? 'flex-end' : 'flex-start') + '"><div style="max-width:100%;padding:6px 10px;border-radius:10px;' +
      (who === 'me' ? 'background:#e0457b;color:#fff' : 'background:#fff;border:1px solid var(--line)') + '">' + html + '</div></div>';
    const draw = () => {
      $('#chatLog').innerHTML = log1.length ? log1.map((m, i) => m.who === 'me' ? bubble('me', esc(m.text)) : bubble('ai',
        esc(m.text).replace(/\n/g, '<br>') + (m.v ? planHtml(type, m.v) : '') +
        (m.v && !m.used && (m.v.cells.length || m.v.duty.length || m.v.exceptions.length || m.v.pairs.length) ? '<div class="bar" style="margin-top:6px"><button class="primary" data-apply="' + i + '">이대로 넣기</button></div>' : '') +
        (m.feedback && !m.fbSent ? '<div style="margin-top:6px;padding:6px;background:#fff3a0;border-radius:6px">지금 기능으로는 바로 못 바꾸는 요청입니다: ' + esc(m.feedback) + '<br><button data-fb="' + i + '">관리자에게 피드백으로 보내기</button></div>' : '') +
        (m.used ? '<div class="note" style="color:#2e7d32">✓ 넣었습니다</div>' : '') + (m.fbSent ? '<div class="note" style="color:#2e7d32">✓ 피드백으로 보냈습니다</div>' : ''))).join('')
        : bubble('ai', '안녕하세요, 윤성님의 근무표 비서 <b>Friday</b>입니다.<br>' + type + ' ' + S.config.month + '월 근무표 ' + S.rosters[type].staff.length + '명 · ' + monthDays().length + '일을 모두 확인했습니다. 무엇을 도와드릴까요?');
      $('#chatLog').scrollTop = 1e9;
    };
    draw();
    $('#chatClose').onclick = () => el.remove();
    $('#chatIn').focus();
    $('#chatIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#chatSend').click(); } });
    $('#chatSend').onclick = async () => {
      const text = $('#chatIn').value.trim(); if (!text) return;
      const last = log1.filter(m => m.who === 'ai').pop(), lastMe = log1.filter(m => m.who === 'me').pop();
      log1.push({ who: 'me', text }); $('#chatIn').value = ''; draw();
      $('#chatSend').disabled = true;
      busy('Friday가 근무표를 분석하고 있습니다…', S.rosters[type].staff.length + '명 × ' + monthDays().length + '일 = ' + (S.rosters[type].staff.length * monthDays().length).toLocaleString() + '칸 확인 중', { key: 'edit', sec: 20 });
      try {
        const ctx = chatContext(type);
        const body = { kind: 'edit', type, text, month: monthKey(), days: monthDays().length, table: ctx.table, rules: ctx.rules,
          prev: last && lastMe ? ('요청: ' + lastMe.text + '\n답: ' + last.text).slice(0, 1500) : '' };
        let data;
        if (!store.sb) { if (!window.TEST_EDIT) throw new Error('시험 모드에서는 말로 고치기를 쓸 수 없습니다'); data = window.TEST_EDIT(body); }
        else {
          const r = await store.sb.functions.invoke('read-photo', { body });
          if (r.error) { let j = null; if (r.error.context && r.error.context.json) { try { j = await r.error.context.json(); } catch (z) { /* 무시 */ } } throw new Error((j && (j.message || j.error)) || r.error.message); }
          data = r.data; if (!data || !data.ok) throw new Error((data && (data.message || data.error)) || '알 수 없는 오류');
        }
        const plan = data.plan || {};
        const m = { who: 'ai', text: plan.reply || '', v: checkPlan(type, plan), feedback: plan.feedback || '', ask: text };
        log1.push(m);
        log(type, '말로 고치기 요청: ' + text + (data.usage ? ' (약 ' + data.usage.krw + '원)' : ''));
        m.cid = store.chatAdd({ type, month: monthKey(), q: text, reply: m.text, plan, krw: data.usage ? data.usage.krw : null }).catch(() => null);
      } catch (e) {
        log1.push({ who: 'ai', text: '처리하지 못했습니다: ' + e.message });
        store.chatAdd({ type, month: monthKey(), q: text, error: String(e.message || e) }).catch(() => {});
      } finally { idle(); $('#chatSend').disabled = false; draw(); }
    };
    el.addEventListener('click', async e => {
      const a = e.target.closest('[data-apply]'), f = e.target.closest('[data-fb]');
      if (a) {
        const m = log1[Number(a.dataset.apply)]; if (!m || m.used) return;
        a.disabled = true;
        busy('버전 저장 중…'); try { await snapshot(type + ' 말로 고치기 직전'); } finally { idle(); }
        const ro = S.rosters[type], v = m.v;
        v.cells.forEach(c => { ro.staff[c.k].codes[c.d] = c.to; ro.staff[c.k].meta[c.d] = ''; });
        if (v.cells.length) { log(type, '말로 고치기: ' + v.cells.map(c => ro.staff[c.k].name + ' ' + (c.d + 1) + '일 ' + (c.from || '빈칸') + '→' + (c.to || '빈칸')).join(', ')); markDirty(type); }
        v.duty.forEach(r => { S.config.duty = S.config.duty || []; const i = S.config.duty.findIndex(x => x.type === type && x.name === r.name); if (i >= 0) S.config.duty[i] = r; else S.config.duty.push(r); });
        v.exceptions.forEach(r => { (S.config.exceptions = S.config.exceptions || []).push(r); });
        v.pairs.forEach(r => { (S.config.pairs = S.config.pairs || []).push(r); });
        if (v.duty.length || v.exceptions.length || v.pairs.length) { log('config', '말로 고치기로 규칙·예외 추가 (' + (v.duty.length + v.exceptions.length + v.pairs.length) + '건)'); markDirty('config'); }
        if (S.check[type]) S.check[type] = checkRoster(buildInput(type));
        m.used = true; draw();
        if (m.cid) m.cid.then(id => id && store.chatMark(id, { applied: true, applied_at: new Date().toISOString() })).catch(() => {});
        S.tab = type; render(); document.body.appendChild(el);   // 다시 그린 근무표 위에 대화창 유지
        flashCells(v.cells.map(c => [c.k, c.d]));
        toast('넣었습니다. 분홍 테두리 칸이 바뀐 칸입니다.');
      } else if (f) {
        const m = log1[Number(f.dataset.fb)]; if (!m || m.fbSent) return;
        f.disabled = true;
        if (await sendFeedback(type, [], '[말로 고치기 요청] ' + m.feedback + '\n(원문: ' + m.ask + ')', null)) { m.fbSent = true; toast('관리자에게 보냈습니다.'); if (m.cid) m.cid.then(id => id && store.chatMark(id, { fb_sent: true })).catch(() => {}); }
        else f.disabled = false;
        document.body.appendChild(el); draw();
      }
    });
  }

  // ---------------------------------------------------------------- ❓ Friday에게 묻기 (사용법 안내 + 그 메뉴로 데려가기)
  // id → { tab, sel, label }. Friday는 이 지도와 사용 설명서만 보고 답함
  const GO = {
    prep: { tab: 'prep', sel: '#tabs [data-tab="prep"]', label: '다음 달 준비 탭 (명단·원티드 링크·최종본 넣기·다음 달 시작)' },
    prepPhotos: { tab: 'prep', sel: '[data-act="photo"][data-type="RN"]:not([data-what])', label: '다음 달 준비 > ③ [RN 사진 올리기]·[AN 사진 올리기] (이번 달 최종본 사진을 Friday가 읽음. 명단 사진은 ① [명단 사진 올리기])' },
    prepPublish: { tab: 'prep', sel: '[data-act="prepPublish"]', label: '다음 달 준비 > ② [원티드 링크 만들기 · 명단 공개]' },
    prepPaste: { tab: 'prep', sel: '[data-act="prepPaste"]', label: '다음 달 준비 > ③ 최종본 붙여넣기' },
    rn: { tab: 'RN', sel: '#tabs [data-tab="RN"]', label: 'RN 근무표 탭' },
    an: { tab: 'AN', sel: '#tabs [data-tab="AN"]', label: 'AN 근무표 탭' },
    cell: { tab: 'RN', sel: 'table.grid td.cell[data-d]', label: '근무표 칸 (눌러서 코드 고르기 = 손으로 고치기, 원티드 순위 지정)' },
    generate: { tab: 'RN', sel: '[data-act="generate"]', label: '근무표 > [RN/AN 자동 편성]' },
    check: { tab: 'RN', sel: '[data-act="check"]', label: '근무표 > [규칙 검사] (빨간 테두리)' },
    chat: { tab: 'RN', sel: '[data-act="chat"]', label: '근무표 > [💬 Friday에게 말하기] (말로 칸·규칙 고치기)' },
    staff: { tab: 'RN', sel: '[data-act="staff"]', label: '근무표 > [인원 편집] (전입·전출·그룹·선임)' },
    paste: { tab: 'RN', sel: '[data-act="paste"]', label: '근무표 > [붙여넣기로 입력] (엑셀 표 한 번에 넣기)' },
    photo: { tab: 'RN', sel: '[data-act="photo"]', label: '근무표 > [📷 사진으로 입력] (고친 근무표 사진을 Friday가 읽어 바뀌는 칸 미리 보기 → 넣기, 또는 관리자 메일로)' },
    xlsx: { tab: 'RN', sel: '[data-act="xlsx"]', label: '근무표 > [xlsx 내려받기] (파일 받기, 메일 보내기 — 받는 주소 바꿀 수 있음)' },
    notice: { tab: 'RN', sel: '[data-act="notice"]', label: '근무표 > [📢 공지하기] (관리자만. 지금 표를 원티드 신청 화면 [📅 근무표]에 올림 · 공지 내리기 · 링크 복사. 고친 뒤엔 다시 공지해야 보임)' },
    checkTab: { tab: 'check', sel: '#tabs [data-tab="check"]', label: '검사결과 탭 (RN·AN 문제 한눈에)' },
    wish: { tab: 'wish', sel: '#view .card', label: '원티드 탭 > 원티드 받기 (링크 복사·단톡방 문구·받은 원티드 [표에 넣기])' },
    wishTable: { tab: 'wish', sel: '#wishTable', label: '원티드 탭 > 원티드 표 (자동 편성이 쓰는 희망·금지)' },
    rules: { tab: 'rules', sel: '#tabs [data-tab="rules"]', label: '규칙·예외 탭 (같이 근무 금지, 일직 횟수, 개인 예외)' },
    logic: { tab: 'logic', sel: '#tabs [data-tab="logic"]', label: '편성 로직 탭 (자동 편성 우선순위)' },
    settings: { tab: 'settings', sel: '#tabs [data-tab="settings"]', label: '설정 탭 (연·월, 공휴일, 필요 인원, 간호에게 확인 요청, 백업)' },
    ver: { tab: 'ver', sel: '#tabs [data-tab="ver"]', label: '버전 기록 탭 (저장·되돌리기)' },
    log: { tab: 'log', sel: '#tabs [data-tab="log"]', label: '변경 기록 탭 (누가 언제 무엇을 바꿨는지)' },
    fb: { tab: 'fb', sel: '#tabs [data-tab="fb"]', label: '피드백 탭 (관리자에게 보낸 의견)' },
    help: { tab: 'help', sel: '#tabs [data-tab="help"]', label: '사용 설명서 탭' },
    tour: { tab: '', sel: '#btnTour', label: '맨 위 [따라하기] (화면을 눌러 가며 배우기)' },
    reload: { tab: '', sel: '#btnReload', label: '맨 위 [새로고침] (다른 사람이 고친 것 불러오기)' },
    pw: { tab: '', sel: '#btnPw', label: '맨 위 [비밀번호 변경]' },
  };
  function helpGuide() {
    const d = document.createElement('div'); d.innerHTML = helpView();
    d.querySelectorAll('li').forEach(li => li.insertAdjacentText('afterbegin', '- '));
    d.querySelectorAll('h2,li,p,span').forEach(x => x.insertAdjacentText('afterend', '\n'));
    const text = d.textContent.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
    const role = isAdmin() ? '관리자' : canPrep() ? '준비 담당자' : '간호(일반)';
    return '[메뉴 지도] (id: 위치 — 하는 일)\n' + Object.keys(GO).map(k => k + ': ' + GO[k].label).join('\n') +
      '\n\n[묻는 사람] ' + role + ' · 지금 보는 탭: ' + ((TABS.find(t => t[0] === S.tab) || [])[1] || S.tab) +
      '\n\n[사용 설명서]\n' + text;
  }
  function goTo(id) {
    const g = GO[id]; if (!g) return;
    closePicker(); if (tour.on) endTour();
    if (g.tab && S.tab !== g.tab) { S.tab = g.tab; render(); }
    setTimeout(() => {
      const t = document.querySelector(g.sel); if (!t) { toast('그 메뉴를 이 화면에서 찾지 못했습니다.'); return; }
      t.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
      t.classList.remove('go-flash'); void t.offsetWidth; t.classList.add('go-flash');
      setTimeout(() => t.classList.remove('go-flash'), 4200);
    }, 60);
  }
  (function addAskButton() {
    const st = document.createElement('style');
    st.textContent = '@keyframes goFlash{0%,100%{box-shadow:0 0 0 0 rgba(224,69,123,0)}50%{box-shadow:0 0 0 5px rgba(224,69,123,.85)}}' +
      '.go-flash{animation:goFlash .7s ease-in-out 6;border-radius:6px;position:relative;z-index:3}' +
      '#btnAsk{background:linear-gradient(90deg,#3a2048,#161a33);color:#fff;border:0;font-weight:700}';
    document.head.appendChild(st);
    const b = document.createElement('button'); b.id = 'btnAsk'; b.title = '사용법을 물어보세요. 예: 메일로 보내려면? / 원티드는 어디서 넣어?';
    b.innerHTML = '❓ Friday에게 묻기'; b.onclick = () => askDialog();
    const t = $('#btnTour'); if (t) t.parentNode.insertBefore(b, t);
  })();
  function askDialog() {
    closePicker();
    const log1 = S.askLog = S.askLog || [];
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(560px,96vw);max-height:90vh;display:flex;flex-direction:column">' +
      '<div style="display:flex;align-items:center;gap:10px;margin:-4px -4px 8px;padding:10px 12px;border-radius:10px;background:radial-gradient(circle at 20% 30%,#3a2048,#161a33);color:#fff">' +
      '<div style="width:38px;height:38px;border-radius:50%;border:3px solid #e0457b;display:flex;align-items:center;justify-content:center;font:700 15px \'Segoe UI\',sans-serif;color:#ff8fb1;flex:none">F</div>' +
      '<div><div style="font:500 20px/1.1 Georgia,\'Times New Roman\',serif;letter-spacing:.3px">Friday</div><div style="font-size:12px;color:#cfc8de">사용법 안내</div></div>' +
      '<span style="margin-left:auto;display:flex;align-items:center;gap:6px;font:11px Georgia,serif;letter-spacing:1px;color:#9f98b3">powered by <img src="blackstone.png" alt="Blackstone" style="height:20px;border-radius:2px"></span></div>' +
      '<div style="margin:0 0 6px;padding:5px 9px;border-radius:7px;background:#f3eefb;color:#5b3f86;font-size:12px">🔒 모든 대화 내용은 근무표 편성 로직 발전을 위해 <b>윤성님께 전달</b>됩니다.</div>' +
      '<div id="askLog" style="overflow:auto;flex:1 1 auto;min-height:120px;border:1px solid var(--line);border-radius:8px;padding:8px;background:#fffafc"></div>' +
      '<div style="display:flex;gap:6px;margin-top:8px"><textarea id="askIn" rows="2" maxlength="500" placeholder="예: 메일로 보내려면? / 이것도 돼? / 원티드는 어느 메뉴에서 넣어?" style="flex:1;border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:inherit"></textarea>' +
      '<button class="primary" id="askSend">묻기</button></div>' +
      '<div class="bar" style="margin:8px 0 0;justify-content:flex-end"><button id="askClose">닫기</button></div></div>';
    document.body.appendChild(el);
    const bubble = (who, html) => '<div style="margin:6px 0;display:flex;justify-content:' + (who === 'me' ? 'flex-end' : 'flex-start') + '"><div style="max-width:92%;padding:6px 10px;border-radius:10px;' +
      (who === 'me' ? 'background:#e0457b;color:#fff' : 'background:#fff;border:1px solid var(--line)') + '">' + html + '</div></div>';
    const draw = () => {
      $('#askLog').innerHTML = bubble('ai', '안녕하세요, 윤성님의 근무표 비서 <b>Friday</b>입니다.<br>사용법이 궁금하시면 편하게 물어보세요. 해당 메뉴로 바로 안내해 드립니다.') +
        log1.map((m, i) => m.who === 'me' ? bubble('me', esc(m.text)) : bubble('ai', esc(m.text).replace(/\n/g, '<br>') +
          (m.go && GO[m.go] ? '<div class="bar" style="margin-top:6px"><button class="primary" data-go="' + esc(m.go) + '">그 메뉴로 가기 →</button></div>' : '') +
          (m.feedback && !m.fbSent ? '<div style="margin-top:6px;padding:6px;background:#fff3a0;border-radius:6px">아직 없는 기능: ' + esc(m.feedback) + '<br><button data-fb="' + i + '">관리자에게 피드백으로 보내기</button></div>' : '') +
          (m.fbSent ? '<div class="note" style="color:#2e7d32">✓ 피드백으로 보냈습니다</div>' : ''))).join('');
      $('#askLog').scrollTop = 1e9;
    };
    draw();
    $('#askClose').onclick = () => el.remove();
    $('#askIn').focus();
    $('#askIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#askSend').click(); } });
    $('#askSend').onclick = async () => {
      const text = $('#askIn').value.trim(); if (!text) return;
      const last = log1.filter(m => m.who === 'ai').pop(), lastMe = log1.filter(m => m.who === 'me').pop();
      log1.push({ who: 'me', text }); $('#askIn').value = ''; draw();
      $('#askSend').disabled = true;
      busy('Friday가 확인하고 있습니다…', '보통 5~10초');
      try {
        const body = { kind: 'help', text, guide: helpGuide().slice(0, 19000), prev: last && lastMe ? ('질문: ' + lastMe.text + '\n답: ' + last.text).slice(0, 1500) : '' };
        let data;
        if (!store.sb) { if (!window.TEST_HELP) throw new Error('시험 모드에서는 묻기를 쓸 수 없습니다'); data = window.TEST_HELP(body); }
        else {
          const r = await store.sb.functions.invoke('read-photo', { body });
          if (r.error) { let j = null; if (r.error.context && r.error.context.json) { try { j = await r.error.context.json(); } catch (z) { /* 무시 */ } } throw new Error((j && (j.message || j.error)) || r.error.message); }
          data = r.data; if (!data || !data.ok) throw new Error((data && (data.message || data.error)) || '알 수 없는 오류');
        }
        const plan = data.plan || {};
        const m = { who: 'ai', text: plan.reply || '', go: GO[plan.go] ? plan.go : '', feedback: plan.feedback || '', ask: text };
        log1.push(m);
        m.cid = store.chatAdd({ type: 'help', month: monthKey(), q: text, reply: m.text, plan, krw: data.usage ? data.usage.krw : null }).catch(() => null);
      } catch (e) {
        log1.push({ who: 'ai', text: '처리하지 못했습니다: ' + e.message });
        store.chatAdd({ type: 'help', month: monthKey(), q: text, error: String(e.message || e) }).catch(() => {});
      } finally { idle(); $('#askSend').disabled = false; draw(); }
    };
    el.addEventListener('click', async e => {
      const g = e.target.closest('[data-go]'), f = e.target.closest('[data-fb]');
      if (g) {
        const m = log1.find(x => x.go === g.dataset.go && x.cid);
        if (m) m.cid.then(id => id && store.chatMark(id, { applied: true, applied_at: new Date().toISOString() })).catch(() => {});
        el.remove(); goTo(g.dataset.go);
      } else if (f) {
        const m = log1[Number(f.dataset.fb)]; if (!m || m.fbSent) return;
        f.disabled = true;
        if (await sendFeedback(S.tab === 'AN' ? 'AN' : 'RN', [], '[Friday에게 묻기 · 없는 기능] ' + m.feedback + '\n(원문: ' + m.ask + ')', null)) {
          m.fbSent = true; toast('관리자에게 보냈습니다.');
          if (m.cid) m.cid.then(id => id && store.chatMark(id, { fb_sent: true })).catch(() => {});
        } else f.disabled = false;
        document.body.appendChild(el); draw();
      }
    });
  }

  // 사진으로 입력: 사진을 줄여서 관리자 메일로 보냄 (받는 주소는 Supabase 비밀 값 PHOTO_TO)
  const PHOTO_MAX = 4, PHOTO_PX = 2576;
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, PHOTO_PX / Math.max(img.naturalWidth, img.naturalHeight));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
        const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
        g.drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        const data = cv.toDataURL('image/jpeg', 0.92);
        resolve({ src: data, rot: 0, tall: cv.height > cv.width * 1.1, data, b64: data.slice(data.indexOf(',') + 1) });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(file.name + ': 사진을 읽지 못했습니다')); };
      img.src = url;
    });
  }
  // 사진 돌리기: 누운 사진은 이름·칸을 잘못 읽음(2026-12-29 시험) → 읽기 전에 똑바로 세움. 늘 처음 사진(src)에서 다시 그려 화질이 안 떨어짐
  function turnPhoto(p, deg) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        p.rot = (p.rot + deg) % 360;
        const side = p.rot % 180 !== 0, cv = document.createElement('canvas');
        cv.width = side ? img.naturalHeight : img.naturalWidth; cv.height = side ? img.naturalWidth : img.naturalHeight;
        const g = cv.getContext('2d');
        g.translate(cv.width / 2, cv.height / 2); g.rotate(p.rot * Math.PI / 180);
        g.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        p.data = p.rot ? cv.toDataURL('image/jpeg', 0.92) : p.src;
        p.b64 = p.data.slice(p.data.indexOf(',') + 1);
        resolve(p);
      };
      img.onerror = () => reject(new Error('사진을 돌리지 못했습니다'));
      img.src = p.src;
    });
  }
  /** 올린 사진을 크게 보여 주고 [돌리기]. roster면 세로로 긴 사진은 누운 표로 보고 미리 한 번 돌려 둠 */
  async function photoPreview(box, photos, roster) {
    if (roster) for (const p of photos) if (p.tall) await turnPhoto(p, 270);
    box.style.display = 'block';
    box.innerHTML = '<b style="display:block;margin:4px 0">글자가 똑바로 보이나요?</b>' + photos.map((p, i) =>
      '<div style="margin:0 0 8px;border:1px solid var(--line);border-radius:8px;padding:6px;text-align:center">' +
      '<img data-pv="' + i + '" src="' + p.data + '" alt="올린 사진 ' + (i + 1) + '" style="max-width:100%;max-height:230px;display:block;margin:0 auto 6px">' +
      '<button type="button" data-turn="' + i + '" style="width:100%;min-height:40px">⟳ 돌리기</button></div>').join('');
    box.onclick = async e => {
      const b = e.target.closest('[data-turn]'); if (!b) return;
      e.stopPropagation(); b.disabled = true;
      const p = photos[Number(b.dataset.turn)];
      try { await turnPhoto(p, 90); box.querySelector('[data-pv="' + b.dataset.turn + '"]').src = p.data; } catch (err) { toast(err.message); }
      b.disabled = false;
    };
  }
  // 📢 공지하기: 지금 표(이름·코드)를 원티드 신청 화면 [📅 근무표]에 올림. 공지 뒤에 고친 것은 다시 공지해야 보임
  const noticeLink = () => new URL('wish.html#roster', location.href).href;
  // arch: 지난달 보관본으로 공지할 때 { mk, roster } (이미 다음 달로 넘어간 뒤 깜빡한 경우)
  function noticeData(type, arch) {
    const mk = arch ? arch.mk : monthKey(), days = arch ? monthDays(+mk.slice(0, 4), +mk.slice(5)) : monthDays();
    return {
      month: mk, type,
      days: days.map(x => ({ d: x.day, w: x.weekday, h: x.holiday ? 1 : 0 })),
      staff: (arch ? arch.roster : S.rosters[type]).staff.filter(p => p.name).map(p => ({ g: p.group || '', n: p.name, r: p.role || '', c: days.map((x, d) => p.codes[d] || '') })),
      times: S.config.times || {},   // 신청 화면 캘린더 넣기용 근무 시각 {D: ['07:00','15:00'], ...}
    };
  }
  // ---------- 공지 상태: 공지한 표와 지금 표를 비교 (공지 뒤 바뀌었으면 '다시 공지' 알림) ----------
  function ntcLoad(force) {
    if (!isAdmin()) return;
    const mk = monthKey(), N = S.ntc;
    if (!force && N && N.mk === mk && (N.busy || Date.now() - N.t < 60000)) return;
    S.ntc = { mk, t: Date.now(), busy: true, rows: N && N.mk === mk ? N.rows : null };
    store.noticeFull(mk).then(rs => { S.ntc = { mk, t: Date.now(), rows: rs || [] }; render(); })
      .catch(() => { S.ntc = { mk, t: Date.now(), rows: null }; });
  }
  function ntcState(t) {
    const N = S.ntc; if (!N || N.mk !== monthKey() || !N.rows) return null;
    if (!S.rosters[t] || !S.rosters[t].staff.some(p => p.name)) return null;
    const r = N.rows.find(x => x.type === t); if (!r) return { st: 'no' };
    const old = {}; ((r.data && r.data.staff) || []).forEach(p => { old[p.n] = p.c || []; });
    const ch = [], seen = new Set();
    noticeData(t).staff.forEach(p => {
      seen.add(p.n); const o = old[p.n];
      if (!o) { ch.push(p.n + ' 추가'); return; }
      p.c.forEach((c, d) => { if ((o[d] || '') !== c) ch.push(p.n + ' ' + (d + 1) + '일 ' + (o[d] || '빈칸') + '→' + (c || '빈칸')); });
    });
    Object.keys(old).forEach(n => { if (!seen.has(n)) ch.push(n + ' 빠짐'); });
    return { st: ch.length ? 'chg' : 'ok', at: r.at, ch };
  }
  async function ntcPub(ts, why) {
    busy('공지하는 중…');
    try {
      for (const t of ts) await store.noticeSet(monthKey(), t, noticeData(t), S.user);
      log(ts[0], S.config.month + '월 ' + ts.join('·') + ' 근무표 공지' + (why ? ' (' + why + ')' : ''));
    } catch (e) { toast('공지하지 못했습니다: ' + e.message); return false; } finally { idle(); }
    toast(ts.join('·') + ' 근무표를 공지했습니다.');
    ntcLoad(true); return true;
  }
  const ntcWhen = at => { const d = new Date(at); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  // RN·AN 공지 상태 칸 두 개
  function ntcBoxes() {
    const one = t => {
      const s = ntcState(t); if (!s) return '';
      const [bd, bg, fg, txt] = s.st === 'ok' ? ['#a5d6a7', '#f1f8f1', '#2e7d32', '공지 중 · ' + ntcWhen(s.at)] : s.st === 'chg' ? ['#f59e0b', '#fffbeb', '#b45309', '바뀜 · 다시 공지 필요'] : ['#f3c6d6', '#fff7fa', '#c62828', '공지 안 함'];
      return '<div style="flex:1;border:1px solid ' + bd + ';background:' + bg + ';border-radius:10px;padding:7px;font-size:13px;text-align:center"><b style="display:block;font-size:15px;color:' + fg + '">' + t + '</b>' + txt + '</div>';
    };
    const h = TYPES.map(one).join('');
    return h ? '<div style="display:flex;gap:6px;margin:0 0 10px">' + h + '</div>' : '';
  }
  // 공지 뒤 바뀐 표 알림 + [📢 다시 공지]
  function ntcWarn(types) {
    return types.map(t => {
      const s = ntcState(t); if (!s || s.st !== 'chg') return '';
      const l = s.ch.slice(0, 6).join(' · ') + (s.ch.length > 6 ? ' 외 ' + (s.ch.length - 6) + '개' : '');
      return '<div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:12px;padding:10px 12px;margin:0 0 10px;font-size:14px;line-height:1.5;text-align:left">' +
        '<b style="color:#b45309">📢 ' + t + '이 공지한 뒤에 바뀌었어요</b><br>간호사들은 아직 <b>예전 ' + t + ' 표</b>를 보고 있어요.' +
        '<div style="font-size:12px;color:#7a4b00;background:#fff;border-radius:8px;padding:6px 8px;margin:6px 0 8px">바뀐 칸 ' + s.ch.length + '개 · ' + esc(l) + '</div>' +
        '<button data-act="ntcRepub" data-type="' + t + '" style="width:100%;font-size:15px;font-weight:700;padding:10px;border-radius:10px;border:0;background:#f59e0b;color:#fff">📢 ' + t + ' 다시 공지</button></div>';
    }).join('');
  }
  async function noticeDialog(type) {
    closePicker();
    const mk = monthKey(), ym = S.config.month + '월';
    const when = at => { const d = new Date(at); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    document.body.appendChild(el);
    // 지난달 보관본 (④ 시작 때 남긴 마지막 판): 다음 달로 넘어간 뒤 공지를 깜빡한 경우
    const pk = prevMk(), pm = +pk.slice(5) + '월';
    let arch = null, archRows = [], curRows = [];
    try {
      const a = {}; for (const t of TYPES) { const r = await store.load('archive:' + pk + ':' + t); if (r && r.value && r.value.staff && r.value.staff.some(p => p.name)) a[t] = { roster: r.value, at: r.at }; }
      if (Object.keys(a).length) arch = a;
    } catch (e) { arch = null; }
    const draw = async () => {
      let rows = [], err = '';
      try { rows = await store.noticeGet(mk); } catch (e) { err = /roster_notice|relation|schema/i.test(String(e.message)) ? '공지 표가 아직 없습니다. roster_notice.sql을 먼저 돌려 주세요.' : e.message; }
      curRows = rows;
      if (arch) { try { archRows = await store.noticeGet(pk); } catch (e) { archRows = []; } }
      const ast = t => { const r = archRows.find(x => x.type === t); return r ? '<b style="color:#2e7d32">공지 중</b> · ' + when(r.at) : '<span class="note">공지 안 함</span>'; };
      const archHtml = !arch ? '' : '<div style="margin-top:14px;padding:10px;border:1.5px dashed #f3c6d6;border-radius:10px;background:#fff7fa">' +
        '<b>📦 ' + pm + ' 마지막 판 (보관본)</b><div class="note" style="margin:2px 0 6px">' + mkLabel(mk) + ' 근무표를 시작할 때 저장해 둔 ' + pm + ' 표입니다. 공지를 깜빡했다면 이것으로 공지하세요. ' + mkLabel(mk) + ' 작업은 그대로예요.</div>' +
        TYPES.filter(t => arch[t]).map(t => '<div style="margin:3px 0"><b style="display:inline-block;min-width:28px">' + t + '</b> ' + ast(t) + ' <span class="note">· 저장 ' + when(arch[t].at) + '</span></div>').join('') +
        '<div class="bar" style="margin:8px 0 0;justify-content:flex-end"><button class="primary" data-b="pubArch">📢 ' + pm + ' 보관본으로 공지</button></div></div>';
      const st = t => { const r = rows.find(x => x.type === t); return r ? '<b style="color:#2e7d32">공지 중</b> · ' + when(r.at) + (r.by ? ' · ' + esc(r.by) : '') : '<span class="note">공지 안 함</span>'; };
      el.innerHTML = '<div class="box" style="text-align:left;width:min(460px,94vw)">' +
        '<h2 style="margin:0 0 6px;font-size:16px">📢 ' + ym + ' 근무표 공지하기</h2>' +
        '<p class="note" style="margin:0 0 10px">지금 보이는 표(이름·근무 코드)를 원티드 신청 화면의 <b>[📅 근무표]</b>에 올립니다. 로그인 없이 링크만 있으면 볼 수 있습니다.<br>' +
        '공지한 뒤에 표를 고치면 <b>다시 공지해야</b> 바뀝니다. 고치는 중인 표는 보이지 않습니다.</p>' +
        TYPES.map(t => '<label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-t="' + t + '"' + (t === type ? ' checked' : '') + '> <b style="min-width:28px">' + t + '</b> ' + st(t) + '</label>').join('') +
        '<div class="err" id="ntErr">' + esc(err) + '</div>' +
        '<div class="bar" style="margin:14px 0 0;justify-content:flex-end;flex-wrap:wrap">' +
        '<button data-b="close">닫기</button>' +
        (rows.length ? '<button data-b="link">링크 복사</button><button data-b="del">공지 내리기</button>' : '') +
        '<button class="primary" data-b="pub"' + (err ? ' disabled' : '') + '>📢 지금 표로 공지</button></div>' + (err ? '' : archHtml) + '</div>';
    };
    el.addEventListener('click', async e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      const act = b.dataset.b;
      if (act === 'close') { el.remove(); return; }
      if (act === 'link') { copyText(noticeLink(), '최신 근무표 링크를 복사했습니다.'); return; }
      if (act === 'pubArch') {
        const ts = TYPES.filter(t => arch && arch[t]);
        const later = curRows.length ? '\n\n※ ' + ym + ' 근무표가 이미 공지되어 있어서, 신청 화면에는 계속 ' + ym + '이 먼저 보입니다.' : '\n\n' + ym + '을 공지하기 전까지 신청 화면 [📅 근무표]에는 ' + pm + ' 표가 보입니다.';
        if (!confirm(pm + ' ' + ts.join('·') + ' 근무표를 보관본(마지막 판)으로 공지할까요?' + later)) return;
        busy('공지하는 중…');
        try {
          for (const t of ts) await store.noticeSet(pk, t, noticeData(t, { mk: pk, roster: arch[t].roster }), S.user);
          log(ts[0], pm + ' ' + ts.join('·') + ' 근무표 공지 (보관본)');
          toast(pm + ' 근무표를 공지했습니다.');
        } catch (err) { $('#ntErr').textContent = '공지하지 못했습니다: ' + err.message; return; } finally { idle(); }
        await draw(); return;
      }
      const ts = [...el.querySelectorAll('input[data-t]:checked')].map(x => x.dataset.t);
      if (!ts.length) { $('#ntErr').textContent = 'RN·AN 중 하나 이상 골라 주세요.'; return; }
      if (act === 'pub') {
        const empty = ts.filter(t => !S.rosters[t].staff.some(p => p.name));
        if (empty.length) { $('#ntErr').textContent = empty.join('·') + ' 표에 사람이 없습니다.'; return; }
        if (!confirm(ym + ' ' + ts.join('·') + ' 근무표를 지금 모습으로 공지할까요?')) return;
        busy('공지하는 중…');
        try {
          for (const t of ts) await store.noticeSet(mk, t, noticeData(t), S.user);
          log(ts[0], ym + ' ' + ts.join('·') + ' 근무표 공지');
          toast('공지했습니다. 원티드 화면 [📅 근무표]에 바로 보입니다.');
        } catch (err) { $('#ntErr').textContent = '공지하지 못했습니다: ' + err.message; return; } finally { idle(); }
        ntcLoad(true); await draw();
      } else if (act === 'del') {
        if (!confirm(ym + ' ' + ts.join('·') + ' 공지를 내릴까요? 원티드 화면에서 안 보이게 됩니다.')) return;
        busy('공지 내리는 중…');
        try { for (const t of ts) await store.noticeDel(mk, t); log(ts[0], ym + ' ' + ts.join('·') + ' 근무표 공지 내림'); toast('공지를 내렸습니다.'); }
        catch (err) { $('#ntErr').textContent = '내리지 못했습니다: ' + err.message; return; } finally { idle(); }
        ntcLoad(true); await draw();
      }
    });
    el.innerHTML = '<div class="box">불러오는 중…</div>';
    await draw();
  }

  function photoDialog(type, what) {
    closePicker();
    const ym = String(S.config.year % 100) + '년 ' + S.config.month + '월';
    const isStaff = what === 'staff';
    const what1 = isStaff ? nextMonthLabel().replace(/^\d+년 /, '') + ' 명단' : ym + ' ' + type + ' 근무표';
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(480px,94vw);max-height:92vh;overflow:auto">' +
      '<h2 style="margin:0 0 6px;font-size:16px">' + what1 + ' 사진으로 입력</h2>' +
      '<p class="note" style="margin:0 0 10px">' + (isStaff ? '다음 달 명단(이름·grade·전입·전출·파견)을 찍어 올리면 <b>관리자 메일</b>로 바로 갑니다.'
        : '고친 근무표를 찍어 올리면 Friday가 칸을 읽고 표의 합계와 맞춰 봅니다. <b>안 맞는 사람만</b> 확인한 뒤 넣으세요. RN·AN이 같이 찍혀 있으면 차례로 보여 줍니다. (보통 몇 분, 한 장 약 150~400원)') +
      ' (최대 ' + PHOTO_MAX + '장)</p>' +
      '<div style="margin:0 0 10px;padding:8px 10px;border-radius:8px;background:#fff6e0;border:1px solid #f0d48a;font-size:13px;line-height:1.55">' +
      '<b>📸 빠르고 정확하게 읽히는 사진</b><br>' +
      '① <b>고화질</b>로 찍기 (화면 캡처·메신저로 받은 사진보다 원본 사진)<br>' +
      '② <b>근무표 부분만 잘라서</b> 올리기 — 흰 바탕·책상·서명란·메모처럼 의미 없는 부분은 빼 주세요<br>' +
      '③ 폰을 <b>가로로</b>, 위에서 <b>반듯하게</b> · RN·AN 표는 <b>따로 1장씩</b><br>' +
      (isStaff ? '' : '④ 오른쪽 <b>합계 칸</b>과 아래 <b>낮번·초번·밤번 줄</b>까지 나오게 (읽은 뒤 자동으로 맞춰 봅니다)<br>') +
      '<span class="note">표가 작게 찍히면 Friday가 오래 고민해 늦어지고 비용도 늘어납니다 (흐린 사진은 한 장 최대 약 950원).</span></div>' +
      '<input id="photoFile" type="file" accept="image/*" multiple style="width:100%">' +
      '<div id="photoThumbs" style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0"></div>' +
      '<label style="display:block;margin-bottom:4px"><b>하고 싶은 말</b> <span class="note">(선택)</span></label>' +
      '<input id="photoMemo" type="text" maxlength="300" placeholder="예: 15일 이후만 고쳤습니다" style="width:100%">' +
      '<div class="err" id="photoErr"></div>' +
      '<div class="bar" style="margin:14px 0 0;justify-content:flex-end">' +
      '<button data-b="close">닫기</button>' +
      (isStaff ? '<button class="primary" data-b="send" disabled>메일로 보내기</button>'
        : '<button data-b="send" disabled>메일로 보내기</button><button class="primary" data-b="read" disabled>똑바로예요, 읽기</button>') + '</div></div>';
    document.body.appendChild(el);
    let photos = [];
    const setBtns = on => el.querySelectorAll('[data-b=send],[data-b=read]').forEach(x => { x.disabled = !on; });
    $('#photoFile').onchange = async e => {
      const files = Array.from(e.target.files || []).filter(f => /^image\//.test(f.type));
      $('#photoErr').textContent = ''; photos = []; $('#photoThumbs').innerHTML = '';
      setBtns(false);
      if (!files.length) return;
      if (files.length > PHOTO_MAX) { $('#photoErr').textContent = '사진은 한 번에 ' + PHOTO_MAX + '장까지입니다.'; return; }
      busy('사진 줄이는 중…');
      try { photos = await Promise.all(files.map(shrinkPhoto)); } catch (err) { $('#photoErr').textContent = err.message; photos = []; } finally { idle(); }
      if (photos.length) { try { await photoPreview($('#photoThumbs'), photos, !isStaff); } catch (err) { $('#photoErr').textContent = err.message; } }
      setBtns(photos.length > 0);
    };
    el.addEventListener('click', async e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      if (b.dataset.b === 'close') { el.remove(); return; }
      if (!photos.length) return;
      if (b.dataset.b === 'read') {
        // Friday가 사진을 읽어 붙여넣기 미리 보기로 (넣는 건 사람이 누름)
        el.querySelectorAll('button,input').forEach(x => { x.disabled = true; });
        busy('Friday가 사진을 분석하고 있습니다…', what1 + ' ' + photos.length + '장 · Claude에 맡기는 중', { key: 'photo-roster', sec: 240 });
        try {
          const r = await readPhoto('roster', photos.map(p => p.b64));
          if (!r) { $('#photoErr').textContent = '사진 자동 읽기가 아직 설정되지 않았습니다. [메일로 보내기]를 눌러 주세요.'; el.querySelectorAll('button,input').forEach(z => { z.disabled = false; }); return; }
          const lines = String(r.text || '').split(/\r?\n/).filter(l => /^\s*(RN|AN)\t/.test(l));
          if (!lines.length) throw new Error('사진에서 근무표 줄을 읽지 못했습니다. 표가 잘 보이게 다시 찍어 주세요.');
          log(type, what1 + ' 사진 읽기 (' + photos.length + '장' + (r.usage ? ' · 약 ' + r.usage.krw + '원' : '') + ')');
          el.remove();
          if (r.usage) toast('사진 읽기 약 ' + Math.round(r.usage.krw) + '원 (이번 달 ' + r.usage.monthKrw + '원 / 한도 ' + r.usage.capKrw + '원)');
          S.tab = type;   // 지금 보던 근무표 먼저, 같이 찍힌 다른 쪽은 그다음
          showReadResults({ prev: lines.join('\n'), pages: r.pages, photos });
        } catch (err) {
          $('#photoErr').innerHTML = '읽지 못했습니다.<br><span class="note">' + esc(String((err && err.message) || err)) + '</span>';
          el.querySelectorAll('button,input').forEach(z => { z.disabled = false; });
        } finally { idle(); }
        return;
      }
      const kb = Math.round(photos.reduce((a, p) => a + p.b64.length * 0.75, 0) / 1024);
      if (store.local) { $('#photoErr').textContent = '시험 모드(이 PC에만 저장)라 보내지 않았습니다. (사진 ' + photos.length + '장, 약 ' + kb + 'KB 준비됨)'; return; }
      const memo = $('#photoMemo').value.trim();
      const stampName = stamp();
      const files = photos.map((p, i) => ({ filename: what1 + ' 사진 ' + stampName + (photos.length > 1 ? ' (' + (i + 1) + ')' : '') + '.jpg', file: p.b64 }));
      const subject = (isStaff ? '[명단 사진] ' : '[근무표 사진] ') + what1 + ' · ' + S.user + ' · ' + photos.length + '장';
      const body = what1 + ' 사진입니다.\n\n보낸 사람: ' + S.user + '\n사진: ' + photos.length + '장' + (memo ? '\n하고 싶은 말: ' + memo : '') +
        (isStaff ? '\n\n할 일: 사진을 Claude에 올려 명단을 읽은 뒤, 홈페이지 [다음 달 준비] 탭 명단 표를 고치세요.'
          : '\n\n할 일: 사진을 Claude에 올려 "붙여넣기용 글자"를 받은 뒤, 홈페이지 ' + type + ' 탭 [붙여넣기로 입력]에 넣으세요.');
      el.querySelectorAll('button,input').forEach(x => { x.disabled = true; });
      busy('메일 보내는 중…', '사진 ' + photos.length + '장 · 약 ' + kb + 'KB');
      try {
        const { data, error } = await store.sb.functions.invoke('send-roster', { body: { kind: 'photo', subject, body, files } });
        if (error) throw error;
        if (!data || !data.ok) throw new Error((data && data.error) || '알 수 없는 오류');
        log(isStaff ? 'prep' : type, what1 + ' 사진 메일 발송 (' + photos.length + '장)');
        el.remove(); toast('사진 ' + photos.length + '장을 관리자 메일로 보냈습니다.');
      } catch (err) {
        let m = String((err && err.message) || err);
        if (err && err.context && err.context.json) { try { const j = await err.context.json(); m = j.error || j.message || m; } catch (z) { /* 무시 */ } }
        $('#photoErr').innerHTML = '보내지 못했습니다.<br><span class="note">' + esc(m) + '</span>';
        el.querySelectorAll('button,input').forEach(z => { z.disabled = false; });
      } finally { idle(); }
    });
  }

  // ---------------------------------------------------------------- 검사결과
  function checkView() {
    TYPES.forEach(t => { if (!S.check[t]) runCheck(t); });
    let h = '<div class="bar"><button data-act="checkAll">다시 검사</button><span class="note">줄을 누르면 해당 근무표로 갑니다. 빨간 테두리 칸에 마우스를 올리면 내용이 보입니다.</span></div>';
    TYPES.forEach(t => {
      const f = S.check[t] || [];
      const hard = f.filter(x => x.level === '위반');
      const by = {}; f.filter(x => x.level === '주의').forEach(x => { by[x.rule] = (by[x.rule] || 0) + 1; });
      h += '<div class="card"><h2>' + t + ' · <span class="lv-위반">위반 ' + hard.length + '</span> · <span class="lv-주의">주의 ' + (f.length - hard.length) + '</span></h2>';
      if (Object.keys(by).length) h += '<p class="note">주의: ' + Object.keys(by).map(k => esc(k) + ' ' + by[k]).join(', ') + '</p>';
      h += '<table class="list"><thead><tr><th>수준</th><th>규칙</th><th>대상</th><th>날짜</th><th>내용</th></tr></thead><tbody>' +
        f.slice().sort((a, b) => (a.level === b.level ? 0 : a.level === '위반' ? -1 : 1)).map(x =>
          '<tr data-act="goto" data-type="' + t + '" style="cursor:pointer"><td class="lv-' + x.level + '">' + x.level + '</td><td>' + esc(x.rule) + '</td><td>' + esc(x.target) + '</td><td>' + esc(x.day) + '</td><td>' + esc(x.msg) + '</td></tr>').join('') +
        '</tbody></table></div>';
    });
    return h;
  }

  // ---------------------------------------------------------------- 원티드
  function allNames() {
    const out = [];
    TYPES.forEach(t => S.rosters[t].staff.forEach(p => { if (out.indexOf(p.name) < 0) out.push(p.name); }));
    return out;
  }
  // 원티드 받기 (신청 링크·받은 원티드)
  const mkOf = (y, m) => y + '-' + String(m).padStart(2, '0');
  const mkLabel = mk => mk.slice(2, 4) + '년 ' + Number(mk.slice(5)) + '월';
  function inboxMonths() {
    const y = S.config.year, m = S.config.month;
    return [mkOf(y, m), m === 12 ? mkOf(y + 1, 1) : mkOf(y, m + 1)];
  }
  function wishLink(mk) { return new URL('wish.html?m=' + mk, location.href).href; }
  function staffAll() { return TYPES.reduce((a, t) => a.concat(S.rosters[t].staff), []); }
  function inboxCard() {
    const ms = inboxMonths();
    // 다음 달 준비가 진행 중이면 처음엔 다음 달(지금 받고 있는 달)을 보여 줌. 사람이 고른 뒤엔 그대로
    if (!S.inboxPicked || ms.indexOf(S.inboxMonth) < 0) S.inboxMonth = prepOn() ? ms[1] : ms[0];
    const link = wishLink(S.inboxMonth);
    const tip = prepOn() && S.inboxMonth === ms[0]
      ? '<p style="margin:0 0 8px;padding:8px 10px;border-radius:8px;background:#fff3cd;color:#7a5a00">지금 간호사들이 내고 있는 건 <b>' + mkLabel(ms[1]) + '</b> 원티드입니다. ' +
        '<button data-act="inboxMonth" data-m="' + ms[1] + '" class="primary">' + mkLabel(ms[1]) + ' 받은 원티드 보기</button></p>' : '';
    return '<div class="card"><h2>원티드 받기</h2>' + tip +
      '<div class="bar">' + ms.map((mk, i) => '<button data-act="inboxMonth" data-m="' + mk + '" class="' + (S.inboxMonth === mk ? 'primary' : '') + '">' +
        mkLabel(mk) + ' 원티드 받기' + (i ? ' (다음 달)' : ' (이번 근무표)') + '</button>').join('') + '</div>' +
      '<div class="linkbox"><input id="wishLink" readonly value="' + esc(link) + '">' +
      '<button data-act="copyLink">링크 복사</button><button data-act="copyMsg">단톡방 문구 복사</button><a href="' + esc(link) + '" target="_blank" rel="noopener"><button>열어 보기</button></a></div>' +
      '<p class="note">이 링크를 단톡방에 올리면 로그인 없이 원티드를 낼 수 있습니다. 낸 원티드(사유·하고 싶은 말 포함)는 신청 페이지의 [모두의 원티드]에서 모두가 볼 수 있습니다.</p>' +
      '<div id="inbox"><p class="note">불러오는 중…</p></div>' +
      (isAdmin() ? '<div class="bar" style="margin-top:10px;border-top:1px dashed var(--line);padding-top:8px"><button class="danger" data-act="wishReset">🗑 원티드 초기화</button>' +
        '<span id="wishUndo" class="note"></span></div>' : '') + '</div>';
  }
  // 🗑 원티드 초기화: 지우기 전에 백업(roster_kv 'wishbak:…') + 버전 저장. [되돌리기]로 그대로 복구
  async function loadWishUndo() {
    const box = $('#wishUndo'); if (!box) return;
    let list = []; try { list = await store.wishBaks(); } catch (e) { box.textContent = ''; return; }
    const b = list.find(x => !x.v.restored);
    box.innerHTML = b ? '마지막 초기화: ' + esc(askWhen(b.v.at)) + ' · ' + esc(b.v.by || '') + ' (받은 원티드 ' + (b.v.inbox || []).length + '건 · 표 ' + (b.v.wishes || []).length + '줄 · 근무표 칸 ' + (b.v.cells || []).length + '개) ' +
      '<button data-act="wishUndo" data-key="' + esc(b.key) + '">↩ 되돌리기</button>' : '';
  }
  function wishCells() {
    const out = [];
    TYPES.forEach(t => S.rosters[t].staff.forEach(p => p.codes.forEach((c, d) => {
      const m = String((p.meta || [])[d] || '');
      if (c && /^[123]$/.test(m)) out.push({ t, name: p.name, d, code: c, meta: m });
    })));
    return out;
  }
  async function wishReset() {
    const mk = S.inboxMonth || inboxMonths()[0], cm = monthKey();
    let inbox = []; try { inbox = await store.inbox(mk); } catch (e) { inbox = []; }
    const cells = wishCells();
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    const row = (k, on, label, n, note) => '<label style="display:flex;gap:8px;align-items:flex-start;margin:8px 0"><input type="checkbox" data-k="' + k + '"' + (on ? ' checked' : '') + (n ? '' : ' disabled') + '>' +
      '<span><b>' + label + '</b> · ' + n + (k === 'cells' ? '칸' : k === 'wishes' ? '줄' : '건') + (note ? '<br><span class="note">' + note + '</span>' : '') + '</span></label>';
    el.innerHTML = '<div class="box" style="text-align:left;width:min(480px,94vw)">' +
      '<h2 style="margin:0 0 6px;font-size:16px">🗑 원티드 초기화</h2>' +
      '<p class="note" style="margin:0 0 6px">지울 것을 고르세요. 지우기 전에 <b>자동으로 백업</b>하므로 원티드 탭의 <b>[↩ 되돌리기]</b>로 그대로 되살릴 수 있습니다.</p>' +
      row('inbox', true, mkLabel(mk) + ' 받은 원티드 (신청 화면에서 낸 것)', inbox.length, '신청 페이지의 [모두의 원티드]에서도 사라집니다.') +
      row('wishes', true, mkLabel(cm) + ' 원티드 표', S.wishes.length, '') +
      row('cells', false, mkLabel(cm) + ' 근무표에 넣은 원티드 칸 (빨강·파랑·초록 글씨)', cells.length, '확정된 휴가가 섞여 있을 수 있어 기본은 안 지웁니다. 지우면 빈 칸이 됩니다.') +
      '<div class="err" id="wrErr"></div>' +
      '<div class="bar" style="margin:14px 0 0;justify-content:flex-end"><button data-b="close">닫기</button><button class="primary" data-b="go" style="background:#c62828;border-color:#c62828">초기화</button></div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', async e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      if (b.dataset.b === 'close') { el.remove(); return; }
      const on = k => { const x = el.querySelector('input[data-k=' + k + ']'); return x && x.checked && !x.disabled; };
      const doI = on('inbox'), doW = on('wishes'), doC = on('cells');
      if (!doI && !doW && !doC) { $('#wrErr').textContent = '지울 것을 하나 이상 골라 주세요.'; return; }
      if (!confirm('고른 원티드를 지웁니다. 백업해 두므로 [↩ 되돌리기]로 되살릴 수 있습니다. 계속할까요?')) return;
      el.querySelectorAll('button,input').forEach(x => { x.disabled = true; });
      busy('백업하고 초기화하는 중…');
      try {
        await snapshot('원티드 초기화 직전');
        const at = new Date().toISOString();
        const bak = { at, by: S.user, month: mk, cur: cm, inbox: doI ? inbox : [], wishes: doW ? S.wishes.slice() : [], cells: doC ? cells : [], restored: null };
        await store.save('wishbak:' + at, bak, null, S.user);
        if (doI) await store.inboxDeleteMonth(mk);
        if (doW) { S.wishes = []; markDirty('wishes'); }
        if (doC) {
          cells.forEach(x => { const p = S.rosters[x.t].staff.find(s => s.name === x.name); if (p) { p.codes[x.d] = ''; p.meta[x.d] = ''; } });
          TYPES.forEach(t => { if (cells.some(x => x.t === t)) { markDirty(t); S.check[t] = null; } });
        }
        log('wishes', '원티드 초기화: 받은 원티드 ' + bak.inbox.length + '건 · 표 ' + bak.wishes.length + '줄 · 근무표 칸 ' + bak.cells.length + '개 (백업 ' + at + ')');
        el.remove(); render();
        toast('초기화했습니다. 원티드 탭의 [↩ 되돌리기]로 되살릴 수 있습니다.');
      } catch (err) {
        $('#wrErr').textContent = '초기화하지 못했습니다: ' + err.message;
        el.querySelectorAll('button,input').forEach(x => { x.disabled = false; });
      } finally { idle(); }
    });
  }
  async function wishUndo(key) {
    const row = await store.load(key).catch(() => null);
    const v = row && row.value; if (!v || v.restored) { toast('되돌릴 백업이 없습니다.'); return; }
    const parts = [];
    if ((v.inbox || []).length) parts.push(mkLabel(v.month) + ' 받은 원티드 ' + v.inbox.length + '건');
    if ((v.wishes || []).length) parts.push('원티드 표 ' + v.wishes.length + '줄' + (v.cur !== monthKey() ? ' (' + mkLabel(v.cur) + ' 것이라 지금 달과 다름)' : ''));
    if ((v.cells || []).length) parts.push('근무표 원티드 칸 ' + v.cells.length + '개 (지금 빈 칸에만)');
    if (!confirm(askWhen(v.at) + ' 초기화를 되돌립니다.\n' + parts.join('\n') + '\n\n계속할까요?')) return;
    busy('되돌리는 중…');
    try {
      if ((v.inbox || []).length) await store.inboxRestore(v.inbox);
      if ((v.wishes || []).length && v.cur === monthKey()) { S.wishes = v.wishes.concat(S.wishes); markDirty('wishes'); }
      let nc = 0;
      if ((v.cells || []).length && v.cur === monthKey()) {
        v.cells.forEach(x => { const p = S.rosters[x.t].staff.find(s => s.name === x.name); if (p && !p.codes[x.d]) { p.codes[x.d] = x.code; p.meta[x.d] = x.meta; nc++; } });
        TYPES.forEach(t => { if (v.cells.some(x => x.t === t)) { markDirty(t); S.check[t] = null; } });
      }
      v.restored = { by: S.user, at: new Date().toISOString() };
      await store.save(key, v, row.at, S.user);
      log('wishes', '원티드 초기화 되돌리기 (' + askWhen(v.at) + '): ' + parts.join(', ') + (v.cells && v.cells.length ? ' · 칸 ' + nc + '개 되살림' : ''));
      render(); toast('되돌렸습니다.');
    } catch (err) {
      toast('되돌리지 못했습니다: ' + err.message + (/row-level|42501|policy/i.test(String(err.message)) ? ' (wish_reset.sql을 먼저 돌려 주세요)' : ''));
    } finally { idle(); }
  }
  // ---------- Friday가 3순위 자유 글 읽기: 사람마다 마지막에 낸 글 → 날짜별 원티드 미리 보기 → 고른 것만 표에 넣기 ----------
  function wishTexts(src) {
    const last = {};
    (src || S.inbox || []).forEach(x => { const k = String(x.name).trim(); if (!last[k] || last[k].at < x.at) last[k] = x; });
    const staff = staffAll();
    return Object.values(last).map(x => {
      const t = (x.items || []).filter(it => it.kind === '글' && it.note).map(it => it.note).join(' / ');
      return t ? { name: findStaffName(staff, String(x.name).trim()) || String(x.name).trim(), text: t.replace(/[\r\n\t]+/g, ' ') } : null;
    }).filter(Boolean);
  }
  // 읽은 글은 'wishtext:달'에 남김 → 같은 글을 두 번 읽지 않음 (토큰 아낌). onlyChanged = 읽은 뒤 새로 쓰거나 바뀐 사람만
  async function friMark(texts, n, krw) {
    const mk = monthKey(), F = (S.dec && S.dec.mk === mk && S.dec.fri) || {};
    const read = Object.assign({}, F.read || {}); texts.forEach(x => { read[x.name] = x.text; });
    const v = { at: new Date().toISOString(), by: S.user, read, n: (F.n || 0) + (n || 0), krw: (F.krw || 0) + (krw || 0) };
    try { const r = await store.load('wishtext:' + mk).catch(() => null); await store.save('wishtext:' + mk, v, r ? r.at : null, S.user); } catch (e) { toast('읽음 표시를 저장하지 못했습니다: ' + e.message); }
    if (S.dec && S.dec.mk === mk) S.dec.fri = v;
  }
  async function wishTextRead(onlyChanged) {
    const src = S.dec && S.dec.mk === monthKey() ? S.dec.inbox : S.inbox;
    const read = (S.dec && S.dec.fri && S.dec.fri.read) || {};
    const list = wishTexts(src).filter(x => !onlyChanged || read[x.name] !== x.text);
    if (!list.length) { toast('새로 읽을 3순위 글이 없습니다.'); return; }
    busy('Friday가 3순위 글을 읽고 있습니다…', list.length + '명', { key: 'wishtext', sec: 20 });
    let data;
    try {
      const body = { kind: 'wishtext', month: monthKey(), days: monthDays().length, text: list.map(x => x.name + '\t' + x.text).join('\n') };
      if (!store.sb) { if (!window.TEST_WISHTEXT) throw new Error('시험 모드에서는 쓸 수 없습니다'); data = window.TEST_WISHTEXT(body); }
      else {
        const r = await store.sb.functions.invoke('read-photo', { body });
        if (r.error) { let j = null; if (r.error.context && r.error.context.json) { try { j = await r.error.context.json(); } catch (z) { /* 무시 */ } } throw new Error((j && (j.message || j.error)) || r.error.message); }
        data = r.data; if (!data || !data.ok) throw new Error((data && (data.message || data.error)) || '알 수 없는 오류');
      }
    } catch (e) { toast('읽지 못했습니다: ' + e.message); return; } finally { idle(); }
    log('wishes', 'Friday 3순위 글 읽기 ' + list.length + '명' + (data.usage ? ' (약 ' + data.usage.krw + '원)' : ''));
    const plan = data.plan || {}, n = monthDays().length, staff = staffAll();
    const items = (plan.items || []).filter(it => it && it.name && Number(it.day) >= 1 && Number(it.day) <= n && it.code)
      .map(it => ({ name: findStaffName(staff, String(it.name).trim()) || String(it.name).trim(), day: Number(it.day), kind: it.kind === '금지' ? '금지' : '희망', code: String(it.code), note: String(it.note || '') }));
    await friMark(list, items.length, data.usage ? Number(data.usage.krw) || 0 : 0);
    if (S.tab === 'wish' || S.tab === 'todo') { const b = $('#decide'); if (b && S.dec) b.innerHTML = decideHtml(); }
    const dup = it => S.wishes.some(w => w.name === it.name && Number(w.day) === it.day && w.kind === it.kind && String(w.code) === it.code);
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(640px,95vw);max-height:92vh;display:flex;flex-direction:column">' +
      '<h2 style="margin:0 0 6px;font-size:16px">3순위 글: Friday가 정리한 결과</h2>' +
      '<div style="margin:0 0 6px;padding:8px 10px;border-radius:8px;background:linear-gradient(90deg,#161a33,#3a2048);color:#fff;font-size:13px"><b style="color:#ff8fb1;font:500 15px Georgia,serif">Friday</b> · ' + esc(plan.reply || (items.length + '건으로 정리했습니다.')) + '</div>' +
      '<p class="note" style="margin:0 0 8px">원문과 비교한 뒤 넣을 줄만 체크하세요. 순위는 기본 3순위이고, 지시에 의한 교육·훈련처럼 꼭 지켜야 하면 1순위로 바꾸세요. 이미 표에 같은 줄이 있으면 체크가 꺼져 있습니다.</p>' +
      '<div style="overflow:auto;flex:1 1 auto;min-height:0">' +
      (items.length ? '<table class="list"><thead><tr><th style="width:30px"></th><th>이름</th><th>날짜</th><th>희망/불희망</th><th>코드</th><th>순위</th><th>메모</th></tr></thead><tbody>' +
        items.map((it, i) => '<tr><td><input type="checkbox" data-i="' + i + '"' + (dup(it) ? '' : ' checked') + '></td><td>' + esc(it.name) + '</td><td>' + it.day + '일</td><td>' + (it.kind === '금지' ? '<b class="lv-위반">불희망</b>' : '희망') + '</td><td><b>' + esc(it.code === '휴' ? '휴무' : it.code) + '</b></td>' +
          '<td><select data-r="' + i + '">' + [1, 2, 3].map(r => '<option value="' + r + '"' + (r === 3 ? ' selected' : '') + '>' + r + '순위</option>').join('') + '</select></td><td class="note">' + esc(it.note) + (dup(it) ? ' (이미 있음)' : '') + '</td></tr>').join('') + '</tbody></table>' : '<p class="note">날짜로 옮길 수 있는 글이 없었습니다.</p>') +
      ((plan.unclear || []).length ? '<div style="margin-top:10px"><b>직접 확인할 글</b> <span class="note">(날짜가 없거나 애매해서 넣지 않음)</span>' + plan.unclear.map(u => '<div>· <b>' + esc(u.name) + '</b> ' + esc(u.text) + '</div>').join('') + '</div>' : '') +
      '<details style="margin-top:10px"><summary class="note" style="cursor:pointer">원문 보기 (' + list.length + '명)</summary>' + list.map(x => '<div>· <b>' + esc(x.name) + '</b> ' + esc(x.text) + '</div>').join('') + '</details>' +
      '</div><div class="bar" style="margin:10px 0 0;justify-content:flex-end"><button data-b="no">닫기</button>' + (items.length ? '<button class="primary" data-b="ok">체크한 것 원티드 표에 넣기</button>' : '') + '</div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      if (b.dataset.b === 'ok') {
        let k = 0; const cleared = new Set();
        el.querySelectorAll('input[data-i]:checked').forEach(c => {
          const it = items[+c.dataset.i], r = +el.querySelector('select[data-r="' + c.dataset.i + '"]').value || 3;
          // 같은 사람이 글을 고쳐 다시 읽은 경우: 예전 글에서 나온 줄은 빼고 바꿈
          if (!cleared.has(it.name)) { cleared.add(it.name); for (let j = S.wishes.length - 1; j >= 0; j--) { const w = S.wishes[j]; if (w.name === it.name && w.txt && !w.miss) { if (sentRec()) unpinWish(w); S.wishes.splice(j, 1); } } }
          S.wishes.push({ id: newWid(), name: it.name, day: it.day, kind: it.kind, code: it.code, rank: r, note: '3순위 글' + (it.note ? ': ' + it.note : ''), txt: true, at: new Date().toISOString() }); k++;
        });
        if (k) { log('wishes', 'Friday 3순위 글에서 원티드 ' + k + '건 넣음'); markDirty('wishes'); const pin = sentRec() ? pinAll() : 0; render(); toast('원티드 ' + k + '건을 표에 넣었습니다.' + (pin ? ' (휴가 등 ' + pin + '칸은 근무표에 바로 넣음)' : '')); }
      }
      el.remove();
    });
  }
  async function loadInbox() {
    const box = $('#inbox'); if (!box) return;
    const mk = S.inboxMonth;
    store.getDeadline(mk).then(st => { (S.wishDl = S.wishDl || {})[mk] = st.deadline; (S.wishPub = S.wishPub || {})[mk] = st.published; }).catch(() => {});
    let list;
    try { list = await store.inbox(mk); } catch (e) {
      box.innerHTML = '<p class="err">받은 원티드를 불러오지 못했습니다: ' + esc(e.message) + '<br>(Supabase에 wish_inbox.sql을 아직 안 돌렸다면 먼저 돌려 주세요)</p>'; return;
    }
    if ((S.tab !== 'wish' && S.tab !== 'todo') || S.inboxMonth !== mk) return;
    S.inbox = list;
    loadWishUndo();
    const isCur = mk === inboxMonths()[0];
    const staff = staffAll();
    const left = list.filter(x => !x.done).length;
    const names = {}; list.forEach(x => { names[x.name] = (names[x.name] || 0) + 1; });
    let h = '<div class="bar" style="margin-top:6px"><b>받은 원티드 ' + list.length + '건</b><span class="note">(아직 안 넣은 것 ' + left + '건)</span><span class="sp"></span>' +
      '<button data-act="inboxReload">새로 받은 것 보기</button></div>' +
      (isCur ? '<p class="note">받은 원티드는 위 <b>✅ 원티드 결정하기</b>에 저절로 들어갑니다 (사람마다 마지막에 낸 것). 3순위 글은 거기서 Friday로 읽습니다.</p>' : '');
    if (!isCur && list.length) h += '<p class="note">' + mkLabel(mk) + ' 원티드는 잘 쌓이고 있습니다. [다음 달 준비] ④에서 새 근무표를 시작하면 ⑤ 원티드 결정하기에 저절로 들어갑니다.</p>';
    if (!list.length) h += '<p class="note">아직 받은 원티드가 없습니다.</p>';
    else h += '<table class="list"><thead><tr><th style="width:110px">받은 시각</th><th style="width:170px">이름</th><th>원티드</th><th style="width:150px"></th></tr></thead><tbody>' +
      list.map(x => {
        const full = findStaffName(staff, String(x.name).trim());
        const items = (x.items || []).map(it => it.kind === '없음'
          ? '<div class="note">' + esc(it.rank) + '순위 없음</div>'
          : it.kind === '글'
          ? '<div style="margin:3px 0;padding:4px 6px;background:#f6f1ff;border-radius:6px"><b>3순위(글)</b> ' + esc(it.note) + '</div>'
          : '<div>' + esc(it.day) + '일 ' + esc(it.kind === '금지' ? '불희망' : it.kind) + ' <b>' + esc(it.code === '휴' ? '휴무' : it.code) + '</b> · ' + esc(it.rank) + '순위' + (it.note ? ' <span class="note">(' + esc(it.note) + ')</span>' : '') + '</div>').join('');
        return '<tr style="' + (x.done ? 'opacity:.5' : '') + '"><td>' + esc(new Date(x.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) + '</td>' +
          '<td>' + esc(x.name) + (full && full !== x.name ? '<div class="note">→ ' + esc(full) + '</div>' : '') +
          (!full ? '<div class="lv-주의">명단에서 못 찾음</div>' : '') + (names[x.name] > 1 ? '<div class="lv-주의">여러 번 냄</div>' : '') + '</td>' +
          '<td>' + items + (x.memo ? '<div class="note">메모: ' + esc(x.memo) + '</div>' : '') + '</td>' +
          '<td style="white-space:nowrap">' + (x.done ? '<span class="note">넣음 ✓ </span>' : isCur ? '<button data-act="inboxAdd" data-id="' + x.id + '">표에 넣기</button> ' : '') +
          '<button class="danger" data-act="inboxDel" data-id="' + x.id + '">삭제</button></td></tr>';
      }).join('') + '</tbody></table>';
    box.innerHTML = h;
  }
  // [안 넣은 것 모두 넣기]: 여러 번 낸 사람은 마지막에 낸 것만 넣음 (신청 화면 안내: "마지막에 낸 것만 반영"). 예전 것은 넣음 표시만.
  async function inboxAllAdd() {
    const last = {};
    (S.inbox || []).forEach(x => { const k = String(x.name).trim(); if (!last[k] || String(last[k].at) < String(x.at)) last[k] = x; });
    const old = (S.inbox || []).filter(x => !x.done && last[String(x.name).trim()] !== x);
    for (const x of old) { try { await store.inboxDone(x.id, S.user); x.done = true; } catch (e) { /* 무시 */ } }
    await inboxAdd(Object.values(last).filter(x => !x.done).map(x => x.id));
    if (old.length) toast('예전에 낸 ' + old.length + '건은 같은 사람이 다시 낸 것이 있어 건너뛰었습니다 (마지막 것만 넣음).');
  }
  async function inboxAdd(ids) {
    const staff = staffAll();
    let n = 0, replaced = 0;
    for (const id of ids) {
      const x = (S.inbox || []).find(r => String(r.id) === String(id));
      if (!x || x.done) continue;
      const name = findStaffName(staff, String(x.name).trim()) || x.name;
      // 같은 사람이 전에 낸 것을 이미 표에 넣었다면, 그 줄들은 빼고 이번 것으로 바꿈 ("마지막에 낸 것만 반영")
      const olds = (S.inbox || []).filter(r => r !== x && r.done && String(r.name).trim() === String(x.name).trim() && String(r.at) < String(x.at));
      if (olds.length) {
        const ids = olds.map(r => String(r.id)), sig = it => [Number(it.day), it.kind === '금지' ? '금지' : '희망', String(it.code || ''), Number(it.rank) || 3].join('|');
        const oldSig = new Set(); olds.forEach(r => (r.items || []).forEach(it => { if (it.kind !== '글' && Number(it.day)) oldSig.add(sig(it)); }));
        let gone = 0;
        for (let j = S.wishes.length - 1; j >= 0; j--) {
          const w = S.wishes[j]; if (w.name !== name || w.miss) continue;
          if (w.src ? ids.indexOf(String(w.src)) >= 0 : oldSig.has(sig(w))) { S.wishes.splice(j, 1); gone++; }
        }
        if (gone) { replaced += gone; log('wishes', name + ' 원티드 다시 냄: 예전 줄 ' + gone + '개 빼고 새로 넣음'); }
      }
      (x.items || []).forEach(it => {
        if (it.kind === '글' || !Number(it.day)) return;   // 3순위 자유 글은 표에 안 넣음 (위 목록에서 읽기)
        S.wishes.push({ name, day: Number(it.day), kind: it.kind === '금지' ? '금지' : '희망', code: String(it.code || ''), rank: Number(it.rank) || 3, note: it.note || x.memo || '', src: x.id });
        n++;
      });
      try { await store.inboxDone(x.id, S.user); x.done = true; } catch (e) { toast('넣음 표시 실패: ' + e.message); }
      log('wishes', '받은 원티드 넣기: ' + name + ' ' + (x.items || []).length + '건');
    }
    markDirty('wishes');
    const pin = sentRec() ? pinAll() : 0;   // 근무표에 넣기는 ⑤ 원티드 결정하기에서
    render();
    toast('원티드 ' + n + '건을 표에 넣었습니다' + (replaced ? ' (다시 낸 사람의 예전 줄 ' + replaced + '개는 뺐습니다)' : '') +
      (pin ? '. 꼭 지킬 원티드 ' + pin + '칸은 RN·AN 근무표에 바로 넣었습니다 (색 글씨)' : '') + '. 나머지는 자동 편성 때 맞춥니다.');
  }
  function copyText(text, done) {
    const fallback = () => { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } t.remove(); toast(ok ? done : '복사가 안 됩니다. 링크 칸을 길게 눌러 직접 복사하세요.'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => toast(done), fallback); else fallback();
  }

  // ---------------------------------------------------------------- ⑤ 원티드 결정하기
  // 받은 원티드(사람마다 마지막에 낸 것)는 화면을 열면 저절로 원티드 표에 들어옴 (근무표 칸은 아직 안 건드림)
  // 넘치는 날 = 자동 편성 전 검사(core.js resolveConflicts)가 뺄 원티드가 있는 날. 그날만 반영/미반영을 정하고 [RN·AN 근무표에 넣기]
  // ⭐ 할 일 ⑤와 [원티드] 탭이 같은 화면(decideCard)을 씀
  const wCode = w => { const c = String(w.code || '').trim(); return c === '오프' ? '휴' : c; };
  const wLabel = (c, kind) => (kind === '금지' ? c + ' 빼기' : ({ 휴: '휴무', 정: '정기휴가', 교: '교육', 청: '청원휴가' }[c] || c));
  const wIsText = w => !!w.txt || /^3순위 글/.test(String(w.note || ''));
  const newWid = () => 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  function wishOwner(w) {
    const nm = String(w.name || '').trim(); if (!nm) return null;
    for (const t of TYPES) { const full = S.rosters[t] && findStaffName(S.rosters[t].staff, nm); if (full) return { t, name: full }; }
    return null;
  }
  // 자동 편성 전 검사: 원티드로 넣은 칸(색 글씨)·자동 편성 칸은 비우고, 직접 넣은 칸 + 미반영 아닌 원티드로 core.js와 같은 판단을 함
  function wishCheck(type) {
    const input = buildInput(type), ro = S.rosters[type], n = input.days.length;
    input.staff.forEach((p, k) => { const m = (ro.staff[k] && ro.staff[k].meta) || []; p.codes = p.codes.map((c, d) => /^[123a]$/.test(String(m[d] || '')) ? '' : c); });
    const wants = {}, hist = {};
    S.wishes.forEach((w, i) => {
      if (w.miss || w.kind !== '희망') return;
      const o = wishOwner(w); if (!o || o.t !== type) return;
      const c0 = wCode(w), d = parseInt(w.day, 10) - 1, r = parseInt(w.rank, 10) || 3;
      if (!c0 || c0.indexOf(',') >= 0 || isNaN(d) || d < 0 || d >= n) return;
      const x = wants[o.name] || (wants[o.name] = { codes: Array(n).fill(''), ranks: Array(n).fill(0), time: i });
      if (!x.codes[d] || r < x.ranks[d]) { x.codes[d] = codeForDay(c0, input.days[d].holiday); x.ranks[d] = r; }
      hist[o.name] = missCount(o.name);
    });
    let cuts = []; try { cuts = resolveConflicts(input, wants, hist); } catch (e) { cuts = []; }
    return { type, input, wants, cuts, hot: Array.from(new Set(cuts.map(c => c.d))).sort((a, b) => a - b) };
  }
  // 그날 숫자: 실습 뺀 인원, 이미 근무표에 적힌 쉬는 칸, 근무 서야 할 사람([설정] 필요 인원), 쉬는 원티드
  function dayInfo(C, d) {
    const input = C.input, need = shiftNeeds(input, d), crew = input.staff.filter(p => p.group !== '실습');
    const fixedOff = crew.filter(p => p.codes[d] && !isWork(p.codes[d]));
    const want = p => C.wants[p.name] && C.wants[p.name].codes[d];
    const offReq = crew.filter(p => !p.codes[d] && want(p) && !shiftLab(want(p)));
    const work = need.D + need.E + need.N;
    return { need, crew: crew.length, fixedOff, offReq, work, seats: Math.max(0, crew.length - fixedOff.length - work), holiday: input.days[d].holiday };
  }
  const cutWishIdx = (C, cut) => S.wishes.findIndex(w => !w.miss && w.kind === '희망' && Number(w.day) === cut.d + 1 && (wishOwner(w) || {}).name === cut.name && (wishOwner(w) || {}).t === C.type);
  // 넣은 기록: 다음 달 준비가 끝난 달이면 할 일(P.after.wish)에, 아니면 이 창에만
  function sentRec() {
    const P = S.prep, mk = monthKey();
    if (P && P.month === mk && P.done) return (P.after && P.after.wish) || null;
    return S.wishSent && S.wishSent.mk === mk ? S.wishSent : null;
  }
  function setSent(v) {
    const P = S.prep, mk = monthKey();
    if (P && P.month === mk && P.done) { P.after = Object.assign({}, P.after, { wish: v }); markDirty('prep'); }
    else S.wishSent = v ? Object.assign({ mk }, v) : null;
  }
  // 받은 원티드 → 원티드 표 (사람마다 마지막에 낸 것만. 다시 낸 사람은 예전 줄을 빼고 바꿈). 근무표 칸은 건드리지 않음
  async function wishSync(list) {
    const staff = staffAll(), last = {};
    list.forEach(x => { const k = String(x.name).trim(); if (!last[k] || String(last[k].at) < String(x.at)) last[k] = x; });
    const fresh = Object.values(last).filter(x => !x.done), old = list.filter(x => !x.done && last[String(x.name).trim()] !== x);
    if (!fresh.length && !old.length) return 0;
    const now = new Date().toISOString();
    let n = 0, ppl = 0;
    for (const x of fresh) {
      if (S.wishes.some(w => String(w.src) === String(x.id))) { try { await store.inboxDone(x.id, S.user); x.done = true; } catch (e) { /* 다음에 */ } continue; }
      const name = findStaffName(staff, String(x.name).trim()) || String(x.name).trim();
      const oldIds = list.filter(r => r !== x && String(r.name).trim() === String(x.name).trim()).map(r => String(r.id));
      for (let j = S.wishes.length - 1; j >= 0; j--) { const w = S.wishes[j]; if (!w.miss && w.src && oldIds.indexOf(String(w.src)) >= 0) S.wishes.splice(j, 1); }
      (x.items || []).forEach(it => {
        if (it.kind === '글' || !Number(it.day)) return;
        S.wishes.push({ id: newWid(), name, day: Number(it.day), kind: it.kind === '금지' ? '금지' : '희망', code: String(it.code || ''), rank: Number(it.rank) || 3, note: it.note || x.memo || '', src: x.id, at: now });
        n++;
      });
      ppl++;
      try { await store.inboxDone(x.id, S.user); x.done = true; } catch (e) { /* 다음에 다시 */ }
    }
    for (const x of old) { try { await store.inboxDone(x.id, S.user); x.done = true; } catch (e) { /* 무시 */ } }
    if (ppl) { markDirty('wishes'); log('wishes', '받은 원티드 저절로 정리: ' + ppl + '명 ' + n + '건'); }
    return ppl;
  }
  function decideCard() {
    const mk = monthKey();
    if (!S.dec || S.dec.mk !== mk || Date.now() - S.dec.t > 60000) setTimeout(loadDecide, 0);
    return decCss() + '<div class="card dc" id="decide">' + (S.dec && S.dec.mk === mk ? decideHtml() : '<h2>✅ 원티드 결정하기</h2><p class="note">받은 원티드를 정리하는 중…</p>') + '</div>';
  }
  async function loadDecide() {
    const mk = monthKey();
    if (S.decLoading) return; S.decLoading = true;
    let list = null, fri = null;
    try { list = await store.inbox(mk); } catch (e) { list = null; }
    try { const r = await store.load('wishtext:' + mk); fri = r && r.value || null; } catch (e) { fri = null; }
    S.decLoading = false;
    if (monthKey() !== mk) return;
    S.dec = { mk, t: Date.now(), inbox: list || [], err: list ? '' : '받은 원티드를 불러오지 못했습니다', fri };
    const added = canPrep() && list ? await wishSync(list) : 0;
    if (S.tab !== 'wish' && S.tab !== 'todo') return;
    if (added) render(); else { const b = $('#decide'); if (b) b.innerHTML = decideHtml(); }
  }
  function decCss() {
    return '<style>' +
      '.dc h2{display:flex;gap:8px;align-items:center;flex-wrap:wrap}' +
      '.dc-steps{display:flex;gap:4px;margin:4px 0 10px}.dc-steps div{flex:1;text-align:center;font-size:12px;padding:6px 2px;border-radius:8px;background:#f4eef1;color:#8a6b78;line-height:1.25}' +
      '.dc-steps b{display:block;font-size:15px}.dc-steps .on{background:var(--accent);color:#fff}.dc-steps .dn{background:var(--head);color:var(--accent-d)}' +
      '.dc-bub{background:var(--head);border-radius:14px;padding:9px 12px;font-size:15px;margin-bottom:8px}.dc-bub.warn{background:#ffecec}.dc-bub.good{background:#e8f5e9}' +
      '.dc-stat{display:flex;gap:6px;margin:8px 0}.dc-stat div{flex:1;background:#fff7fa;border:1px solid var(--line);border-radius:10px;padding:5px;text-align:center;font-size:12px;color:#8a6b78;line-height:1.3}' +
      '.dc-stat b{display:block;font-size:19px;color:var(--accent-d)}' +
      '.dc-fri{margin:6px 0;padding:8px 12px;border-radius:10px;background:linear-gradient(90deg,#161a33,#3a2048);color:#fff;font-size:14px}' +
      '.dc-fri b.f{color:#ff8fb1;font:600 15px Georgia,serif}.dc-fri.done{background:#e8f5e9;color:#1b5e20}.dc-fri.done b.f{color:#2e7d32}' +
      '.dc-fri.chg{background:#fff3cd;color:#7a4b00}.dc-fri.chg b.f{color:#c2336a}.dc-fri button{margin-top:6px}' +
      '.dc-seg{display:flex;background:#f4eef1;border-radius:10px;padding:3px;margin:10px 0 8px}.dc-seg button{flex:1;border:0;background:transparent;font-weight:700;color:#8a6b78;padding:8px}' +
      '.dc-seg button.on{background:#fff;color:var(--accent-d);box-shadow:0 1px 3px rgba(0,0,0,.08)}.dc-seg .bd{display:inline-block;min-width:18px;border-radius:9px;background:#c62828;color:#fff;font-size:11px;padding:0 5px;margin-left:3px}' +
      '.dc-strip{display:grid;grid-template-columns:repeat(16,1fr);gap:2px;margin:4px 0 2px}' +
      '.dc-strip div{height:34px;border-radius:5px;background:#f6f1f3;font-size:11px;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1.1;cursor:pointer}' +
      '.dc-strip small{font-size:9px;color:#8a6b78}.dc-strip .h{background:#ffcdd2;font-weight:700;color:#b71c1c}.dc-strip .h small{color:#b71c1c}' +
      '.dc-strip .hol{color:#c62828}.dc-strip .pk{outline:2px solid var(--accent)}' +
      '.dc-strip .wk,.dc-strip .pad,.dc-unit{display:none}' +
      // 폰: 일~토 7칸 달력으로 크게
      '@media (max-width:640px){.dc-strip{grid-template-columns:repeat(7,1fr);gap:4px}' +
      '.dc-strip div{height:52px;border-radius:8px;font-size:16px;font-weight:600;line-height:1.15}.dc-strip small{font-size:12px;font-weight:500;margin-top:2px}' +
      '.dc-strip .h{font-weight:800}.dc-strip .h small{font-weight:700}.dc-strip .pk{outline-width:2.5px}' +
      '.dc-strip .pad{display:block;background:none;cursor:default}' +
      '.dc-strip .wk{display:flex;height:auto;background:none;font-size:12px;font-weight:400;color:#888;cursor:default}.dc-strip .wk.hol{color:#c62828}' +
      '.dc-unit{display:block}}' +
      '.dc-key{font-size:12px;color:#8a6b78;margin:4px 0 6px}.dc-key i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;margin-right:3px;background:#ffcdd2}' +
      '.dc-hot{border:2px solid #ef9a9a;background:#fff8f8;border-radius:10px;padding:8px 10px;margin:8px 0}.dc-hot h3{margin:0 0 4px;font-size:15px;color:#b71c1c}' +
      '.dc-hot.ok{border-color:#a5d6a7;background:#f3fbf4}.dc-hot.ok h3{color:#2e7d32}' +
      '.dc-sug{font-size:13px;background:#fff;border-radius:8px;padding:6px 8px;margin-top:6px;border:1px dashed #ef9a9a}' +
      '.dc-rule{margin-top:6px;background:#fff;border:1px solid #f1d0d0;border-radius:8px;padding:5px 8px;font-size:13px}.dc-rule summary{color:#8a3a3a;font-weight:700;cursor:pointer}' +
      '.dc-rule table{border-collapse:collapse;width:100%;margin-top:4px}.dc-rule td{border-top:1px solid #f6e3e3;padding:3px 4px;vertical-align:top}' +
      '.dc-rule td:first-child{width:96px;color:#8a6b78}.dc-rule tr.sum td{background:#f3fbf4}.dc-rule tr.bad td{background:#ffecec;color:#b71c1c}' +
      '.dc-grp{margin:10px 0 2px;font-size:13px;font-weight:700;color:var(--accent-d);border-bottom:2px solid #f3c6d6;padding-bottom:2px}' +
      '.dc-per{display:flex;gap:8px;padding:6px 0;border-bottom:1px solid #f6dde7;align-items:flex-start}' +
      '.dc-per .nm{width:84px;flex:none;font-weight:700;font-size:14px;line-height:1.25;word-break:keep-all}.dc-per .nm small{display:block;font-weight:400;color:#8a6b78;font-size:11px}' +
      '.dc-per .nm .ms{color:#b26a00}.dc-chips{display:flex;flex-wrap:wrap;gap:5px;flex:1;min-width:0}' +
      '.cs{display:inline-flex;align-items:baseline;gap:3px;border:1px solid #d9cdd3;border-radius:9px;padding:3px 9px;font-size:14px;background:#fff;color:#3a2530;cursor:pointer;white-space:nowrap}' +
      '.cs small{font-size:11px;color:#8a6b78}.cs small.nw{color:#fff;background:var(--accent);border-radius:6px;padding:0 4px}' +
      '.cs.hot{background:#ffe3e6;border-color:#e57373;color:#b71c1c}.cs.no{background:#eee;border-color:#cfcfcf;color:#9e9e9e}.cs.no b{text-decoration:line-through}' +
      '.cs em{font-style:normal;font-size:11px;font-weight:700;color:#fff;background:#9e9e9e;border-radius:6px;padding:0 4px}.cs.dim{opacity:.25}' +
      '.dc-lg{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 2px}.dc-lg .cs{font-size:12px;cursor:default}' +
      '.dc-send{position:sticky;bottom:0;background:linear-gradient(rgba(255,255,255,0),#fff 30%);padding:14px 0 4px;margin-top:4px}' +
      '.dc-send button.big{width:100%;font-size:18px;padding:13px;border-radius:12px;background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}' +
      '.dc-send .un{width:100%;margin-top:6px}' +
      '.dc-sheet{position:fixed;left:0;right:0;bottom:0;z-index:70;background:#fff;border-top:3px solid var(--accent);border-radius:16px 16px 0 0;padding:14px 16px 18px;box-shadow:0 -6px 20px rgba(0,0,0,.15);max-width:760px;margin:0 auto;max-height:85vh;overflow:auto}' +
      '.dc-sheet.warn{border-top-color:#c62828}.dc-sheet h3{margin:0 0 6px;font-size:16px}.dc-sheet .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.dc-sheet .row button{flex:1 1 40%;padding:11px}' +
      '.dc-sheet textarea{width:100%;border:1px solid var(--line);border-radius:8px;padding:8px;font:inherit;margin-top:6px;box-sizing:border-box}' +
      '.dc-sheet .ed{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center}.dc-sheet .ed input,.dc-sheet .ed select{width:auto;max-width:110px}' +
      '.dc-fold>summary{cursor:pointer}</style>';
  }
  function friBox() {
    const D = S.dec, texts = wishTexts(D.inbox); if (!texts.length) return '';
    if (!canPrep()) return '<div class="dc-fri"><b class="f">Friday</b> · 3순위를 글로 쓴 사람 ' + texts.length + '명 ' + (D.fri ? '(읽음 ✓)' : '(아직 안 읽음)') + '</div>';
    const F = D.fri, read = (F && F.read) || {};
    const chg = texts.filter(x => read[x.name] !== x.text);
    const when = F ? new Date(F.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    if (!F) return '<div class="dc-fri"><b class="f">Friday</b> · 3순위를 글로 쓴 사람이 ' + texts.length + '명 있어요. 한 번만 읽으면 날짜로 바뀌어 아래에 들어가요.<br>' +
      '<button class="primary" data-act="wishText">🤖 3순위 글 읽기 (' + texts.length + '명)</button></div>';
    if (!chg.length) return '<div class="dc-fri done"><b class="f">Friday</b> ✓ 3순위 글 읽음 · ' + esc(when) + ' · ' + Object.keys(read).length + '명' + (F.n != null ? ' → ' + F.n + '건' : '') +
      '<div style="font-size:12px">읽은 뒤 바뀐 글이 없어서 다시 안 눌러도 돼요. 글에서 나온 원티드는 칩에 "·글"로 보여요.</div></div>';
    return '<div class="dc-fri chg"><b class="f">Friday</b> ⚠ <b>' + esc(when) + '에 읽은 뒤 3순위 글이 새로 들어왔거나 바뀌었어요</b>' +
      chg.map(x => '<div style="font-size:13px;margin-top:3px">· <b>' + esc(x.name) + '</b> "' + esc(x.text) + '"</div>').join('') +
      '<div style="font-size:13px;margin-top:4px">나머지는 이미 읽었어요. 바뀐 사람만 다시 읽을까요?</div>' +
      '<button class="primary" data-act="wishText" data-only="1">🤖 바뀐 ' + chg.length + '명만 다시 읽기</button> <button data-act="wishTextSkip">안 읽고 두기</button></div>';
  }
  function ruleHtml(C, d) {
    const I = dayInfo(C, d), n = I.need, t = C.type, cuts = C.cuts.filter(c => c.d === d);
    const row = (a, b, cls) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + a + '</td><td>' + b + '</td></tr>';
    const offs = S.wishes.filter(w => !w.miss && w.kind === '희망' && Number(w.day) === d + 1 && (wishOwner(w) || {}).t === t && !shiftLab(wCode(w)) && wCode(w));
    const day = C.input.days[d];
    return '<details class="dc-rule"><summary>🔍 왜 못 채우나요? (규칙 보기)</summary><table>' +
      row('이날', (d + 1) + '일 (' + WEEKDAY_KO[day.weekday] + ')' + (day.holName ? ' ' + esc(day.holName) : '') + ' → <b>' + (I.holiday ? '휴일' : '평일') + ' 기준</b>') +
      row(t + ' 인원', I.crew + '명 <span class="note">(실습 빼고 · ' + t + ' 근무표 명단)</span>') +
      (I.fixedOff.length ? row('이미 쉬는 칸', I.fixedOff.length + '명 <span class="note">(근무표에 직접 넣은 휴가·교육 등: ' + esc(I.fixedOff.map(p => p.name).join(', ')) + ')</span>') : '') +
      row('근무 서야 할 사람', '낮번 ' + n.D + ' + 초번 ' + n.E + ' + 밤번 ' + n.N + ' = <b>' + I.work + '명</b> <span class="note">([설정] 필요 인원 · ' + (I.holiday ? '휴일' : '평일') + ')</span>') +
      row('쉴 수 있는 사람', I.crew + (I.fixedOff.length ? ' − ' + I.fixedOff.length : '') + ' − ' + I.work + ' = <b>' + I.seats + '명</b>', 'sum') +
      row('쉬려는 원티드', '<b>' + offs.length + '건</b>: ' + esc(offs.map(w => (wishOwner(w) || {}).name + '(' + wLabel(wCode(w)) + '·' + (Number(w.rank) || 3) + '순위)').join(', '))) +
      (cuts.length ? row('자동 편성 판단', cuts.map(c => '<b>' + esc(c.reason.split(' → ')[0]) + '</b>').filter((x, i, a) => a.indexOf(x) === i).join('<br>'), 'bad') : '') +
      '</table><div class="note" style="margin-top:4px">같이 지키는 규칙: ' + (t === 'RN' ? '선임·차선임은 초번·밤번을 안 서요. ' : '') +
      '1·2순위 휴무와 휴가·교육은 근무표 칸에 바로 들어가서 자동 편성이 못 바꿔요. 밤번 다음 날은 쉬거나 다시 밤번이라 실제로는 더 빠듯할 수 있어요. ' +
      '<a href="#" data-act="todoGo" data-to="rules">[규칙·예외] 전체 보기</a> · <a href="#" data-act="todoGo" data-to="settings">[설정] 필요 인원</a></div></details>';
  }
  function decChip(w, i, C, withName) {
    const hot = C && !w.miss && w.kind === '희망' && C.hot.indexOf(Number(w.day) - 1) >= 0 && !shiftLab(wCode(w));
    const cut = C && C.cuts.some(c => c.d === Number(w.day) - 1 && c.name === (wishOwner(w) || {}).name);
    const rec = sentRec(), fresh = rec && w.at && w.at > rec.at;
    const pick = S.decPick && S.decPick !== Number(w.day);
    return '<span class="cs' + (w.miss ? ' no' : hot || cut ? ' hot' : '') + (pick ? ' dim' : '') + '" data-act="decChip" data-i="' + i + '">' +
      (!w.miss && (hot || cut) ? '⚠ ' : '') + (withName ? '<b>' + esc((wishOwner(w) || {}).name || w.name) + '</b> ' : '<b>' + esc(w.day) + '일</b> ') + esc(wLabel(wCode(w), w.kind)) +
      ' <small>' + (Number(w.rank) || 3) + '순위' + (wIsText(w) ? '·글' : '') + '</small>' + (w.miss ? ' <em>미반영</em>' : '') + (fresh ? ' <small class="nw">새로</small>' : '') + '</span>';
  }
  function decideHtml() {
    const D = S.dec, rec = sentRec(), t = S.decType || 'RN', can = canPrep();
    const C = {}; TYPES.forEach(x => { C[x] = wishCheck(x); });
    const nHot = C.RN.hot.length + C.AN.hot.length;
    // 넣은 뒤 새로 들어온 것 중 근무표 칸에 들어갈 것(휴가·교육, 1·2순위)만 셈 — 3순위는 자동 편성이 맞춤
    const dd = monthDays(), inCell = w => { const o = wishOwner(w), d = Number(w.day) - 1, p = o && dd[d] && S.rosters[o.t].staff.find(s => s.name === o.name); return !!(p && p.codes[d]); };
    const fresh = rec ? S.wishes.filter(w => w.at && w.at > rec.at && !w.miss && w.kind === '희망' && wCode(w) && isPinned(wCode(w), Number(w.rank) || 3) && !inCell(w)).length : 0;
    // 받은 원티드 요약 (사람마다 마지막 것)
    const all = staffAll(), last = {};
    (D.inbox || []).forEach(x => { const k = String(x.name).trim(); if (!last[k] || String(last[k].at) < String(x.at)) last[k] = x; });
    const got = new Set(Object.keys(last).map(k => findStaffName(all, k) || k));
    const not = all.filter(p => p.group !== '실습' && !got.has(p.name)).map(p => p.name);
    const steps = [['정리', '자동 ✓'], ['넘치는 날', nHot ? nHot + '일 남음' : '없음 ✓'], ['RN·AN에 넣기', rec ? '완료 ✓' : '']];
    const cur = rec ? 3 : nHot ? 1 : 2;
    const say = rec ? (fresh ? '근무표에 넣은 뒤 원티드가 ' + fresh + '건 새로 들어왔어요. 아래 버튼으로 이것도 넣어 주세요.' : '원티드를 RN·AN 근무표에 넣었어요. ' + (nHot ? '넘치는 날 ' + nHot + '일은 자동 편성이 순위 낮은 원티드부터 빼요.' : '규칙을 못 맞추는 날도 없어요.'))
      : nHot ? '받은 원티드를 정리해 뒀어요. <b>빨간 날 ' + nHot + '일</b>은 쉬려는 사람이 쉴 수 있는 자리보다 많아요. 그날만 누가 쉴지 정해 주세요.'
      : '넘치는 날은 없어요 👍 아래 버튼을 누르면 원티드가 RN·AN 근무표에 들어가요.';
    let h = '<h2>✅ ' + esc(mkLabel(monthKey())) + ' 원티드 결정하기</h2>' +
      '<div class="dc-steps">' + steps.map((x, k) => '<div class="' + (k < cur ? 'dn' : k === cur ? 'on' : '') + '"><b>' + (k < cur ? '✓' : k + 1) + '</b>' + x[0] + (x[1] ? '<br><small>' + x[1] + '</small>' : '') + '</div>').join('') + '</div>' +
      '<div class="dc-bub' + (rec && !fresh ? ' good' : nHot && !rec ? ' warn' : '') + '">' + say + '</div>' +
      (D.err ? '<p class="err">' + esc(D.err) + '</p>' : '') +
      '<div class="dc-stat"><div><b>' + got.size + '</b>낸 사람</div><div><b>' + S.wishes.length + '</b>원티드</div><div><b>' + not.length + '</b>안 낸 사람</div></div>' +
      (not.length ? '<details class="note"><summary style="cursor:pointer">안 낸 사람 보기</summary>' + esc(not.join(', ')) + '</details>' : '') + friBox();
    // RN / AN
    const Ct = C[t], days = Ct.input.days, hotSet = Ct.hot;
    h += '<div class="dc-seg">' + TYPES.map(x => '<button data-act="decType" data-t="' + x + '"' + (x === t ? ' class="on"' : '') + '>' + x + (C[x].hot.length ? '<span class="bd">' + C[x].hot.length + '</span>' : ' ✓') + '</button>').join('') + '</div>';
    h += '<div style="font-size:13px;font-weight:700">날짜별 쉬려는 원티드 / 쉴 수 있는 사람 <span class="note" style="font-weight:400">· 누르면 그날만 보기</span></div>' +
      '<div class="note dc-unit">숫자 = 쉬려는 사람 / 쉴 수 있는 자리</div><div class="dc-strip">' +
      '일월화수목금토'.split('').map((w, i) => '<div class="wk' + (i === 0 || i === 6 ? ' hol' : '') + '">' + w + '</div>').join('') +
      '<div class="pad"></div>'.repeat(days.length ? days[0].weekday : 0) +
      days.map((x, d) => { const I = dayInfo(Ct, d), n = I.offReq.length;
        return '<div class="' + (hotSet.indexOf(d) >= 0 ? 'h' : '') + (x.holiday ? ' hol' : '') + (S.decPick === d + 1 ? ' pk' : '') + '" data-act="decPick" data-d="' + (d + 1) + '">' + (d + 1) + '<small>' + (n ? n + '/' + I.seats : '') + '</small></div>'; }).join('') + '</div>' +
      '<div class="dc-key"><i></i>빨강 = 이대로면 근무 규칙을 못 맞추는 날 (정해야 함)</div>';
    hotSet.forEach(d => {
      const I = dayInfo(Ct, d), cuts = Ct.cuts.filter(c => c.d === d);
      const ws = []; S.wishes.forEach((w, i) => { if (!w.miss && w.kind === '희망' && Number(w.day) === d + 1 && (wishOwner(w) || {}).t === t) ws.push([w, i]); });
      h += '<div class="dc-hot" id="dc-hot-' + t + '-' + (d + 1) + '"><h3>⚠ ' + (d + 1) + '일 · ' + t + ' 쉬려는 원티드 ' + I.offReq.length + '건 / 쉴 수 있는 사람 ' + I.seats + '명</h3>' +
        '<div class="note">이대로 넣으면 이날 근무 규칙을 맞출 수 없어요. ' + cuts.length + '건을 미반영으로 하거나 날짜를 옮겨 주세요.</div>' + ruleHtml(Ct, d) +
        '<div class="dc-chips" style="margin-top:6px">' + ws.map(([w, i]) => decChip(w, i, Ct, true)).join('') + '</div>' +
        '<div class="dc-sug">💡 자동 편성이라면 이것부터 뺍니다: ' + cuts.map(c => '<b>' + esc(c.name) + '</b> ' + wLabel(c.code) + ' (' + (c.rank || '-') + '순위, 지난 미반영 ' + c.hist + '회)').join(', ') +
        (can ? '<br><button data-act="decLow" data-t="' + t + '" data-d="' + d + '" style="margin-top:4px">추천대로 미반영</button>' : '') + '</div></div>';
    });
    if (!hotSet.length) h += '<div class="dc-hot ok"><h3>✓ ' + t + ' 넘치는 날 없음</h3></div>';
    // 사람별 (① 명단 순서 = 근무표 명단 순서)
    h += '<div style="font-size:13px;font-weight:700;margin-top:10px">사람별 원티드 <span class="note" style="font-weight:400">· ① 명단 순서 · 누르면 반영/미반영·고치기</span></div>' +
      '<div class="dc-lg"><span class="cs">보통 = 반영</span><span class="cs hot">⚠ 넘치는 날</span><span class="cs no">회색 = <em>미반영</em></span></div>';
    let g = null;
    S.rosters[t].staff.forEach(p => {
      if (p.group !== g) { g = p.group; h += '<div class="dc-grp">' + esc(g || '') + '</div>'; }
      const ws = []; S.wishes.forEach((w, i) => { const o = wishOwner(w); if (o && o.t === t && o.name === p.name) ws.push([w, i]); });
      ws.sort((a, b) => Number(a[0].day) - Number(b[0].day));
      const mc = missCount(p.name);
      h += '<div class="dc-per"><div class="nm">' + esc(p.name) + (p.role ? '<small>' + esc(p.role) + '</small>' : '') + (mc ? '<small class="ms">지난 미반영 ' + mc + '회</small>' : '') + '</div><div class="dc-chips">' +
        (ws.length ? ws.map(([w, i]) => decChip(w, i, Ct)).join('') : '<span class="note">원티드 없음</span>') + '</div></div>';
    });
    const lost = []; S.wishes.forEach((w, i) => { if (!wishOwner(w)) lost.push([w, i]); });
    if (lost.length) h += '<div class="dc-grp" style="color:#b26a00">명단에서 못 찾은 이름 (눌러서 고치거나 지우기)</div><div class="dc-chips">' + lost.map(([w, i]) => decChip(w, i, null, true).replace('<b>' + esc(w.name) + '</b>', '<b>' + esc(w.name || '(이름 없음)') + '</b> ' + esc(w.day) + '일')).join('') + '</div>';
    if (S.decUndo && can) h += '<div class="bar" style="margin-top:8px"><button data-act="decUndo">↩ 방금 정한 것 되돌리기</button></div>';
    // 근무표에 넣기 (할 일 ⑤에서는 위쪽 큰 버튼이 같은 일을 함)
    if (can && !(S.tab === 'todo' && !rec)) {
      h += '<div class="dc-send">' + (!rec ? '<button class="big" data-act="wishSend">원티드를 RN·AN 근무표에 넣기 →</button>' +
          (nHot ? '<div class="note" style="text-align:center;margin-top:4px">넘치는 날 ' + nHot + '일이 남아 있어요. 누르면 한 번 더 알려 드려요.</div>' : '')
        : (fresh ? '<button class="big" data-act="wishSend">새로 들어온 원티드 ' + fresh + '건도 근무표에 넣기 →</button>' : '<div class="note" style="text-align:center">✓ ' + esc(askWhen(rec.at)) + ' 근무표에 넣음 · 휴가·교육과 1·2순위가 색 글씨로 들어갔어요. 3순위는 자동 편성이 되도록 맞춰요.</div>') +
          '<button class="un" data-act="wishUnsend">↩ 근무표에 넣은 원티드 빼기</button>') + '</div>';
    }
    return h;
  }
  // 근무표에 넣은 원티드 칸 하나 빼기 (그 원티드가 넣은 칸 그대로일 때만)
  function unpinWish(w) {
    const o = wishOwner(w), days = monthDays(), d = Number(w.day) - 1; if (!o || d < 0 || d >= days.length || w.kind !== '희망') return false;
    const p = S.rosters[o.t].staff.find(s => s.name === o.name); if (!p) return false;
    if (p.codes[d] === codeForDay(wCode(w), days[d].holiday) && /^[123]$/.test(String(p.meta[d] || ''))) { p.codes[d] = ''; p.meta[d] = ''; markDirty(o.t); S.check[o.t] = null; return true; }
    return false;
  }
  // 넣은 뒤에 반영/미반영·고치기를 하면 근무표 칸도 맞춤
  function syncSentCells() {
    const rec = sentRec(); if (!rec) return;
    S.wishes.forEach(w => { if (w.miss) unpinWish(w); });
    const before = new Set(wishCells().map(cellKey)); pinAll();
    const add = wishCells().filter(c => !before.has(cellKey(c)));
    if (add.length) setSent(Object.assign({}, rec, { cells: (rec.cells || []).concat(add) }));
  }
  // 반영/미반영 여러 개를 한 번에 (미반영 기록 'wishmiss'에 같이 남김). list = [{ i, why }] — why가 null이면 반영
  async function setMiss(list, quiet) {
    const at = new Date().toISOString(), mk = monthKey(), ents = [], hits = [];
    list.forEach(({ i, why }) => {
      const w = S.wishes[i]; if (!w) return; w.id = w.id || newWid();
      if (why != null) ents.push({ id: w.id, month: mk, name: (wishOwner(w) || {}).name || w.name, day: Number(w.day), kind: w.kind, code: w.code, rank: Number(w.rank) || 3, note: w.note || '', why, by: S.user, at });
      else hits.push(w.id);
    });
    busy('저장 중…');
    try {
      await missSave(L => {
        ents.forEach(e => { const j = L.findIndex(x => x.id === e.id); if (j >= 0) L[j] = e; else L.push(e); });
        hits.forEach(id => { const j = L.findIndex(x => x.id === id); if (j >= 0) L.splice(j, 1); });
      });
    } catch (e) { toast('저장하지 못했습니다: ' + e.message); return false; } finally { idle(); }
    const undo = [];
    list.forEach(({ i, why }) => {
      const w = S.wishes[i]; if (!w) return;
      undo.push({ id: w.id, why: w.miss ? w.miss.why : null });
      if (why != null) w.miss = { why, by: S.user, at }; else delete w.miss;
      log('wishes', (why != null ? '원티드 미반영: ' : '원티드 반영: ') + w.name + ' ' + w.day + '일 ' + w.code + (why ? ' — ' + why : ''));
    });
    if (!quiet) S.decUndo = undo;
    markDirty('wishes'); syncSentCells(); render();
    return true;
  }
  async function decUndoRun() {
    const U = S.decUndo; if (!U) return;
    const list = U.map(u => ({ i: S.wishes.findIndex(w => w.id === u.id), why: u.why })).filter(x => x.i >= 0);
    S.decUndo = null;
    if (await setMiss(list, true)) toast('되돌렸습니다.');
  }
  function decSheet(i) {
    const w = S.wishes[i]; if (!w) return;
    const o = wishOwner(w), can = canPrep(), n = monthDays().length;
    let info = '';
    if (o) { const C = wishCheck(o.t), d = Number(w.day) - 1; if (d >= 0 && d < n) { const I = dayInfo(C, d); info = '이날 ' + o.t + ' 쉬려는 원티드 ' + I.offReq.length + '건 / 쉴 수 있는 사람 ' + I.seats + '명' + (C.hot.indexOf(d) >= 0 ? ' · <b style="color:#b71c1c">넘치는 날</b>' : ''); } }
    const mc = o ? missCount(o.name) : 0;
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 69; el.style.alignItems = 'flex-end';
    el.innerHTML = '<div class="dc-sheet"><h3>' + esc(o ? o.name : w.name || '(이름 없음)') + ' · ' + esc(w.day) + '일 ' + esc(wLabel(wCode(w), w.kind)) + ' · ' + (Number(w.rank) || 3) + '순위' + (wIsText(w) ? ' (3순위 글)' : '') + '</h3>' +
      '<div class="note">' + info + (mc ? ' · 지난 미반영 ' + mc + '회' : '') + (w.note ? '<br>메모: ' + esc(w.note) : '') + (w.miss && w.miss.why ? '<br>미반영 사유: ' + esc(w.miss.why) : '') + '</div>' +
      (can ? '<div class="row"><button data-b="hit"' + (w.miss ? '' : ' class="primary"') + '>✓ 반영</button><button data-b="miss"' + (w.miss ? ' class="primary" style="background:#c62828;border-color:#c62828"' : '') + '>✕ 미반영</button></div>' +
        '<textarea id="dcWhy" rows="2" placeholder="미반영 사유 (예: 같은 날 쉬려는 사람이 많아 순위·지난 미반영 횟수 순으로 뺌)">' + esc(w.miss ? w.miss.why : '') + '</textarea>' +
        '<details style="margin-top:6px"' + (o ? '' : ' open') + '><summary style="cursor:pointer"><b>날짜·코드 고치기</b></summary><div class="ed">' +
        (o ? '' : '이름 <select id="dcName"><option value=""></option>' + allNames().map(nm => '<option>' + esc(nm) + '</option>').join('') + '</select>') +
        '<input id="dcDay" type="number" min="1" max="' + n + '" value="' + esc(w.day) + '" style="width:64px">일 ' +
        '<select id="dcKind"><option' + (w.kind === '희망' ? ' selected' : '') + '>희망</option><option' + (w.kind === '금지' ? ' selected' : '') + '>금지</option></select>' +
        '<input id="dcCode" value="' + esc(w.code) + '" style="width:70px" placeholder="휴·D·정">' +
        '<select id="dcRank">' + [1, 2, 3].map(r => '<option value="' + r + '"' + ((Number(w.rank) || 3) === r ? ' selected' : '') + '>' + r + '순위</option>').join('') + '</select>' +
        '<button data-b="save">고친 것 저장</button><button data-b="del" class="danger">이 원티드 지우기</button></div></details>' : '') +
      '<div class="row"><button data-b="close">닫기</button></div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', async e => {
      if (e.target === el) { el.remove(); return; }
      const b = e.target.closest('button[data-b]'); if (!b) return;
      const k = b.dataset.b;
      if (k === 'close') { el.remove(); return; }
      if (!editAsked) await beforeEdit();
      if (k === 'hit') { el.remove(); if (w.miss) { await setMiss([{ i, why: null }]); toast('반영으로 했어요 · ↩ 되돌리기 가능'); } return; }
      if (k === 'miss') { const why = ($('#dcWhy').value || '').trim() || '같은 날 쉬려는 사람이 쉴 수 있는 자리보다 많음'; el.remove(); await setMiss([{ i, why }]); toast('미반영으로 했어요 · ↩ 되돌리기 가능'); return; }
      const sent = !!sentRec();
      if (k === 'save') {
        const day = Number($('#dcDay').value), code = ($('#dcCode').value || '').trim();
        if (!day || day < 1 || day > n || !code) { toast('날짜와 코드를 넣어 주세요.'); return; }
        if (sent) unpinWish(w);
        const nm = $('#dcName') && $('#dcName').value; if (nm) w.name = nm;
        const old = w.day + '일 ' + w.kind + ' ' + w.code + ' ' + w.rank + '순위';
        w.day = day; w.code = code; w.kind = $('#dcKind').value; w.rank = Number($('#dcRank').value) || 3;
        log('wishes', '원티드 고침: ' + w.name + ' ' + old + ' → ' + w.day + '일 ' + w.kind + ' ' + w.code + ' ' + w.rank + '순위');
        markDirty('wishes'); if (sent) syncSentCells(); el.remove(); render(); toast('고쳤어요.');
      } else if (k === 'del') {
        if (!confirm((w.name || '') + ' ' + w.day + '일 ' + w.code + ' 원티드를 지울까요?')) return;
        if (sent) unpinWish(w);
        S.wishes.splice(i, 1); S.decUndo = null;
        log('wishes', '원티드 삭제: ' + w.name + ' ' + w.day + '일 ' + w.kind + ' ' + w.code);
        markDirty('wishes'); el.remove(); render(); toast('지웠어요.');
      }
    });
  }
  // [RN·AN 근무표에 넣기]: 넘치는 날이 남아 있으면 먼저 알려 줌 → [그날 정하러 가기] / [그래도 넣기]
  async function wishSend(force) {
    const C = TYPES.map(t => wishCheck(t)), hot = C.filter(c => c.hot.length);
    if (hot.length && !force) {
      const el = document.createElement('div');
      el.className = 'overlay'; el.style.zIndex = 69; el.style.alignItems = 'flex-end';
      el.innerHTML = '<div class="dc-sheet warn"><h3>⚠ 이대로 넣으면 근무 규칙을 맞출 수 없는 날이 있어요</h3><ul style="margin:4px 0;padding-left:18px">' +
        hot.map(c => c.hot.map(d => { const I = dayInfo(c, d);
          return '<li style="margin:4px 0"><b>' + c.type + ' ' + (d + 1) + '일</b>: 쉬려는 원티드 ' + I.offReq.length + '건 / 쉴 수 있는 사람 ' + I.seats + '명 → ' + c.cuts.filter(x => x.d === d).length + '건을 못 들어줌' + ruleHtml(c, d) + '</li>'; }).join('')).join('') +
        '</ul><div class="note">그래도 넣으면 1·2순위 휴무는 근무표 칸에 그대로 들어가서, 자동 편성이 그날 인원을 못 채우고 규칙 위반으로 남을 수 있어요.</div>' +
        '<div class="row"><button class="primary" data-b="fix">그날 정하러 가기</button><button data-b="go">그래도 넣기</button></div></div>';
      document.body.appendChild(el);
      el.addEventListener('click', e => {
        if (e.target === el) { el.remove(); return; }
        const b = e.target.closest('button[data-b]'), a = e.target.closest('[data-act]');
        if (a) { el.remove(); return; }   // 규칙·설정 링크는 아래 onAction이 처리
        if (!b) return;
        el.remove();
        if (b.dataset.b === 'fix') {
          S.decType = hot[0].type; S.decPick = 0; render();
          const box = $('#dc-hot-' + hot[0].type + '-' + (hot[0].hot[0] + 1)); if (box) box.scrollIntoView({ block: 'center' });
        } else wishSend(true);
      });
      el.querySelectorAll('[data-act]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); onAction(a.dataset.act, a); }));
      return;
    }
    const rec = sentRec(), before = new Set(wishCells().map(cellKey));
    const n = pinAll();
    const add = wishCells().filter(c => !before.has(cellKey(c)));
    setSent({ by: S.user, at: new Date().toISOString(), cells: (rec && rec.cells || []).concat(add), forced: hot.length ? hot.map(c => c.type + ':' + c.hot.map(d => d + 1).join(',')).join(' ') : '' });
    log('wishes', '원티드 결정하기: RN·AN 근무표에 넣음 (' + n + '칸' + (hot.length ? ', 넘치는 날 그대로 넣음' : '') + ')');
    render(); window.scrollTo(0, 0);
    toast(n ? '원티드 ' + n + '칸을 RN·AN 근무표에 넣었어요 (색 글씨).' : '근무표에 새로 넣을 칸이 없었어요 (3순위는 자동 편성이 맞춰요).');
  }
  async function wishUnsend() {
    const W = sentRec(); if (!W) return;
    const cells = W.cells || [];
    if (!confirm('근무표에 넣은 원티드 칸 ' + cells.length + '개를 뺄까요?\n원티드 결정(반영/미반영)은 그대로 남아요.' + (hasAuto('RN') || hasAuto('AN') ? '\n(이미 자동 편성한 칸은 그대로 남습니다)' : ''))) return;
    let k = 0;
    cells.forEach(x => { const p = S.rosters[x.t] && S.rosters[x.t].staff.find(s => s.name === x.name); if (p && p.codes[x.d] === x.code && String(p.meta[x.d]) === String(x.meta)) { p.codes[x.d] = ''; p.meta[x.d] = ''; k++; } });
    TYPES.forEach(t => { if (cells.some(x => x.t === t)) { markDirty(t); S.check[t] = null; } });
    setSent(null);
    log('wishes', '원티드 결정하기: 근무표에 넣은 원티드 칸 ' + k + '개 뺌');
    render(); toast('근무표에서 원티드 칸 ' + k + '개를 뺐어요.');
  }
  async function decAction(act, el) {
    if (act === 'decType') { S.decType = el.dataset.t; S.decPick = 0; render(); return; }
    if (act === 'decPick') { const d = Number(el.dataset.d); S.decPick = S.decPick === d ? 0 : d; render(); return; }
    if (act === 'decChip') { decSheet(Number(el.dataset.i)); return; }
    if (!canPrep()) { toast('관리자가 지정한 준비 담당자만 할 수 있습니다.'); return; }
    if (act === 'decUndo') decUndoRun();
    else if (act === 'decLow') {
      const C = wishCheck(el.dataset.t), d = Number(el.dataset.d);
      const list = C.cuts.filter(c => c.d === d).map(c => ({ i: cutWishIdx(C, c), why: c.reason })).filter(x => x.i >= 0);
      if (list.length && await setMiss(list)) toast(list.length + '건을 미반영으로 했어요 · ↩ 되돌리기 가능');
    }
  }

  function wishView() {
    const names = allNames();
    const n = monthDays().length;
    setTimeout(loadInbox, 0);
    if (!S.missLoaded) setTimeout(loadMiss, 0);
    const staffNow = staffAll(), mk = monthKey();
    if (isAdmin()) { setTimeout(loadMsgs, 0); setTimeout(loadChat, 0); }
    const fold = (k, def) => (S.fold && k in S.fold ? S.fold[k] : def) ? ' open' : '';
    let h = decideCard() +
      '<details class="card dc-fold" data-fold="inbox"' + fold('inbox', prepOn()) + '><summary><b>📥 받은 원티드 원문 · 신청 링크</b> <span class="note">신청 링크 복사, 시간순 원문, 다음 달 원티드</span></summary>' +
      inboxCard().replace(/^<div class="card"><h2>원티드 받기<\/h2>/, '<div style="margin-top:8px">') +
      '</details><details class="card dc-fold" data-fold="table"' + fold('table', false) + '><summary><b>📋 원티드 전체 목록 (표로 직접 고치기)</b> <span class="note">' + S.wishes.length + '줄 · 줄 추가·코드 바꾸기</span></summary>' +
      '<h2 style="margin-top:8px">' + esc(mkLabel(monthKey())) + ' 원티드 전체 목록 (자동 편성이 지키려고 하는 희망·금지)</h2>' +
      (prepOn() ? '<p class="note" style="margin:0 0 6px">이 목록은 지금 근무표(' + esc(mkLabel(monthKey())) + ')용입니다. ' + esc(mkLabel(nextMk())) + ' 원티드는 [받은 원티드 원문]에 쌓이고, [다음 달 준비] ④에서 새 근무표를 시작하면 ⑤ 원티드 결정하기에 저절로 들어옵니다.</p>' : '') +
      '<p class="note">자동 편성을 누르면 <b>휴가·교육·인사(정·청·교 등)는 순위와 상관없이, 휴무·근무는 1·2순위만</b> 빈 칸에 먼저 넣고(순위 색 글씨) 나머지를 짭니다. 3순위 휴무·근무는 되도록 맞춥니다.<br>' +
      '희망 = 그날 이 근무였으면, 금지 = 그날 이 근무는 빼 달라. 코드는 D·E·N·휴, 여러 개면 쉼표(예: 휴,N). 지난달까지 못 받은 횟수가 많은 사람(최대 3번)은 더 먼저 챙깁니다.</p>' +
      '<p class="note">원티드는 기본이 <b style="color:#2e7d32">반영</b>입니다. 못 들어준 것은 <b>[미반영]</b>을 눌러 사유를 남기세요 — 아래 <b>미반영 기록</b>에 사람별로 쌓여 다음에 챙길 때 봅니다. ' +
      '<span class="lv-주의">⚠ 표와 다름</span> = 지금 근무표 칸이 원티드와 다름 (미반영 후보).</p>' +
      '<table class="list" id="wishTable"><thead><tr><th style="width:190px">이름</th><th style="width:70px">날짜(일)</th><th style="width:90px">희망/금지</th><th style="width:90px">코드</th><th style="width:80px">순위</th><th>메모</th><th style="width:160px">반영</th><th style="width:60px"></th></tr></thead><tbody>';
    S.wishes.forEach((w, i) => {
      const past = missOf(w.name).filter(x => x.month !== mk);
      const sp = staffNow.find(p => p.name === w.name);
      const c = sp && w.day ? sp.codes[Number(w.day) - 1] || '' : '';
      const hit = w.code ? matchShift(c, String(w.code)) : true;
      const off = !!(sp && c && (w.kind === '금지' ? hit : !hit));
      h += '<tr data-i="' + i + '"' + (w.miss ? ' style="background:#fff1f1"' : '') + '><td><select data-f="name"><option value=""></option>' +
        names.concat(w.name && names.indexOf(w.name) < 0 ? [w.name] : []).map(nm => '<option' + (nm === w.name ? ' selected' : '') + '>' + esc(nm) + '</option>').join('') + '</select>' +
        (past.length ? '<div class="lv-주의" style="font-size:12px" title="' + esc(past.map(missText).join('\n')) + '">지난 미반영 ' + past.length + '회</div>' : '') + '</td>' +
        '<td><input data-f="day" type="number" min="1" max="' + n + '" value="' + esc(w.day) + '"></td>' +
        '<td><select data-f="kind"><option' + (w.kind === '희망' ? ' selected' : '') + '>희망</option><option' + (w.kind === '금지' ? ' selected' : '') + '>금지</option></select></td>' +
        '<td><input data-f="code" value="' + esc(w.code) + '"></td>' +
        '<td><select data-f="rank">' + [1, 2, 3].map(r => '<option value="' + r + '"' + (Number(w.rank) === r ? ' selected' : '') + '>' + r + '순위</option>').join('') + '</select></td>' +
        '<td><input data-f="note" value="' + esc(w.note) + '"></td>' +
        '<td style="font-size:13px">' + (w.miss
          ? '<b class="lv-위반">미반영</b>' + (w.miss.why ? '<div class="note">' + esc(w.miss.why) + '</div>' : '') + '<button data-act="wishHit" data-i="' + i + '" style="margin-top:2px">반영으로</button>'
          : '<b style="color:#2e7d32">반영</b>' + (off ? ' <span class="lv-주의" title="지금 근무표: ' + esc(c) + '">⚠ 표와 다름</span>' : '') + ' <button data-act="wishMiss" data-i="' + i + '">미반영</button>') + '</td>' +
        '<td><button class="danger" data-act="delWish" data-i="' + i + '">삭제</button></td></tr>';
    });
    h += '</tbody></table><div class="bar" style="margin-top:10px"><button data-act="addWish">줄 추가</button></div></details>';
    return h + missCard() + (isAdmin() ? '<div class="card" id="wishMsg"><h2>💬 간호사 의견 <span class="note">불러오는 중…</span></h2></div>' +
      '<details class="card" id="wishChat"' + (S.chatOpen ? ' open' : '') + '><summary style="cursor:pointer"><b>🗨 신청 화면 채팅</b> <span class="note" id="chatSum">불러오는 중…</span></summary><div id="chatBody"></div></details>' : '');
  }

  // ---------- 💬 간호사 의견 (신청 화면 [담당자에게 한마디]) — 관리자만 봄 ----------
  async function loadMsgs() {
    const box = $('#wishMsg'); if (!box) return;
    let list;
    try { list = await store.msgs(); } catch (e) {
      box.innerHTML = '<h2>💬 간호사 의견</h2><p class="note">아직 준비 전입니다. Supabase SQL Editor에서 <b>wish_msg.sql</b>을 한 번 돌려 주세요. (' + esc(e.message) + ')</p>'; return;
    }
    S.msgs = list;
    const open = list.filter(x => !x.done).length;
    const when = x => new Date(x.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    box.innerHTML = '<h2>💬 간호사 의견 <span class="note">안 읽은 것 ' + open + '건 · 전체 ' + list.length + '건</span></h2>' +
      (list.length ? '<table class="list"><thead><tr><th style="width:110px">받은 시각</th><th style="width:110px">이름</th><th>내용</th><th style="width:150px"></th></tr></thead><tbody>' +
        list.slice(0, S.msgAll ? 200 : 10).map(x => '<tr style="' + (x.done ? 'opacity:.5' : '') + '"><td>' + esc(when(x)) + '</td><td>' + esc(x.name || '(익명)') + '</td><td style="white-space:pre-wrap">' + esc(x.text) + '</td>' +
          '<td style="white-space:nowrap"><button data-act="msgDone" data-id="' + x.id + '" data-v="' + (x.done ? 0 : 1) + '">' + (x.done ? '안 읽음으로' : '읽음 ✓') + '</button> <button class="danger" data-act="msgDel" data-id="' + x.id + '">삭제</button></td></tr>').join('') + '</tbody></table>' +
        (list.length > 10 && !S.msgAll ? '<div class="bar" style="margin-top:6px"><button data-act="msgAll">전부 보기 (' + list.length + '건)</button></div>' : '')
        : '<p class="note">아직 받은 의견이 없습니다. 신청 화면 맨 아래 [💬 담당자에게 한마디]로 보낼 수 있습니다.</p>');
  }
  async function msgAct(act, id, v) {
    const x = (S.msgs || []).find(m => String(m.id) === String(id)); if (!x && act !== 'msgAll') return;
    try {
      if (act === 'msgAll') S.msgAll = true;
      else if (act === 'msgDone') await store.msgDone(x.id, S.user, v === '1');
      else if (act === 'msgDel') { if (!confirm((x.name || '익명') + '의 의견을 지울까요? 되돌릴 수 없습니다.')) return; await store.msgDelete(x.id); }
    } catch (e) { toast('처리하지 못했습니다: ' + e.message); }
    loadMsgs();
  }

  // ---------- 🗨 신청 화면 채팅 (roster_wish_chat) — 관리자는 "담당자"로 쓰고, 글을 숨기거나 지울 수 있음 ----------
  async function loadChat() {
    const box = $('#chatBody'), sum = $('#chatSum'); if (!box) return;
    let list;
    try { list = await store.chats(); } catch (e) {
      sum.textContent = '준비 전'; box.innerHTML = '<p class="note">Supabase SQL Editor에서 <b>wish_chat.sql</b>을 한 번 돌려 주세요. (' + esc(e.message) + ')</p>'; return;
    }
    S.chats = list;
    let blocks = []; try { blocks = await store.blocks(); } catch (e) { blocks = null; }   // wish_chat2.sql 전이면 null
    S.blocks = blocks || [];
    const isB = (k, v) => !!v && S.blocks.some(b => b.kind === k && b.value === v);
    // 한 기기가 여러 이름으로 썼는지
    const devNames = {};
    list.forEach(x => { if (x.dev && !/담당자/.test(x.name)) (devNames[x.dev] = devNames[x.dev] || {})[x.name] = 1; });
    const multi = d => d && devNames[d] && Object.keys(devNames[d]).length > 1 ? Object.keys(devNames[d]) : null;
    const trace = x => /담당자/.test(x.name) ? '' : '<div class="note" style="font-size:11px">' +
      (x.dev ? '기기 <code>' + esc(x.dev.slice(0, 6)) + '</code>' + (isB('dev', x.dev) ? ' <b class="lv-위반">차단됨</b>' : ' <button data-act="chatBlock" data-k="dev" data-id="' + x.id + '" style="padding:0 6px;font-size:11px">기기 차단</button>') : '기기 정보 없음') +
      (x.ip ? ' · IP <code>' + esc(x.ip) + '</code>' + (isB('ip', x.ip) ? ' <b class="lv-위반">차단됨</b>' : ' <button data-act="chatBlock" data-k="ip" data-id="' + x.id + '" style="padding:0 6px;font-size:11px">IP 차단</button>') : '') +
      (multi(x.dev) ? ' <b class="lv-주의">⚠ 이 기기로 쓴 이름: ' + esc(multi(x.dev).join(', ')) + '</b>' : '') + '</div>';
    const today = new Date().toDateString(), nToday = list.filter(x => new Date(x.at).toDateString() === today).length;
    sum.textContent = '오늘 ' + nToday + '개 · 최근 ' + list.length + '개' + (list.some(x => x.hidden) ? ' (숨긴 글 ' + list.filter(x => x.hidden).length + ')' : '');
    const when = x => new Date(x.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const show = S.chatAll ? list : list.slice(-30);
    box.innerHTML = '<p class="note" style="margin:6px 0">간호사들이 신청 화면 오른쪽 아래 <b>[💬 이야기]</b>로 쓰는 글입니다. 누구나 볼 수 있고, 이름은 각자 고른 것입니다. 이상한 글은 <b>숨기기</b>(바로 모두의 화면에서 사라짐).</p>' +
      (list.length > 30 && !S.chatAll ? '<div class="bar"><button data-act="chatAll">이전 글도 보기 (' + list.length + '개)</button></div>' : '') +
      '<div style="max-height:360px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px 8px;background:#fffafc" id="chatScroll">' +
      (show.length ? show.map(x => '<div style="display:flex;gap:8px;align-items:flex-start;padding:4px 0;border-bottom:1px dashed var(--line);' + (x.hidden ? 'opacity:.45' : '') + '">' +
        '<span class="note" style="flex:0 0 92px">' + esc(when(x)) + '</span><b style="flex:0 0 auto;' + (/담당자/.test(x.name) ? 'color:var(--accent-d)' : '') + '">' + esc(x.name) + '</b>' +
        '<span style="flex:1;white-space:pre-wrap;word-break:break-word">' + esc(x.text) + (x.hidden ? ' <span class="note">(숨김' + (x.hidden_by ? ' · ' + esc(String(x.hidden_by).split('@')[0]) : '') + ')</span>' : '') + trace(x) + '</span>' +
        '<span style="flex:0 0 auto;white-space:nowrap"><button data-act="chatHide" data-id="' + x.id + '" data-v="' + (x.hidden ? 0 : 1) + '">' + (x.hidden ? '다시 보이기' : '숨기기') + '</button> ' +
        '<button class="danger" data-act="chatDel" data-id="' + x.id + '">삭제</button></span></div>').join('') : '<p class="note">아직 글이 없습니다.</p>') + '</div>' +
      '<div class="bar" style="margin-top:8px"><input id="chatText" maxlength="300" placeholder="담당자로 한마디 (모두에게 보임)" style="flex:1 1 260px">' +
      '<button class="primary" data-act="chatSend">담당자로 보내기</button><button data-act="chatReload">새로고침</button></div>' +
      (blocks === null ? '<p class="note" style="margin-top:8px">기기 기록·차단을 쓰려면 Supabase SQL Editor에서 <b>wish_chat2.sql</b>을 한 번 돌려 주세요.</p>'
        : '<div style="margin-top:8px"><b>차단 목록</b> <span class="note">(차단된 기기·IP에서는 채팅 글을 못 씁니다. 같은 와이파이를 쓰는 사람은 IP가 같을 수 있으니 IP 차단은 조심)</span>' +
          (S.blocks.length ? S.blocks.map(b => '<div class="bar" style="margin:4px 0"><span>' + (b.kind === 'dev' ? '기기 <code>' + esc(b.value.slice(0, 6)) + '</code>' : 'IP <code>' + esc(b.value) + '</code>') +
            (b.note ? ' · ' + esc(b.note) : '') + ' <span class="note">' + esc(new Date(b.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) + ' · ' + esc(String(b.by || '').split('@')[0]) + '</span></span>' +
            '<button data-act="chatUnblock" data-id="' + b.id + '">차단 풀기</button></div>').join('') : ' <span class="note">없음</span>') + '</div>');
    const sc = $('#chatScroll'); if (sc) sc.scrollTop = sc.scrollHeight;
    const dt = $('#wishChat'); if (dt) dt.ontoggle = () => { S.chatOpen = dt.open; };
    const t = $('#chatText'); if (t) t.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); chatAct('chatSend'); } };
  }
  async function chatAct(act, id, v, el2) {
    const x = (S.chats || []).find(m => String(m.id) === String(id));
    try {
      if (act === 'chatAll') S.chatAll = true;
      else if (act === 'chatReload') { /* 아래에서 다시 불러옴 */ }
      else if (act === 'chatSend') {
        const text = ($('#chatText') && $('#chatText').value || '').trim(); if (!text) return;
        const name = '담당자' + (presName() ? '(' + presName() + ')' : '');
        const row = await store.chatSend(name, text);
        presWish('chat', row);
      } else if (act === 'chatHide' && x) {
        await store.chatHide(x.id, S.user, v === '1');
        if (v === '1') presWish('chatHide', { id: x.id }); else presWish('chat', { id: x.id, at: x.at, name: x.name, text: x.text });
      } else if (act === 'chatBlock' && x) {
        const k = el2.dataset.k, v = k === 'dev' ? x.dev : x.ip; if (!v) return;
        const note = prompt((k === 'dev' ? '이 기기' : '이 IP(' + v + ')') + '에서 채팅을 못 쓰게 막습니다.\n' + (k === 'ip' ? '같은 와이파이를 쓰는 다른 사람도 막힐 수 있습니다.\n' : '') + '\n메모 (예: 비방 글):', x.name + ' 이름으로 쓴 글');
        if (note === null) return;
        await store.block(k, v, note.trim().slice(0, 100), S.user); toast('차단했습니다.');
      } else if (act === 'chatUnblock') {
        const b = (S.blocks || []).find(z => String(z.id) === String(id)); if (!b || !confirm('차단을 풀까요?')) return;
        await store.unblock(b.id);
      } else if (act === 'chatDel' && x) {
        if (!confirm(x.name + ': "' + String(x.text).slice(0, 40) + '"\n\n이 글을 지울까요? 되돌릴 수 없습니다. (모두에게서 감추기만 하려면 [숨기기])')) return;
        await store.chatDelete(x.id); presWish('chatHide', { id: x.id });
      }
    } catch (e) { toast('처리하지 못했습니다: ' + e.message); }
    S.chatOpen = true; loadChat();
  }

  // ---------- 원티드 미반영 기록 (누적, roster_kv 'wishmiss'). ④에서 자동으로 쌓고, 자동 편성 가중치(boost)로 씀 ----------
  const missOf = name => (S.miss || []).filter(x => x.name === name);
  const missText = x => mkLabel(x.month) + ' ' + x.day + '일 ' + (x.kind === '금지' ? '금지 ' : '') + String(x.code || '').replace(/휴/g, '휴무') + ' ' + x.rank + '순위' + (x.why ? ' — ' + x.why : '');
  async function loadMiss() {
    const row = await store.load('wishmiss').catch(() => null);
    S.miss = row && row.value && Array.isArray(row.value.list) ? row.value.list : [];
    S.missAt = row ? row.at : null; S.missLoaded = true;
    if (S.tab === 'wish' || S.tab === 'todo') render();
  }
  // 저장: 다른 사람이 먼저 고쳤으면 다시 읽고 한 번 더
  async function missSave(change) {
    for (let k = 0; k < 2; k++) {
      const row = await store.load('wishmiss').catch(() => null);
      const list = row && row.value && Array.isArray(row.value.list) ? row.value.list.slice() : [];
      change(list);
      try { S.missAt = await store.save('wishmiss', { list }, row ? row.at : null, S.user); S.miss = list; return; }
      catch (e) { if (!e.conflict || k) throw e; }
    }
  }
  // ④ 다음 달 시작 때: 끝난 달 근무표와 다른 원티드(⚠ 표와 다름) 중 아직 기록 안 된 것을 자동으로 기록. 새로 넣은 id 목록을 돌려줌
  async function missAuto(mk) {
    const staff = staffAll(), at = new Date().toISOString(), add = [];
    S.wishes.forEach(w => {
      if (w.miss || !w.name || !w.day || !w.code) return;
      const sp = staff.find(p => p.name === w.name), c = sp ? sp.codes[Number(w.day) - 1] || '' : '';
      if (!c) return;
      const hit = matchShift(c, String(w.code));
      if (w.kind === '금지' ? !hit : hit) return;
      w.id = w.id || 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const why = '자동: 마감 근무표는 ' + c;
      add.push({ id: w.id, month: mk, name: w.name, day: Number(w.day), kind: w.kind, code: w.code, rank: Number(w.rank) || 3, note: w.note || '', why, auto: true, by: S.user, at });
      w.miss = { why, by: S.user, at };
    });
    if (!add.length) return [];
    try { await missSave(list => add.forEach(ent => { if (!list.some(x => x.id === ent.id)) list.push(ent); })); }
    catch (e) { add.forEach(ent => { const w = S.wishes.find(v => v.id === ent.id); if (w) delete w.miss; }); toast('미반영 자동 기록을 못 했습니다 (시작은 계속): ' + e.message); return []; }
    log('wishes', mkLabel(mk) + ' 원티드 미반영 자동 기록 ' + add.length + '건');
    return add.map(x => x.id);
  }
  // 자동 편성 가중치: 지난달까지 못 받은 횟수 (사람별, 최대 3번까지 센다 — core.js wishWeight)
  function missCount(name) {
    const mk = monthKey(), key = s => String(s || '').trim().split(/\s+/).pop().replace(/\(.*\)/, '');
    return (S.miss || []).filter(x => x.month !== mk && (x.name === name || key(x.name) === key(name))).length;
  }
  async function wishMiss(i) {
    const w = S.wishes[i]; if (!w || !w.name || !w.day) { toast('이름과 날짜를 먼저 넣어 주세요.'); return; }
    const why = prompt(w.name + ' ' + w.day + '일 ' + w.kind + ' ' + w.code + ' (' + w.rank + '순위)을 미반영으로 표시합니다.\n사유를 적어 주세요 (예: 그날 N 인원 부족)', '');
    if (why === null) return;
    w.id = w.id || 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const ent = { id: w.id, month: monthKey(), name: w.name, day: Number(w.day), kind: w.kind, code: w.code, rank: Number(w.rank) || 3, note: w.note || '', why: why.trim(), by: S.user, at: new Date().toISOString() };
    busy('미반영 기록 중…');
    try {
      await missSave(list => { const j = list.findIndex(x => x.id === ent.id); if (j >= 0) list[j] = ent; else list.push(ent); });
      w.miss = { why: ent.why, by: ent.by, at: ent.at };
      log('wishes', '원티드 미반영: ' + missText(ent)); markDirty('wishes'); render();
    } catch (e) { toast('기록하지 못했습니다: ' + e.message); } finally { idle(); }
  }
  async function wishHit(i) {
    const w = S.wishes[i]; if (!w || !w.miss) return;
    busy('반영으로 바꾸는 중…');
    try {
      await missSave(list => { const j = list.findIndex(x => x.id === w.id); if (j >= 0) list.splice(j, 1); });
      log('wishes', '원티드 반영으로 되돌림: ' + w.name + ' ' + w.day + '일 ' + w.code); delete w.miss; markDirty('wishes'); render();
    } catch (e) { toast('바꾸지 못했습니다: ' + e.message); } finally { idle(); }
  }
  async function missDel(id) {
    const x = (S.miss || []).find(m => m.id === id); if (!x) return;
    if (!confirm(x.name + ' · ' + missText(x) + '\n이 미반영 기록을 지울까요?')) return;
    busy('지우는 중…');
    try {
      await missSave(list => { const j = list.findIndex(m => m.id === id); if (j >= 0) list.splice(j, 1); });
      const w = S.wishes.find(v => v.id === id); if (w) { delete w.miss; markDirty('wishes'); }
      log('wishes', '미반영 기록 지움: ' + x.name + ' ' + missText(x)); render();
    } catch (e) { toast('지우지 못했습니다: ' + e.message); } finally { idle(); }
  }
  function missCard() {
    const list = S.miss || [];
    let h = '<div class="card"><h2>미반영 기록 (누적) <span class="note">' + list.length + '건</span></h2>' +
      '<p class="note">달이 바뀌어도 남습니다. <b>[다음 달 준비] ④를 누르면</b> 끝난 달 근무표와 다른 원티드가 "자동:"으로 여기 쌓이고, ④를 되돌리면 같이 지워집니다. ' +
      '다음 달 자동 편성은 이 횟수(사람별 최대 3번)만큼 그 사람 원티드를 더 무겁게 봅니다. 잘못 쌓인 줄은 [지우기].</p>';
    if (!S.missLoaded) return h + '<p class="note">불러오는 중…</p></div>';
    if (!list.length) return h + '<p class="note">아직 미반영 기록이 없습니다.</p></div>';
    const by = {};
    list.forEach(x => { (by[x.name] = by[x.name] || []).push(x); });
    const ppl = Object.keys(by).sort((a, b) => by[b].length - by[a].length || a.localeCompare(b));
    h += '<table class="list"><thead><tr><th style="width:150px">이름</th><th style="width:60px">횟수</th><th>언제 · 무엇 · 사유</th></tr></thead><tbody>' +
      ppl.map(nm => '<tr><td><b>' + esc(nm) + '</b></td><td>' + by[nm].length + '회</td><td>' +
        by[nm].sort((a, b) => (a.month + String(a.day).padStart(2, '0') < b.month + String(b.day).padStart(2, '0') ? 1 : -1))
          .map(x => '<div>' + esc(missText(x)) + ' <span class="note">(' + esc(x.by || '') + ')</span>' + (isAdmin() ? ' <button data-act="missDel" data-id="' + esc(x.id) + '" style="padding:0 6px;font-size:12px">지우기</button>' : '') + '</div>').join('') +
        '</td></tr>').join('') + '</tbody></table></div>';
    return h;
  }
  // 접은 칸(받은 원티드 원문·전체 목록)을 다시 그려도 펼친 채로
  $('#view').addEventListener('toggle', e => { const d = e.target; if (d && d.dataset && d.dataset.fold) (S.fold = S.fold || {})[d.dataset.fold] = d.open; }, true);
  $('#view').addEventListener('change', e => {
    const f = e.target.dataset.f; if (!f) return;
    if (S.tab === 'prep') {
      const tr = e.target.closest('tr[data-pi]'); if (!tr || !S.prep) return;
      const p = S.prep.staff[Number(tr.dataset.pi)];
      const old = p[f]; p[f] = e.target.value.trim();
      if (f === 'type' && groupsOf(p.type).indexOf(p.group) < 0) p.group = groupsOf(p.type)[0];
      log('prep', '다음 달 명단 ' + f + ': ' + (p.name || '') + ' ' + old + ' → ' + p[f]); markDirty('prep');
      if (f === 'type') render();
      return;
    }
    if (S.tab === 'wish' || (S.tab === 'todo' && e.target.closest('#wishTable'))) {
      const tr = e.target.closest('tr[data-i]'); if (!tr) return;
      const w = S.wishes[Number(tr.dataset.i)];
      w[f] = f === 'rank' || f === 'day' ? Number(e.target.value) : e.target.value.trim();
      log('wishes', '원티드 수정: ' + w.name + ' ' + w.day + '일 ' + w.kind + ' ' + w.code + ' ' + w.rank + '순위');
      markDirty('wishes');
    } else if (S.tab === 'rules') {
      const tr = e.target.closest('tr[data-i]'); if (!tr) return;
      const row = S.config[tr.dataset.list][Number(tr.dataset.i)];
      row[f] = e.target.value.trim(); markDirty('config');
    } else if (S.tab === 'settings') {
      onSettingChange(e.target);
    }
  });

  // ---------------------------------------------------------------- 규칙·예외
  const RULE_TABLES = {
    pairs: { title: '같은 시간대 근무 금지', cols: [['type', '구분', 60], ['a', '이름 1'], ['b', '이름 2'], ['memo', '메모']], blank: { type: 'AN', a: '', b: '', memo: '' } },
    duty: { title: '일직 횟수 (휴일 낮번 1·1비)', cols: [['type', '구분', 60], ['name', '이름'], ['base', '원칙', 70], ['max', '최대', 70], ['memo', '메모']], blank: { type: 'RN', name: '', base: 1, max: 1, memo: '' } },
    exceptions: { title: '개인별 예외 근무 (대학원·임부 등)', cols: [['type', '구분', 60], ['name', '이름', 100], ['from', '시작', 110], ['to', '끝', 110], ['when', '요일', 90], ['allowed', '가능 근무', 100], ['memo', '메모']], blank: { type: 'RN', name: '', from: '', to: '', when: '', allowed: '', memo: '' } },
  };
  function addRuleRow(list) { S.config[list] = S.config[list] || []; S.config[list].push(Object.assign({}, RULE_TABLES[list].blank)); markDirty('config'); render(); }
  function rulesView() {
    let h = '<div class="card"><p class="note" style="margin:0">고친 내용은 바로 저장되고, 다음 규칙 검사·자동 편성부터 적용됩니다. ' +
      '예외 표: 시작·끝은 2026-12-20 또는 12/20 (비우면 제한 없음), 요일은 수,목 또는 평일·휴일 (비우면 매일), 가능 근무는 D·E·N·휴를 쉼표로.</p></div>';
    Object.keys(RULE_TABLES).forEach(list => {
      const T = RULE_TABLES[list];
      h += '<div class="card"><h2>' + T.title + '</h2><table class="list"><thead><tr>' +
        T.cols.map(c => '<th' + (c[2] ? ' style="width:' + c[2] + 'px"' : '') + '>' + c[1] + '</th>').join('') + '<th style="width:60px"></th></tr></thead><tbody>';
      (S.config[list] || []).forEach((r, i) => {
        h += '<tr data-list="' + list + '" data-i="' + i + '">' + T.cols.map(c => c[0] === 'type'
          ? '<td><select data-f="type"><option' + (r.type === 'RN' ? ' selected' : '') + '>RN</option><option' + (r.type === 'AN' ? ' selected' : '') + '>AN</option></select></td>'
          : '<td><input data-f="' + c[0] + '" value="' + esc(r[c[0]]) + '"></td>').join('') +
          '<td><button class="danger" data-act="delRule" data-list="' + list + '" data-i="' + i + '">삭제</button></td></tr>';
      });
      if (list === 'duty') dutyRows('RN').filter(r => r.auto).forEach(r => { h += '<tr><td>RN</td><td>' + esc(r.name) + '</td><td>' + r.base + '</td><td>' + r.max + '</td><td>선임 공통 (자동)</td><td></td></tr>'; });
      h += '</tbody></table>' + (list === 'duty' ? '<p class="note" style="margin:6px 0 0">직책이 <b>선임</b>이면 여기 안 적어도 다른 선임과 같은 횟수(기본 월 1회)가 적용됩니다. 다르게 하려면 줄을 추가해 적으세요.</p>' : '') + '<div class="bar" style="margin-top:8px"><button data-act="addRule" data-list="' + list + '">줄 추가</button></div></div>';
    });
    return h;
  }

  // ---------------------------------------------------------------- 편성 로직
  function priorityRows(need) {
    const p = (a, b) => a + '·' + b;
    return [
      ['★ 무조건', 'RN 밤번 시니어', '평일·휴일 매일 밤번에 시니어(선임 그룹) 1명 이상. 어떤 규칙보다 먼저 지킵니다 (밤번을 안 서는 선임·차선임은 제외하고 나머지 시니어 중에서)', '금지', String(NIGHT_SENIOR)],
      ['⓪ 최우선', '필요 인원', 'RN 평일 낮번 ' + need.rnDay[0] + '·초번 ' + need.rnEve[0] + '·밤번 ' + need.rnNight[0] + ', 휴일 낮번 ' + need.rnDay[1] + '·초번 ' + need.rnEve[1] + '·밤번 ' + need.rnNight[1] + ' / AN 낮번 ' + p(need.anDay[0], need.anDay[1]) + '·초번 ' + p(need.anEve[0], need.anEve[1]) + '·밤번 ' + p(need.anNight[0], need.anNight[1]), '금지', STAFF_HARD + ' (1명당)'],
      ['⓪ 최우선', '휴일 그룹 구성', '휴일 낮번·초번·밤번마다 시니어·중간·막내 각 1명 이상', '금지', String(STAFF_HARD)],
      ['① 반드시', '휴일 1비·E비', '휴일마다 1비·E비 1명', '금지', String(HARD)],
      ['① 반드시', '평일 낮번 구성', '선임·차선임 1명 이상, 시니어 또는 중간 1명 이상, C 1명', '금지', String(HARD)],
      ['① 반드시', '근무 순서', 'D → E → N 순방향만, E-휴-D 금지', '금지', String(HARD)],
      ['① 반드시', '밤번 뒤 휴무·밤번 간격', '밤번 뒤 2일 휴무, 3N 뒤 3일 휴무, 밤번 연속 RN 3·AN 2까지, 밤번 묶음 사이 ' + NIGHT_GAP + '일 이상', '금지', String(HARD)],
      ['① 반드시', '연속 한도', '연속 근무 최대 5일, ' + BLOCK_MIN + '일 이상 근무 뒤 휴무 ' + AFTER_BLOCK_OFF + '일, 휴 연속 최대 ' + MAX_OFF_RUN + '일', '금지', String(HARD)],
      ['① 반드시', '휴무 개수', '한 달 휴무 = 휴일 수 + 추가 휴무 (주말·공휴일 정기휴가 포함)', '금지', HARD + ' (1개당)'],
      ['① 반드시', '개인별 예외', '[규칙·예외] 표의 기간·요일에는 적힌 근무만 (점수로 맞바꾸지 않음)', '금지', '절대'],
      ['① 반드시', '리퀘스트 전날 밤번', '원티드 휴무·휴가 전날 N', '금지', String(HARD)],
      ['① 반드시', 'AN 고정 규칙', '월·수 밤번 주무관만, 같은 시간대 금지 짝, 낮번·초번 주무관 1명 이상', '금지', String(HARD)],
      ['① 반드시', '밤번 균등', '밤번 개수 2개 이상 차이 금지 (선임·차선임·실습·전입/전출/파견·임부·한 달 휴가 제외)', '금지', String(HARD)],
      ['② 되도록', '원티드 1순위', '꼭 필요한 희망', '지양', String(WISH_WEIGHT.희망1)],
      ['② 되도록', '연속 근무 최소·사이 휴무', '근무는 되도록 ' + BLOCK_MIN + '일 연속, 근무 사이 휴무 되도록 ' + AFTER_BLOCK_OFF + '일', '지양', String(BLOCK_WEIGHT)],
      ['② 되도록', '원티드 금지', '"이 근무는 빼 달라"', '지양', String(WISH_WEIGHT.금지)],
      ['② 되도록', '의무병끼리 근무 (AN)', '낮번·초번에 의무병 2명 이상', '지양', String(SOLDIER_PAIR_WEIGHT)],
      ['② 되도록', '일직 횟수', '[규칙·예외] 일직 표대로. 선임은 모두 같은 횟수(기본 월 1회), 표에 따로 적으면 그대로', '금지/지양', '100 / ' + DUTY_SOFT],
      ['③ 가능하면', '원티드 2순위', '되면 좋은 희망', '지양', String(WISH_WEIGHT.희망2)],
      ['③ 가능하면', '리퀘스트 전날 초번', '원티드 휴무·휴가 전날 E', '지양', String(REQ_E_WEIGHT)],
      ['③ 가능하면', 'RN 3N', '밤번 3일 연속', '지양', String(NIGHT3_SOFT)],
      ['③ 가능하면', '1N', '밤번 하루만 (NN 2일 묶음이 기본)', '지양', String(NIGHT1_SOFT)],
      ['③ 가능하면', '원티드 3순위', '들어주면 고마운 희망', '지양', String(WISH_WEIGHT.희망3)],
      ['③ 가능하면', '휴일 근무 균등', '같은 그룹 안에서 휴일 근무 횟수 고르게 (' + HOLI_GAP + '번 이상 차이면 알림)', '지양', HOLI_WEIGHT + ' × 차이²'],
      ['④ 편성 뒤', '콜대기 이름 붙이기', 'C·1·1비·E비를 사람마다 고르게', '안내', '-'],
    ];
  }
  function logicView() {
    const days = monthDays(), need = S.config.need;
    let h = '<div class="card"><h2>자동 편성 우선순위</h2><p class="note">위쪽일수록 먼저 지킵니다. 점수가 클수록 어기기 어렵습니다. 이 화면은 지금 코드에서 바로 만들어집니다.</p>' +
      '<table class="list"><thead><tr><th>단계</th><th>항목</th><th>내용</th><th>수준</th><th>점수</th></tr></thead><tbody>' +
      priorityRows(need).map(r => '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td><td class="lv-' + esc(r[3].split('/')[0]) + '">' + esc(r[3]) + '</td><td>' + esc(r[4]) + '</td></tr>').join('') +
      '</tbody></table></div>';
    h += '<div class="card"><h2>규칙 목록 (검사 기준)</h2><table class="list"><thead><tr><th>구분</th><th>규칙</th><th>수준</th><th>내용</th></tr></thead><tbody>' +
      buildRuleRows(need, offTargetOf(days)).map(r => '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td class="lv-' + esc(String(r[2]).split('/')[0]) + '">' + esc(r[2]) + '</td><td>' + esc(r[3]) + '</td></tr>').join('') +
      '</tbody></table></div>';
    return h;
  }

  // ---------------------------------------------------------------- 다음 달 준비 (관리자가 지정한 준비 담당자가 진행)
  // roster_kv 'roles' = { admins: [이메일], managers: [이메일] }  — 관리자만 고칠 수 있음 (prep.sql)
  // roster_kv 'prep'  = { month, startedBy, startedAt, staff: [{type, group, role, name}],
  //                       steps: { staff, wish, prev }: {by, at} | null, published: {by, at, n} | null, done: {by, at} | null }
  const lc = s => String(s || '').trim().toLowerCase();
  const isAdmin = () => store.local || !!(S.roles && (S.roles.admins || []).map(lc).indexOf(lc(S.user)) >= 0);
  const canPrep = () => isAdmin() || !!(S.roles && (S.roles.managers || []).map(lc).indexOf(lc(S.user)) >= 0);
  const nextMk = () => { const c = S.config; return c.month === 12 ? mkOf(c.year + 1, 1) : mkOf(c.year, c.month + 1); };
  const prepOn = () => !!(S.prep && S.prep.month === nextMk() && !S.prep.done);
  const prevMk = () => { const c = S.config; return c.month === 1 ? mkOf(c.year - 1, 12) : mkOf(c.year, c.month - 1); };
  // ④ 되돌리기 정보: 월 설정(config.started)에 남김 → 다음 달 준비를 새로 시작해도 지워지지 않음 (14일 동안)
  function undoInfo() {
    const c = S.config, cur = monthKey(), fresh = at => at && Date.now() - new Date(at).getTime() < 14 * 864e5;
    if (c.started && c.started.to === cur && c.started.from && fresh(c.started.at)) return c.started;
    const P = S.prep;
    if (P && P.done && P.done.from && P.month === cur && fresh(P.done.at)) return { from: P.done.from, to: cur, at: P.done.at, by: P.done.by };
    if (S.archGuess && S.archGuess.to === cur) return S.archGuess;
    if (S.archChecked !== cur && !c.started) {   // 예전 버전으로 ④를 누른 경우: 보관본이 최근(7일 안)이면 되돌리기 가능
      S.archChecked = cur;
      const from = prevMk();
      store.load('archive:' + from + ':config').then(row => {
        if (row && row.at && Date.now() - new Date(row.at).getTime() < 7 * 864e5 && monthKey() === cur) { S.archGuess = { from, to: cur, at: row.at, by: '' }; render(); }
      }).catch(() => {});
    }
    return null;
  }
  const groupsOf = t => (t === 'AN' ? AN_GROUP_LIST : RN_GROUP_LIST);

  // 원티드 신청 화면의 ♥ 자리: 그날 쉴 수 있는 사람 수(대략)
  // = 그 직군 인원(실습 빼고) − 필요 인원(낮+초+밤) − 밤번 다음 날 쉬는 사람(밤 인원). 휴일 = 토·일·공휴일(근무표와 같은 holidaysOf)
  // 이미 공개한 달인데 ♥ 쉴 자리 정보가 없으면(하트 기능 전에 링크를 만든 달) 채워 넣음. 명단·마감은 그대로
  async function seatBackfill() {
    if (!canPrep()) return;
    const jobs = [[monthKey(), TYPES.reduce((a, t) => a.concat((S.rosters[t] ? S.rosters[t].staff : []).map(p => ({ type: t, group: p.group, name: p.name }))), [])]];
    if (S.prep && S.prep.month === nextMk() && Array.isArray(S.prep.staff)) jobs.push([nextMk(), S.prep.staff]);
    for (const [mk, staff] of jobs) {
      if (!staff.some(p => p.name)) continue;
      let names = null; try { names = await store.getNames(mk); } catch (e) { continue; }
      if (!Array.isArray(names) || !names.some(x => x && x.name) || names.some(x => x && !x.name && x.seats)) continue;
      try {
        await store.publishNames(mk, names.concat([{ seats: wishSeats(mk, staff), at: new Date().toISOString() }]), S.user);
        log('wishes', mkLabel(mk) + ' 신청 화면 ♥ 쉴 자리 정보 채움');
      } catch (e) { /* 다음에 다시 */ }
    }
  }
  function wishSeats(mk, staff) {
    const y = +mk.slice(0, 4), m = +mk.slice(5), n = new Date(y, m, 0).getDate(), need = S.config.need || {};
    const md = monthDays(y, m);   // 근무표와 같은 휴일 기준 (평일로 바꾼 날 포함)
    const g = (k, h) => Number((need[k] || [])[h]) || 0, out = {};
    TYPES.forEach(t => {
      const cnt = staff.filter(p => p.name && p.type === t && p.group !== '실습').length, pre = t.toLowerCase();
      if (!cnt) return;
      out[t] = Array.from({ length: n }, (_, i) => {
        const h = md[i] && md[i].holiday ? 1 : 0;
        return Math.max(0, cnt - g(pre + 'Day', h) - g(pre + 'Eve', h) - 2 * g(pre + 'Night', h));
      });
    });
    return out;
  }

  // ---------------------------------------------------------------- ⭐ 할 일 (징검다리)
  // 지금 할 일 하나 + 큰 버튼 하나 + ↩ 되돌리기. 옆(좁은 화면은 아래)에는 그 단계의 원래 기능을 그대로 펼쳐 둠 (같은 함수를 불러 씀)
  // ①명단 ②원티드 종합 ③(n-1)월 근무표 확인 ④시작 → 달이 바뀐 뒤 ⑤원티드 결정 ⑥RN 편성 ⑦AN 편성 ⑧마무리
  const hasAuto = t => !!(S.rosters[t] && S.rosters[t].staff.some(p => (p.meta || []).indexOf('a') >= 0));
  function todoState() {
    const P = S.prep, cur = monthKey();
    if (P && P.month === cur && P.done) {
      const A = P.after || {};
      if (A.fin) return { ph: 'fin', i: 8, P };
      return { ph: 'B', i: !A.wish ? 4 : !hasAuto('RN') ? 5 : !hasAuto('AN') ? 6 : 7, P };
    }
    if (!P || P.month !== nextMk()) return { ph: 'none', i: -1, P: null };
    const st = P.steps || {};
    return { ph: 'A', i: !st.staff ? 0 : !st.wish ? 1 : !st.prev ? 2 : 3, P };
  }
  const TODO_EGG = '<path d="M60 14c-26 0-42 30-42 56 0 24 18 40 42 40s42-16 42-40c0-26-16-56-42-56z" fill="#f8a5c2"/><path d="M60 14c-26 0-42 30-42 56 0 6 1 11 3 16 6-14 22-22 39-22s33 8 39 22c2-5 3-10 3-16 0-26-16-56-42-56z" fill="#fbc4d8"/><path d="M34 22c6-10 46-10 52 0l-4 14H38z" fill="#fff" stroke="#f2a1bd" stroke-width="2"/><rect x="56" y="20" width="8" height="14" rx="1.5" fill="#e8467c"/><rect x="53" y="23" width="14" height="8" rx="1.5" fill="#e8467c"/><ellipse cx="46" cy="58" rx="4" ry="5.5" fill="#4a2b38"/><ellipse cx="74" cy="58" rx="4" ry="5.5" fill="#4a2b38"/><circle cx="47.5" cy="56" r="1.5" fill="#fff"/><circle cx="75.5" cy="56" r="1.5" fill="#fff"/><ellipse cx="38" cy="68" rx="6" ry="3.5" fill="#f06292" opacity=".45"/><ellipse cx="82" cy="68" rx="6" ry="3.5" fill="#f06292" opacity=".45"/><path d="M53 68q7 7 14 0" fill="none" stroke="#4a2b38" stroke-width="2.6" stroke-linecap="round"/><ellipse cx="60" cy="90" rx="18" ry="13" fill="#fff"/><path d="M60 98c-6-4-10-7-10-11a4.5 4.5 0 0 1 10-2 4.5 4.5 0 0 1 10 2c0 4-4 7-10 11z" fill="#f06292"/><ellipse cx="22" cy="78" rx="7" ry="10" fill="#f8a5c2" transform="rotate(-25 22 78)"/><ellipse cx="98" cy="78" rx="7" ry="10" fill="#f8a5c2" transform="rotate(25 98 78)"/>';
  // 단계마다 간호 알이 하는 동작 (그림만, 누르는 곳 없음)
  function todoScene(i, pm, tm) {
    const egg = (x, y, s, a) => '<g transform="translate(' + x + ' ' + y + ') scale(' + (s / 120) + ')"><g style="animation:' + (a || 'tdBob 1.6s ease-in-out infinite') + '">' + TODO_EGG + '</g></g>';
    const hrt = (x, y, s, st) => '<g style="' + (st || '') + '"><path transform="translate(' + x + ' ' + y + ') scale(' + (s / 20) + ')" d="M10 18C4 13 1 10 1 6a4.5 4.5 0 0 1 9-2 4.5 4.5 0 0 1 9 2c0 4-3 7-9 12z" fill="#e0457b"/></g>';
    const grid = (x, y, an) => { let h = ''; for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) h += '<rect x="' + (x + c * 22) + '" y="' + (y + r * 22) + '" width="20" height="20" rx="4" fill="#fff" stroke="#f3c6d6" style="' + (an ? an(r, c) : '') + '"/>'; return h; };
    const letters = rows => rows.map((row, r) => row.map((t, c) => '<text x="' + (c * 22 + 10) + '" y="' + (r * 22 + 15) + '" text-anchor="middle" font-size="12" fill="#2563eb">' + t + '</text>').join('')).join('');
    const gear = '<g style="transform-origin:155px 80px;animation:tdSpin 3s linear infinite"><circle cx="155" cy="80" r="18" fill="none" stroke="#f08fb2" stroke-width="8" stroke-dasharray="7 5"/></g>';
    const shift = (rows, label) => egg(30, 45, 90) + gear + '<g transform="translate(200 45)">' + grid(0, 0, (r, c) => 'animation:tdBlink 1.2s ' + ((r * 5 + c) * 0.08) + 's infinite') + letters(rows) + '<text x="55" y="88" text-anchor="middle" font-size="13" fill="#c2336a">' + label + '</text></g>';
    let h = '';
    if (i === 0) {
      h = egg(60, 30, 105) + '<g transform="translate(200 28)"><rect width="110" height="115" rx="10" fill="#fff" stroke="#e9b9cb" stroke-width="2"/><rect x="38" y="-8" width="34" height="16" rx="5" fill="#e0457b"/>';
      for (let k = 0; k < 3; k++) h += '<rect x="40" y="' + (30 + k * 28) + '" width="58" height="8" rx="4" fill="#f4eef1"/><path d="M14 ' + (34 + k * 28) + ' l6 6 l10 -12" fill="none" stroke="#2e7d32" stroke-width="4" stroke-linecap="round" stroke-dasharray="30" style="animation:tdDraw 3s ' + (k * 0.5) + 's infinite"/>';
      h += '</g>';
    } else if (i === 1) {
      h = egg(25, 40, 95);
      for (let k = 0; k < 4; k++) h += hrt(110, 55 + (k % 2) * 22, 22, 'animation:tdFly 2.4s ' + (k * 0.6) + 's infinite');
      h += '<g transform="translate(285 55)"><rect width="80" height="62" rx="8" fill="#fff" stroke="#e0457b" stroke-width="2.5"/><path d="M0 8 L40 36 L80 8" fill="none" stroke="#e0457b" stroke-width="2.5"/></g>';
    } else if (i === 2) {
      h = egg(35, 40, 95) + '<g transform="translate(185 28)"><rect width="140" height="105" rx="10" fill="#fff" stroke="#e9b9cb" stroke-width="2"/><rect width="140" height="24" rx="10" fill="#e0457b"/><text x="70" y="17" text-anchor="middle" font-size="14" fill="#fff" font-weight="700">' + pm + '월</text>' + grid(15, 34) + '</g>' +
        '<g style="animation:tdScan 3s ease-in-out infinite"><circle cx="220" cy="80" r="16" fill="rgba(255,255,255,.5)" stroke="#c2336a" stroke-width="4"/><path d="M232 92 l14 14" stroke="#c2336a" stroke-width="6" stroke-linecap="round"/></g>';
    } else if (i === 3) {
      h = egg(40, 40, 95, 'tdJump 1s ease-in-out infinite') + '<g transform="translate(200 25)"><rect width="120" height="115" rx="10" fill="#fff" stroke="#e9b9cb" stroke-width="2"/><text x="60" y="80" text-anchor="middle" font-size="44" font-weight="700" fill="#e0457b" style="animation:tdShow 2.6s infinite">' + tm + '월</text>' +
        '<g style="animation:tdFlip 2.6s infinite"><rect width="120" height="115" rx="10" fill="#fde6ef" stroke="#e9b9cb" stroke-width="2"/><text x="60" y="80" text-anchor="middle" font-size="44" font-weight="700" fill="#c2336a">' + pm + '월</text></g></g>';
    } else if (i === 4) {
      h = egg(30, 45, 90) + '<g transform="translate(200 45)">' + grid(0, 0, (r, c) => (r + c) % 3 === 0 ? 'animation:tdFill 2.4s ' + ((r * 5 + c) * 0.12) + 's infinite' : '') + '</g>';
      [[202, 47], [268, 47], [224, 69], [290, 69], [246, 91]].forEach((p, k) => { h += hrt(p[0], p[1], 16, 'animation:tdDrop 2.4s ' + (k * 0.2) + 's infinite'); });
    } else if (i === 5) h = shift([['D', 'E', 'N', '휴', 'D'], ['N', 'D', '휴', 'E', 'E'], ['휴', 'N', 'D', 'D', 'N']], 'RN');
    else if (i === 6) h = shift([['E', 'D', 'D', 'N', '휴'], ['D', '휴', 'N', 'D', 'E'], ['N', 'E', '휴', 'E', 'D']], 'AN');
    else if (i === 7) {
      h = egg(40, 40, 95) + '<g transform="translate(200 30)"><rect width="120" height="105" rx="10" fill="#fff" stroke="#e9b9cb" stroke-width="2"/>' +
        [0, 1, 2].map(k => '<rect x="38" y="' + (24 + k * 26) + '" width="66" height="8" rx="4" fill="#f4eef1"/><path d="M14 ' + (28 + k * 26) + ' l6 6 l10 -12" fill="none" stroke="#2e7d32" stroke-width="4" stroke-linecap="round" stroke-dasharray="30" style="animation:tdDraw 3s ' + (k * 0.4) + 's infinite"/>').join('') + '</g>';
    } else {
      h = egg(150, 45, 100, 'tdJump 1s ease-in-out infinite');
      ['#e0457b', '#f8a5c2', '#f59e0b', '#2e7d32', '#7c3aed', '#e0457b', '#f08fb2', '#2563eb'].forEach((c, k) => { h += '<rect x="' + (30 + k * 47) + '" y="0" width="8" height="12" rx="2" fill="' + c + '" style="animation:tdConf ' + (1.8 + (k % 3) * 0.4) + 's ' + (k * 0.25) + 's linear infinite"/>'; });
    }
    return '<svg viewBox="0 0 400 160" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + h + '</svg>';
  }
  function todoCss() {
    return '<style>' +
      '.td-card{background:#fff;border:1px solid #f3c6d6;border-radius:12px;padding:16px 18px;margin-bottom:12px}' +
      '.td-top{display:flex;justify-content:space-between;font-size:14px;color:#9a8790}' +
      '.td-path{display:flex;align-items:flex-start;margin:10px 0 14px}' +
      '.td-st{display:flex;flex-direction:column;align-items:center;width:68px;flex:none}' +
      '.td-dot{width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:700;background:#f4eef1;color:#9a8790}' +
      '.td-st.d .td-dot{background:var(--head);color:var(--accent)}' +
      '.td-st.n .td-dot{background:var(--accent);color:#fff;transform:scale(1.18);box-shadow:0 0 0 4px var(--head)}' +
      '.td-st small{font-size:12px;margin-top:7px;text-align:center;color:#9a8790;line-height:1.3}' +
      '.td-st.n small{color:var(--accent-d);font-weight:700}.td-st.d small{color:var(--accent-d)}' +
      '.td-ln{flex:1;height:3px;margin-top:17px;background:#eadde3;min-width:4px}.td-ln.d{background:#f08fb2}' +
      '.td-stage{background:#fff0f5;border-radius:14px;height:180px;margin-bottom:12px;overflow:hidden}.td-stage svg{width:100%;height:100%;display:block}' +
      '.td-say{background:var(--head);border-radius:14px;padding:12px 16px;font-size:18px;line-height:1.6;margin-bottom:14px}' +
      '.td-btns{display:flex;gap:10px;align-items:center;flex-wrap:wrap}' +
      'button.td-big{font-size:21px;padding:15px 30px;border-radius:12px;background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}button.td-big:hover{background:var(--accent-d)}' +
      'button.td-un{font-size:16px;padding:12px 15px;border-radius:10px}' +
      '.td-cel{margin-bottom:12px;padding:10px 14px;border-radius:10px;background:#e8f5e9;color:#2e7d32;font-size:18px;font-weight:700;animation:tdPop .35s}' +
      '.td-st[data-act]{cursor:pointer}.td-st[data-act] .td-dot{position:relative}' +
      '.td-st[data-act] .td-dot::after{content:"↩";position:absolute;right:-6px;bottom:-4px;font-size:11px;background:#fff;border:1px solid #f3c6d6;border-radius:50%;width:17px;height:17px;display:flex;align-items:center;justify-content:center;color:var(--accent-d)}' +
      '.td-st.v .td-dot{outline:3px solid #2563eb;outline-offset:2px}' +
      '.td-hint{font-size:12px;color:#9a8790;text-align:center;margin:-6px 0 10px}' +
      '.td-past{border:2px solid #2563eb;border-radius:12px;padding:12px;background:#f6f9ff}.td-past h3{margin:0 0 4px;color:#1e40af;font-size:17px}' +
      '.td-did{font-size:15px;margin:6px 0 10px;padding:8px 10px;background:#fff;border-radius:8px;border:1px solid #dbe4ff}' +
      'button.td-undo{width:100%;font-size:17px;padding:12px;border-radius:10px;background:#fff;border:2px solid #c62828;color:#c62828;font-weight:700}' +
      'button.td-home{width:100%;margin-top:10px;padding:12px;font-size:16px;border-radius:10px;background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}' +
      '.td-warn{font-size:13px;color:#7a4b00;background:#fff3cd;border-radius:8px;padding:6px 8px;margin-top:8px}' +
      'button.td-test{background:#fffbeb;border:1.5px solid #f59e0b;color:#b45309;font-size:13px;padding:3px 10px;border-radius:20px}' +
      '.td-tools>h3{margin:4px 0 2px;font-size:16px;color:var(--accent-d)}.td-tools>.note{margin:0 0 8px}' +
      '@media(min-width:1000px){.td-two{display:grid;grid-template-columns:minmax(320px,400px) minmax(0,1fr);gap:20px;align-items:start}.td-main{position:sticky;top:8px}.td-stage{height:200px}}' +
      '@media(max-width:999px){.td-tools{margin-top:16px;border-top:2px dashed #f3c6d6;padding-top:12px}}' +
      '@media(max-width:640px){.td-path{flex-wrap:wrap;row-gap:12px}.td-ln{display:none}.td-st{width:25%}}' +
      '@keyframes tdPop{0%{transform:scale(.9);opacity:0}100%{transform:scale(1);opacity:1}}' +
      '@keyframes tdBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}' +
      '@keyframes tdJump{0%,100%{transform:translateY(0)}45%,60%{transform:translateY(-24px)}}' +
      '@keyframes tdDraw{0%,15%{stroke-dashoffset:30}35%,100%{stroke-dashoffset:0}}' +
      '@keyframes tdFly{0%{transform:translate(0,0);opacity:0}15%{opacity:1}80%{transform:translate(150px,0);opacity:1}100%{transform:translate(165px,15px);opacity:0}}' +
      '@keyframes tdScan{0%,100%{transform:translate(0,0)}25%{transform:translate(70px,0)}50%{transform:translate(70px,35px)}75%{transform:translate(0,35px)}}' +
      '@keyframes tdFlip{0%,35%{opacity:1;transform:translateY(0)}55%,100%{opacity:0;transform:translateY(-40px)}}' +
      '@keyframes tdShow{0%,45%{opacity:0}65%,100%{opacity:1}}' +
      '@keyframes tdDrop{0%{transform:translateY(-60px);opacity:0}20%{opacity:1}60%,100%{transform:translateY(0);opacity:1}}' +
      '@keyframes tdFill{0%,55%{fill:#fff}65%,100%{fill:#f8a5c2}}' +
      '@keyframes tdSpin{to{transform:rotate(360deg)}}' +
      '@keyframes tdBlink{0%,100%{fill:#fff}50%{fill:#fde6ef}}' +
      '@keyframes tdConf{0%{transform:translateY(-20px) rotate(0)}100%{transform:translateY(190px) rotate(540deg)}}' +
      '@media(prefers-reduced-motion:reduce){.td-stage *{animation:none!important}}</style>';
  }
  function todoView() {
    const T = todoState(), P = T.P, can = canPrep();
    const tk = T.ph === 'A' ? P.month : T.ph === 'none' ? nextMk() : monthKey();
    const tgt = mkLabel(tk), tm = Number(tk.slice(5)), pm = tm === 1 ? 12 : tm - 1;
    const names = ['[' + tgt + ']<br>명단', '원티드<br>종합', pm + '월<br>근무표 확인', '시작', '원티드<br>결정', 'RN<br>편성', 'AN<br>편성', '마무리'];
    S.todoType = T.i === 5 ? 'RN' : T.i === 6 ? 'AN' : '';
    // 한 단계 끝나면 잠깐 축하 문구
    const L = S.todoLast;
    if (L && T.i < L.i) S.todoCel = null;   // 되돌리면 축하 문구 내림
    if (L && L.tk === tk && L.i >= 0 && T.i > L.i) S.todoCel = { at: Date.now(), text: T.ph === 'fin' ? '🎉 ' + tgt + ' 근무표 완성! 수고하셨어요' : '⭐ ' + names[T.i - 1].replace('<br>', ' ') + ' 완료!' };
    S.todoLast = { tk, i: T.i };
    const cel = S.todoCel && Date.now() - S.todoCel.at < 8000 ? '<div class="td-cel">' + esc(S.todoCel.text) + '</div>' : '';
    const big = (act, label, attrs) => can ? '<button class="td-big" data-act="' + act + '"' + (attrs || '') + '>' + label + ' →</button>' : '';
    const undo = (act, label, attrs) => can ? '<button class="td-un" data-act="' + act + '"' + (attrs || '') + '>↩ ' + label + '</button>' : '';
    const C = T.ph === 'A' ? prepCards(P, can, can ? '' : ' disabled', nextMonthLabel()) : null;
    // 끝난 단계(⭐↩)를 눌러 보는 중이면 V = 그 단계. 아래 [이 단계에서 할 수 있는 것]도 그 단계 것을 보여 줌
    let V = S.todoView;
    if (!(V >= 0 && V < T.i && T.ph !== 'none')) V = S.todoView = -1;
    const I = V >= 0 ? V : T.i;
    if (V >= 0) S.todoType = V === 5 ? 'RN' : V === 6 ? 'AN' : '';
    let say = '', btn = '', un = '', tools = '';
    if (T.ph !== 'A' && T.ph !== 'none' && I >= 0 && I <= 3) {
      tools = '<p class="note">' + esc(tgt) + ' 근무표를 이미 시작해서 이 단계의 화면은 닫혀 있습니다. 명단·원티드는 [RN 근무표]·[AN 근무표]·[원티드] 탭에서 볼 수 있습니다.</p>';
    } else if (T.ph === 'none') {
      say = tgt + ' 근무표 준비를 시작할 때 누르세요. 시작하면 이 화면이 한 단계씩 안내해요.';
      btn = big('prepStart', tgt + ' 근무표 준비 시작');
      tools = '<p class="note">준비를 시작하면 여기에 그 단계에서 쓰는 기능이 나옵니다. 지금까지처럼 위쪽 탭을 써도 됩니다.</p>';
    } else if (I === 0) {
      say = tgt + ' 명단부터 볼게요. ' + pm + '월에 전출·전역한 사람은 빼 두었어요. 바뀐 사람만 옆에서 고치거나, [명단 사진 올리기]를 누르면 Friday가 읽어 드려요.';
      btn = big('prepStep', '명단 맞아요', ' data-k="staff" data-v="1"');
      tools = C.staff;
    } else if (I === 1) {
      if (!P.published) {
        say = '원티드를 모을 차례예요. 버튼을 누르면 신청 페이지에 명단이 올라가고 단톡방 문구가 복사돼요. 단톡방에 붙여 넣으세요.';
        btn = big('prepPublish', '원티드 링크 만들기');
      } else {
        say = '원티드가 모이는 중이에요. 낸 사람 수는 옆에서 볼 수 있어요. 다 모이면 마감하세요. (마감 시각을 정해 두면 그때 저절로 닫혀요)';
        btn = big('todoWishClose', '원티드 마감하기');
      }
      un = undo('prepStep', '명단 완료 취소', ' data-k="staff" data-v="0"');
      tools = C.wish; setTimeout(loadPrepCount, 0);
    } else if (I === 2) {
      say = pm + '월 근무표 최종본을 확인할게요. 마지막 5일이 ' + tm + '월 편성에 쓰여요. RN·AN 탭을 이미 최신으로 고쳐 두셨으면 버튼만 누르세요. 바뀐 게 있으면 옆에서 RN·AN 사진을 올려 주세요.';
      btn = big('prepCurrent', pm + '월 근무표 맞아요');
      un = undo('todoWishOpen', '원티드 신청 다시 열기');
      tools = C.prev;
    } else if (I === 3) {
      say = '준비 끝! 누르면 ' + pm + '월 표는 보관하고 ' + tgt + ' 빈 근무표를 만들어요. 위쪽 달도 ' + tm + '월로 바뀌어요.';
      btn = big('todoStart', tgt + ' 근무표 시작');
      un = undo('prepStep', pm + '월 확인 취소', ' data-k="prev" data-v="0"');
      tools = C.start;
    } else if (I === 4) {
      const nHot = S.dec && S.dec.mk === monthKey() ? TYPES.reduce((a, t) => a + wishCheck(t).hot.length, 0) : 0;
      say = tgt + ' 근무표가 생겼어요. 받은 원티드는 옆에 정리해 뒀어요. ' + (nHot ? '빨간 날 ' + nHot + '일만 누가 쉴지 정하고 ' : '') +
        '버튼을 누르면 휴가·교육과 1·2순위가 RN·AN 근무표 칸에 들어가요(색 글씨).';
      btn = big('todoWishIn', '원티드를 RN·AN 근무표에 넣기');
      const U = undoInfo(); if (U && U.from) un = undo('prepUndoMonth', mkLabel(U.from) + ' 근무표로 되돌리기');
      tools = wishView();
    } else if (I === 5) {
      say = 'RN 근무를 자동으로 짤게요. 1분쯤 걸려요. 직접 넣은 칸(검정)과 원티드(색 글씨)는 그대로 둬요.';
      btn = big('generate', 'RN 자동 편성', ' data-type="RN"');
      if (P.after && P.after.wish && P.after.wish.at) un = undo('todoWishUndo', '근무표에 넣은 원티드 빼기');
      tools = rosterView('RN');
    } else if (I === 6) {
      say = 'RN 끝! 이번엔 AN이에요. 마음에 안 드는 RN 칸은 [RN 근무표] 탭에서 고치면 돼요.';
      btn = big('generate', 'AN 자동 편성', ' data-type="AN"');
      un = undo('clearAuto', 'RN 자동 편성 지우기', ' data-type="RN"');
      tools = rosterView('AN');
    } else {
      TYPES.forEach(t => { if (!S.check[t]) runCheck(t); });
      const hard = t => (S.check[t] || []).filter(f => f.level === '위반').length;
      const fin = T.ph === 'fin', adm = isAdmin();
      ntcLoad();
      say = fin ? tgt + ' 근무표 완성! 수고하셨어요. 근무가 바뀌면 [RN 근무표]·[AN 근무표] 탭에서 그 칸만 고치고, 여기서 [다시 공지]만 누르면 돼요.'
        : '거의 다 왔어요. 남은 위반은 RN ' + hard('RN') + '개, AN ' + hard('AN') + '개예요. 옆 검사결과 줄을 누르면 그 근무표로 가요. 괜찮으면 마무리를 누르세요.' + (adm ? ' RN·AN 공지까지 해 드려요.' : '');
      const nb = adm ? ntcBoxes() : '';
      btn = fin ? ntcWarn(TYPES) + nb + big('prepStart', mkLabel(nextMk()) + ' 근무표 준비 시작')
        : nb + big('todoFin', adm ? '마무리 · RN·AN 공지까지' : '마무리');
      un = fin ? undo('todoUnfin', '마무리 취소') : undo('clearAuto', 'AN 자동 편성 지우기', ' data-type="AN"');
      tools = '<div class="bar" style="margin-bottom:8px"><button data-act="xlsx">xlsx 내려받기</button>' +
        (isAdmin() ? TYPES.map(t => '<button data-act="notice" data-type="' + t + '">📢 ' + t + ' 공지하기</button>').join('') : '') +
        TYPES.map(t => '<button data-act="todoGo" data-to="' + t + '">' + t + ' 근무표 보기</button>').join('') + '</div>' + checkView();
    }
    const shown = Math.max(0, Math.min(T.i, 8));
    let path = '';
    names.forEach((n, k) => {
      if (k) path += '<div class="td-ln' + (k <= shown && T.i >= 0 ? ' d' : '') + '"></div>';
      const cls = T.i < 0 || T.ph === 'none' ? '' : k < T.i ? ' d' : k === T.i ? ' n' : '';
      path += '<div class="td-st' + cls + (V === k ? ' v' : '') + '"' + (cls === ' d' ? ' data-act="todoView" data-k="' + k + '" title="눌러서 이 단계에서 한 일 보기·되돌리기"' : '') + '><div class="td-dot">' + (cls === ' d' ? '⭐' : k + 1) + '</div><small>' + n + '</small></div>';
    });
    // 지금 할 일: 큰 버튼 하나 (↩는 끝난 단계 ⭐↩를 눌러서). 끝난 단계를 보는 중: 그 단계에서 한 일 + [↩ 그 일 되돌리기]
    let main;
    if (V >= 0) {
      const X = todoPast(V), later = [];
      for (let k = V + 1; k < T.i && k < 8; k++) later.push(names[k].replace('<br>', ' '));
      const nowName = T.i >= 8 ? '완성' : (T.i + 1) + '. ' + names[T.i].replace('<br>', ' ');
      main = '<div class="td-stage">' + todoScene(V, pm, tm) + '</div><div class="td-past"><h3>↩ ' + (V + 1) + '. ' + names[V].replace('<br>', ' ') + ' · 끝난 단계</h3>' +
        '<div class="td-did">이 단계에서 한 일: <b>' + esc(X.did) + '</b></div>' +
        (X.un && can ? '<button class="td-undo" data-act="todoUndo" data-k="' + V + '">↩ ' + esc(X.un.label) + '</button><div class="note" style="margin-top:6px">' + esc(X.effect) + '</div>' +
          (later.length ? '<div class="td-warn">⚠ 뒤 단계(' + esc(later.join(', ')) + ')에서 한 일은 그대로 남아요. 지우면 이 단계부터 다시 하게 돼요.</div>' : '')
          : '<div class="note">' + esc(X.none || '이 단계는 여기서 되돌릴 수 없어요.') + '</div>') +
        '<button class="td-home" data-act="todoView" data-k="-1">지금 할 일(' + esc(nowName) + ')로 돌아가기 →</button></div>';
    } else {
      main = cel + '<div class="td-stage">' + todoScene(T.ph === 'none' ? 0 : T.i, pm, tm) + '</div>' +
        '<div class="td-say">' + esc(say) + '</div><div class="td-btns">' + btn + '</div>' +
        (T.i > 0 && T.ph !== 'none' ? '<p class="note" style="margin-top:8px">끝난 단계를 되돌리려면 위쪽 ⭐↩를 누르세요.</p>' : '');
    }
    const testBtn = !store.local && !TEST && can ? '<button class="td-test" data-act="testOpen" title="실제 데이터를 복사한 새 창에서 마음껏 눌러 봅니다. 실제 근무표에는 저장되지 않습니다.">🧪 테스트 모드</button>' : '';
    return prepCss() + todoCss() +
      '<div class="td-card"><div class="td-top"><span>⭐ 할 일 · ' + esc(tgt) + ' 근무표 만들기</span><span style="display:flex;gap:8px;align-items:center">' + testBtn + '<span>⭐ ' + Math.max(0, Math.min(T.i, 8)) + ' / 8</span></span></div>' +
      '<div class="td-path">' + path + '</div>' +
      (T.i > 0 && T.ph !== 'none' ? '<div class="td-hint">⭐↩ = 끝난 단계 · 누르면 그 단계에서 한 일을 보고 되돌릴 수 있어요</div>' : '') +
      '<div class="td-two"><div class="td-main">' + main +
      (can ? '' : '<p class="note">관리자가 지정한 준비 담당자만 단계를 넘길 수 있습니다.</p>') +
      '</div><div class="td-tools"><h3>이 단계에서 할 수 있는 것</h3><p class="note">지금까지 쓰던 기능 그대로입니다. 여기서 고쳐도, 원래 탭에서 고쳐도 같은 곳에 저장됩니다.</p>' + tools + '</div></div></div>';
  }
  // 끝난 단계에서 한 일과, 그 일만 되돌리는 버튼 (un.act는 원래 쓰던 기능을 그대로 부름)
  function todoPast(k) {
    const T = todoState(), P = T.P, A = T.ph === 'A', st = (P && P.steps) || {}, af = (P && P.after) || {};
    const tk = A ? P.month : monthKey(), tm = Number(tk.slice(5)), pm = tm === 1 ? 12 : tm - 1;
    const when = x => x && x.at ? ' · ' + askWhen(x.at) + (x.by ? ' · ' + String(x.by).split('@')[0] : '') : '';
    const started = '이미 ' + mkLabel(tk) + ' 근무표를 시작해서 여기서는 되돌릴 수 없어요. 고치려면 ④ 시작부터 되돌리세요.';
    const autoN = t => S.rosters[t] ? S.rosters[t].staff.reduce((a, p) => a + (p.meta || []).filter(m => m === 'a').length, 0) : 0;
    const hard = t => { if (!S.check[t]) runCheck(t); return (S.check[t] || []).filter(f => f.level === '위반').length; };
    if (k === 0) return { did: '명단 확인 완료' + when(st.staff), un: A ? { act: 'prepStep', data: { k: 'staff', v: '0' }, label: '명단 완료 취소', ask: 1 } : null, effect: '명단을 다시 고칠 수 있게 돼요. 고친 명단은 그대로예요.', none: started };
    if (k === 1) return { did: '원티드 신청 마감' + when(st.wish), un: A ? { act: 'todoWishOpen', label: '원티드 신청 다시 열기' } : null, effect: '신청 페이지가 다시 열려 더 받을 수 있어요. 받은 원티드는 그대로예요.', none: started };
    if (k === 2) return { did: pm + '월 근무표 확인' + when(st.prev), un: A ? { act: 'prepStep', data: { k: 'prev', v: '0' }, label: pm + '월 확인 취소', ask: 1 } : null, effect: pm + '월 근무표를 다시 고칠 수 있게 돼요.', none: started };
    if (k === 3) {
      const U = undoInfo();
      return { did: mkLabel(tk) + ' 근무표 시작 (' + pm + '월 보관)' + (U && U.at ? ' · ' + askWhen(U.at) : ''),
        un: U && U.from ? { act: 'prepUndoMonth', label: mkLabel(U.from) + ' 근무표로 되돌리기' } : null,
        effect: mkLabel(tk) + ' 근무표를 지우고 ' + pm + '월로 돌아가요. (시작한 뒤 14일 안에만 돼요)', none: '시작한 지 14일이 지나 여기서는 되돌릴 수 없어요. [버전 기록]에서 예전 버전을 볼 수 있어요.' };
    }
    if (k === 4) {
      const W = af.wish || {};
      return { did: '원티드 ' + (W.cells || []).length + '칸을 RN·AN 근무표에 넣음 · 미반영 ' + S.wishes.filter(w => w.miss).length + '건' + when(W),
        un: { act: 'todoWishUndo', label: '근무표에 넣은 원티드 빼기' }, effect: '근무표의 원티드 칸(색 글씨)만 빠져요. 반영/미반영 결정은 그대로예요.' };
    }
    if (k === 5 || k === 6) {
      const t = k === 5 ? 'RN' : 'AN';
      return { did: t + ' 자동 편성 (파란 글씨 ' + autoN(t) + '칸) · 위반 ' + hard(t) + '개', un: { act: 'clearAuto', data: { type: t }, label: t + ' 자동 편성 지우기' },
        effect: t + '의 파란 글씨만 지워요. 직접 넣은 칸과 원티드는 그대로예요. 지우기 직전 상태는 버전으로도 저장돼요.' };
    }
    return { did: '마무리' + when(af.fin), un: { act: 'todoUnfin', label: '마무리 취소', ask: 1 }, effect: '마무리 전으로 돌아가요. 공지한 근무표는 그대로예요. (근무만 바꿨다면 되돌리지 말고 [다시 공지]만 누르세요)' };
  }
  async function todoAction(act, el) {
    const P = S.prep, now = new Date().toISOString();
    if (act === 'todoGo') { S.tab = el.dataset.to; closePicker(); render(); window.scrollTo(0, 0); return; }
    if (act === 'todoView') { const k = Number(el.dataset.k); S.todoView = S.todoView === k ? -1 : k; S.todoCel = null; render(); window.scrollTo(0, 0); return; }
    if (!canPrep()) { toast('관리자가 지정한 준비 담당자만 할 수 있습니다.'); return; }
    if (!P) return;
    // 같은 단계 버튼이 두 번 돌지 않게 (빠르게 두 번 누름, 앞에서 기다리던 누름 등)
    if (S.todoBusy) return;
    S.todoBusy = true;
    try { await todoRun(act, el, P, now); } finally { S.todoBusy = false; }
  }
  async function todoRun(act, el, P, now) {
    if (act === 'todoWishIn' && todoState().i !== 4) return;
    if (act === 'todoWishClose') {
      if (!confirm(mkLabel(P.month) + ' 원티드 신청을 지금 닫을까요?\n닫으면 신청 페이지에서 새로 낼 수 없고 [모두의 원티드]만 보입니다.\n잘못 닫았으면 [↩ 원티드 신청 다시 열기]로 다시 열 수 있습니다.')) return;
      try { await store.setDeadline(P.month, now); } catch (e) { toast('닫지 못했습니다: ' + e.message); return; }
      (S.wishDl = S.wishDl || {})[P.month] = now;
      P.steps = Object.assign({}, P.steps, { wish: { by: S.user, at: now } });
      log('prep', mkLabel(P.month) + ' 원티드 신청 닫음 (할 일)'); markDirty('prep'); render();
    } else if (act === 'todoWishOpen') {
      if (!confirm(mkLabel(P.month) + ' 원티드 신청을 다시 열까요? (마감 시각 없이 열립니다. ② 원티드 종합으로 돌아갑니다)')) return;
      try { await store.setDeadline(P.month, null); } catch (e) { toast('열지 못했습니다: ' + e.message); return; }
      if (S.wishDl) S.wishDl[P.month] = null;
      P.steps = Object.assign({}, P.steps, { wish: null });
      log('prep', mkLabel(P.month) + ' 원티드 신청 다시 엶 (할 일)'); markDirty('prep'); render();
    } else if (act === 'todoStart') {
      let st = null; try { st = await store.getDeadline(P.month); } catch (e) { /* 마감 정보를 못 읽으면 그냥 진행 */ }
      if (st && st.published && (!st.deadline || Date.now() < new Date(st.deadline).getTime())) {
        if (!confirm('원티드 신청이 아직 열려 있습니다. 닫고 ' + mkLabel(P.month) + ' 근무표를 시작할까요?')) return;
        try { await store.setDeadline(P.month, now); log('prep', mkLabel(P.month) + ' 원티드 신청 닫음 (할 일, 시작 전)'); } catch (e) { toast('신청을 닫지 못했습니다: ' + e.message); return; }
      }
      await prepAction('prepNewMonth', el);
    } else if (act === 'todoWishIn') await wishSend(false);
    else if (act === 'todoWishUndo') await wishUnsend();
    else if (act === 'todoUndo') {
      const k = Number(el.dataset.k), X = todoPast(k), u = X.un; if (!u) return;
      if (u.ask && !confirm('↩ ' + u.label + '\n\n' + X.effect)) return;
      const fake = { dataset: Object.assign({}, u.data || {}) };
      if (/^todo/.test(u.act)) await todoRun(u.act, fake, P, now);
      else await onAction(u.act, fake);
      if (todoState().i <= k) S.todoView = -1;
      render();
    }
    else if (act === 'todoFin' || act === 'todoUnfin') {
      const on = act === 'todoFin';
      if (on && isAdmin()) {   // 마무리 = 공지까지 (깜빡하지 않게)
        const ts = TYPES.filter(t => S.rosters[t] && S.rosters[t].staff.some(p => p.name));
        TYPES.forEach(t => { if (!S.check[t]) runCheck(t); });
        const hv = t => (S.check[t] || []).filter(f => f.level === '위반').length;
        const a = await ask('📢 ' + mkLabel(P.month) + ' 근무표 마무리',
          '지금 ' + ts.join('·') + ' 근무표를 <b>공지</b>하고 완성으로 표시할게요. 간호사들이 신청 화면 [📅 근무표]에서 바로 봐요.' +
          '<div class="note" style="margin-top:6px">' + ts.map(t => t + ' 위반 ' + hv(t) + '개').join(' · ') + '</div>' +
          '<div class="note" style="margin-top:6px">나중에 근무를 바꾸면 할 일에서 [다시 공지]만 누르면 돼요. 단계로 돌아갈 필요 없어요.</div>',
          ['공지하고 마무리', '공지 없이 마무리', '아직']);
        if (a === 2) return;
        if (a === 0 && !(await ntcPub(ts, '마무리'))) return;
      }
      P.after = Object.assign({}, P.after, { fin: on ? { by: S.user, at: now } : null });
      log('prep', mkLabel(P.month) + ' 근무표 ' + (on ? '마무리' : '마무리 취소') + ' (할 일)'); markDirty('prep'); render();
    }
  }
  const cellKey = c => c.t + '|' + c.name + '|' + c.d;

  // 끝난 단계는 흐리게 (마우스를 올리거나 누르면 또렷하게) — 완료 취소하면 원래 색
  function prepCss() {
    return '<style>.card.stepdone{opacity:.5;background:#f3f4f6;transition:opacity .15s}.card.stepdone:hover,.card.stepdone:focus-within{opacity:1}' +
      '.card.stepdone h2::after{content:"  · 끝난 단계";font-size:12px;font-weight:400;color:#6b7280}' +
      // 다음 단계로 넘기는 버튼 = 파랑, 신청 닫기 = 짙은 회색, 다시 열기 = 초록 (보통 버튼은 분홍 그대로)
      'button.step{background:#2563eb;border-color:#2563eb;color:#fff}button.step:disabled{background:#93a9d8;border-color:#93a9d8}' +
      'button.wclose{background:#475569;border-color:#475569;color:#fff}button.wopen{background:#16a34a;border-color:#16a34a;color:#fff}</style>';
  }
  function prepView() {
    const nm = nextMonthLabel(), mk = nextMk(), P = S.prep && S.prep.month === mk ? S.prep : null;
    const can = canPrep(), dis = can ? '' : ' disabled';
    let h = prepCss();
    if (!S.roles && !store.local) h += '<div class="card"><p class="err">관리자·준비 담당자 명단이 아직 없습니다. Supabase SQL Editor에서 <b>prep.sql</b>을 (관리자 이메일을 넣어) 한 번 돌려 주세요.</p></div>';
    if (!store.local) h += '<div class="card" style="border:2px dashed #f59e0b;background:#fffbeb"><h2>🧪 테스트 모드</h2>' +
      '<p class="note" style="margin:0 0 8px">지금 근무표·원티드·받은 원티드를 복사해 <b>새 창</b>에서 엽니다. 거기서 ④ 시작 → 원티드 넣기 → 3순위 글 읽기 → 자동 편성까지 마음껏 눌러 보세요. ' +
      '<b>실제 근무표와 원티드에는 아무것도 저장되지 않습니다.</b> 원티드가 더 들어오면 테스트 창 위쪽 [최신 데이터로 다시 시작]을 누르면 됩니다. (Friday 글·사진 읽기는 실제로 돌아가 비용이 조금 듭니다)</p>' +
      '<button data-act="testOpen" style="background:#f59e0b;border-color:#f59e0b;color:#fff">🧪 테스트 모드로 해보기</button></div>';
    // ④를 누른 직후: 달이 넘어가 [다음 달]이 바뀌어도 되돌리기는 계속 보여 줌
    const J = undoInfo();
    if (J && can) {
      h += '<div class="card" style="border-color:#f5b6cd"><h2>④ ' + esc(mkLabel(J.to)) + ' 근무표 시작함 <span style="color:#2e7d32;font-weight:700">완료 ✓</span> <span class="note">' + esc(askWhen(J.at)) + (J.by ? ' · ' + esc(J.by) : '') + '</span></h2>' +
        '<div class="bar"><button data-act="prepUndoMonth">↩ ' + esc(mkLabel(J.from)) + ' 근무표로 되돌리기</button>' +
        '<span class="note">잘못 눌렀으면 보관해 둔 ' + esc(mkLabel(J.from)) + ' 표·원티드로 돌아갑니다. 지금 ' + esc(mkLabel(J.to)) + ' 표는 [버전 기록]에 남겨 둡니다.</span></div></div>';
    }
    if (!P) {
      h += '<div class="card"><h2>' + nm + ' 근무표 준비</h2>' +
        '<p class="note">시작하면 아래 순서로 안내합니다. ①~③은 순서 없이 해도 되고, ④는 ①·③이 끝나야 누를 수 있습니다.<br>' +
        '① ' + nm.replace(/^\d+년 /, '') + ' 명단·grade 최신화 (사진 가능) · ② 원티드 받기 (이름 고르기 링크) · ③ ' + S.config.month + '월 근무표 최종본 (사진 가능) · ④ ' + nm.replace(/^\d+년 /, '') + ' 근무표 시작</p>' +
        (can ? '<button class="primary step" data-act="prepStart">' + nm + ' 근무표 준비 시작</button>' : '<p class="note">관리자가 지정한 준비 담당자만 시작할 수 있습니다.</p>') + '</div>';
      return h + (isAdmin() ? rolesCard() : '');
    }
    const C = prepCards(P, can, dis, nm);
    h += C.head + C.staff + C.wish + C.prev + C.start;
    return h + (isAdmin() ? rolesCard() : '');
  }
  // [다음 달 준비]의 카드들 — [⭐ 할 일]에서도 같은 카드를 그대로 씀 (기능은 한 곳에만)
  function prepCards(P, can, dis, nm) {
    const st = P.steps || {}, mk = P.month, o = {};
    const done = x => x ? '<span style="color:#2e7d32;font-weight:700">완료 ✓</span> <span class="note">' + esc(askWhen(x.at)) + ' · ' + esc(x.by) + '</span>' : '<span class="lv-주의">진행 중</span>';
    const stepBtn = (k, on, off) => can ? (st[k] ? '<button data-act="prepStep" data-k="' + k + '" data-v="0">' + (off || '완료 취소') + '</button>' : '<button class="primary step" data-act="prepStep" data-k="' + k + '" data-v="1">' + (on || '완료 표시') + '</button>') : '';
    const ph = P.photos || {};
    const phLine = (k, label) => '<div>' + label + ': ' + (ph[k] ? '<span style="color:#2e7d32;font-weight:700">' + (ph[k].read ? '자동으로 읽음 ✓' : '메일로 보냄 ✓') + '</span> <span class="note">' + ph[k].n + '장 · ' + esc(askWhen(ph[k].at)) + ' · ' + esc(ph[k].by) + '</span>' : '<span class="lv-주의">아직 안 올림</span>') + '</div>';
    // 맨 위 사진 카드: ①명단·③최종본이 다 끝나면 더 할 일이 없으므로 흐리게
    o.head = '<div class="card' + (st.staff && st.prev ? ' stepdone' : '') + '"><h2>' + nm + ' 근무표 준비 중</h2><p class="note">시작: ' + esc(askWhen(P.startedAt)) + ' · ' + esc(P.startedBy) + (P.done ? ' · <b>' + nm + ' 근무표 시작함</b>' : '') + '</p>' +
      (st.prev ? '<div>③ ' + S.config.month + '월 근무표 최종본: <span style="color:#2e7d32;font-weight:700">완료 ✓</span> <span class="note">(다시 할 필요 없음)</span></div>' : phLine('prev', S.config.month + '월 근무표 최종본 사진')) +
      (st.staff ? '<div>① ' + nm.replace(/^\d+년 /, '') + ' 명단: <span style="color:#2e7d32;font-weight:700">완료 ✓</span></div>' : phLine('staff', nm.replace(/^\d+년 /, '') + ' 명단(grade) 사진')) +
      '</div>';

    // ① 명단
    const cnt = t => P.staff.filter(p => p.type === t).length;
    const card = x => '<div class="card' + (x ? ' stepdone' : '') + '">';
    o.staff = card(st.staff) + '<h2>① ' + nm.replace(/^\d+년 /, '') + ' 명단·grade ' + done(st.staff) + '</h2>' +
      '<p class="note">' + S.config.month + '월 명단에서 전출·전역(출·역)한 사람을 빼고 가져왔습니다. 전입자 추가, grade(막내 등) 변경, 전출자 삭제를 하세요. 명단 사진을 올리면 관리자 메일로 갑니다.</p>' +
      '<table class="list"><thead><tr><th>#</th><th>RN/AN</th><th>grade</th><th>직책</th><th>이름</th><th>기간·빠지는 날</th><th></th></tr></thead><tbody>' +
      P.staff.map((p, i) => '<tr data-pi="' + i + '"><td>' + (i + 1) + '</td>' +
        '<td><select data-f="type"' + dis + '>' + TYPES.map(t => '<option' + (t === p.type ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></td>' +
        '<td><select data-f="group"' + dis + '>' + groupsOf(p.type).concat(groupsOf(p.type).indexOf(p.group) < 0 && p.group ? [p.group] : []).map(g => '<option' + (g === p.group ? ' selected' : '') + '>' + esc(g) + '</option>').join('') + '</select></td>' +
        '<td><select data-f="role"' + dis + '>' + ['', '선임', '차선임'].map(g => '<option value="' + g + '"' + (g === (p.role || '') ? ' selected' : '') + '>' + (g || '-') + '</option>').join('') + '</select></td>' +
        '<td><input data-f="name" value="' + esc(p.name) + '" placeholder="계급 이름"' + dis + '></td>' +
        '<td>' + periodChips(p, i, can) + '</td>' +
        '<td>' + (can ? '<button class="danger" data-act="prepDel" data-i="' + i + '">삭제</button>' : '') + '</td></tr>').join('') +
      '</tbody></table>' +
      (can ? '<div style="margin-top:10px"><b>말로 입력</b> <span class="note">한 줄에 하나씩. 예: 김지현 5일부터 / 이민수 20일까지 / 박서준 10~14일 교육 / 최유리 3일 빠짐 (휴가·교육·훈련·파견·공가·포상·청원 등)</span>' +
        '<div class="bar" style="margin-top:4px"><textarea id="prepSay" rows="3" style="flex:1;min-width:240px" placeholder="김지현 5일부터&#10;박서준 10~14일 교육"></textarea><button data-act="prepSay">미리 보기</button></div>' +
        '<div id="prepSayOut"></div></div>' : '') +
      '<div class="bar" style="margin-top:8px"><span class="note">RN ' + cnt('RN') + '명 · AN ' + cnt('AN') + '명</span><span class="sp"></span>' +
      (can ? '<button data-act="prepAdd" data-type="RN">RN 사람 추가</button><button data-act="prepAdd" data-type="AN">AN 사람 추가</button>' +
        '<button data-act="photo" data-what="staff" data-type="RN">명단 사진 올리기</button>' : '') + stepBtn('staff') + '</div></div>';

    // ② 원티드
    o.wish = card(st.wish) + '<h2>② 원티드 받기 ' +(st.wish ? '<span style="color:#2e7d32;font-weight:700">마감 ✓</span> <span class="note">' + esc(askWhen(st.wish.at)) + ' · ' + esc(st.wish.by) + '</span>' : '<span class="lv-주의">받는 중</span>') + '</h2>' +
      '<p class="note">[링크 만들기]를 누르면 위 명단(이름만)이 신청 페이지의 이름 고르기 목록에 올라가고, 단톡방 문구가 복사됩니다. 명단을 고친 뒤에는 다시 눌러 주세요.</p>' +
      '<div class="bar">' + (can ? '<button class="primary step" data-act="prepPublish">원티드 링크 만들기 · 명단 공개</button>' : '') +
      '<button data-act="prepGoWish">받은 원티드 보기</button></div>' +
      (P.published ? '<p class="note">명단 공개: ' + esc(askWhen(P.published.at)) + ' · ' + esc(P.published.by) + ' (' + P.published.n + '명) · <a href="' + esc(wishLink(mk)) + '" target="_blank" rel="noopener">신청 페이지 열기</a></p>' : '<p class="note">아직 링크를 만들지 않았습니다.</p>') +
      '<div id="prepDl" style="margin-top:8px;padding:8px 10px;border:1px dashed var(--line);border-radius:8px"><span class="note">마감 불러오는 중…</span></div>' +
      '<div id="prepWishCount" class="note"></div></div>';

    // ③ 이번 달 최종본
    o.prev = card(st.prev) + '<h2>③ ' + S.config.month + '월 근무표 최종본 ' + done(st.prev) + '</h2>' +
      '<p class="note">아래 [RN 사진 올리기]·[AN 사진 올리기]로 최종본 사진을 올리면 Friday가 읽어 바뀌는 칸을 미리 보여 줍니다. 확인 후 넣으세요.' + (PREP_PASTE ? ' 엑셀에서 복사해 붙여 넣어도 됩니다.' : '') + ' 마지막 5일은 ' + nm.replace(/^\d+년 /, '') + ' 편성의 "전월 말"이 됩니다. RN·AN 둘 다 넣으면 자동으로 완료됩니다.</p>' +
      (can && !st.prev ? '<div class="bar"><button class="primary step" data-act="prepCurrent">✓ 지금 RN·AN 표가 최종본 (사진 없이)</button><span class="note">RN·AN 근무표 탭을 이미 최신으로 고쳐 두었으면 이것만 누르면 됩니다 (크레딧 안 씀).</span></div>' : '') +
      TYPES.map(t => { const x = (P.pasted || {})[t]; return '<div>' + t + ': ' + (x ? '<span style="color:#2e7d32;font-weight:700">' + (x.current ? '지금 표 사용 ✓' : '넣음 ✓') + '</span> <span class="note">' + x.n + '칸 · ' + esc(askWhen(x.at)) + ' · ' + esc(x.by) + '</span> <button data-act="prepSee" data-type="' + t + '">' + t + ' 근무표 보기</button>' : '<span class="lv-주의">아직 안 넣음</span>') + '</div>'; }).join('') +
      (st.prev ? '<details style="margin-top:6px"><summary class="note" style="cursor:pointer">다시 넣기 (사진' + (PREP_PASTE ? '·붙여넣기' : '') + ')</summary>' : '') +
      '<div class="bar">' + (can ? TYPES.map(t => '<button data-act="photo" data-type="' + t + '">' + t + ' 사진 올리기</button>' + (PREP_PASTE ? '<button data-act="prepPaste" data-type="' + t + '">' + t + ' 붙여넣기</button>' : '')).join('') : '') +
      '<span class="sp"></span>' + stepBtn('prev') + '</div>' + (st.prev ? '</details>' : '') + '</div>';

    // ④ 시작
    const ready = st.staff && st.prev;
    o.start = card(P.done) + '<h2>④ ' + nm.replace(/^\d+년 /, '') + ' 근무표 시작 ' + (P.done ? done(P.done) : '') + '</h2>' +
      '<p class="note">' + S.config.month + '월 근무표를 보관하고, ① 명단으로 ' + nm.replace(/^\d+년 /, '') + ' 빈 근무표를 만듭니다. 그다음 원티드 탭에서 받은 원티드를 표에 넣고 자동 편성을 돌리세요.</p>' +
      (P.done ? (can && P.done.from ? '<div class="bar"><button data-act="prepUndoMonth">↩ ' + esc(mkLabel(P.done.from)) + ' 근무표로 되돌리기</button><span class="note">잘못 눌렀으면 보관해 둔 ' + esc(mkLabel(P.done.from)) + ' 표·원티드로 돌아갑니다. 지금 표는 [버전 기록]에 남겨 둡니다.</span></div>' : '') : '<button class="primary step" data-act="prepNewMonth"' + (ready && can ? '' : ' disabled') + '>' + nm + ' 근무표 시작</button>' +
        (!can ? ' <span class="err">지금 로그인한 아이디(' + esc(S.user) + ')는 준비 담당자가 아니라서 누를 수 없습니다. 관리자 아이디로 로그인해 이 탭 맨 아래 [준비 담당자 지정]에 이 아이디를 넣으면 바로 눌립니다.</span>'
          : ready ? '' : ' <span class="note">' + [!st.staff && '①', !st.prev && '③'].filter(Boolean).join('·') + ' 완료 표시가 있어야 누를 수 있습니다.</span>')) + '</div>';
    return o;
  }

  // 사람별 기간: from(이날 전입·시작), to(이날까지 근무), absent: [{a, b, code}] — 새 달 시작 때 근무표 칸에 고정으로 들어감
  const SAY_CODES = [['출장', '장'], ['정기휴가', '정'], ['연가', '정'], ['청원', '청'], ['공가', '공'], ['포상', '포'], ['교육', '교'], ['훈련', '훈'], ['파견', '파'], ['휴가', '정'], ['오프', '휴'], ['휴무', '휴']];
  const CODE_WORD = { '정': '휴가(정)', '청': '청원', '공': '공가', '포': '포상', '교': '교육', '훈': '훈련', '장': '출장', '파': '파견·빠짐', '휴': '휴무' };
  function periodChips(p, i, can) {
    const x = k => can ? ' <span data-act="prepPdel" data-i="' + i + '" data-x="' + k + '" title="지우기" style="cursor:pointer;color:var(--danger,#c62828)">✕</span>' : '';
    const chip = t => '<span style="display:inline-block;border:1px solid var(--line);border-radius:12px;padding:1px 8px;margin:1px;white-space:nowrap">' + t + '</span>';
    const out = [];
    if (p.from) out.push(chip(p.from + '일부터' + x('from')));
    if (p.to) out.push(chip(p.to + '일까지' + x('to')));
    (p.absent || []).forEach((r, j) => out.push(chip(r.a + (r.b > r.a ? '~' + r.b : '') + '일 ' + esc(CODE_WORD[r.code] || r.code) + x(j))));
    return out.join(' ') || '<span class="note">-</span>';
  }
  function parseSay(text, staff) {
    const nd = new Date(Number(S.prep.month.slice(0, 4)), Number(S.prep.month.slice(5)), 0).getDate();
    const ok = d => d >= 1 && d <= nd;
    return String(text || '').split(/\n|;|\//).map(s => s.trim()).filter(Boolean).map(line => {
      const hits = staff.map((p, i) => ({ p, i })).filter(o => o.p.name && (line.indexOf(o.p.name) >= 0 || line.indexOf(bareName(o.p.name)) >= 0));
      if (hits.length !== 1) return { line, err: hits.length ? '이름이 여러 명과 맞습니다' : '명단에서 이름을 못 찾았습니다' };
      const s = line.replace(/\d{1,2}\s*월(?!\s*요)/g, ' ');
      let m = s.match(/(\d{1,2})\s*일?\s*(?:부터|~|-|–|에서)\s*(\d{1,2})\s*일?/);
      const word = (SAY_CODES.find(([w]) => s.indexOf(w) >= 0) || [])[1];
      const away = word || /빠|없|제외|안\s*나|못\s*나/.test(s);
      if (m && !/전입/.test(s)) {
        const a = +m[1], b = +m[2];
        if (!ok(a) || !ok(b) || b < a) return { line, err: '날짜가 이상합니다' };
        return away ? { line, i: hits[0].i, kind: 'absent', a, b, code: word || '파' } : { line, i: hits[0].i, kind: 'period', a, b };
      }
      if ((m = s.match(/(\d{1,2})\s*일?\s*(?:부터|전입|에\s*전입|입)/))) return ok(+m[1]) ? { line, i: hits[0].i, kind: 'from', d: +m[1] } : { line, err: '날짜가 이상합니다' };
      if ((m = s.match(/(\d{1,2})\s*일?\s*(?:까지|전출|전역)/))) {
        const d = +m[1] - (/(전출|전역)/.test(s) && !/까지/.test(s) ? 1 : 0);
        return ok(d) ? { line, i: hits[0].i, kind: 'to', d } : { line, err: '날짜가 이상합니다' };
      }
      if ((m = s.match(/(\d{1,2})\s*일/)) && away) return ok(+m[1]) ? { line, i: hits[0].i, kind: 'absent', a: +m[1], b: +m[1], code: word || '파' } : { line, err: '날짜가 이상합니다' };
      return { line, err: '무슨 뜻인지 못 알아들었습니다 (예: 5일부터, 20일까지, 10~14일 교육)' };
    });
  }
  function sayText(r, staff) {
    const n = staff[r.i].name;
    if (r.kind === 'from') return n + ': ' + r.d + '일부터 근무 (전입)';
    if (r.kind === 'to') return n + ': ' + r.d + '일까지 근무 (다음 날 전출)';
    if (r.kind === 'period') return n + ': ' + r.a + '일부터 ' + r.b + '일까지만 근무';
    return n + ': ' + r.a + (r.b > r.a ? '~' + r.b : '') + '일 ' + (CODE_WORD[r.code] || r.code) + ' (근무 안 넣음)';
  }

  function rolesCard() {
    const m = (S.roles && S.roles.managers) || [];
    return '<div class="card"><h2>준비 담당자 지정 <span class="note">(관리자만)</span></h2>' +
      '<p class="note">여기 적은 아이디(이메일)로 로그인한 사람이 [준비 시작]·명단 고치기·완료 표시를 할 수 있습니다. 관리자는 항상 할 수 있습니다.</p>' +
      (m.length ? '<table class="list" style="max-width:520px"><tbody>' + m.map((x, i) => '<tr><td>' + esc(x) + '</td><td style="width:70px"><button class="danger" data-act="roleDel" data-i="' + i + '">빼기</button></td></tr>').join('') + '</tbody></table>' : '<p class="note">아직 지정한 담당자가 없습니다.</p>') +
      '<div class="bar" style="margin-top:8px"><input id="roleEmail" type="email" placeholder="간호 담당자 아이디(이메일)" style="flex:1;min-width:220px"><button data-act="roleAdd">담당자 추가</button></div>' +
      '<p class="note">관리자: ' + esc(((S.roles && S.roles.admins) || []).join(', ') || (store.local ? '시험 모드' : '-')) + '</p></div>';
  }

  async function rolesSave(fn, note) {
    const row = await store.load('roles').catch(() => null);
    const v = row ? row.value : { admins: [], managers: [] };
    v.managers = v.managers || [];
    fn(v);
    try { await store.save('roles', v, row ? row.at : null, S.user); S.roles = v; log('roles', note); render(); toast('저장했습니다.'); }
    catch (e) { toast('저장하지 못했습니다. 관리자만 바꿀 수 있습니다. (' + e.message + ')'); }
  }

  // ③ 최종본: RN·AN 탭을 이미 최신으로 고쳐 두었으면 사진 없이 지금 표를 최종본으로 씀
  function markCurrentFinal() {
    const P = S.prep; if (!P || P.done) return false;
    const cm = S.config.month + '월';
    const n = t => S.rosters[t].staff.reduce((a, p) => a + p.codes.filter(Boolean).length, 0);
    const empty = TYPES.filter(t => !S.rosters[t].staff.length);
    if (empty.length) { toast(empty.join('·') + ' 근무표가 비어 있습니다. 사진이나 붙여넣기로 넣어 주세요.'); return false; }
    if (!confirm('지금 RN·AN 근무표 탭의 ' + cm + ' 표가 간호에서 마지막으로 고친 최종본과 같나요?\n같으면 사진 없이 ③을 완료로 표시합니다.')) return false;
    const at = new Date().toISOString();
    P.pasted = P.pasted || {};
    TYPES.forEach(t => { P.pasted[t] = { by: S.user, at, n: n(t), current: true }; });
    P.steps.prev = { by: S.user, at };
    log('prep', '준비 단계 prev 완료: 지금 RN·AN 표를 ' + cm + ' 최종본으로 씀 (사진 없이)');
    markDirty('prep'); render();
    return true;
  }

  // [준비 시작] 직후 뜨는 사진 창: 이번 달 근무표 최종본 + 다음 달 명단(grade) — 관리자 메일로 보냄
  function prepPhotoDialog() {
    const P = S.prep; if (!P) return;
    closePicker();
    const nm = nextMonthLabel(), cm = S.config.month + '월';
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    const st0 = P.steps || {};
    const slot = (k, title, note) => (k === 'prev' && st0.prev) || (k === 'staff' && st0.staff)
      ? '<details style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px"><summary style="cursor:pointer"><b>' + title + '</b> <span style="color:#2e7d32;font-weight:700">이미 완료 ✓</span> <span class="note">(다시 올리려면 누르기)</span></summary>' +
        '<input data-slot="' + k + '" type="file" accept="image/*" multiple style="width:100%;margin-top:6px"><div data-thumbs="' + k + '" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"></div></details>'
      : '<div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px">' +
      '<b>' + title + '</b>' + ((P.photos || {})[k] ? ' <span class="note">(이미 올림 · 다시 올려도 됩니다)</span>' : '') +
      '<p class="note" style="margin:2px 0 6px">' + note + '</p>' +
      '<input data-slot="' + k + '" type="file" accept="image/*" multiple style="width:100%">' +
      '<div data-thumbs="' + k + '" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"></div></div>';
    el.innerHTML = '<div class="box" style="text-align:left;width:min(520px,94vw);max-height:92vh;overflow:auto">' +
      '<h2 style="margin:0 0 6px;font-size:16px">' + nm + ' 준비: 사진 올리기</h2>' +
      '<p class="note" style="margin:0 0 10px">두 가지를 찍어 올려 주세요. 표 전체가 반듯하게, 글자가 또렷하게 나오면 됩니다. (각 ' + PHOTO_MAX + '장까지)</p>' +
      slot('prev', '1. ' + cm + ' 근무표 최종본 (RN·AN)', '간호에서 마지막으로 고친 ' + cm + ' 근무표입니다. ' +
        '<b>RN·AN 근무표 탭이 이미 최종본과 같으면</b> 사진 없이 아래 단추를 누르세요 (크레딧 안 씀).<br><button type="button" data-b="current" style="margin-top:6px">✓ 지금 RN·AN 표가 최종본 (사진 안 올림)</button>') +
      slot('staff', '2. ' + nm.replace(/^\d+년 /, '') + ' 명단 (grade)', 'grade는 평소처럼 <b>굵은 실선으로 나눈 그대로</b> 찍으면 됩니다. 전입·전출·파견·휴가도 적혀 있으면 같이 읽습니다.') +
      '<label style="display:block;margin-bottom:4px"><b>하고 싶은 말</b> <span class="note">(선택)</span></label>' +
      '<input id="ppMemo" type="text" maxlength="300" placeholder="예: 김지현 1월 5일 전입, 15일 이후만 고쳤습니다" style="width:100%">' +
      '<div class="err" id="ppErr"></div>' +
      '<div class="bar" style="margin:14px 0 0;justify-content:flex-end"><button data-b="close">나중에</button><button class="primary" data-b="send" disabled>사진 읽기</button></div></div>';
    document.body.appendChild(el);
    const photos = { prev: [], staff: [] };
    const sendBtn = el.querySelector('[data-b=send]');
    el.addEventListener('change', async e => {
      const k = e.target.dataset.slot; if (!k) return;
      const files = Array.from(e.target.files || []).filter(f => /^image\//.test(f.type));
      $('#ppErr').textContent = ''; photos[k] = []; el.querySelector('[data-thumbs="' + k + '"]').innerHTML = '';
      if (files.length > PHOTO_MAX) { $('#ppErr').textContent = '사진은 한 칸에 ' + PHOTO_MAX + '장까지입니다.'; e.target.value = ''; }
      else if (files.length) {
        busy('사진 줄이는 중…');
        try { photos[k] = await Promise.all(files.map(shrinkPhoto)); } catch (err) { $('#ppErr').textContent = err.message; photos[k] = []; } finally { idle(); }
        if (photos[k].length) { try { await photoPreview(el.querySelector('[data-thumbs="' + k + '"]'), photos[k], k === 'prev'); } catch (err) { $('#ppErr').textContent = err.message; } }
      }
      sendBtn.disabled = !(photos.prev.length || photos.staff.length);
    });
    el.addEventListener('click', async e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      if (b.dataset.b === 'close') { el.remove(); return; }
      if (b.dataset.b === 'current') {
        if (!markCurrentFinal()) return;
        const box = b.closest('div[style]');
        box.innerHTML = '<b>1. ' + cm + ' 근무표 최종본</b> <span style="color:#2e7d32;font-weight:700">지금 RN·AN 표를 최종본으로 씀 ✓</span>';
        photos.prev = []; sendBtn.disabled = !photos.staff.length;
        toast('③ ' + cm + ' 최종본을 완료로 표시했습니다. 명단 사진만 올리거나 [나중에]를 누르세요.');
        return;
      }
      const memo = $('#ppMemo').value.trim(), stampName = stamp();
      const jobs = [['prev', '[근무표 사진] ' + cm + ' 최종본', cm + ' 근무표 최종본', '사진을 Claude에 올려 "붙여넣기용 글자"를 받은 뒤, [다음 달 준비] ③ 붙여넣기로 넣으세요.'],
        ['staff', '[명단 사진] ' + nm.replace(/^\d+년 /, '') + ' 명단', nm.replace(/^\d+년 /, '') + ' 명단', '사진을 Claude에 올려 명단(굵은 실선 = grade 구분)을 읽은 뒤, [다음 달 준비] ① 명단 표를 고치세요.']].filter(j => photos[j[0]].length);
      el.querySelectorAll('button,input').forEach(x => { x.disabled = true; });
      const got = {}, cost = [];
      let mailed = 0;
      try {
        for (const [k, subj, label, todo] of jobs) {
          const list = photos[k];
          // 먼저 Claude가 사진을 읽음. 서버에 설정이 없으면 예전처럼 관리자 메일로 보냄.
          busy('Friday가 사진을 분석하고 있습니다…', label + ' ' + list.length + '장 · Claude에 맡기는 중', k === 'prev' ? { key: 'photo-roster', sec: 240 } : { key: 'photo-staff', sec: 180 });
          const r = await readPhoto(k === 'prev' ? 'roster' : 'staff', list.map(p => p.b64));
          if (r) {
            got[k] = r.text; if (k === 'prev') { got.pages = r.pages; got.photos = list; } if (r.usage) cost.push(r.usage);
            (P.photos = P.photos || {})[k] = { by: S.user, at: new Date().toISOString(), n: list.length, read: true };
            log('prep', label + ' 사진 읽기 (' + list.length + '장' + (r.usage ? ' · 약 ' + r.usage.krw + '원' : '') + ')');
            continue;
          }
          mailed++;
          busy('보내는 중…', label + ' ' + list.length + '장');
          if (!store.local) {
            const files = list.map((p, i) => ({ filename: label + ' 사진 ' + stampName + (list.length > 1 ? ' (' + (i + 1) + ')' : '') + '.jpg', file: p.b64 }));
            const body = label + ' 사진입니다.\n\n보낸 사람: ' + S.user + '\n사진: ' + list.length + '장' + (memo ? '\n하고 싶은 말: ' + memo : '') + '\n\n할 일: ' + todo;
            const { data, error } = await store.sb.functions.invoke('send-roster', { body: { kind: 'photo', subject: subj + ' · ' + S.user + ' · ' + list.length + '장', body, files } });
            if (error) throw error;
            if (!data || !data.ok) throw new Error((data && data.error) || '알 수 없는 오류');
          }
          (P.photos = P.photos || {})[k] = { by: S.user, at: new Date().toISOString(), n: list.length };
          log('prep', label + ' 사진 보냄 (' + list.length + '장)');
        }
        markDirty('prep'); el.remove(); render();
        const u = cost[cost.length - 1];
        if (u) toast('사진 읽기 약 ' + Math.round(cost.reduce((a, x) => a + x.krw, 0)) + '원 (이번 달 ' + u.monthKrw + '원 / 한도 ' + u.capKrw + '원)');
        else if (mailed) toast(store.local ? '시험 모드라 메일은 보내지 않고 기록만 했습니다.' : '사진을 관리자 메일로 보냈습니다.');
        showReadResults(got);
      } catch (err) {
        let m = String((err && err.message) || err);
        if (err && err.context && err.context.json) { try { const j = await err.context.json(); m = j.error || j.message || m; } catch (z) { /* 무시 */ } }
        $('#ppErr').innerHTML = '읽지(보내지) 못했습니다.<br><span class="note">' + esc(m) + '</span>';
        el.querySelectorAll('button,input').forEach(z => { z.disabled = false; });
        markDirty('prep'); render();
        if (Object.keys(got).length) { el.remove(); showReadResults(got); }
      } finally { idle(); }
    });
  }

  // 사진 자동 읽기 (서버 함수 read-photo → Claude). 서버에 설정이 없으면 null (메일로 대신 보냄)
  // 읽기용 사진 크기: Claude가 볼 수 있는 최대(긴 변 2576px). 더 크면 줄임. 사진은 1장씩 따로 보냄.
  const READ_PX = 2576;
  function shrinkB64(b64, px) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, px / Math.max(img.naturalWidth, img.naturalHeight));
        if (s >= 1) { resolve(b64); return; }
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
        const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
        g.drawImage(img, 0, 0, cv.width, cv.height);
        const d = cv.toDataURL('image/jpeg', 0.85);
        resolve(d.slice(d.indexOf(',') + 1));
      };
      img.onerror = () => resolve(b64);
      img.src = 'data:image/jpeg;base64,' + b64;
    });
  }
  async function readPhoto(kind, images) {
    images = await Promise.all(images.map(b => shrinkB64(b, READ_PX)));
    if (!store.sb) return readPhotoTry(kind, images);   // 시험 모드: 가짜 결과
    // 사진은 Claude에 맡겨 두고(일괄 처리) 10초마다 끝났는지 물어봄 → 서버 150초 제한에 안 걸림, 값도 절반
    //  (사람을 나눠 읽거나 생각을 줄이면 줄을 엉뚱한 사람에 붙임(2026-12-09) → 사진 1장 = 요청 1개, 생각 '보통' 그대로)
    const sub = await readPhotoOnce(kind, images, { op: 'submit' });
    if (!sub) return null;
    if (!sub.batch) return sub;   // 서버가 아직 예전 버전이면 바로 결과가 옴
    const t0 = Date.now(); let miss = 0;
    for (;;) {
      await new Promise(r => setTimeout(r, 10000));
      let d;
      try { d = await readPhotoTry(kind, [], { op: 'check', batch: sub.batch }); miss = 0; } catch (e) {
        // 인터넷이 잠깐 끊기거나 서버가 바쁜 것은 다음 확인 때 다시
        if (/서버에 닿지|compute resources|WORKER_LIMIT|546|503|overloaded|529|Failed to fetch/i.test(String(e && e.message)) && ++miss < 12) continue;
        throw e;
      }
      if (d.pending) {
        if (Date.now() - t0 > 60 * 60000) throw new Error('1시간이 지나도 끝나지 않았습니다. 잠시 뒤 [사진 읽기]를 다시 눌러 주세요.');
        $('#overlaySub').textContent = 'Claude에 맡겨 두고 차례를 기다리는 중 · 보통 몇 분 걸립니다. 화면을 켜 둔 채 기다려 주세요.';
        continue;
      }
      if (d.failed) toast('사진 ' + d.failed + '장을 읽지 못했습니다. 미리 보기에서 빠진 사람이 있으면 그 사진만 다시 읽어 주세요.');
      // pages: 어느 사진에서 읽었는지 (확인 화면에서 그 줄을 잘라 보여 줌). 실패한 사진이 있으면 번호는 서버가 준 ids로
      const pages = d.ids || d.texts.length === images.length ? d.texts.map((text, i) => ({ i: d.ids ? Number(String(d.ids[i]).slice(1)) : i, text })) : null;
      if (d.texts.length > 1) { const m = mergeRead(d.texts.map(text => ({ text }))); m.usage = d.usage; m.pages = pages; return m; }
      return { ok: true, text: d.texts[0], usage: d.usage, pages };
    }
  }
  // 여러 장 결과 합치기: 같은 사람(RN/AN+이름)은 칸마다 읽힌 쪽(-·? 아닌 것)을 씀
  function mergeRead(list) {
    const rows = new Map(), extra = [];
    list.forEach(d => String(d.text || '').split(/\r?\n/).forEach(line => {
      const c = line.split('\t');
      if (!/^(RN|AN)$/.test(c[0]) || !c[1]) { if (line.trim()) extra.push(line); return; }
      const k = c[0] + '\t' + c[1].trim();
      const old = rows.get(k);
      if (!old) { rows.set(k, c); return; }
      for (let i = 2; i < Math.max(old.length, c.length); i++) {
        if ((old[i] == null || old[i] === '-' || old[i] === '?') && c[i] != null && c[i] !== '-' && c[i] !== '') old[i] = c[i];
      }
    }));
    const us = list.map(d => d.usage).filter(Boolean);
    const usage = us.length ? { krw: Math.round(us.reduce((a, u) => a + u.krw, 0) * 10) / 10, monthKrw: Math.max(...us.map(u => u.monthKrw)), capKrw: us[0].capKrw, calls: Math.max(...us.map(u => u.calls)), capCalls: us[0].capCalls } : null;
    return { ok: true, text: [...rows.values()].map(c => c.join('\t')).concat(extra).join('\n'), usage };
  }
  // 서버가 잠깐 바쁘거나 자원이 모자라 실패하면(Supabase "compute resources") 한 번 더 자동으로 시도
  async function readPhotoOnce(kind, images, half) {
    const busyErr = e => /compute resources|WORKER_LIMIT|546|503|overloaded|529/i.test(String(e && e.message));
    const t0 = Date.now();
    try { return await readPhotoTry(kind, images, half); } catch (e) {
      if (!busyErr(e)) throw e;
      // 150초 시간 제한으로 끊긴 것(오래 걸린 뒤 실패)은 다시 해도 똑같으니 바로 알림
      if (Date.now() - t0 > 100000) throw new Error('사진 읽기가 서버 시간 제한(150초)을 넘었습니다. 사진을 RN·AN 따로, 표만 크게 나오게 찍어 다시 읽어 주세요.');
      toast('서버가 잠깐 바빠서 한 번 더 시도합니다…');
      await new Promise(r => setTimeout(r, 4000));
      try { return await readPhotoTry(kind, images, half); } catch (e2) {
        if (busyErr(e2)) throw new Error('서버가 바빠 사진을 읽지 못했습니다. 1~2분 뒤 [사진 읽기]를 다시 눌러 주세요. (RN·AN 사진을 1장씩 나눠 읽으면 더 잘 됩니다)');
        throw e2;
      }
    }
  }
  async function readPhotoTry(kind, images, half) {
    const names = {}; TYPES.forEach(t => { names[t] = S.rosters[t].staff.map(p => p.name).filter(Boolean); });
    const body = { kind, images, month: monthKey(), days: monthDays().length, names };
    if (half && typeof half === 'object') Object.assign(body, half);   // { op: 'submit' } / { op: 'check', batch }
    if (body.op === 'check') { delete body.names; }
    if (!store.sb) return window.TEST_READ ? window.TEST_READ(body) : null;   // 시험 모드: 가짜 결과
    const { data, error } = await store.sb.functions.invoke('read-photo', { body });
    if (error && /Failed to send/i.test(String(error.message))) {
      throw new Error('서버에 닿지 못했습니다. 인터넷이 약하거나 사진이 너무 큽니다. 와이파이에서 다시 하거나, 사진을 1장씩 나눠 읽어 보세요.');
    }
    if (error) {
      let j = null;
      if (error.context && error.context.json) { try { j = await error.context.json(); } catch (z) { /* 무시 */ } }
      if (j && j.error === 'setup') return null;
      if (!j && /not found|404/i.test(String(error.message))) return null;   // 함수를 아직 안 올림
      throw new Error((j && (j.message || j.error)) || error.message);
    }
    if (!data || !data.ok) throw new Error((data && (data.message || data.error)) || '알 수 없는 오류');
    if (data.cut) toast('읽은 글자가 길어 끝이 잘렸을 수 있습니다. 미리 보기에서 확인해 주세요.');
    return data;
  }

  // 읽은 결과: 근무표는 RN→AN 붙여넣기 창(미리 보기까지), 명단은 구역→grade 확인 창
  function showReadResults(got) {
    const steps = [];
    if (got.prev) {
      const by = {}; TYPES.forEach(t => { by[t] = []; });
      String(got.prev).split(/\r?\n/).forEach(l => { const m = l.match(/^\s*(RN|AN)\t(.*)$/); if (m && by[m[1]]) by[m[1]].push(m[2]); });
      TYPES.filter(t => t === S.tab).concat(TYPES.filter(t => t !== S.tab)).forEach(t => {   // 보던 근무표 먼저
        if (!by[t].length) return;
        steps.push(next => { S.tab = t; render(); readCheckDialog(t, by[t], readMeta(got.pages || [{ i: -1, text: String(got.text || got.prev) }], t), got.photos || [], next); });
      });
    }
    if (got.staff) steps.push(next => { S.tab = 'prep'; render(); staffReadDialog(got.staff, next); });
    const run = () => { const f = steps.shift(); if (f) f(run); };
    run();
  }

  // ---------- 사진 읽은 뒤 검산 (표에 인쇄된 합계와 비교) ----------
  const SUM_LABEL = ['낮', '초', '밤', '휴무', '휴가', '교육'];
  /** 코드 하나가 각 합계에 더하는 값 (엑셀 통계 수식과 같은 기준) */
  const sumVec = (c, hol) => [isDayShift(c) ? 1 : 0, isEveShift(c) ? 1 : 0, c === 'N' ? 1 : 0, isOffDay(c, hol) ? 1 : 0,
    REQ_LEAVE.indexOf(c) >= 0 ? 1 : c === '정A' || c === '정P' ? 0.5 : 0, c === '교' || c === '훈' ? 1 : 0];
  const sumNum = t => { t = String(t == null ? '' : t).trim(); return /^\d+(\.5)?$/.test(t) ? Number(t) : null; };
  /** 서버가 같이 읽어 준 줄: 합(사람별 합계) · 일(날짜별 인원) · 자리(사진에서 표 위치 %) */
  function readMeta(pages, type) {
    const M = { sums: {}, days: {}, pos: {} };
    pages.forEach(pg => {
      const names = []; let at = null;
      String(pg.text || '').split(/\r?\n/).forEach(l => {
        const c = l.split('\t').map(s => s.trim());
        if (c[0] === type && c[1]) names.push(c[1]);
        else if (c[1] !== type) return;
        else if (c[0] === '합' && c[2]) M.sums[c[2]] = SUM_LABEL.map((_, i) => sumNum(c[3 + i]));
        else if (c[0] === '일' && ['낮번', '초번', '밤번'].indexOf(c[2]) >= 0) M.days[c[2]] = c.slice(3).map(sumNum);
        else if (c[0] === '자리') { const v = c.slice(2, 6).map(Number); if (v.length === 4 && v.every(x => x >= 0 && x <= 100) && v[1] >= v[0] && v[3] > v[2]) at = v; }
      });
      if (at && pg.i >= 0) names.forEach((n, k) => { M.pos[n] = { i: pg.i, y: at[0] + (at[1] - at[0]) * (names.length > 1 ? k / (names.length - 1) : 0), h: names.length > 1 ? (at[1] - at[0]) / (names.length - 1) : 3, x0: at[2], x1: at[3] }; });
    });
    return M;
  }
  /** 읽은 줄을 근무표 사람과 짝지음. 한 글자만 다르게 읽은 이름은 후보가 하나일 때만 짝짓고 확인을 받음 */
  function readRows(type, lines, meta) {
    const staff = S.rosters[type].staff, n = monthDays().length, used = {}, rows = [], lost = [];
    const bares = staff.map(p => bareName(p.name));
    const items = lines.map(l => { const c = l.split('\t').map(s => s.trim()); return { name: c[0], cells: c.slice(1) }; }).filter(x => x.name);
    const add = (x, k, guess) => {
      used[k] = 1;
      const codes = Array(n).fill('');
      x.cells.slice(0, n).forEach((t, d) => { codes[d] = t === '?' ? '?' : BLANK.test(t) ? '' : normCode(t) || '?'; });
      rows.push({ k, name: bares[k], read: x.name, guess, len: x.cells.length, codes, orig: codes.slice(), sums: meta.sums[x.name] || null, pos: meta.pos[x.name] || null, ok: false });
    };
    const left = items.filter(x => {
      const b = bareName(x.name), hit = bares.map((y, i) => (y && y === b ? i : -1)).filter(i => i >= 0);
      if (hit.length !== 1) return true;
      if (used[hit[0]]) lost.push(x.name + ' (두 번 읽음)'); else add(x, hit[0], false);
      return false;
    });
    left.forEach(x => {
      const b = bareName(x.name);
      const near = bares.map((y, i) => (!used[i] && y && y.length === b.length && [...y].filter((ch, j) => ch !== b[j]).length === 1 ? i : -1)).filter(i => i >= 0);
      if (near.length === 1) add(x, near[0], true); else lost.push(x.name);
    });
    rows.sort((a, b) => a.k - b.k);
    return { rows, lost, missing: staff.map((p, i) => i).filter(i => !used[i] && bares[i]) };
  }
  /** 날짜별 인원 차이: { 낮번: [일마다 읽은 수 - 표], ... } (표에서 못 읽은 날은 null) */
  function dayDiff(type, rows, meta) {
    const staff = S.rosters[type].staff, out = {};
    ['낮번', '초번', '밤번'].forEach((lab, i) => {
      out[lab] = monthDays().map((x, d) => {
        const want = (meta.days[lab] || [])[d]; if (want == null) return null;
        return rows.filter(r => staff[r.k].group !== '실습').reduce((a, r) => a + sumVec(r.codes[d], x.holiday)[i], 0) - want;
      });
    });
    return out;
  }
  const rowDiff = r => {
    if (!r.sums) return SUM_LABEL.map(() => null);
    const days = monthDays(), v = SUM_LABEL.map(() => 0);
    r.codes.forEach((c, d) => sumVec(c, days[d].holiday).forEach((x, i) => { v[i] += x; }));
    return v.map((x, i) => (r.sums[i] == null ? null : x - r.sums[i]));
  };
  /** 한 칸만 바꾸면 합계가 맞는 곳을 찾음. 날짜별 인원도 같이 맞아지는 칸 → 지금 근무표와 같아지는 칸 순. 못 좁히면 빈 목록 */
  function suspects(type, r, dd) {
    const days = monthDays(), diff = rowDiff(r);
    if (!diff.some(x => x)) return [];
    const now = S.rosters[type].staff[r.k].codes, list = [];
    days.forEach((x, d) => {
      const v0 = sumVec(r.codes[d], x.holiday);
      [x.holiday ? '1' : 'D', 'E', 'N', '휴', '정', '교'].forEach(c => {
        const v1 = sumVec(c, x.holiday);
        if (diff.some((z, i) => z != null && z - v0[i] + v1[i] !== 0)) return;
        // 지금 근무표에 같은 시간대 코드가 있으면 그 이름으로 (E비·1비·C 등)
        const same = now[d] && sumVec(now[d], x.holiday).join() === v1.join();
        let s = 0;
        ['낮번', '초번', '밤번'].forEach((lab, i) => { const z = dd[lab][d]; if (z != null && v1[i] !== v0[i]) s += (Math.abs(z) - Math.abs(z - v0[i] + v1[i])) * 10; });
        list.push({ d, to: same ? now[d] : c, s: s + (same ? 1 : 0) });
      });
    });
    const best = Math.max(...list.map(x => x.s));
    return best > 0 ? list.filter(x => x.s === best).slice(0, 3) : [];
  }
  /** 코드 고르기 작은 창 */
  function codePick(title, cur, cb) {
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 70;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(340px,92vw)"><b>' + esc(title) + '</b><div style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin:10px 0">' +
      CODE_LIST.map(c => '<button data-c="' + esc(c) + '" class="' + (c === cur ? 'primary' : '') + '" style="min-height:42px;padding:0">' + esc(c) + '</button>').join('') + '</div><button data-c="" style="width:100%;min-height:40px">닫기</button></div>';
    document.body.appendChild(el);
    el.onclick = e => { const b = e.target.closest('[data-c]'); if (!b && e.target !== el) return; el.remove(); if (b && b.dataset.c) cb(b.dataset.c); };
  }
  /** 사진 읽은 뒤 확인 창: 합계가 안 맞는 사람만 카드로. 전체 표는 접어 둠. 넣는 건 사람이 누름 */
  function readCheckDialog(type, lines, meta, photos, then) {
    closePicker();
    const staff = S.rosters[type].staff, days = monthDays(), nD = days.length, W = 36, NW = 58;
    const { rows, lost, missing } = readRows(type, lines, meta);
    const dayOk = {}; let peopleOk = !lost.length && !missing.length, openAll = false, err = '';
    const st = r => { const df = rowDiff(r); return { df, bad: df.some(x => x) || r.codes.some(c => c === '?') || (r.guess && !r.named) || r.len !== nD }; };
    const watch = rows.filter(r => st(r).bad);   // 처음에 문제였던 사람: 고친 뒤에도 카드를 남겨 되돌릴 수 있게
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    const box = document.createElement('div');
    box.className = 'box'; box.style.cssText = 'text-align:left;width:min(720px,95vw);max-height:92vh;overflow:auto';
    el.appendChild(box); document.body.appendChild(el);
    const changes = r => r.codes.map((c, d) => (c && c !== '?' && c !== (staff[r.k].codes[d] || '') ? { d, from: staff[r.k].codes[d] || '', to: c } : null)).filter(Boolean);
    const cell = (r, d, mark) => {
      const c = r.codes[d], edited = c !== r.orig[d], q = c === '?';
      const line = mark || q ? '#d32f2f' : edited ? '#2e7d32' : '';
      return '<button data-cell="' + r.k + ':' + d + '" aria-label="' + esc(r.name) + ' ' + (d + 1) + '일 ' + esc(c || '빈칸') + '" style="flex:none;width:' + W + 'px;height:34px;padding:0;border-radius:0;border:1px solid var(--line);' + cellStyle(c, '') +
        (line ? 'outline:3px solid ' + line + ';outline-offset:-3px;' : '') + (q ? 'background:#fff3a0;' : '') + '">' + esc(c) + '</button>';
    };
    // 사진에서 그 사람 줄(위아래 한 줄 더)을 잘라 칸 너비에 맞춤
    const strip = r => {
      const p = r.pos, ph = p && photos[p.i]; if (!ph) return '<div class="note">사진에서 이 줄의 위치를 못 찾았습니다. 원본 사진과 비교해 주세요.</div>';
      return '<div data-strip="' + r.k + '" style="position:relative;overflow:hidden;width:' + W * nD + 'px;height:60px;background:#eee"></div>';
    };
    const drawStrips = () => box.querySelectorAll('[data-strip]').forEach(s => {
      const r = rows.find(x => x.k === Number(s.dataset.strip)), p = r.pos, img = new Image();
      img.onload = () => {
        const z = W * (nD - 1) / ((p.x1 - p.x0) / 100 * img.naturalWidth);   // 1일 칸 가운데 ~ 말일 칸 가운데
        const h = Math.max(48, Math.min(130, p.h * 3 / 100 * img.naturalHeight * z));
        s.style.height = h + 'px';
        img.alt = r.name + ' 줄 사진';
        img.style.cssText = 'position:absolute;max-width:none;width:' + img.naturalWidth * z + 'px;left:' + (W / 2 - p.x0 / 100 * img.naturalWidth * z) + 'px;top:' + (h / 2 - p.y / 100 * img.naturalHeight * z) + 'px';
        s.appendChild(img);
        // 위아래 줄은 흐리게: 가운데가 이 사람 줄
        ['top', 'bottom'].forEach(z2 => { const m = document.createElement('div'); m.style.cssText = 'position:absolute;left:0;right:0;' + z2 + ':0;height:27%;background:rgba(255,255,255,.62)'; s.appendChild(m); });
      };
      img.src = photos[p.i].data;
    });
    const card = (r, dd) => {
      const { df, bad } = st(r), sus = suspects(type, r, dd), done = !bad || r.ok;
      const why = [];
      if (r.guess && !r.named) why.push('이름을 "' + esc(r.read) + '"(으)로 읽었습니다. <b>' + esc(r.name) + '</b> 줄이 맞나요?');
      if (r.len !== nD) why.push('칸을 ' + r.len + '개 읽었습니다 (' + nD + '개여야 함). 줄이 밀렸을 수 있습니다.');
      df.forEach((x, i) => { if (x) why.push(SUM_LABEL[i] + ': 표 ' + r.sums[i] + ', 읽은 것 ' + (r.sums[i] + x)); });
      if (r.codes.some(c => c === '?')) why.push('못 읽은 칸 ' + r.codes.map((c, d) => (c === '?' ? d + 1 + '일' : '')).filter(Boolean).join('·'));
      if (!done && !sus.length && df.some(x => x)) why.push('<span class="note">어느 칸인지 좁히지 못했습니다. 사진과 비교해 틀린 칸을 누르세요. 앞에서 다른 사람을 잘못 고쳤을 수도 있습니다.</span>');
      const mark = {}; if (!r.ok) sus.forEach(x => { mark[x.d] = 1; });
      return '<div data-card="' + r.k + '" style="border:1.5px solid ' + (done ? '#a5d6a7' : '#ef9a9a') + ';border-radius:10px;padding:10px;margin:0 0 10px">' +
        '<b>' + esc(r.name) + '</b>' + (done ? ' <span style="color:#2e7d32">✓ ' + (bad ? '사진과 같다고 확인함' : '표와 맞아요') + '</span>' : '') +
        (why.length ? '<div style="font-size:13px;margin:2px 0 6px">' + why.join('<br>') + '</div>' : '') +
        '<div data-scroll="' + r.k + '" data-to="' + (sus.length ? sus[0].d : r.codes.indexOf('?')) + '" style="overflow-x:auto;padding-bottom:4px"><div style="width:' + W * nD + 'px"><div class="note" style="position:sticky;left:0;display:inline-block">사진 (가운데 줄)</div>' + strip(r) +
        '<div class="note" style="margin-top:4px;position:sticky;left:0;display:inline-block">읽은 것 (칸을 누르면 고칩니다)</div><div style="display:flex">' + days.map((x, d) => '<span style="flex:none;width:' + W + 'px;text-align:center;font-size:11px;' + (x.holiday ? 'color:#c62828' : '') + '">' + (d + 1) + '</span>').join('') + '</div>' +
        '<div style="display:flex">' + days.map((x, d) => cell(r, d, mark[d])).join('') + '</div></div></div>' +
        '<div class="bar" style="margin:8px 0 0;flex-wrap:wrap">' +
        (done ? '' : (sus.length > 1 ? '<span class="note" style="width:100%">빨간 칸 중 하나가 틀린 것 같습니다. 사진과 비교해 고르세요.</span>' : '') +
          sus.map(x => '<button class="' + (sus.length > 1 ? '' : 'primary') + '" data-fix="' + r.k + ':' + x.d + ':' + esc(x.to) + '" style="min-height:40px">' + (x.d + 1) + '일 고치기: ' + esc(r.codes[x.d] || '빈칸') + ' → ' + esc(x.to) + '</button>').join('') +
          '<button data-same="' + r.k + '" style="min-height:40px">' + (r.guess && !r.named ? '이 사람이 맞아요' : '사진과 같아요') + '</button>') +
        (r.ok || r.named || r.codes.some((c, d) => c !== r.orig[d]) ? '<button data-back="' + r.k + '" style="min-height:40px">↩ 되돌리기</button>' : '') + '</div></div>';
    };
    const draw = keep => {
      const top = box.scrollTop, side = {}; box.querySelectorAll('[data-scroll],[data-full]').forEach(x => { side[x.dataset.scroll || 'full'] = x.scrollLeft; });
      const dd = dayDiff(type, rows, meta);
      rows.forEach(r => { if (st(r).bad && watch.indexOf(r) < 0) watch.push(r); });
      const open = watch.filter(r => st(r).bad && !r.ok), good = rows.filter(r => !st(r).bad && r.sums), nosum = rows.filter(r => !r.sums || r.sums.every(x => x == null));
      const total = rows.reduce((a, r) => a + changes(r).length, 0);
      // 날짜별 인원만 안 맞는 날: 사람 확인이 끝난 뒤에 보여 줌 (대부분 사람 칸을 고치면 같이 풀림)
      const badDays = []; if (!open.length && !missing.length && !lost.length) days.forEach((x, d) => { const w = ['낮번', '초번', '밤번'].filter(l => dd[l][d]); if (w.length) badDays.push({ d, w }); });
      const dayOpen = badDays.filter(x => !dayOk[x.d]);
      const noDays = !Object.keys(meta.days).length;
      let h = '<h2 style="margin:0 0 6px;font-size:16px">' + type + ' 사진 읽은 결과</h2>';
      if (good.length) h += '<div style="color:#2e7d32;font-weight:700">✓ ' + good.length + '명은 합계가 맞아요</div>';
      if (open.length) h += '<div style="color:#c62828;font-weight:700">' + open.length + '명만 확인해 주세요</div>';
      if (nosum.length) h += '<div style="background:#fff6e0;border:1px solid #f0d48a;border-radius:8px;padding:8px 10px;margin:6px 0;font-size:13px">' + (nosum.length === rows.length ? '사진에서 합계 칸을 읽지 못해 <b>검산을 못 했습니다.</b> 아래 전체 표를 사진과 비교해 주세요.' : '합계를 못 읽어 검산 못 한 사람: ' + nosum.map(r => esc(r.name)).join(', ')) + '</div>';
      else if (noDays) h += '<div class="note">날짜별 인원 줄은 못 읽어, 사람별 합계만 맞춰 봤습니다.</div>';
      h += '<div style="height:8px"></div>';
      if (!peopleOk || lost.length || missing.length) h += '<div data-card="people" style="border:1.5px solid ' + (peopleOk ? '#a5d6a7' : '#ef9a9a') + ';border-radius:10px;padding:10px;margin:0 0 10px;font-size:14px">' +
        (missing.length ? '<div><b>사진에서 못 읽은 사람:</b> ' + missing.map(i => esc(bareName(staff[i].name))).join(', ') + '<br><span class="note">이 사람들 근무는 지금 그대로 둡니다.</span></div>' : '') +
        (lost.length ? '<div><b>명단에 없는 이름:</b> ' + lost.map(esc).join(', ') + '<br><span class="note">이 줄은 넣지 않습니다.</span></div>' : '') +
        (peopleOk ? '<span style="color:#2e7d32">✓ 확인함</span>' : '<button data-people="1" style="min-height:40px;margin-top:6px">알겠어요, 그대로 진행</button>') + '</div>';
      h += watch.map(r => card(r, dd)).join('');
      h += badDays.map(({ d, w }) => '<div data-card="d' + d + '" style="border:1.5px solid ' + (dayOk[d] ? '#a5d6a7' : '#ef9a9a') + ';border-radius:10px;padding:10px;margin:0 0 10px"><b>' + (d + 1) + '일 인원이 안 맞아요</b>' + (dayOk[d] ? ' <span style="color:#2e7d32">✓ 확인함</span>' : '') +
        '<div style="font-size:13px;margin:2px 0 6px">' + w.map(l => l + ': 표 ' + meta.days[l][d] + '명, 읽은 것 ' + (meta.days[l][d] + dd[l][d]) + '명').join('<br>') + '<br><span class="note">그날 근무를 사진과 비교하고, 틀린 사람을 누르세요.</span></div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:4px">' + rows.filter(r => r.codes[d]).map(r => '<button data-cell="' + r.k + ':' + d + '" style="padding:6px 8px;font-size:13px">' + esc(r.name) + ' <b>' + esc(r.codes[d]) + '</b></button>').join('') + '</div>' +
        (dayOk[d] ? '' : '<button data-dayok="' + d + '" style="min-height:40px;margin-top:8px">사진과 같아요</button>') + '</div>').join('');
      const showAll = openAll || (nosum.length === rows.length && openAll !== null);
      h += '<button data-all="1" style="width:100%;min-height:40px">' + (showAll ? '전체 표 접기' : '전체 표 보기') + '</button>';
      if (showAll) h += '<div class="note" style="margin:6px 0"><span style="outline:2px solid #e0457b;outline-offset:-2px;padding:0 4px">분홍 테두리</span> = 지금 근무표와 다른 칸 · 칸을 누르면 고칩니다</div><div data-full="1" style="overflow:auto"><table style="border-collapse:collapse;white-space:nowrap;font-size:12px"><tr><th></th>' +
        days.map((x, d) => '<th style="padding:2px 0;min-width:28px;' + (x.holiday ? 'color:#c62828' : '') + '">' + (d + 1) + '</th>').join('') + '</tr>' +
        rows.map(r => { const to = {}; changes(r).forEach(c => { to[c.d] = 1; }); return '<tr><td style="position:sticky;left:0;background:#fff;min-width:' + NW + 'px;border:1px solid var(--line);padding:2px 4px">' + esc(r.name) + '</td>' +
          r.codes.map((c, d) => '<td data-cell="' + r.k + ':' + d + '" style="cursor:pointer;text-align:center;border:1px solid var(--line);padding:4px 0;' + cellStyle(c, '') + (c === '?' ? 'background:#fff3a0;' : '') + (to[d] ? 'font-weight:700;outline:2px solid #e0457b;outline-offset:-2px' : '') + '">' + esc(c) + '</td>').join('') + '</tr>'; }).join('') + '</table></div>';
      h += '<div class="err" id="rcErr" aria-live="polite" style="margin-top:8px">' + esc(err) + '</div><div class="bar" style="margin:8px 0 0;justify-content:flex-end"><button data-close="1">닫기</button><button class="primary" data-put="1" style="min-height:44px">' + (total ? '확인하고 넣기 (' + total + '칸)' : '바뀌는 칸 없음 · 닫기') + '</button></div>';
      box.innerHTML = h; drawStrips();
      box.querySelectorAll('[data-scroll]').forEach(x => { const k = x.dataset.scroll, to = Number(x.dataset.to); x.scrollLeft = keep && side[k] !== undefined ? side[k] : to > 0 ? Math.max(0, to * W - 120) : 0; });
      const full = box.querySelector('[data-full]'); if (full && side.full) full.scrollLeft = side.full;
      box.scrollTop = keep ? top : 0;
      return { open, dayOpen, total };
    };
    let now = draw();
    const again = () => { err = ''; now = draw(true); };
    const rowOf = k => rows.find(r => r.k === Number(k));
    el.addEventListener('click', async e => {
      const b = e.target.closest('[data-cell],[data-fix],[data-same],[data-back],[data-people],[data-dayok],[data-all],[data-close],[data-put]'); if (!b) return;
      const g = b.dataset;
      if (g.close) { el.remove(); if (then) then(); return; }
      if (g.cell) {
        const [k, d] = g.cell.split(':').map(Number), r = rowOf(k);
        codePick(r.name + ' ' + (d + 1) + '일', r.codes[d], c => { r.codes[d] = c; r.ok = false; if (watch.indexOf(r) < 0) watch.push(r); again(); });
        return;
      }
      if (g.fix) { const [k, d, c] = g.fix.split(':'); rowOf(k).codes[Number(d)] = c; again(); return; }
      if (g.same) { const r = rowOf(g.same); if (r.guess && !r.named) r.named = true; else r.ok = true; again(); return; }
      if (g.back) { const r = rowOf(g.back); r.codes = r.orig.slice(); r.ok = false; r.named = false; again(); return; }
      if (g.people) { peopleOk = true; again(); return; }
      if (g.dayok) { dayOk[g.dayok] = true; again(); return; }
      if (g.all) { openAll = b.textContent.indexOf('접기') >= 0 ? null : true; again(); return; }
      if (!now.total) { el.remove(); if (then) then(); return; }
      const first = !peopleOk ? 'people' : now.open.length ? String(now.open[0].k) : now.dayOpen.length ? 'd' + now.dayOpen[0].d : '';
      if (first) {
        err = first === 'people' ? '못 읽은 사람을 먼저 확인해 주세요.' : now.open.length ? now.open[0].name + ' 줄을 먼저 확인해 주세요.' : (now.dayOpen[0].d + 1) + '일 인원을 먼저 확인해 주세요.';
        now = draw(true); const c = box.querySelector('[data-card="' + first + '"]'); if (c) c.scrollIntoView({ block: 'center' });
        toast(err); return;
      }
      b.disabled = true;
      await applyPaste(type, rows.map(r => ({ k: r.k, ch: changes(r) })), '사진', () => el.remove());
      if (then) setTimeout(then, 2500);
    });
  }

  function staffReadDialog(text, then) {
    const P = S.prep; if (!P) return;
    const rows = [], says = [];
    String(text).split(/\r?\n/).forEach(l => {
      const c = l.split('\t').map(s => s.trim());
      if (c[0] === '기간' && c[1]) says.push(c.slice(1).join(' '));
      else if ((c[0] === 'RN' || c[0] === 'AN') && c[2] && c[2] !== '?') rows.push({ type: c[0], sec: c[0] === 'AN' ? 0 : Math.max(1, Number(c[1]) || 1), name: c[2] });
    });
    if (!rows.length) { toast('명단 사진에서 이름을 읽지 못했습니다.'); if (then) then(); return; }
    const old = P.staff.slice();
    const findOld = (t, n) => old.find(p => p.type === t && p.name && (p.name === n || bareName(p.name) === bareName(n)));
    // RN grade는 "어디서부터 중간 / 어디서부터 막내" 두 사람만 고르면 됨 (사진 순서 = 시니어 → 중간 → 막내)
    const rn = rows.filter(r => r.type === 'RN'), gl = groupsOf('RN');
    const G_MID = gl[1] || '중간', G_JR = gl[2] || '막내';
    const secs = [...new Set(rn.map(r => r.sec))].sort((a, b) => a - b);
    const firstOf = s => rn.findIndex(r => r.sec === s);
    // 기본값: 지금 명단에 grade가 나뉘어 있으면 그대로, 아니면 사진의 굵은 선(마지막 묶음 = 막내, 그 앞 = 중간)
    const oldG = rn.map(r => (findOld('RN', r.name) || {}).group);
    let midAt = oldG.indexOf(G_MID), jrAt = oldG.indexOf(G_JR);
    if (midAt < 0 && jrAt < 0 && secs.length >= 2) {
      jrAt = firstOf(secs[secs.length - 1]);
      if (secs.length >= 3) midAt = firstOf(secs[secs.length - 2]);
    }
    if (jrAt < 0) jrAt = rn.length;
    if (midAt < 0 || midAt > jrAt) midAt = jrAt;
    const roleOf = r => { const o = findOld('RN', r.name); return o ? o.role || '' : ''; };
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    const gone = old.filter(p => p.name && !rows.some(r => r.type === p.type && findOld(r.type, r.name) === p));
    const opt = (sel, last) => rn.map((r, i) => '<option value="' + i + '"' + (i === sel ? ' selected' : '') + '>' + esc(bareName(r.name) || r.name) + '</option>').join('') +
      '<option value="' + rn.length + '"' + (sel >= rn.length ? ' selected' : '') + '>' + last + '</option>';
    el.innerHTML = '<div class="box" style="text-align:left;width:min(560px,95vw);max-height:92vh;display:flex;flex-direction:column">' +
      '<h2 style="margin:0 0 6px;font-size:16px">' + esc(mkLabel(P.month)) + ' 명단: 사진에서 읽은 결과</h2>' +
      '<div style="margin:0 0 6px;padding:8px 10px;border-radius:8px;background:linear-gradient(90deg,#161a33,#3a2048);color:#fff;font-size:13px">' +
      '<b style="color:#ff8fb1;font:500 15px Georgia,serif">Friday</b> · 분석 완료 — RN ' + rn.length + '명 · AN ' + rows.filter(r => r.type === 'AN').length + '명' +
      ' · 새 사람 ' + rows.filter(r => !findOld(r.type, r.name)).length + ' · 빠지는 사람 ' + gone.length + (says.length ? ' · 기간 메모 ' + says.length + '건' : '') + '</div>' +
      '<p class="note" style="margin:0 0 8px">RN은 사진 순서대로 위에서부터 <b>시니어 → 중간 → 막내</b>입니다. 중간·막내가 <b>누구부터</b>인지만 골라 주세요. 선임·차선임도 여기서 고칠 수 있습니다. (이미 적은 기간·빠지는 날은 그대로 둡니다)</p>' +
      '<div class="bar" style="margin:0 0 8px"><label>중간은 <select id="srMid">' + opt(midAt, '(중간 없음)') + '</select> 부터</label>' +
      '<label>막내는 <select id="srJr">' + opt(jrAt, '(막내 없음)') + '</select> 부터</label></div>' +
      '<div style="overflow:auto;flex:1 1 auto;min-height:0"><div id="srList"></div>' +
      (rows.some(r => r.type === 'AN') ? '<div style="margin:8px 0"><b>AN</b><br>' + rows.filter(r => r.type === 'AN').map(r => esc(r.name) + (findOld('AN', r.name) ? '' : ' <span class="lv-주의">(새 사람)</span>')).join(', ') + '</div>' : '') +
      (gone.length ? '<div style="margin-bottom:8px"><b>명단에서 빠지는 사람</b><br>' + gone.map(p => esc(p.type + ' ' + p.name)).join(', ') + '</div>' : '') +
      (says.length ? '<div style="margin-bottom:8px"><b>비고에서 읽은 기간</b> <span class="note">(바꾼 뒤 "말로 입력" 칸에 넣어 미리 보기까지 해 둡니다)</span><br>' + says.map(esc).join('<br>') + '</div>' : '') +
      '</div><div class="bar" style="margin:10px 0 0;justify-content:flex-end"><button data-b="no">안 바꿈</button><button class="primary" data-b="ok">이대로 바꾸기</button></div></div>';
    document.body.appendChild(el);
    const roles = rn.map(roleOf);
    const gOf = i => i >= +$('#srJr').value ? G_JR : i >= +$('#srMid').value ? G_MID : gl[0];
    const labOf = i => roles[i] || gOf(i);   // 선임·차선임은 따로 묶어 보여 줌 (grade는 그대로 시니어)
    function drawList() {
      if (+$('#srMid').value > +$('#srJr').value) $('#srMid').value = $('#srJr').value;
      let h = '', cur = '';
      rn.forEach((r, i) => {
        const g = labOf(i);
        if (g !== cur) { cur = g; h += '<div style="margin:8px 0 2px;font-weight:700;color:var(--accent,#c2336a)">RN ' + esc(g) + ' · ' + rn.filter((_, j) => labOf(j) === g).length + '명</div>'; }
        h += '<div style="display:flex;gap:6px;align-items:center;padding:2px 0"><span style="flex:1">' + esc(r.name) + (findOld('RN', r.name) ? '' : ' <span class="lv-주의">(새 사람)</span>') + '</span>' +
          '<select data-role="' + i + '" style="width:auto">' + ['', '선임', '차선임'].map(x => '<option value="' + x + '"' + (x === roles[i] ? ' selected' : '') + '>' + (x || '-') + '</option>').join('') + '</select></div>';
      });
      $('#srList').innerHTML = h;
    }
    drawList();
    el.addEventListener('change', e => {
      if (e.target.dataset.role !== undefined) { roles[+e.target.dataset.role] = e.target.value; }
      drawList();
    });
    el.addEventListener('click', e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      if (b.dataset.b === 'ok') {
        P.staff = rows.map(r => {
          const o = findOld(r.type, r.name);
          const p = o ? Object.assign({}, o) : { type: r.type, group: groupsOf(r.type)[0], role: '', name: r.name };
          const i = rn.indexOf(r);
          if (i >= 0) { p.group = gOf(i); p.role = roles[i]; }
          return p;
        });
        log('prep', '명단 사진 읽기로 다음 달 명단 바꿈 (' + P.staff.length + '명)'); markDirty('prep'); render();
        if (says.length && $('#prepSay')) { $('#prepSay').value = says.join('\n'); prepAction('prepSay'); }
      }
      el.remove(); if (then) then();
    });
  }

  // ---------------------------------------------------------------- 원티드 마감 (다음 달 준비 ②)
  const dlLocal = iso => { const d = new Date(iso), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  const dlLabel = iso => { const d = new Date(iso); return (d.getMonth() + 1) + '/' + d.getDate() + '(' + '일월화수목금토'[d.getDay()] + ') ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  async function loadPrepDl() {
    const box = $('#prepDl'); if (!box || !S.prep) return;
    const mk = S.prep.month, can = canPrep();
    let st;
    try { st = await store.getDeadline(mk); } catch (e) { box.innerHTML = '<span class="err">마감을 불러오지 못했습니다: ' + esc(e.message) + ' (wish_deadline.sql을 돌렸는지 확인)</span>'; return; }
    if (!document.body.contains(box)) return;
    S.wishDl = S.wishDl || {}; S.wishDl[mk] = st.deadline;
    const open = st.published && (!st.deadline || Date.now() < new Date(st.deadline).getTime());
    // ② 완료 표시는 실제 마감 상태를 따라감 (지금 마감·정한 시각 지남 → 완료, 다시 열기 → 받는 중)
    const P = S.prep, closed = st.published && !open;
    // 링크(명단 공개)는 서버 기록을 따름 — 되돌리기 등으로 준비 기록에서 빠졌으면 다시 채움
    if (can && P.month === mk && st.published && !P.published) {
      P.published = { by: st.by || '', at: st.at || new Date().toISOString(), n: st.n || 0 };
      markDirty('prep'); render(); return;
    }
    if (can && P.month === mk && !P.done && !!(P.steps && P.steps.wish) !== closed) {
      P.steps = Object.assign({}, P.steps, { wish: closed ? { by: S.user, at: st.deadline || new Date().toISOString() } : null });
      log('prep', '준비 단계 wish ' + (closed ? '완료 (마감됨)' : '취소 (다시 열림)')); markDirty('prep'); render(); return;
    }
    box.innerHTML = '<b>⏰ 마감</b> ' + (!st.published ? '<span class="note">링크를 만들면(명단 공개) 신청이 열리고 마감을 정할 수 있습니다.</span>'
      : (open ? '<span style="color:#2e7d32;font-weight:700">신청 받는 중</span>' : '<span class="lv-위반">마감됨</span>') +
        (st.deadline ? ' · ' + esc(dlLabel(st.deadline)) : ' · <span class="note">마감 일시 없음 (계속 열림)</span>')) +
      (can && st.published ? '<div class="bar" style="margin:6px 0 0"><label>마감 시각 <input type="datetime-local" id="prepDlIn" value="' + (st.deadline ? dlLocal(st.deadline) : '') + '"></label>' +
        '<span class="note">고르면 바로 저장됩니다</span><span class="sp"></span>' +
        (open ? '<button class="wclose" data-act="prepDlNow">🔒 원티드 신청 닫기</button>' : '<button class="wopen" data-act="prepDlOpen">🔓 원티드 신청 다시 열기</button>') + '</div>' +
        (S.dlUndo && S.dlUndo.month === mk ? '<div class="bar" style="margin:4px 0 0"><button data-act="prepDlUndo">↩ 되돌리기</button><span class="note">방금 바꾼 것(' + esc(S.dlUndo.what) + ') 전으로: ' + esc(S.dlUndo.prev ? dlLabel(S.dlUndo.prev) + ' 마감' : '마감 없음') + '</span></div>' : '') +
        '<div class="note">마감 시각이 지나거나 [원티드 신청 닫기]를 누르면 신청 페이지의 [신청하기]가 닫히고 [모두의 원티드]만 보입니다 (서버에서도 막음). 닫히면 ②가 자동으로 완료(흐리게)로 바뀌고, 다시 열면 받는 중으로 돌아옵니다.</div>' : '');
    const inp = $('#prepDlIn');
    if (inp) inp.onchange = () => { if (!inp.value) return; const iso = new Date(inp.value).toISOString(); dlSet(iso, '마감 ' + dlLabel(iso) + '로 저장'); };
  }
  async function dlSet(iso, note, undo) {
    if (!S.prep) return;
    const mk = S.prep.month, prev = S.wishDl ? S.wishDl[mk] || null : null;
    try {
      await store.setDeadline(mk, iso); log('prep', mkLabel(mk) + ' 원티드 ' + note); toast(note);
      S.dlUndo = undo ? null : { month: mk, prev, what: note };   // 되돌리기 한 번 누르면 그 되돌리기는 지움
    }
    catch (e) { toast('저장하지 못했습니다: ' + e.message); }
    loadPrepDl();
  }
  function wishMsg(mk) {
    const dl = S.wishDl && S.wishDl[mk];
    return '[응급실] ' + mkLabel(mk) + ' 원티드 신청 받습니다.\n' +
      (dl ? '⏰ 마감: ' + dlLabel(dl) + '까지\n' : '') +
      '아래 링크에서 이름을 고르고 날짜·순위를 골라 보내 주세요. 모두의 원티드(겹치는 날)도 같이 볼 수 있어요.\n' + wishLink(mk) +
      '\n\n📱 링크를 연 뒤 홈 화면에 추가해 두면 다음 달부터 앱처럼 바로 열려요. (아이폰: 사파리 공유 버튼 → 홈 화면에 추가 / 안드로이드: 크롬 ⋮ → 홈 화면에 추가)';
  }

  async function loadPrepCount() {
    loadPrepDl();
    const box = $('#prepWishCount'); if (!box || !S.prep) return;
    let list;
    try { list = await store.inbox(S.prep.month); } catch (e) { box.textContent = '제출 현황을 불러오지 못했습니다: ' + e.message; return; }
    if (!document.body.contains(box)) return;
    const staff = S.prep.staff.filter(p => p.name);
    const got = {};   // 사람마다 마지막에 낸 것
    list.forEach(x => { const n = findStaffName(staff, String(x.name).trim()); if (n && (!got[n] || got[n].at < x.at)) got[n] = x; });
    const missing = staff.filter(p => !got[p.name]).map(p => p.name);
    const odd = list.filter(x => !findStaffName(staff, String(x.name).trim())).length;
    // 순위별: 날짜 수 / 글 / 없음
    const sum = x => {
      const it = x.items || [], no = r => it.some(i => i.kind === '없음' && +i.rank === r);
      const days = r => it.filter(i => Number(i.day) && +i.rank === r).length;
      const parts = [1, 2].map(r => no(r) ? r + '순위 없음' : days(r) ? r + '순위 ' + days(r) + '일' : r + '순위 -');
      parts.push(no(3) ? '3순위 없음' : it.some(i => i.kind === '글') ? '3순위 글' : '3순위 -');
      return { allNo: [1, 2, 3].every(no), text: parts.join(' · ') };
    };
    const rows = staff.filter(p => got[p.name]).map(p => Object.assign({ name: p.name }, sum(got[p.name])));
    const noN = rows.filter(r => r.allNo);
    box.innerHTML = '<b>제출 ' + rows.length + '명 / ' + staff.length + '명</b>' + (noN.length ? ' <span class="note">(그중 원티드 없음 ' + noN.length + '명: ' + noN.map(r => esc(r.name)).join(', ') + ')</span>' : '') +
      (odd ? ' · 명단에 없는 이름 ' + odd + '건' : '') +
      (missing.length && missing.length < staff.length ? '<br>아직 안 낸 사람: ' + missing.map(esc).join(', ') : '') +
      (rows.length ? '<details style="margin-top:4px"><summary style="cursor:pointer">사람별로 보기 (마지막에 낸 것)</summary><table class="list" style="max-width:560px"><tbody>' +
        rows.map(r => '<tr><td>' + esc(r.name) + '</td><td class="note">' + esc(r.allNo ? '원티드 없음' : r.text) + '</td></tr>').join('') +
        missing.map(n => '<tr><td>' + esc(n) + '</td><td class="lv-주의">아직 안 냄</td></tr>').join('') + '</tbody></table></details>' : '');
  }

  async function prepAction(act, el) {
    const P = S.prep;
    if (act === 'roleAdd') {
      const e = lc($('#roleEmail') && $('#roleEmail').value);
      if (!/^[^@\s]+@[^@\s]+$/.test(e)) { toast('아이디(이메일)를 정확히 적어 주세요.'); return; }
      return rolesSave(v => { if (v.managers.map(lc).indexOf(e) < 0) v.managers.push(e); }, '준비 담당자 추가: ' + e);
    }
    if (act === 'roleDel') { const i = Number(el.dataset.i); return rolesSave(v => { v.managers.splice(i, 1); }, '준비 담당자 빼기'); }
    if (act === 'prepSee') { S.tab = el.dataset.type; render(); return; }
    if (!canPrep()) { toast('관리자가 지정한 준비 담당자만 할 수 있습니다.'); return; }
    if (act === 'prepStart') {
      const nm = nextMonthLabel(), n = monthDays().length;
      const staff = [];
      TYPES.forEach(t => S.rosters[t].staff.forEach(p => {
        if (p.codes.slice(0, n).some(x => x === '출' || x === '역')) return;
        staff.push({ type: t, group: p.group || groupsOf(t)[0], role: p.role || '', name: p.name });
      }));
      S.prep = { month: nextMk(), startedBy: S.user, startedAt: new Date().toISOString(), staff, steps: { staff: null, wish: null, prev: null }, published: null, done: null };
      log('prep', nm + ' 근무표 준비 시작'); markDirty('prep'); render(); return;
    }
    if (!P) return;
    if (act === 'prepPhotos') { prepPhotoDialog(); return; }
    if (act === 'prepCurrent') { markCurrentFinal(); return; }
    if (act === 'prepStep') {
      const k = el.dataset.k, on = el.dataset.v === '1';
      P.steps[k] = on ? { by: S.user, at: new Date().toISOString() } : null;
      log('prep', '준비 단계 ' + k + (on ? ' 완료' : ' 취소')); markDirty('prep'); render();
    } else if (act === 'prepAdd') {
      const t = el.dataset.type;
      let at = P.staff.length; for (let i = P.staff.length - 1; i >= 0; i--) if (P.staff[i].type === t) { at = i + 1; break; }
      P.staff.splice(at, 0, { type: t, group: groupsOf(t)[groupsOf(t).length > 2 ? 2 : 0], role: '', name: '' });
      markDirty('prep'); render();
      const inp = document.querySelector('tr[data-pi="' + at + '"] input[data-f=name]'); if (inp) inp.focus();
    } else if (act === 'prepDel') {
      const i = Number(el.dataset.i), p = P.staff[i];
      if (p.name && !confirm(p.name + '을(를) 다음 달 명단에서 뺍니다.')) return;
      P.staff.splice(i, 1); log('prep', '다음 달 명단에서 빼기: ' + (p.name || '(빈 줄)')); markDirty('prep'); render();
    } else if (act === 'prepPublish') {
      const names = P.staff.filter(p => p.name).map(p => ({ type: p.type, name: p.name }));
      if (!names.length) { toast('명단이 비어 있습니다.'); return; }
      names.push({ seats: wishSeats(P.month, P.staff), at: new Date().toISOString() });   // 신청 화면의 ♥ 자리 (이름 없는 줄이라 명단에는 안 보임)
      busy('명단 올리는 중…');
      try { await store.publishNames(P.month, names, S.user); }
      catch (e) { idle(); toast('올리지 못했습니다: ' + e.message + ' (prep.sql을 돌렸는지 확인)'); return; }
      idle();
      P.published = { by: S.user, at: new Date().toISOString(), n: names.length };
      log('prep', mkLabel(P.month) + ' 원티드 명단 공개 (' + names.length + '명)'); markDirty('prep'); render();
      copyText(wishMsg(P.month), '명단을 공개하고 단톡방 문구를 복사했습니다.' + (S.wishDl && S.wishDl[P.month] ? '' : ' 마감 일시도 정해 주세요.'));
    } else if (act === 'prepDlNow') {
      dlSet(new Date().toISOString(), '원티드 신청 닫음');
    } else if (act === 'prepDlOpen') {
      dlSet(null, '원티드 신청 다시 엶 (마감 없음)');
    } else if (act === 'prepDlUndo') {
      const u = S.dlUndo; if (!u || u.month !== P.month) return;
      dlSet(u.prev, '되돌림: ' + (u.prev ? dlLabel(u.prev) + ' 마감' : '마감 없음'), true);
    } else if (act === 'prepSay') {
      const out = $('#prepSayOut'); const res = parseSay($('#prepSay').value, P.staff);
      S.prepSay = res.filter(r => !r.err);
      out.innerHTML = !res.length ? '<p class="note">적은 내용이 없습니다.</p>' :
        '<ul style="margin:6px 0">' + res.map(r => '<li>' + (r.err ? '<span class="lv-위반">' + esc(r.line) + ' → ' + esc(r.err) + '</span>' : esc(sayText(r, P.staff))) + '</li>').join('') + '</ul>' +
        (S.prepSay.length ? '<button class="primary" data-act="prepSayApply">' + S.prepSay.length + '건 넣기</button> <span class="note">넣은 뒤 표의 ✕로 지울 수 있습니다.</span>' : '');
    } else if (act === 'prepSayApply') {
      (S.prepSay || []).forEach(r => {
        const p = P.staff[r.i]; if (!p) return;
        if (r.kind === 'from') p.from = r.d; else if (r.kind === 'to') p.to = r.d;
        else if (r.kind === 'period') { p.from = r.a; p.to = r.b; }
        else (p.absent = p.absent || []).push({ a: r.a, b: r.b, code: r.code });
        log('prep', '다음 달 기간 입력: ' + sayText(r, P.staff));
      });
      S.prepSay = []; markDirty('prep'); render(); toast('넣었습니다.');
    } else if (act === 'prepPdel') {
      const p = P.staff[Number(el.dataset.i)], k = el.dataset.x; if (!p) return;
      if (k === 'from' || k === 'to') p[k] = ''; else (p.absent || []).splice(Number(k), 1);
      markDirty('prep'); render();
    } else if (act === 'prepGoWish') { S.tab = 'wish'; S.inboxMonth = P.month; render(); }
    else if (act === 'prepPaste') { S.tab = el.dataset.type; render(); pasteDialog(el.dataset.type); }
    else if (act === 'prepUndoMonth') undoNewMonth();
    else if (act === 'prepNewMonth') {
      const empty = P.staff.filter(p => !p.name).length;
      if (empty) { toast('이름이 빈 줄이 ' + empty + '개 있습니다. 채우거나 지워 주세요.'); return; }
      // 지금 달을 보관본으로 넘기기 전에: 공지를 안 했거나 공지 뒤 바뀌었으면 묻기
      if (isAdmin()) {
        let rs = null; try { rs = await store.noticeFull(monthKey()); S.ntc = { mk: monthKey(), t: Date.now(), rows: rs }; } catch (e) { rs = null; }
        const bad = rs ? TYPES.filter(t => { const s = ntcState(t); return s && s.st !== 'ok'; }) : [];
        if (bad.length) {
          const cm = S.config.month + '월';
          const never = bad.some(t => ntcState(t).st === 'no');
          const a = await ask('⚠ ' + cm + ' 근무표, ' + (never ? '공지를 아직 안 했어요' : '공지한 뒤에 바뀌었어요'),
            '다음 달로 넘어가면 ' + cm + ' 표는 보관본이 돼요. 넘어가기 전에 공지해 둘까요?' + ntcBoxes().replace('margin:0 0 10px', 'margin:8px 0 4px') +
            '<div class="note">깜빡했어도 나중에 [📢 공지하기] → 📦 ' + cm + ' 보관본으로 공지할 수 있어요.</div>',
            [bad.join('·') + ' 공지하고 시작', '그냥 시작', '취소']);
          if (a === 2) return;
          if (a === 0 && !(await ntcPub(bad, '다음 달 시작 전'))) return;
        }
      }
      const plan = P.staff.map(p => Object.assign({}, p));
      if (!(await newMonth(plan))) return;
      P.done = { by: S.user, at: new Date().toISOString(), from: S.lastArchived || '' }; markDirty('prep'); await flush();
      if (S.tab === 'todo') { render(); window.scrollTo(0, 0); }   // [⭐ 할 일]에서 눌렀으면 그 자리에서 다음 단계(원티드 넣기)로
      else { S.tab = 'prep'; render(); window.scrollTo(0, 0); startedGuide(P.month, P.done.from); }
    }
  }

  // ---------------------------------------------------------------- 설정
  // 'D@선임'처럼 @역할이 붙은 줄은 그 역할만 따로 (비우면 기본 줄 시간)
  const SHIFT_TIME_CODES = ['D', 'D@선임', 'D@차선임', 'C', 'C@선임', 'C@차선임', '1', '1비', 'E', 'E비', 'eE', 'LE', 'N', 'TS', '교', '정A', '정A@선임', '정A@차선임', '정P', '정P@선임', '정P@차선임'];
  const timeLabel = k => k.includes('@') ? '<span style="padding-left:14px">' + esc(k.split('@')[0]) + ' <span class="note">· ' + esc(k.split('@')[1]) + '만</span></span>' : '<b>' + esc(k) + '</b>' + (SHIFT_TIME_CODES.includes(k + '@선임') ? ' <span class="note">(그 외)</span>' : '');
  const NEED_ROWS = [['rnDay', 'RN 낮번'], ['rnEve', 'RN 초번'], ['rnEveMin', 'RN 초번 최소 허용'], ['rnNight', 'RN 밤번'], ['rnNightMin', 'RN 밤번 최소 허용'], ['anDay', 'AN 낮번 최소'], ['anEve', 'AN 초번'], ['anNight', 'AN 밤번']];
  function settingsView() {
    const c = S.config, days = monthDays();
    let h = '<div class="card"><h2>이번 달</h2><div class="bar">' +
      '<label>연도 <input data-s="year" type="number" value="' + c.year + '" style="width:90px"></label>' +
      '<label>월 <input data-s="month" type="number" min="1" max="12" value="' + c.month + '" style="width:70px"></label>' +
      '<label>추가 휴무 <input data-s="extraOff" type="number" value="' + (c.extraOff || 0) + '" style="width:70px"></label>' +
      '<span class="note">휴무 기준 = 휴일 ' + days.filter(x => x.holiday).length + '일 + 추가 ' + (c.extraOff || 0) + ' = <b>' + offTargetOf(days) + '개</b></span></div>' +
      '<p class="note">연도·월을 바로 바꾸면 날짜만 바뀝니다. 다음 달 근무표를 새로 시작할 때는 아래 [다음 달 시작]을 쓰세요.</p></div>';
    h += '<div class="card"><h2>필요 인원</h2><table class="list" style="max-width:420px"><thead><tr><th>근무</th><th>평일</th><th>휴일</th></tr></thead><tbody>' +
      NEED_ROWS.map(([k, l]) => '<tr><td>' + l + '</td>' + [0, 1].map(i => '<td><input data-need="' + k + '" data-h="' + i + '" type="number" value="' + ((c.need[k] || c.need.rnNight)[i]) + '"></td>').join('') + '</tr>').join('') +
      '</tbody></table></div>';
    const tm = c.times || {};
    h += '<div class="card"><h2>근무 시간 (신청 화면 [📆 내 근무 캘린더에 넣기]용)</h2>' +
      '<p class="note">간호사가 내 근무를 휴대폰 캘린더에 넣을 때 쓰는 시각입니다. 비워 둔 근무는 하루 종일 일정으로 들어갑니다. 밤번처럼 다음 날 끝나면 끝 시각이 시작보다 이르게 적으면 됩니다. "· 선임만" 줄은 명단에서 선임·차선임인 사람에게만 쓰이고, 비워 두면 위의 기본 시간이 쓰입니다. 고친 뒤 근무표 탭의 [📢 공지하기]를 다시 눌러야 신청 화면에 반영됩니다.</p>' +
      '<table class="list" style="max-width:420px"><thead><tr><th>근무</th><th>시작</th><th>끝</th></tr></thead><tbody>' +
      SHIFT_TIME_CODES.map(k => '<tr><td>' + timeLabel(k) + '</td>' + [0, 1].map(i => '<td><input type="time" data-time="' + esc(k) + '" data-h="' + i + '" value="' + esc((tm[k] || [])[i] || '') + '"></td>').join('') + '</tr>').join('') +
      '</tbody></table></div>';
    const autoHol = KR_HOLIDAYS[c.year] || {}, mm2 = String(c.month).padStart(2, '0');
    const autoList = Object.keys(autoHol).filter(k => k.slice(0, 2) === mm2).map(k => c.month + '/' + (+k.slice(3)) + '(' + WEEKDAY_KO[new Date(c.year, c.month - 1, +k.slice(3)).getDay()] + ') ' + autoHol[k]);
    h += '<div class="card"><h2>공휴일</h2>' +
      (holTableHas(c.year)
        ? '<p class="note">토·일과 <b>대한민국 공휴일(대체공휴일·선거일 포함)은 자동</b>으로 휴일입니다 (한국천문연구원 월력 자료). 이번 달 자동 공휴일: <b>' + (autoList.length ? esc(autoList.join(', ')) : '없음') + '</b></p>'
        : '<p class="lv-위반" style="padding:6px 8px;border-radius:6px">⚠ ' + c.year + '년 공휴일 자료가 사이트에 없습니다. 이 달의 공휴일(설·추석·대체공휴일 등)을 아래에 직접 넣거나, 관리자에게 자료 추가를 요청하세요.</p>') +
      ((c.workdays || []).length ? '<p class="note">평일로 바꾼 날: <b>' + esc(c.workdays.slice().sort().join(', ')) + '</b> (근무표 날짜 아래 "평일✎" 칸을 다시 누르면 원래대로)</p>' : '') +
      '<p class="note">휴일↔평일은 <b>RN·AN 근무표 날짜 아래 "휴일/평일" 칸을 눌러</b> 바로 바꿀 수 있습니다. 아래 표는 <b>추가</b> 휴일(임시공휴일·병원 지정 휴일 등) 목록입니다.</p><table class="list" style="max-width:520px"><thead><tr><th>날짜 (2026-12-25)</th><th>이름</th><th></th></tr></thead><tbody>' +
      (c.holidays || []).map((x, i) => '<tr><td><input data-hol="date" data-i="' + i + '" value="' + esc(x.date) + '"></td><td><input data-hol="name" data-i="' + i + '" value="' + esc(x.name) + '"></td><td><button class="danger" data-act="delHoliday" data-i="' + i + '">삭제</button></td></tr>').join('') +
      '</tbody></table><div class="bar" style="margin-top:8px"><button data-act="addHoliday">공휴일 추가</button></div></div>';
    h += askCard();
    h += '<div class="card"><h2>다음 달 시작</h2><p class="note">지금 근무표를 보관하고, 같은 인원으로 다음 달 빈 근무표를 만듭니다. 이번 달 마지막 5일은 다음 달 "전월 말"로 옮겨지고, 원티드 표는 비워집니다 (보관됨).</p>' +
      '<button data-act="newMonth">' + (c.month === 12 ? c.year + 1 + '년 1' : c.year + '년 ' + (c.month + 1)) + '월 근무표 시작</button></div>';
    h += '<div class="card"><h2>데이터 백업·가져오기</h2><p class="note">백업 파일에는 이름과 근무가 들어 있습니다. 공용 PC나 인터넷에 올리지 마세요.</p><div class="bar">' +
      '<button data-act="exportJson">백업 파일 내려받기</button><button data-act="importJson">백업 파일로 덮어쓰기</button>' +
      '<input type="file" id="importFile" accept=".json,application/json" class="hidden"></div></div>';
    setTimeout(() => { const f = $('#importFile'); if (f) f.onchange = importJson; }, 0);
    return h;
  }
  function onSettingChange(t) {
    const c = S.config;
    if (t.dataset.s) { c[t.dataset.s] = Number(t.value) || 0; log('config', '설정 ' + t.dataset.s + ' = ' + t.value); }
    else if (t.dataset.need) { const k = t.dataset.need; c.need[k] = (c.need[k] || c.need.rnNight).slice(); c.need[k][Number(t.dataset.h)] = Number(t.value) || 0; log('config', '필요 인원 ' + k + ' = ' + c.need[k].join('/')); }
    else if (t.dataset.hol) { c.holidays[Number(t.dataset.i)][t.dataset.hol] = t.value.trim(); }
    else if (t.dataset.time) {
      const k = t.dataset.time; c.times = Object.assign({}, c.times || {});
      const v = (c.times[k] || ['', '']).slice(); v[Number(t.dataset.h)] = t.value || '';
      if (v[0] || v[1]) c.times[k] = v; else delete c.times[k];
      log('config', '근무 시간 ' + k + ' = ' + (v[0] || '-') + '~' + (v[1] || '-'));
    }
    else return;
    markDirty('config'); S.check = {}; render();
  }

  // plan: [다음 달 준비]에서 고친 명단 [{type, group, role, name}] — 있으면 그 명단·순서로 새 근무표를 만듦
  async function newMonth(plan) {
    const c = S.config;
    const ny = c.month === 12 ? c.year + 1 : c.year, nm = c.month === 12 ? 1 : c.month + 1;
    if (!confirm(c.year + '년 ' + c.month + '월 근무표를 보관하고 ' + ny + '년 ' + nm + '월 근무표를 새로 만듭니다.' + (plan ? ' (다음 달 준비 명단 ' + plan.length + '명으로)' : '') + ' 계속할까요?')) return false;
    await flush();
    await snapshot(c.year + '년 ' + c.month + '월 → 다음 달 시작 직전');
    const n = monthDays().length;
    const mk = monthKey();
    busy('다음 달 준비 중…');
    try {
      // 보관본: 이미 있으면 (전에 시작했다 되돌린 경우 등) 지금 것으로 덮어씀. 못 남기면 시작하지 않음
      const keep = async (key, value) => {
        try { await store.save(key, value, null, S.user); }
        catch (e) { if (!e.conflict) throw e; const row = await store.load(key); await store.save(key, value, row ? row.at : null, S.user); }
      };
      for (const t of TYPES) await keep('archive:' + mk + ':' + t, S.rosters[t]);
      const autoMiss = await missAuto(mk);   // 끝난 달 근무표와 다른 원티드를 미반영 기록에 자동으로 쌓음 (되돌리기 때 같이 지움)
      await keep('archive:' + mk + ':wishes', { list: S.wishes });
      await keep('archive:' + mk + ':config', { year: c.year, month: c.month, extraOff: c.extraOff || 0 });
      if (S.prep) await keep('archive:' + mk + ':prep', S.prep);
      S.lastArchived = mk;
      TYPES.forEach(t => {
        const ro = S.rosters[t];
        ro.month = ny + '-' + String(nm).padStart(2, '0');
        ro.staff = ro.staff.filter(p => !p.codes.slice(0, n).some(x => x === '출' || x === '역'));   // 전출·전역한 사람은 뺌
        ro.staff.forEach(p => {
          p.prev = p.codes.slice(n - 5, n).map(x => (x === '입' ? '' : x));
          p.codes = Array(31).fill(''); p.meta = Array(31).fill('');
        });
      });
      if (plan && plan.length) {
        const pool = staffAll();
        TYPES.forEach(t => {
          S.rosters[t].staff = plan.filter(x => x.type === t && String(x.name || '').trim()).map(x => {
            const p = pool.find(o => o.name === x.name) || { prev: ['', '', '', '', ''], codes: Array(31).fill(''), meta: Array(31).fill('') };
            p.name = x.name; p.group = x.group; p.role = x.role || '';
            const nd = new Date(ny, nm, 0).getDate(), fix = (d, code) => { if (d >= 1 && d <= nd) { p.codes[d - 1] = code; p.meta[d - 1] = ''; } };
            (x.absent || []).forEach(r => { for (let d = r.a; d <= r.b; d++) fix(d, r.code); });
            if (x.from > 1) fix(Number(x.from), '입');
            if (x.to && x.to < nd) fix(Number(x.to) + 1, '출');
            return p;
          });
        });
      }
      S.wishes = []; c.year = ny; c.month = nm; c.extraOff = 0;
      c.started = { from: mk, to: mkOf(ny, nm), at: new Date().toISOString(), by: S.user, missIds: autoMiss };
      ['config', 'RN', 'AN', 'wishes'].forEach(k => { S.dirty[k] = true; });
    } catch (e) { toast('시작하지 못했습니다 (지금 표는 그대로): ' + e.message); return false; } finally { idle(); }
    await flush();
    log('config', ny + '년 ' + nm + '월 근무표 시작 (' + mk + ' 보관)');
    S.check = {};
    if (!plan) { S.tab = 'RN'; render(); toast(ny + '년 ' + nm + '월 근무표를 만들었습니다. 전입자는 [인원 편집]으로 추가하세요.'); }
    return true;
  }

  // ④를 누른 직후 안내: 화면이 갑자기 바뀌어 당황하지 않게 무엇이 바뀌었는지와 다음 할 일을 보여 줌
  function startedGuide(to, from) {
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(460px,94vw)"><h2>✓ ' + esc(mkLabel(to)) + ' 근무표를 만들었습니다</h2>' +
      '<p>이제 화면 맨 위 달이 <b>' + esc(mkLabel(to)) + '</b>로 바뀌었습니다.</p>' +
      '<ul style="margin:6px 0 10px 18px;padding:0;line-height:1.7">' +
      '<li><b>RN·AN 탭</b>: ' + esc(mkLabel(to)) + ' 빈 근무표 (① 명단으로 만듦)</li>' +
      '<li><b>원티드 탭</b>: 받은 원티드를 표에 넣고 자동 편성</li>' +
      (from ? '<li>' + esc(mkLabel(from)) + ' 표·원티드는 보관했습니다. 잘못 눌렀으면 <b>다음 달 준비</b> 탭 맨 위 <b>[↩ 되돌리기]</b></li>' : '') +
      '<li>다음 달 준비 탭은 이제 그다음 달용입니다. 지금 바로 시작할 필요는 없습니다.</li></ul>' +
      '<div class="bar"><button class="primary" data-g="wish">원티드 탭으로</button><button data-g="stay">여기 머무르기</button></div></div>';
    document.body.appendChild(el);
    el.onclick = e => {
      const g = e.target.dataset && e.target.dataset.g;
      if (!g && e.target !== el) return;
      el.remove();
      if (g === 'wish') { S.tab = 'wish'; S.inboxMonth = to; S.inboxPicked = true; render(); }
    };
  }

  // ④를 되돌리기: 시작할 때 보관한 지난달 RN·AN·원티드·월 설정으로 돌아감 (지금 표는 버전 기록에 남김)
  async function undoNewMonth() {
    const U = undoInfo(), from = U && U.from; if (!from) return;
    const c = S.config, cur = c.year + '년 ' + c.month + '월', curMk = monthKey();
    if (!confirm(cur + ' 근무표를 시작하기 전으로 되돌립니다.\n\n· RN·AN 근무표와 원티드 표가 보관해 둔 ' + mkLabel(from) + ' 것으로 바뀝니다.\n· 지금 ' + cur + ' 표는 [버전 기록]에 남겨 두니 나중에 다시 꺼낼 수 있습니다.\n· 다음 달 준비 ①~③은 그대로 둡니다.\n\n되돌릴까요?')) return;
    busy('되돌리는 중…');
    try {
      await flush();
      await snapshot(cur + ' → ' + mkLabel(from) + '로 되돌리기 직전');
      const rows = {};
      for (const k of TYPES.concat(['wishes', 'config', 'prep'])) rows[k] = await store.load('archive:' + from + ':' + k).catch(() => null);
      if (TYPES.some(t => !rows[t] || !rows[t].value)) throw new Error(mkLabel(from) + ' 보관본을 찾지 못했습니다');
      TYPES.forEach(t => { S.rosters[t] = rows[t].value; S.dirty[t] = true; });
      S.wishes = rows.wishes && rows.wishes.value && Array.isArray(rows.wishes.value.list) ? rows.wishes.value.list : []; S.dirty.wishes = true;
      c.year = Number(from.slice(0, 4)); c.month = Number(from.slice(5));
      if (rows.config && rows.config.value) c.extraOff = rows.config.value.extraOff || 0;
      const ids = (c.started && c.started.missIds) || [];
      if (ids.length) {
        try { await missSave(list => { for (let j = list.length - 1; j >= 0; j--) if (ids.indexOf(list[j].id) >= 0) list.splice(j, 1); }); } catch (e) { toast('자동 미반영 기록은 지우지 못했습니다: ' + e.message); }
        S.wishes.forEach(w => { if (ids.indexOf(w.id) >= 0) delete w.miss; });
      }
      delete c.started; S.archGuess = null; S.archChecked = curMk;
      S.dirty.config = true;
      // 다음 달 준비 되살리기: 보관본이 있으면 그것으로, 없으면 (그 뒤 새 준비를 시작한 경우) 되돌린 달의 준비로 고쳐 씀
      const P = S.prep;
      if (rows.prep && rows.prep.value && rows.prep.value.month === curMk) S.prep = Object.assign(rows.prep.value, { done: null });
      else if (P && P.month === curMk) P.done = null;
      else if (P) {
        const t = { by: S.user, at: new Date().toISOString() };
        P.month = curMk; P.done = null; P.steps = Object.assign({}, P.steps, { staff: P.steps && P.steps.staff || t, prev: P.steps && P.steps.prev || t });   // ④는 ①·③이 끝나야 눌렸으므로
      }
      if (S.prep) markDirty('prep');
      await flush();
      log('config', cur + ' 시작을 되돌려 ' + mkLabel(from) + ' 근무표로 돌아감');
      S.check = {}; render();
      toast(mkLabel(from) + ' 근무표로 되돌렸습니다. 준비가 끝나면 ④를 다시 누르세요.');
    } catch (e) { toast('되돌리지 못했습니다: ' + e.message); } finally { idle(); }
  }

  function download(name, blob) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const stamp = () => { const d = new Date(), p = x => String(x).padStart(2, '0'); return String(d.getFullYear()).slice(-2) + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()); };

  function exportJson() {
    const data = { format: 'afch-roster-1', config: S.config, rosters: S.rosters, wishes: S.wishes };
    download('근무표 백업 ' + monthKey() + ' ' + stamp() + '.json', new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  }
  function importJson(e) {
    const file = e.target.files[0]; if (!file) return;
    const rd = new FileReader();
    rd.onload = async () => {
      let data;
      try { data = JSON.parse(String(rd.result).replace(/^﻿/, '')); } catch (err) { alert('파일을 읽지 못했습니다: ' + err.message); return; }
      if (data.format !== 'afch-roster-1' || !data.config || !data.rosters) { alert('근무표 백업 파일이 아닙니다.'); return; }
      if (!confirm('지금 저장된 설정·RN·AN·원티드를 이 파일 내용으로 바꿉니다. 계속할까요?\n(지금 상태는 버전으로 자동 저장됩니다)')) return;
      if (S.config && S.rosters.RN) await snapshot('백업 덮어쓰기 직전');
      S.config = data.config; S.rosters = { RN: data.rosters.RN || { staff: [] }, AN: data.rosters.AN || { staff: [] } };
      TYPES.forEach(t => normalizeRoster(S.rosters[t]));
      S.wishes = (data.wishes && data.wishes.list) || data.wishes || [];
      ['config', 'RN', 'AN', 'wishes'].forEach(k => { S.dirty[k] = true; });
      await flush(); log('config', '백업 파일 가져오기: ' + file.name);
      S.check = {}; render(); toast('가져왔습니다.');
    };
    rd.readAsText(file, 'utf-8');
  }

  // ---------------------------------------------------------------- 변경 기록
  async function logView() {
    try {
      const l = await store.logs(300);
      if (S.tab !== 'log') return;
      $('#view').innerHTML = '<div class="card"><h2>변경 기록 (최근 300건)</h2><table class="list"><thead><tr><th style="width:150px">시각</th><th style="width:160px">누가</th><th style="width:80px">어디</th><th>내용</th></tr></thead><tbody>' +
        l.map(x => '<tr><td>' + esc(new Date(x.at).toLocaleString('ko-KR')) + '</td><td>' + esc(x.by) + '</td><td>' + esc(x.key) + '</td><td>' + esc(x.note) + '</td></tr>').join('') +
        '</tbody></table></div>';
    } catch (e) { $('#view').innerHTML = '<div class="card err">기록을 불러오지 못했습니다: ' + esc(e.message) + '</div>'; }
  }

  // ---------------------------------------------------------------- xlsx
  // xlsx: [내려받기만] / [내려받고 메일 보내기]
  const MAIL_DEFAULT = 'afch86@mnd.go.kr';
  function exportXlsx() {
    if (!window.XLSX) { alert('xlsx 도구를 불러오지 못했습니다.'); return; }
    closePicker();
    const el = document.createElement('div');
    el.className = 'overlay'; el.style.zIndex = 65;
    el.innerHTML = '<div class="box" style="text-align:left;width:min(460px,94vw)">' +
      '<h2 style="margin:0 0 6px;font-size:16px">xlsx 내려받기</h2>' +
      '<p class="note" style="margin:0 0 10px">RN·AN·원티드·검사결과·편성 로직 5개 탭이 든 파일입니다.<br>문제 칸은 빨강(위반)·주황(주의)으로 나오고, 이유는 오른쪽 끝에 적힙니다. 엑셀에서 근무를 고치면 위반·통계·인원수·원티드 결과가 바로 바뀝니다. (파일을 열고 [편집 사용]을 눌러 주세요)</p>' +
      '<label style="display:block;margin-bottom:4px"><b>메일 받는 주소</b> <span class="note">(여러 명은 쉼표로)</span></label>' +
      '<input id="mailTo" type="text" value="' + esc(MAIL_DEFAULT) + '" style="width:100%" autocomplete="email">' +
      '<div class="err" id="mailErr"></div>' +
      '<div class="bar" style="margin:14px 0 0;justify-content:flex-end">' +
      '<button data-b="close">닫기</button><button data-b="dl">내려받기만</button><button class="primary" data-b="mail">내려받고 메일 보내기</button></div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', async e => {
      const b = e.target.closest('button[data-b]'); if (!b) return;
      if (b.dataset.b === 'close') { el.remove(); return; }
      if (b.dataset.b === 'dl') {
        b.disabled = true;
        try { const x = await buildXlsx(); xlsxSave(x); log('config', 'xlsx 내려받기: ' + x.name); el.remove(); }
        catch (err) { b.disabled = false; $('#mailErr').textContent = '엑셀 파일을 만들지 못했습니다: ' + err.message; }
        return;
      }
      const to = $('#mailTo').value.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
      if (!to.length || to.length > 5 || !to.every(s => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s))) { $('#mailErr').textContent = '메일 주소를 확인해 주세요. (최대 5개, 쉼표로 구분)'; return; }
      if (store.local) { $('#mailErr').textContent = '시험 모드(이 PC에만 저장)에서는 메일을 보낼 수 없습니다.'; return; }
      el.querySelectorAll('button').forEach(x => { x.disabled = true; });
      let x;
      try { x = await buildXlsx(); } catch (err) { el.querySelectorAll('button').forEach(z => { z.disabled = false; }); $('#mailErr').textContent = '엑셀 파일을 만들지 못했습니다: ' + err.message; return; }
      xlsxSave(x);
      busy('메일 보내는 중…', to.join(', '));
      try {
        const file = x.b64;
        const subject = x.name.replace(/\.xlsx$/, '');
        const body = S.config.year % 100 + '년 ' + S.config.month + '월 응급실 간호 근무표를 보내드립니다.\n\n첨부: ' + x.name +
          ' (RN·AN 근무표 + 검사결과 + 편성 로직 탭)\n규칙 검사: 위반 ' + x.hard + '건, 주의 ' + x.warn + '건\n\n보낸 사람: ' + S.user + ' (응급실 근무표 홈페이지)';
        const { data, error } = await store.sb.functions.invoke('send-roster', { body: { to, subject, body, filename: x.name, file } });
        if (error) throw error;
        if (!data || !data.ok) throw new Error((data && data.error) || '알 수 없는 오류');
        log('config', 'xlsx 메일 발송 → ' + to.join(', ') + ' (' + x.name + ')');
        el.remove(); toast(to.join(', ') + ' 로 보냈습니다.');
      } catch (err) {
        let m = String((err && err.message) || err);
        if (err && err.context && err.context.json) { try { const j = await err.context.json(); m = j.error || j.message || m; } catch (z) { /* 무시 */ } }
        $('#mailErr').innerHTML = '파일은 내려받았지만 메일은 보내지 못했습니다.<br><span class="note">' + esc(m) +
          (/not found|404|failed to send a request/i.test(m) ? ' — 메일 보내기 설정(Supabase 함수)이 아직 안 됐을 수 있습니다. 관리자에게 알려 주세요.' : '') + '</span>';
        el.querySelectorAll('button').forEach(z => { z.disabled = false; });
      } finally { idle(); }
    });
  }

  // ---------- 엑셀 실시간 검사: core.js checkRoster와 같은 규칙을 엑셀 수식으로 (규칙을 바꾸면 여기도 같이) ----------
  // 묶음 상수 {"D","C"}은 쓰지 말 것: 한셀이 첫 글자만 세거나 0으로 셈. 하나씩 세어 더하거나 OR로 비교
  const xlSum = (a, f) => '(' + a.map(x => f('"' + String(x).replace(/"/g, '""') + '"')).join('+') + ')';
  const xlAny = (cell, a) => 'OR(' + a.map(x => cell + '&""="' + String(x).replace(/"/g, '""') + '"').join(',') + ')';
  const xlCodes = code => { const l = CODE_LIST.filter(c => matchShift(c, code)); return l.length ? l : [code]; };
  function xlsxLive(type, inp, ci, o) {
    const col = XLSX.utils.encode_col, nD = inp.days.length, N = 5 + nD, { c0, sc, r0, r1 } = o;
    const kc = sc + 9, vc = kc + N + 1, jc = vc + nD + 1, ex = jc + nD + 1;   // 순서값 · 위반 · 주의 · 사람별 계산 열
    const [cEl, cHol, nv, nj, fv, fj] = [0, 1, 2, 3, 4, 5].map(i => ex + i), S1 = r0 + 1, S2 = r1 + 1;
    const AND = a => 'AND(' + a.join(',') + ')', OR = a => (a.length ? 'OR(' + a.join(',') + ')' : 'FALSE'), NOT = x => 'NOT(' + x + ')';
    const join = list => list.map(([rule, f]) => 'IF(' + f + ',"' + rule + ', ","")').join('&') || '""';
    const trim = c => 'IF(' + c + '="","",LEFT(' + c + ',LEN(' + c + ')-2))';
    const S = (v, f) => ({ t: 's', v, f }), Z = (v, f) => ({ t: 'n', v, f });
    // 지금(내려받을 때) 값: 홈페이지 검사 결과를 같은 순서로 적음
    const text = (found, level, rules) => rules.map(r => r[0]).filter(r => (found || []).some(f => f.level === level && f.rule === r)).map(r => r + ', ').join('');
    const cut = s => s.replace(/, $/, '');
    const works = Object.keys(RANK), maxN = maxNights(type), all9 = DAY_CODES.concat(EVE_CODES, ['N']);
    const person = (k, rg, hol, okBlank, offBad) => {
      const p = inp.staff[k], R = r0 + k + 1, seq = p.prev.concat(p.codes), hidden = [];
      const cell = t => col(3 + t) + R, has = t => t >= 0 && t < N, K = t => col(kc + t) + R;
      const eq = (t, v) => (has(t) ? cell(t) + '="' + v + '"' : 'FALSE'), any = (t, l) => (has(t) ? xlAny(cell(t), l) : 'FALSE');
      const W = t => (has(t) ? K(t) + '>0' : 'FALSE'), NN = t => (has(t) ? K(t) + '=5' : 'FALSE');
      const E = t => (has(t) ? 'AND(' + K(t) + '>1,' + K(t) + '<5)' : 'FALSE'), D = t => any(t, DAY_CODES);
      const span = (fn, t, n) => Array(n).fill(0).map((x, i) => fn(t - i));
      for (let t = 0; t < N; t++) hidden.push({ c: kc + t, cell: Z(rankOf(seq[t] || ''), [1, 2, 3, 4, 5].reduceRight((s, r) => 'IF(' + xlAny(cell(t), works.filter(c => RANK[c] === r)) + ',' + r + ',' + s + ')', '0')) });
      const prefs = inp.prefs.filter(w => w.name === p.name), offReq = d => prefs.some(w => w.d === d && w.kind !== '금지' && w.code === '휴');
      const req = t => (has(t) && t >= 5 ? OR([any(t, REQ_LEAVE)].concat(offReq(t - 5) ? [AND([cell(t) + '<>""', NOT(W(t))])] : [])) : 'FALSE');
      const excs = inp.excepts.filter(e => sameName(p.name, e.name)), m0 = col(c0) + R, mE = col(c0 + nD - 1) + R;
      let sumV = [], sumJ = [], txtV = '', txtJ = '';
      for (let d = 0; d < nD; d++) {
        const t = d + 5, h = col(c0 + d) + '$4="휴일"', off1 = AND([eq(t, '휴'), W(t - 1), W(t + 1)]), long = AND(span(W, t - 1, 4));
        const V = [
          ['연속 휴무', AND(span(x => eq(x, '휴'), t, 4).concat(NOT(eq(t - 4, '휴'))))],
          ['초번 후 하루 휴무', AND([E(t - 2), cell(t - 1) + '<>""', NOT(W(t - 1)), D(t)])],
          ['초번 후 휴무', AND([W(t), NOT(NN(t)), OR([AND(span(E, t - 1, 3).concat(NOT(E(t)))), AND(span(E, t - 2, 3).concat(NOT(E(t - 1))))])])],
          ['연속 근무', AND(span(W, t, 6).concat(NOT(W(t - 6))))],
          ['밤번 간격', AND([NN(t), NOT(NN(t - 1)), OR(span(NN, t - 2, 4))])],
          ['연속 밤번', AND(span(NN, t, maxN + 1).concat(NOT(NN(t - maxN - 1))))],
          ['순방향', AND([W(t), W(t - 1), K(t) + '<' + K(t - 1)])],
          ['밤번 후 휴무', AND([W(t), OR([AND([NN(t - 1), NOT(NN(t))]), AND([NN(t - 2), NOT(NN(t - 1))])])])],
          ['3N 후 휴무', AND([W(t), NOT(NN(t - 2))].concat(span(NN, t - 3, 3)))],
          ['연속 근무 후 휴무', AND([off1, long])],
        ];
        if (d < nD - 1) V.push(['전입 전 근무', AND([W(t), 'COUNTIF(' + col(c0 + d + 1) + R + ':$' + mE + ',"입")>0'].concat(d ? ['COUNTIF($' + m0 + ':' + col(c0 + d - 1) + R + ',"입")=0'] : []))]);
        if (d) V.push(['전출·전역 후 근무', AND([W(t), xlSum(['출', '역'], x => 'COUNTIF($' + m0 + ':' + col(c0 + d - 1) + R + ',' + x + ')') + '>0'])]);
        V.push(['장교 낮번 전용', AND(['OR($B' + R + '="선임",$B' + R + '="차선임")', K(t) + '>1'])]);
        const ex1 = excs.filter(e => e.d === d);
        if (ex1.length) V.push(['개인 예외 근무', AND([any(t, all9.concat('휴')), OR(ex1.map(e => NOT(any(t, xlCodes(e.allowed)))))])]);
        const before = fn => OR([AND([fn(t), req(t + 1)])].concat(d === 0 ? [AND([fn(4), req(5)])] : []));
        V.push(['리퀘스트 전날 밤번', before(NN)]);
        // 4일보다 짧은 근무 묶음: 첫날(전월에서 이어지면 1일)에 표시
        const short = [];
        for (let b = 0; b <= (d ? 0 : 2); b++) for (let f = 0; b + f <= 2; f++) if (has(t + f + 1)) short.push(AND([eq(t - b - 1, '휴'), eq(t + f + 1, '휴')].concat(span(W, t + f, b + f + 1))));
        const J = [];
        if (maxN === 3) J.push(['3N', AND(span(NN, t, 3).concat(NOT(NN(t - 3))))]);
        if (d < nD - 1) J.push(['1N', AND([NN(t), NOT(NN(t - 1)), NOT(NN(t + 1))])]);
        J.push(['콜대기 후 데이', AND([any(t - 1, ['1비', 'E비']), D(t)])], ['짧은 연속 근무', OR(short)], ['근무 사이 휴무', AND([off1, NOT(long)])],
          ['평일 코드', AND([NOT(h), any(t, ['1', '1비', 'E비'])])], ['휴일 코드', AND([h, any(t, ['D', 'C'])])], ['리퀘스트 전날 초번', before(E)]);
        const w1 = prefs.filter(w => w.d === d);
        if (w1.length) J.push(['원티드 미반영', AND([cell(t) + '<>""', OR(w1.map(w => (w.kind === '금지' ? any(t, xlCodes(w.code)) : NOT(any(t, xlCodes(w.code))))))])]);
        const f = ci.cell[k + ':' + d], tv = text(f, '위반', V), tj = text(f, '주의', J), A1 = col(vc + d) + R, A2 = col(jc + d) + R;
        hidden.push({ c: vc + d, cell: S(tv, join(V)) }, { c: jc + d, cell: S(tj, join(J)) });
        sumV.push('IF(' + A1 + '="","","' + (d + 1) + '일 "&' + A1 + ')'); sumJ.push('IF(' + A2 + '="","","' + (d + 1) + '일 "&' + A2 + ')');
        if (tv) txtV += (d + 1) + '일 ' + tv; if (tj) txtJ += (d + 1) + '일 ' + tj;
      }
      // 사람별: 휴무 개수·일직·밤번 균등·휴일 근무 균등·빈 칸
      const c = (n, a) => '$' + col(n) + (a ? '$' + S1 + ':$' + col(n) + '$' + S2 : R), noN = noNightByException(p, inp.excepts, nD);
      const full = 'COUNTBLANK(' + rg + ')<=' + okBlank, EL = c(cEl, 1), nOf = c(sc + 2, 1), hOf = c(cHol, 1), grp = '$A$' + S1 + ':$A$' + S2;
      const isEl = p.role !== '선임' && p.role !== '차선임' && p.group !== '실습' && !p.codes.some(x => ['입', '출', '역', '파'].indexOf(x) >= 0) && !noN && isActiveMonth(p.codes);
      hidden.push({ c: cEl, cell: Z(isEl ? 1 : 0, noN ? '0' : 'IF(' + AND(['$B' + R + '<>"선임"', '$B' + R + '<>"차선임"', '$A' + R + '<>"실습"', xlSum(['입', '출', '역', '파'], x => 'COUNTIF(' + rg + ',' + x + ')') + '=0', 'COUNTBLANK(' + rg + ')+COUNTIF(' + rg + ',"휴")+COUNTIF(' + K(5) + ':' + K(N - 1) + ',">0")>0']) + ',1,0)') });
      hidden.push({ c: cHol, cell: Z(p.codes.filter((x, d) => inp.days[d].holiday && isHolidayWork(x)).length, xlSum(all9, x => 'COUNTIFS(' + rg + ',' + x + ',' + hol + ',"휴일")')) });
      const mx = (v, g) => 'SUMPRODUCT(MAX(' + EL + '*' + v + (g ? '*(' + grp + '=$A' + R + ')' : '') + '))', mn = (v, g) => '(99-SUMPRODUCT(MAX(' + EL + '*(99-' + v + ')' + (g ? '*(' + grp + '=$A' + R + ')' : '') + ')))';
      const even = (n, v, gap, g) => AND([c(cEl) + '=1', mx(v, g) + '-' + mn(v, g) + '>=' + gap, OR([n + '=' + mx(v, g), n + '=' + mn(v, g)])]);
      const nV = [['휴무 개수', offBad]], nJ = [['빈 칸', NOT(full)]];
      const duty = inp.duty.find(x => sameName(p.name, x.name));
      if (duty) {
        const n = xlSum(DAY_CODES, x => 'COUNTIFS(' + rg + ',' + x + ',' + hol + ',"휴일")');
        nV.push(['일직 횟수', AND([full, OR([n + '<' + duty.base, n + '>' + duty.max])])]); nJ.push(['일직 횟수', AND([full, n + '>' + duty.base, n + '<=' + duty.max])]);
      }
      nV.push(['밤번 균등', even(c(sc + 2), nOf, 2)]); nJ.push(['휴일 근무 균등', even(c(cHol), hOf, HOLI_GAP, true)]);
      const f = ci.name[k], a = text(f, '위반', nV), b = text(f, '주의', nJ), q = n => col(n) + R;
      hidden.push({ c: nv, cell: S(a, join(nV)) }, { c: nj, cell: S(b, join(nJ)) }, { c: fv, cell: S(a + txtV, q(nv) + '&' + sumV.join('&')) }, { c: fj, cell: S(b + txtJ, q(nj) + '&' + sumJ.join('&')) });
      return { hidden, v: { v: cut(a + txtV), f: trim(q(fv)) }, j: { v: cut(b + txtJ), f: trim(q(fj)) } };
    };
    // 날짜별 인원·구성
    const day = (() => {
      const hidden = [], nd = inp.need, R = r1 + 2, A = '$A$' + S1 + ':$A$' + S2, B = '$B$' + S1 + ':$B$' + S2, sV = [], sJ = []; let xV = '', xJ = '';
      for (let d = 0; d < nD; d++) {
        const c = col(c0 + d), rg = c + '$' + S1 + ':' + c + '$' + S2, h = c + '$4="휴일"', D = c + '$' + R, E = c + '$' + (R + 1), Nn = c + '$' + (R + 2);
        const cnt = (l, g) => xlSum(l, x => 'COUNTIFS(' + A + ',"' + (g || '<>실습') + '",' + rg + ',' + x + ')');
        const on = 'SUMPRODUCT((' + A + '<>"실습")*(' + rg + '<>""))>0', pick = a => 'IF(' + h + ',' + a[1] + ',' + a[0] + ')';
        const V = [], J = [], v = (r, f) => V.push([r, AND([on, f])]), j = (r, f) => J.push([r, AND([on, f])]);
        if (type === 'RN') {
          const nMin = [0, 1].map(i => Math.min(nd.rnNight[i], (nd.rnNightMin || nd.rnNight)[i]));
          const grp = (n, l) => AND([n + '>0', OR(RN_GROUPS.map(g => cnt(l, g) + '=0'))]);
          v('낮번 인원', 'IF(' + h + ',' + D + '<>' + nd.rnDay[1] + ',' + D + '<' + nd.rnDay[0] + ')');
          v('C 배정', AND([NOT(h), cnt(['C']) + '<>1']));
          v('장교 포함', AND([NOT(h), ['선임', '차선임'].map(o => xlSum(DAY_CODES, x => 'COUNTIFS(' + A + ',"<>실습",' + B + ',"' + o + '",' + rg + ',' + x + ')')).join('+') + '=0']));
          v('낮번 구성', AND([NOT(h), cnt(DAY_CODES, '시니어') + '+' + cnt(DAY_CODES, '중간') + '=0']));
          v('1비 배정', AND([h, cnt(['1비']) + '<>1']));
          v('초번 인원', 'IF(' + h + ',' + E + '<>' + nd.rnEve[1] + ',' + E + '<' + nd.rnEveMin[0] + ')');
          v('E비 배정', AND([h, cnt(['E비']) + '<>1']));
          v('밤번 시니어', AND([NOT(h), Nn + '>0', cnt(['N'], '시니어') + '=0']));
          v('휴일 그룹 구성', AND([h, OR([grp(D, DAY_CODES), grp(E, EVE_CODES), grp(Nn, ['N'])])]));
          v('밤번 인원', OR([Nn + '<' + pick(nMin), Nn + '>' + pick(nd.rnNight)]));
          j('초번 인원', AND([NOT(h), E + '>=' + nd.rnEveMin[0], E + '<>' + nd.rnEve[0]]));
          j('밤번 인원', AND([Nn + '>=' + pick(nMin), Nn + '<' + pick(nd.rnNight)]));
        } else {
          v('낮번 인원', D + '<' + pick(nd.anDay)); v('낮번 구성', AND([D + '>0', cnt(DAY_CODES, '주무관') + '=0']));
          v('초번 인원', E + '<>' + pick(nd.anEve)); v('초번 구성', AND([E + '>0', cnt(EVE_CODES, '주무관') + '=0']));
          v('밤번 인원', Nn + '<>' + pick(nd.anNight));
          if (inp.days[d].weekday === 1 || inp.days[d].weekday === 3) v('월·수 밤번', Nn + '>' + cnt(['N'], '주무관'));
          j('의무병끼리 근무', OR([cnt(DAY_CODES, '의무병') + '>=2', cnt(EVE_CODES, '의무병') + '>=2']));
        }
        const prs = inp.pairs.map(pr => pr.map(n => inp.staff.findIndex(s => sameName(s.name, n)))).filter(([a, b]) => a >= 0 && b >= 0);
        if (prs.length) v('같은 시간대 금지', OR(prs.map(([a, b]) => OR([DAY_CODES, EVE_CODES, ['N']].map(l => AND([a, b].map(i => xlAny(c + '$' + (S1 + i), l))))))));
        const f = ci.day[d], tv = text(f, '위반', V), tj = text(f, '주의', J), a1 = col(vc + d) + R, a2 = col(jc + d) + R;
        hidden.push({ c: vc + d, cell: S(tv, join(V)) }, { c: jc + d, cell: S(tj, join(J)) });
        sV.push('IF(' + a1 + '="","","' + (d + 1) + '일 "&' + a1 + ')'); sJ.push('IF(' + a2 + '="","","' + (d + 1) + '일 "&' + a2 + ')');
        if (tv) xV += (d + 1) + '일 ' + tv; if (tj) xJ += (d + 1) + '일 ' + tj;
      }
      hidden.push({ c: fv, cell: S(xV, sV.join('&')) }, { c: fj, cell: S(xJ, sJ.join('&')) });
      return { hidden, v: { v: cut(xV), f: trim('$' + col(fv) + '$' + R) }, j: { v: cut(xJ), f: trim('$' + col(fj) + '$' + R) } };
    })();
    return { person, day, vc, jc, nv, nj, last: fj };
  }

  async function buildXlsx() {
    TYPES.forEach(runCheck);
    const wb = XLSX.utils.book_new();
    const days = monthDays();
    const border = { top: { style: 'thin', color: { rgb: 'CCCCCC' } }, bottom: { style: 'thin', color: { rgb: 'CCCCCC' } }, left: { style: 'thin', color: { rgb: 'CCCCCC' } }, right: { style: 'thin', color: { rgb: 'CCCCCC' } } };
    const rgb = h => String(h).replace('#', '').toUpperCase();
    const C = (v, s) => ({ v: v == null ? '' : v, t: typeof v === 'number' ? 'n' : 's', s: Object.assign({ alignment: { horizontal: 'center', vertical: 'center' }, border, font: { name: '맑은 고딕', sz: 10 } }, s || {}) });
    const head = { fill: { fgColor: { rgb: 'D9E1F2' } }, font: { name: '맑은 고딕', sz: 10, bold: true } };
    const holHead = { fill: { fgColor: { rgb: 'F4CCCC' } }, font: { name: '맑은 고딕', sz: 10, bold: true, color: { rgb: 'B00020' } } };

    // 근무 칸의 글자색·바탕색은 조건부 서식(xlsxFinish)으로 넣음 → 엑셀에서 고쳐도 E 파랑·N 빨강이 따라감
    const cfs = [], A = XLSX.utils.encode_cell, col = XLSX.utils.encode_col;
    const nD = days.length, c0 = 8, c1 = 7 + nD, sc = c1 + 1, r0 = 4;   // 근무 칸 첫 열·끝 열, 통계 첫 열, 첫 사람 줄(0부터)
    const STAT = ['낮', '초', '밤', '휴무', '휴가', '교육'], WHY = ['위반 내용', '주의 내용'];
    TYPES.forEach(type => {
      const ro = S.rosters[type], ci = checkIndex(type), inp = buildInput(type);
      const r1 = r0 + Math.max(1, ro.staff.length) - 1;
      const live = xlsxLive(type, inp, ci, { c0, sc, r0, r1 });
      const rows = [], gap = k => Array(k).fill(0).map(() => C('', head));
      rows.push([C(S.config.year + '년 ' + S.config.month + '월 응급실 ' + type + ' 근무표', { font: { name: '맑은 고딕', sz: 13, bold: true }, alignment: { horizontal: 'left' }, border: {} })]);
      rows.push([C('그룹', head), C('직책', head), C('계급/성명', head), C('전월 말', head)].concat(gap(4))
        .concat(days.map(x => C(x.day, x.holiday ? holHead : head))).concat(STAT.concat(WHY).map(x => C(x, head))));
      rows.push(gap(3).concat([-5, -4, -3, -2, -1].map(x => C(x, head)))
        .concat(days.map(x => C(WEEKDAY_KO[x.weekday], x.holiday ? holHead : head))).concat(gap(8)));
      rows.push(gap(8).concat(days.map(x => C(x.holiday ? '휴일' : '평일', x.holiday ? holHead : head))).concat(gap(8)));
      const hol = '$' + col(c0) + '$4:$' + col(c1) + '$4';
      ro.staff.forEach((p, k) => {
        const r = [C(p.group), C(p.role), C(p.name, { alignment: { horizontal: 'left' } })], R = r0 + k + 1;
        for (let i = 0; i < 5; i++) r.push(C((p.prev || [])[i], { fill: { fgColor: { rgb: 'EFEFEF' } }, font: { name: '맑은 고딕', sz: 10, color: { rgb: '555555' } } }));
        const codes = days.map((x, d) => p.codes[d] || '');
        codes.forEach((c, d) => { const m = p.meta[d] || ''; r.push(C(c, { font: { name: '맑은 고딕', sz: 10, color: { rgb: rgb(m && m !== 'a' ? META_FONT[m] || '#000000' : '#000000') } } })); });
        // 통계: 엑셀에서 근무를 고치면 따라 바뀌는 수식
        const rg = '$' + col(c0) + R + ':$' + col(c1) + R, cnt = a => codes.filter(c => a.indexOf(c) >= 0).length;
        const F = (f, v) => Object.assign(C(v), { f });
        const inList = a => F(xlSum(a, x => 'COUNTIF(' + rg + ',' + x + ')'), cnt(a));
        const off = codes.filter((c, d) => isOffDay(c, days[d].holiday)).length;
        r.push(inList(DAY_CODES), inList(EVE_CODES), F('COUNTIF(' + rg + ',"N")', cnt(['N'])),
          F('COUNTIF(' + rg + ',"휴")+COUNTIFS(' + rg + ',"정",' + hol + ',"휴일")', off),
          F(xlSum(REQ_LEAVE, x => 'COUNTIF(' + rg + ',' + x + ')') + '+' + xlSum(['정A', '정P'], x => 'COUNTIF(' + rg + ',' + x + ')') + '/2', cnt(REQ_LEAVE) + cnt(['정A', '정P']) / 2),
          inList(['교', '훈']));
        // 휴무 개수가 기준과 다르면 휴무 칸이 빨강 (빈 칸이 남아 있으면 판단하지 않음)
        const inI = codes.indexOf('입'), outI = Math.max(codes.indexOf('출'), codes.indexOf('역'));
        const part = inI >= 0 || outI >= 0 || codes.indexOf('파') >= 0;
        const okBlank = codes.filter((c, d) => c === '' && ((inI >= 0 && d < inI) || (outI >= 0 && d > outI))).length;
        const want = part ? String(offTargetFor(inp.staff[k], inp)) : 'COUNTIF(' + hol + ',"휴일")+' + (Number(S.config.extraOff) || 0);
        const offBad = 'AND(COUNTBLANK(' + rg + ')<=' + okBlank + ',' + col(sc + 3) + R + '<>' + want + ')';
        cfs.push({ t: type, ref: col(sc + 3) + R, dx: 'bad', f: offBad });
        const lv = live.person(k, rg, hol, okBlank, offBad), left = { alignment: { horizontal: 'left', vertical: 'center' } };
        r.push(Object.assign(C(lv.v.v, left), { f: lv.v.f }), Object.assign(C(lv.j.v, left), { f: lv.j.f }));
        lv.hidden.forEach(x => { r[x.c] = x.cell; });
        rows.push(r);
      });
      if (!ro.staff.length) rows.push([C('')]);
      // 일별 인원수 (실습 제외). 모자라면 빨강
      const nd = S.config.need, rn = type === 'RN', nMin = [0, 1].map(h => Math.min(nd.rnNight[h], (nd.rnNightMin || nd.rnNight)[h]));
      [['낮번', DAY_CODES, rn ? nd.rnDay : nd.anDay], ['초번', EVE_CODES, rn ? nd.rnEveMin : nd.anEve], ['밤번', ['N'], rn ? nMin : nd.anNight]].forEach(([lab, list, need], i) => {
        const R = r1 + 2 + i;
        const r = [C(''), C(''), C(lab, head), C(''), C(''), C(''), C(''), C('')].concat(days.map((x, d) => {
          const L0 = col(c0 + d), v = ro.staff.filter(p => p.group !== '실습' && list.indexOf(p.codes[d] || '') >= 0).length;
          return Object.assign(C(v), { f: xlSum(list, x => 'COUNTIFS($A$' + (r0 + 1) + ':$A$' + (r1 + 1) + ',"<>실습",' + L0 + '$' + (r0 + 1) + ':' + L0 + '$' + (r1 + 1) + ',' + x + ')') });
        }));
        if (i === 0) live.day.hidden.forEach(x => { r[x.c] = x.cell; });
        rows.push(r);
        cfs.push({ t: type, ref: col(c0) + R + ':' + col(c1) + R, dx: 'bad', f: col(c0) + R + '<IF(' + col(c0) + '$4="휴일",' + need[1] + ',' + need[0] + ')' });
      });
      const memo = s => [C('', { border: {} }), C('', { border: {} }), C(s, { alignment: { horizontal: 'left' }, border: {}, font: { name: '맑은 고딕', sz: 9, color: { rgb: '777777' } } })];
      // 날짜별 문제 (인원·구성): 바로 바뀜
      const wrapL = { alignment: { horizontal: 'left', vertical: 'top', wrapText: true } }, dayRow = rows.length;
      [['날짜 위반', live.day.v], ['날짜 주의', live.day.j]].forEach(([lab, x]) => rows.push([C(''), C(''), C(lab, head), Object.assign(C(x.v, wrapL), { f: x.f })].concat(Array(4 + nD).fill(0).map(() => C('')))));
      rows.push([]);
      rows.push(memo('빨강 칸 = 위반, 주황 칸 = 주의. 엑셀에서 근무를 고치면 홈페이지 규칙 검사처럼 바로 바뀝니다. 이유는 오른쪽 [위반 내용]·[주의 내용]과 위의 [날짜 위반]·[날짜 주의]에 나옵니다.'));
      rows.push(memo('규칙·원티드·개인 예외는 내려받은 때의 홈페이지 설정입니다. 노란 막대에서 [편집 사용]을 눌러야 다시 계산됩니다. 사람을 새로 넣은 줄은 검사하지 않습니다.'));
      rows.push(memo('낮 = D·C·1·1비 / 초 = E·E비·eE·LE / 휴무 = 휴 + 휴일의 정 / 휴가 = 정·청·보·공·포 (정A·정P는 0.5) / 교육 = 교·훈'));
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 7 }, { wch: 6 }, { wch: 18 }].concat(Array(5).fill({ wch: 4 })).concat(days.map(() => ({ wch: 4.5 }))).concat(STAT.map(() => ({ wch: 5 }))).concat([{ wch: 75 }, { wch: 75 }]);
      for (let c = sc + 8; c <= live.last; c++) ws['!cols'][c] = { wch: 3, hidden: true };   // 검사 계산용 (숨김)
      ws['!merges'] = [{ s: { r: 1, c: 3 }, e: { r: 1, c: 7 } }].concat([0, 1].map(i => ({ s: { r: dayRow + i, c: 3 }, e: { r: dayRow + i, c: c1 } })));
      ws['!rows'] = []; ws['!rows'][dayRow] = { hpt: 48 }; ws['!rows'][dayRow + 1] = { hpt: 34 };
      XLSX.utils.book_append_sheet(wb, ws, type);
      const at = col(3) + (r0 + 1), box = at + ':' + col(c1) + (r1 + 1), dayAt = col(c0) + (r0 + 1), dayBox = dayAt + ':' + col(c1) + (r1 + 1);
      // 문제 칸 (위반 먼저). 날짜·이름·근무 칸
      [['viol', live.vc, live.nv, 0], ['care', live.jc, live.nj, 1]].forEach(([dx, hc, nc]) => cfs.push(
        { t: type, ref: dayBox, dx, f: col(hc) + (r0 + 1) + '<>""' },
        { t: type, ref: col(c0) + '2:' + col(c1) + '2', dx, f: col(hc) + '$' + (r1 + 2) + '<>""' },
        { t: type, ref: 'C' + (r0 + 1) + ':C' + (r1 + 1), dx, f: '$' + col(nc) + (r0 + 1) + '<>""' }));
      const any = (x, list) => 'OR(' + list.map(v => x + '&""="' + v + '"').join(',') + ')';
      cfs.push({ t: type, ref: box, dx: 'eve', f: any(at, EVE_CODES) }, { t: type, ref: box, dx: 'night', f: at + '="N"' });
      const byBg = {}; Object.keys(CODE_COLORS).forEach(c => { (byBg[CODE_COLORS[c]] = byBg[CODE_COLORS[c]] || []).push(c); });
      Object.keys(byBg).forEach(bg => cfs.push({ t: type, ref: dayBox, dx: bg, f: any(dayAt, byBg[bg]) }));
      cfs.push({ t: type, ref: dayBox, dx: '#FCEFEF', f: col(c0) + '$4="휴일"' });
    });
    // 원티드 탭: 지금 근무와 반영 여부가 바로 바뀜
    const wr = [[C('원티드 현황 (근무를 고치면 [지금 근무]·[결과]가 바로 바뀝니다)', { font: { name: '맑은 고딕', sz: 12, bold: true }, alignment: { horizontal: 'left' }, border: {} })],
      ['구분', '이름', '날짜', '희망/금지', '원티드', '순위', '지금 근무', '결과'].map(x => C(x, head))];
    (S.wishes || []).map(w => { const t = TYPES.find(x => findStaffName(S.rosters[x].staff, String(w.name || '').trim())); return { w, t, d: parseInt(w.day, 10) - 1, name: t && findStaffName(S.rosters[t].staff, String(w.name).trim()), code: String(w.code || '').trim() === '오프' ? '휴' : String(w.code || '').trim() }; })
      .filter(x => x.t && x.code && x.d >= 0 && x.d < nD).sort((a, b) => TYPES.indexOf(a.t) - TYPES.indexOf(b.t) || a.d - b.d)
      .forEach(x => {
        const k = S.rosters[x.t].staff.findIndex(p => p.name === x.name), now = S.rosters[x.t].staff[k].codes[x.d] || '', R = wr.length + 1;
        const hit = matchShift(now, x.code), ok = x.w.kind === '금지' ? !hit : hit, hitF = xlAny('G' + R, xlCodes(x.code));
        wr.push([C(x.t), C(x.name, { alignment: { horizontal: 'left' } }), C((x.d + 1) + '일'), C(x.w.kind), C(x.code), C(Number(x.w.rank) || ''),
          Object.assign(C(now), { f: x.t + '!' + col(c0 + x.d) + (r0 + k + 1) + '&""' }),
          Object.assign(C(!now ? '빈 칸' : ok ? '반영' : '미반영'), { f: 'IF(G' + R + '="","빈 칸",IF(' + (x.w.kind === '금지' ? 'NOT(' + hitF + ')' : hitF) + ',"반영","미반영"))' })].concat(x.w.miss ? [C('미반영으로 정함')] : []));
      });
    const wsW = XLSX.utils.aoa_to_sheet(wr); wsW['!cols'] = [{ wch: 6 }, { wch: 20 }, { wch: 7 }, { wch: 10 }, { wch: 10 }, { wch: 6 }, { wch: 10 }, { wch: 10 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsW, '원티드');
    cfs.push({ t: '원티드', ref: 'H3:H' + Math.max(3, wr.length), dx: 'care', f: 'H3="미반영"' });

    const L = (v, s) => ({ v: v == null ? '' : String(v), t: 's', s: Object.assign({ alignment: { vertical: 'top', wrapText: true }, border, font: { name: '맑은 고딕', sz: 10 } }, s || {}) });
    const red = { font: { name: '맑은 고딕', sz: 10, bold: true, color: { rgb: 'CC0000' } } }, amber = { font: { name: '맑은 고딕', sz: 10, bold: true, color: { rgb: 'B45F06' } } };
    const cr = [[L('규칙 검사 결과 (' + new Date().toLocaleString('ko-KR') + ')', { font: { name: '맑은 고딕', sz: 12, bold: true }, border: {} })], [L('구분', head), L('수준', head), L('규칙', head), L('대상', head), L('날짜', head), L('내용', head)]];
    TYPES.forEach(t => (S.check[t] || []).forEach(f => cr.push([L(t), L(f.level, f.level === '위반' ? red : amber), L(f.rule), L(f.target), L(f.day), L(f.msg)])));
    const wsC = XLSX.utils.aoa_to_sheet(cr); wsC['!cols'] = [{ wch: 5 }, { wch: 6 }, { wch: 18 }, { wch: 18 }, { wch: 8 }, { wch: 70 }];
    XLSX.utils.book_append_sheet(wb, wsC, '검사결과');

    const lr = [[L('편성 로직 (자동 편성 우선순위, 위쪽일수록 먼저)', { font: { name: '맑은 고딕', sz: 12, bold: true }, border: {} })], [L('단계', head), L('항목', head), L('내용', head), L('수준', head), L('점수', head)]];
    priorityRows(S.config.need).forEach(r => lr.push(r.map(L)));
    lr.push([L('')]); lr.push([L('규칙 목록', { font: { name: '맑은 고딕', sz: 12, bold: true }, border: {} })]);
    lr.push([L('구분', head), L('규칙', head), L('수준', head), L('내용', head)]);
    buildRuleRows(S.config.need, offTargetOf(days)).forEach(r => lr.push(r.map(L)));
    const wsL = XLSX.utils.aoa_to_sheet(lr); wsL['!cols'] = [{ wch: 11 }, { wch: 24 }, { wch: 80 }, { wch: 9 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, wsL, '편성 로직');

    const name = '[AFCH 응급실] 간호 근무표 ' + String(S.config.year).slice(-2) + '년 ' + S.config.month + '월 (' + stamp() + ').xlsx';
    const all = TYPES.reduce((a, t) => a.concat(S.check[t] || []), []);
    const hard = all.filter(f => f.level === '위반').length;
    return { b64: await xlsxFinish(wb, cfs), name, hard, warn: all.length - hard };
  }

  /** 도구(xlsx-js-style)가 못 쓰는 조건부 서식·틀 고정을 파일 안에 직접 넣음. cfs = [{ t 시트, ref 범위, dx 모양, f 수식 }] (앞이 우선) */
  async function xlsxFinish(wb, cfs) {
    const CFB = XLSX.CFB, zip = CFB.read(XLSX.write(wb, { bookType: 'xlsx', type: 'base64' }), { type: 'base64' });
    const edit = (path, fn) => {
      const f = CFB.find(zip, path); if (!f) throw new Error('엑셀 파일을 만들지 못했습니다 (' + path + ')');
      const s = fn(new TextDecoder().decode(new Uint8Array(f.content)));
      f.content = new TextEncoder().encode(s); f.size = f.content.length;
    };
    const argb = h => 'FF' + h.replace('#', '').toUpperCase();
    const font = (h, b) => '<font>' + (b ? '<b/>' : '') + '<color rgb="' + argb(h) + '"/></font>';
    const fill = h => '<fill><patternFill patternType="solid"><fgColor rgb="' + argb(h) + '"/><bgColor rgb="' + argb(h) + '"/></patternFill></fill>';
    const line = h => '<border>' + ['left', 'right', 'top', 'bottom'].map(s => '<' + s + ' style="thin"><color rgb="' + argb(h) + '"/></' + s + '>').join('') + '</border>';
    const DX = { eve: font('#0000ff'), night: font(N_FONT, true), bad: font('#b71c1c', true) + fill('#ffcdd2'), viol: fill('#ff9d9d') + line('#d00000'), care: fill('#ffd08a') + line('#e07a00') };
    const keys = cfs.map(c => c.dx).filter((k, i, a) => a.indexOf(k) === i);
    edit('/xl/styles.xml', s => {
      const dx = '<dxfs count="' + keys.length + '">' + keys.map(k => '<dxf>' + (DX[k] || fill(k)) + '</dxf>').join('') + '</dxfs>';
      return /<dxfs[^>]*\/>/.test(s) ? s.replace(/<dxfs[^>]*\/>/, dx) : s.replace(/<dxfs[\s\S]*?<\/dxfs>/, dx);
    });
    edit('/xl/workbook.xml', s => s.replace(/<calcPr[^>]*\/>/, '').replace('</workbook>', '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'));   // 열 때 다시 계산
    TYPES.concat('원티드').forEach((t, i) => edit('/xl/worksheets/sheet' + (i + 1) + '.xml', s => {
      const x = cfs.filter(c => c.t === t).map((c, k) => '<conditionalFormatting sqref="' + c.ref + '"><cfRule type="expression" dxfId="' + keys.indexOf(c.dx) + '" priority="' + (k + 1) + '"><formula>' + esc(c.f) + '</formula></cfRule></conditionalFormatting>').join('');
      const pane = '<pane xSplit="3" ySplit="4" topLeftCell="D5" activePane="bottomRight" state="frozen"/>';
      const at = s.indexOf('</mergeCells>') >= 0 ? '</mergeCells>' : '</sheetData>';
      s = s.replace(at, at + x);
      if (TYPES.indexOf(t) < 0) return s;
      return s
        .replace(/<sheetView([^>]*?)\/>/, '<sheetView$1>' + pane + '</sheetView>').replace(/<sheetView([^>]*[^\/])><\/sheetView>/, '<sheetView$1>' + pane + '</sheetView>');
    }));
    if (!window.CompressionStream) return CFB.write(zip, { fileType: 'zip', type: 'base64', compression: true });
    // 브라우저 압축으로 다시 묶음 (도구에 든 압축은 약해서 파일이 10배쯤 커짐)
    const parts = [], dir = []; let at = 0;
    const tab = Array.from({ length: 256 }, (x, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xEDB88320 : n >>> 1; return n >>> 0; });
    const crc = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = tab[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const rec = (n, fields) => { const b = new DataView(new ArrayBuffer(n)); let o = 0; fields.forEach(([size, v]) => { if (size === 4) b.setUint32(o, v, true); else b.setUint16(o, v, true); o += size; }); return new Uint8Array(b.buffer); };
    for (let i = 0; i < zip.FullPaths.length; i++) {
      const f = zip.FileIndex[i], path = zip.FullPaths[i].replace(/^[^/]*\//, '');
      if (f.type !== 2 || !path || !f.content || /Sh33tJ5/.test(path)) continue;
      const raw = new Uint8Array(f.content), name = new TextEncoder().encode(path);
      const data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
      const meta = [[2, 20], [2, 0x800], [2, 8], [2, 0], [2, 0x21], [4, crc(raw)], [4, data.length], [4, raw.length], [2, name.length], [2, 0]];   // 버전·UTF-8·압축·시각·날짜·검사값·크기·이름 길이
      const h = rec(30, [[4, 0x04034b50]].concat(meta));
      dir.push(rec(46, [[4, 0x02014b50], [2, 20]].concat(meta, [[2, 0], [2, 0], [2, 0], [4, 0], [4, at]])), name);
      parts.push(h, name, data); at += h.length + name.length + data.length;
    }
    const dl = dir.reduce((s, x) => s + x.length, 0), cnt = dir.length / 2;
    const all = new Uint8Array(await new Blob(parts.concat(dir, rec(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, cnt], [2, cnt], [4, dl], [4, at], [2, 0]]))).arrayBuffer());
    let s = ''; for (let i = 0; i < all.length; i += 8192) s += String.fromCharCode.apply(null, all.subarray(i, i + 8192));
    return btoa(s);
  }
  function xlsxSave(x) {
    const bin = atob(x.b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = x.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ---------------------------------------------------------------- 버전 (되돌리기용 저장본)
  /** 팝업 질문. buttons[0]이 기본(분홍) 버튼. 누른 버튼 번호를 돌려줌 (닫으면 -1) */
  function ask(title, html, buttons) {
    return new Promise(resolve => {
      const el = document.createElement('div');
      el.className = 'overlay'; el.style.zIndex = 65;
      el.innerHTML = '<div class="box" style="text-align:left;width:min(420px,92vw)"><h2 style="margin:0 0 8px;font-size:16px">' + esc(title) + '</h2>' +
        '<div style="font-size:14px">' + html + '</div><div class="bar" style="margin:14px 0 0;justify-content:flex-end">' +
        buttons.map((b, i) => '<button data-i="' + i + '" class="' + (i === 0 ? 'primary' : '') + '">' + esc(b) + '</button>').join('') + '</div></div>';
      document.body.appendChild(el);
      el.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (!b) return; el.remove(); resolve(Number(b.dataset.i)); });
      el.querySelector('button.primary').focus();
    });
  }
  async function snapshot(label) {
    await flush();
    const at = new Date().toISOString();
    const key = 'snap:' + at + ':' + Math.random().toString(36).slice(2, 6);
    const value = { label, by: S.user, month: monthKey(), config: S.config, rosters: S.rosters, wishes: S.wishes };
    try { await store.save(key, value, null, S.user); log('version', '버전 저장: ' + label); return true; }
    catch (e) { toast('버전 저장 실패: ' + e.message); return false; }
  }
  // 이 창에서 처음 고치기 시작할 때 한 번 묻기
  let editAsked = false, asking = null;
  function beforeEdit() {
    if (editAsked) return Promise.resolve();
    if (asking) return asking;
    asking = ask('근무표를 고치기 시작합니다', '고치기 전 지금 상태를 <b>버전</b>으로 저장해 둘까요?<br><span class="note">실수했을 때 [버전 기록] 탭에서 이 상태로 되돌릴 수 있습니다. 이 창을 닫기 전까지는 다시 묻지 않습니다.</span>',
      ['버전 저장하고 고치기', '그냥 고치기'])
      .then(async i => { editAsked = true; asking = null; if (i === 0) { busy('버전 저장 중…'); try { if (await snapshot('고치기 전 (' + (S.user || '') + ')')) toast('지금 상태를 버전으로 저장했습니다.'); } finally { idle(); } } });
    return asking;
  }
  $('#view').addEventListener('focusin', e => {
    if (editAsked || !e.target.matches('input, select, textarea')) return;
    if (['genSec', 'wishLink', 'importFile'].indexOf(e.target.id) >= 0) return;
    beforeEdit();
  });

  async function verView() {
    try {
      const list = await store.snaps();
      if (S.tab !== 'ver') return;
      $('#view').innerHTML = '<div class="card"><h2>버전 기록 (되돌리기)</h2>' +
        '<p class="note">버전 = 그 순간의 설정·RN·AN·원티드 전체를 통째로 저장한 것입니다. 저장 위치는 근무표와 같은 Supabase 저장소이고, 로그인한 사람만 볼 수 있습니다.<br>' +
        '자동 편성·자동 편성 지우기·백업 덮어쓰기·다음 달 시작·되돌리기 직전에는 <b>자동으로</b> 버전이 저장됩니다. 칸 하나하나의 변경은 [변경 기록] 탭에 남습니다.</p>' +
        '<div class="bar"><input id="snapLabel" placeholder="메모 (예: 수기 조정 끝)" style="flex:1 1 240px"><button class="primary" data-act="snapNow">지금 상태를 버전으로 저장</button></div></div>' +
        '<div class="card"><table class="list"><thead><tr><th style="width:170px">저장 시각</th><th style="width:200px">누가</th><th>메모</th><th style="width:110px"></th></tr></thead><tbody>' +
        (list.length ? list.map(x => '<tr><td>' + esc(new Date(x.at).toLocaleString('ko-KR')) + '</td><td>' + esc(x.by) + '</td><td>' + esc(x.label) + '</td>' +
          '<td><button data-act="snapRestore" data-key="' + esc(x.key) + '">되돌리기</button></td></tr>').join('') : '<tr><td colspan="4" class="note">아직 저장된 버전이 없습니다.</td></tr>') +
        '</tbody></table></div>';
    } catch (e) { $('#view').innerHTML = '<div class="card err">버전 목록을 불러오지 못했습니다: ' + esc(e.message) + '</div>'; }
  }
  async function restoreSnap(key) {
    const row = await store.load(key).catch(() => null);
    if (!row) { toast('버전을 불러오지 못했습니다.'); return; }
    const v = row.value;
    const when = new Date(row.at).toLocaleString('ko-KR');
    const i = await ask('이 버전으로 되돌릴까요?', '<b>' + esc(when) + '</b> · ' + esc(v.by || '') + '<br>' + esc(v.label || '') +
      '<br><br>설정·RN·AN·원티드가 모두 이 때로 돌아갑니다. 되돌리기 직전 상태도 버전으로 자동 저장되니, 다시 되돌릴 수 있습니다.', ['되돌리기', '취소']);
    if (i !== 0) return;
    busy('되돌리는 중…');
    try {
      await snapshot('되돌리기 직전 자동 저장');
      S.config = v.config; S.rosters = { RN: v.rosters.RN, AN: v.rosters.AN };
      TYPES.forEach(t => normalizeRoster(S.rosters[t]));
      S.wishes = v.wishes || [];
      ['config', 'RN', 'AN', 'wishes'].forEach(k => { S.dirty[k] = true; });
      await flush();
      log('version', '되돌리기: ' + when + ' 버전 (' + (v.label || '') + ')');
      S.check = {};
    } finally { idle(); }
    render(); toast(when + ' 버전으로 되돌렸습니다.');
  }

  // ---------------------------------------------------------------- 비밀번호
  function pwDialog(recovery) {
    const old = $('#pwDlg'); if (old) old.remove();
    const el = document.createElement('div');
    el.id = 'pwDlg'; el.className = 'overlay';
    el.innerHTML = '<div class="box" style="text-align:left;width:min(360px,92vw)">' +
      '<h2 style="margin:0 0 6px;font-size:16px">' + (recovery ? '새 비밀번호 정하기' : '비밀번호 바꾸기') + '</h2>' +
      '<p class="note" style="margin:0 0 10px">' + (recovery ? '메일 링크로 들어왔습니다. 새 비밀번호를 정해 주세요.' : esc(S.user) + ' 계정의 비밀번호를 바꿉니다.') + '</p>' +
      '<input id="pw1" type="password" placeholder="새 비밀번호 (8자 이상)" autocomplete="new-password" style="width:100%;margin-bottom:8px">' +
      '<input id="pw2" type="password" placeholder="한 번 더" autocomplete="new-password" style="width:100%">' +
      '<div class="err" id="pwErr"></div>' +
      '<div class="bar" style="margin:12px 0 0"><span class="sp"></span><button id="pwCancel">취소</button><button class="primary" id="pwOk">바꾸기</button></div></div>';
    document.body.appendChild(el);
    const close = () => { el.remove(); if (recovery) history.replaceState(null, '', location.pathname); };
    $('#pwCancel').onclick = close;
    $('#pw1').focus();
    const ok = async () => {
      const a = $('#pw1').value, b = $('#pw2').value;
      $('#pwErr').textContent = '';
      if (a.length < 8) { $('#pwErr').textContent = '8자 이상으로 정해 주세요.'; return; }
      if (a !== b) { $('#pwErr').textContent = '두 칸이 다릅니다.'; return; }
      $('#pwOk').disabled = true;
      try {
        await store.setPassword(a);
        close(); toast('비밀번호를 바꿨습니다. 다음 로그인부터 새 비밀번호를 쓰세요.');
        log('config', '비밀번호 변경');
      } catch (e) {
        const m = String(e.message || e);
        $('#pwErr').textContent = /different from the old/i.test(m) ? '지금 비밀번호와 다른 것으로 정해 주세요.' : /weak|short|characters/i.test(m) ? '더 어려운 비밀번호로 정해 주세요.' : '바꾸지 못했습니다: ' + m;
      } finally { $('#pwOk').disabled = false; }
    };
    $('#pwOk').onclick = ok;
    $('#pw2').addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
  }
  $('#btnPw').onclick = () => pwDialog(false);
  $('#btnForgot').onclick = async () => {
    const email = $('#email').value.trim();
    $('#loginErr').textContent = '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('#loginErr').textContent = '위 아이디(이메일) 칸에 본인 이메일을 넣고 다시 눌러 주세요.'; return; }
    try {
      await store.resetMail(email);
      $('#loginErr').innerHTML = '<span style="color:var(--ok)">' + esc(email) + ' 로 비밀번호 재설정 메일을 보냈습니다. 메일의 링크를 누르세요.<br>메일이 안 오면 관리자에게 초기화를 부탁하세요.</span>';
    } catch (e) {
      $('#loginErr').textContent = /rate|seconds/i.test(e.message) ? '잠시 뒤 다시 눌러 주세요. (메일은 몇 분에 한 번만 보낼 수 있습니다)' : '보내지 못했습니다. 관리자에게 비밀번호 초기화를 부탁하세요.';
    }
  };

  // ---------------------------------------------------------------- 같이 보는 사람 (구글 시트처럼)
  // 누가 접속해 어느 탭·칸을 보고 있는지 이름 동그라미와 칸 테두리로 보여 주고, 남이 저장하면 [불러오기] 알림을 띄움.
  // Supabase Realtime(presence·broadcast)만 쓰고 DB에는 아무것도 저장하지 않음. 시험 모드는 같은 PC의 탭끼리(BroadcastChannel).
  const PRES_COLORS = ['#e0457b', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#00897b', '#6d4c41', '#3949ab'];
  const SAVE_WORDS = { config: '설정', 'roster:RN': 'RN 근무표', 'roster:AN': 'AN 근무표', wishes: '원티드 표', prep: '다음 달 준비', roles: '관리자 명단' };
  const pres = { me: '', cell: null, others: {}, wishN: 0, ch: null, bc: null, timer: null };
  const presName = () => { try { return localStorage.getItem('afch-roster:myName') || ''; } catch (e) { return ''; } };
  const presLabel = o => o.n || String(o.u || '').split('@')[0] || '?';
  const presColor = u => PRES_COLORS[Array.from(String(u)).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 3) % PRES_COLORS.length];
  const presMeta = () => ({ u: S.user, n: presName(), tab: S.tab, cell: pres.cell, id: pres.me, t: Date.now() });
  function presSend() {
    if (pres.ch) pres.ch.track(presMeta()).catch(() => {});
    if (pres.bc) pres.bc.postMessage({ k: 'state', m: presMeta() });
  }
  let presSendTimer = null;
  function presMove(cell) {
    if (cell !== undefined) pres.cell = cell;
    clearTimeout(presSendTimer); presSendTimer = setTimeout(presSend, 250);
  }
  function presStart() {
    if (pres.me) return;
    pres.me = S.user + '#' + Math.random().toString(36).slice(2, 8);   // 같은 사람이 PC·휴대폰 둘 다 열어도 따로
    if (!store.local && store.sb) {
      const sb = store.sb;
      pres.ch = sb.channel('afch-admin', { config: { presence: { key: pres.me } } });
      pres.ch.on('presence', { event: 'sync' }, () => {
        const st = pres.ch.presenceState(), o = {};
        Object.keys(st).forEach(k => { if (k !== pres.me && st[k][0]) o[k] = st[k][0]; });
        pres.others = o; presDraw();
      });
      pres.ch.on('broadcast', { event: 'saved' }, ({ payload }) => presSaved(payload));
      pres.ch.subscribe(s => { if (s === 'SUBSCRIBED') presSend(); });
      // 신청 화면에 몇 명이 들어와 있는지 (이름은 모름)
      // (Supabase는 자기도 접속을 알려야 목록을 줌 → 관리자 표시로 들어가고 셀 때는 뺌)
      const w = sb.channel('afch-wish', { config: { presence: { key: 'admin-' + pres.me } } });
      w.on('presence', { event: 'sync' }, () => {
        const st = w.presenceState();
        pres.wishN = Object.keys(st).filter(k => !(st[k][0] && st[k][0].admin)).length; presDraw();
      });
      w.on('broadcast', { event: 'chat' }, () => presChatIn());
      w.subscribe(s => { if (s === 'SUBSCRIBED') w.track({ admin: 1 }).catch(() => {}); });
      pres.wch = w;
    } else if (window.BroadcastChannel) {
      pres.bc = new BroadcastChannel('afch-admin');
      pres.bc.onmessage = e => {
        const d = e.data || {};
        if (d.k === 'state' && d.m && d.m.id !== pres.me) { pres.others[d.m.id] = d.m; presDraw(); }
        else if (d.k === 'bye') { delete pres.others[d.id]; presDraw(); }
        else if (d.k === 'hello') presSend();
        else if (d.k === 'saved') presSaved(d.p);
      };
      pres.bc.postMessage({ k: 'hello' }); presSend();
      pres.wbc = new BroadcastChannel('afch-wish');   // 시험 모드 신청 화면 채팅
      pres.wbc.onmessage = e => { if (e.data && e.data.k === 'chat') presChatIn(); };
      pres.timer = setInterval(() => {   // 30초 넘게 소식 없는 탭은 나간 것으로
        presSend(); const now = Date.now(); let ch = false;
        Object.keys(pres.others).forEach(k => { if (now - pres.others[k].t > 30000) { delete pres.others[k]; ch = true; } });
        if (ch) presDraw();
      }, 10000);
      window.addEventListener('pagehide', () => pres.bc.postMessage({ k: 'bye', id: pres.me }));
    }
    // 저장이 끝나면 다른 사람에게 알림
    const save0 = store.save.bind(store);
    store.save = async (key, value, at, by) => {
      const r = await save0(key, value, at, by);
      if (SAVE_WORDS[key]) {
        const p = { key, by: S.user, n: presName(), id: pres.me, at: r };
        if (pres.ch) pres.ch.send({ type: 'broadcast', event: 'saved', payload: p }).catch(() => {});
        if (pres.bc) pres.bc.postMessage({ k: 'saved', p });
      }
      return r;
    };
    presDraw();
  }
  function presDraw() {
    const box = $('#presence'); if (!box) return;
    const list = Object.values(pres.others).sort((a, b) => presLabel(a).localeCompare(presLabel(b)));
    const tabName = k => (TABS.find(t => t[0] === k) || [k, k])[1];
    const dot = (o, me) => '<span class="pres-dot" data-pres="' + (me ? 'me' : '') + '" style="background:' + presColor(o.u) + '" title="' + esc(presLabel(o) + (me ? ' (나 · 눌러서 이름 바꾸기)' : ' · ' + tabName(o.tab) + (o.cell ? ' 칸 보는 중' : ''))) + '">' +
      esc(Array.from(presLabel(o))[0] || '?') + '</span>';
    box.innerHTML = (list.length ? list.map(o => dot(o, false)).join('') + '<span class="pres-txt">' + list.length + '명 같이 보는 중</span>' : '') +
      dot({ u: S.user, n: presName() }, true) +
      (pres.wishN ? '<span class="pres-txt" title="원티드 신청 화면을 열어 둔 사람 수">· 신청 화면 ' + pres.wishN + '명</span>' : '');
    // 근무표 칸 테두리
    document.querySelectorAll('#view td.pres-on').forEach(td => { td.classList.remove('pres-on'); td.style.boxShadow = ''; td.removeAttribute('data-pres-n'); });
    if (S.tab === 'RN' || S.tab === 'AN') list.forEach(o => {
      const m = /^(RN|AN):(\d+):([pd])(\d+)$/.exec(o.cell || ''); if (!m || m[1] !== S.tab) return;
      const td = document.querySelector('#view td.cell[data-k="' + m[2] + '"][data-' + m[3] + '="' + m[4] + '"]'); if (!td) return;
      td.classList.add('pres-on'); td.style.boxShadow = 'inset 0 0 0 3px ' + presColor(o.u); td.setAttribute('data-pres-n', presLabel(o));
      td.style.setProperty('--pc', presColor(o.u));
    });
  }
  // 신청 화면에 채팅 글·숨김을 바로 알림
  function presWish(event, payload) {
    if (pres.wch) pres.wch.send({ type: 'broadcast', event, payload }).catch(() => {});
    if (pres.wbc) pres.wbc.postMessage(event === 'chat' ? { k: 'chat', m: payload } : { k: 'hide', id: payload.id });
  }
  let chatInTimer = null;
  function presChatIn() {   // 간호사가 새 글을 쓰면: 원티드 탭이면 채팅 목록 새로, 아니면 원티드 탭에 표시
    clearTimeout(chatInTimer);
    chatInTimer = setTimeout(() => {
      if (S.tab === 'wish' && $('#chatBody')) loadChat();
      else { S.chatNew = (S.chatNew || 0) + 1; chatBadge(); }   // 다시 그리지 않음 (고치던 칸·입력이 날아가지 않게)
    }, 400);
  }
  function chatBadge() {
    const b = document.querySelector('#tabs button[data-tab="wish"]'); if (!b) return;
    let s = b.querySelector('.chat-new');
    if (!S.chatNew) { if (s) s.remove(); return; }
    if (!s) { s = document.createElement('span'); s.className = 'badge chat-new'; s.title = '신청 화면 채팅 새 글'; b.appendChild(s); }
    s.textContent = '🗨 ' + S.chatNew;
  }
  function presSaved(p) {
    if (!p || p.id === pres.me) return;
    const what = SAVE_WORDS[p.key] || p.key, who = p.n || String(p.by || '').split('@')[0];
    // 내 화면이 이미 그 내용이면 알릴 필요 없음
    const part = Object.keys(keyOf).find(k => keyOf[k] === p.key);
    if (part && S.at[part] && p.at && S.at[part] >= p.at) return;
    let bar = $('#presSaved');
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'presSaved'; bar.className = 'pres-saved';
      document.body.appendChild(bar);
      bar.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.b === 'load') {
          if (Object.values(S.dirty).some(Boolean)) await flush();
          bar.remove(); closePicker(); await loadAll(); toast('최신 내용을 불러왔습니다.');
        } else bar.remove();
      });
    }
    const items = (bar._items = bar._items || {}); items[what] = who;
    bar.innerHTML = '<span>✏️ ' + Object.keys(items).map(k => '<b>' + esc(items[k]) + '</b>님이 ' + esc(k)).join(', ') + '를 고쳤어요.</span>' +
      '<button data-b="load" class="primary">불러오기</button><button data-b="x" title="닫기">✕</button>';
  }
  (function presStyle() {
    const st = document.createElement('style');
    st.textContent = '#presence{display:inline-flex;align-items:center;gap:3px;flex-wrap:wrap}' +
      '.pres-dot{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;color:#fff;font-size:12px;font-weight:700;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.12);cursor:default}' +
      '.pres-dot[data-pres="me"]{cursor:pointer;opacity:.55}' +
      '.pres-txt{font-size:12px;color:var(--muted);margin:0 4px}' +
      'td.pres-on{position:relative}' +
      'td.pres-on::after{content:attr(data-pres-n);position:absolute;left:0;top:-15px;z-index:3;background:var(--pc,#e0457b);color:#fff;font-size:10px;line-height:14px;padding:0 4px;border-radius:3px 3px 3px 0;white-space:nowrap;pointer-events:none}' +
      '.pres-saved{position:fixed;left:50%;transform:translateX(-50%);top:12px;z-index:90;display:flex;gap:8px;align-items:center;background:#fff;border:2px solid #e0457b;border-radius:10px;padding:8px 12px;box-shadow:0 4px 16px rgba(0,0,0,.18);font-size:14px;max-width:94vw}';
    document.head.appendChild(st);
    const who = $('#who');
    if (who && !$('#presence')) { const s = document.createElement('span'); s.id = 'presence'; who.parentNode.insertBefore(s, who); }
    document.addEventListener('click', e => {
      if (!e.target.closest('.pres-dot[data-pres="me"]')) return;
      const v = prompt('다른 사람에게 보일 내 이름 (예: 윤성)', presName() || String(S.user).split('@')[0]);
      if (v === null) return;
      try { localStorage.setItem('afch-roster:myName', v.trim().slice(0, 12)); } catch (z) { /* 무시 */ }
      presSend(); presDraw();
    });
  })();

  // ---------------------------------------------------------------- 🧪 테스트 모드
  function testClear() {
    const ks = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf(TEST_P) === 0) ks.push(k); }
    ks.forEach(k => localStorage.removeItem(k));
  }
  // 실제 서버에서 읽기만 해서 테스트용(이 브라우저)으로 복사. 실제 데이터는 건드리지 않음. 받은 원티드 건수를 돌려줌
  async function testCopy(real) {
    const keys = ['config', 'roster:RN', 'roster:AN', 'wishes', 'prep', 'wishmiss', 'roles'];
    const rows = {};
    for (const k of keys) rows[k] = await real.load(k).catch(() => null);
    const c = rows.config && rows.config.value; if (!c) throw new Error('근무표 설정을 읽지 못했습니다');
    const cur = mkOf(c.year, c.month), nxt = c.month === 12 ? mkOf(c.year + 1, 1) : mkOf(c.year, c.month + 1);
    const inbox = (await real.inbox(cur).catch(() => [])).concat(await real.inbox(nxt).catch(() => []));
    const nm = await real.sb.from('roster_wish_names').select('month,names,deadline').in('month', [cur, nxt]);
    testClear();
    const at = new Date().toISOString(), put = (k, v) => localStorage.setItem(TEST_P + k, JSON.stringify(v));
    keys.forEach(k => { if (rows[k]) put(k, { value: rows[k].value, at }); });
    put('inbox', inbox);
    ((nm && nm.data) || []).forEach(r => { put('names:' + r.month, r.names || []); if (r.deadline) localStorage.setItem(TEST_P + 'wishdl:' + r.month, r.deadline); });
    localStorage.setItem(TEST_P + 'copiedAt', at);
    return inbox.length;
  }
  function testBar() {
    $('#modeTag').textContent = '🧪 테스트 모드 · 실제 근무표에 저장 안 됨';
    const at = localStorage.getItem(TEST_P + 'copiedAt');
    const bar = document.createElement('div');
    bar.style.cssText = 'position:sticky;top:0;z-index:60;background:#f59e0b;color:#fff;padding:8px 12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:14px';
    bar.innerHTML = '<b>🧪 테스트 모드</b><span>여기서 누른 것은 이 창에만 남고, 실제 근무표·원티드에는 저장되지 않습니다.' +
      (at ? ' (' + esc(new Date(at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) + ' 데이터)' : '') + '</span><span style="flex:1"></span>' +
      '<button data-t="reset" style="background:#fff;color:#b45309;border-color:#fff">↻ 최신 데이터로 다시 시작</button><button data-t="end" style="background:#7c2d12;border-color:#7c2d12;color:#fff">테스트 끝내기</button>';
    document.body.prepend(bar);
    bar.onclick = async e => {
      const t = e.target.dataset && e.target.dataset.t; if (!t) return;
      if (t === 'reset') {
        if (!confirm('지금까지 테스트한 내용을 버리고, 실제 최신 데이터(새로 들어온 원티드 포함)로 다시 시작할까요?')) return;
        busy('최신 데이터 복사 중…');
        try { await testCopy(store.real); location.reload(); } catch (err) { idle(); toast('복사하지 못했습니다: ' + err.message); }
      } else {
        if (!confirm('테스트를 끝내고 테스트 내용을 지웁니다. 실제 근무표는 그대로입니다.')) return;
        testClear(); try { window.close(); } catch (z) { /* 무시 */ }
        setTimeout(() => { location.href = location.pathname; }, 300);
      }
    };
  }

  // ---------------------------------------------------------------- 시작
  async function start() {
    const hp = new URLSearchParams(location.hash.slice(1));
    if (hp.get('error')) {
      history.replaceState(null, '', location.pathname);
      setTimeout(() => { $('#loginErr').textContent = /expired|invalid/i.test(hp.get('error_description') || hp.get('error_code') || '') ? '메일 링크가 만료됐습니다. [비밀번호를 잊었어요]를 다시 눌러 새 메일을 받으세요.' : '메일 링크로 들어가지 못했습니다: ' + (hp.get('error_description') || hp.get('error')); }, 0);
    }
    $('#appTitle').textContent = CFG.TITLE || '응급실 간호 근무표';
    if (store.local) { $('#modeTag').classList.remove('hidden'); $('#btnPw').classList.add('hidden'); $('#btnForgot').classList.add('hidden'); }
    const ses = await store.session().catch(() => null);
    if (!ses) { $('#login').classList.remove('hidden'); return; }
    S.user = ses.user && ses.user.email || '';
    $('#who').textContent = S.user;
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
    if (store.test) {
      if (!localStorage.getItem(TEST_P + 'config')) { try { await testCopy(store.real); } catch (e) { toast('테스트용 복사를 못 했습니다: ' + e.message); } }
      if (!document.body.dataset.testBar) { document.body.dataset.testBar = '1'; testBar(); }
    }
    await loadAll();
    if (!store.test) setTimeout(() => { seatBackfill().catch(() => {}); }, 2000);
    if (canPrep() && !isAdmin()) { S.tab = 'todo'; render(); }   // 간호 준비 담당자는 [⭐ 할 일]부터
    try { presStart(); } catch (e) { /* 같이 보기는 없어도 됨 */ }
    let seen = '1';
    try { seen = localStorage.getItem('afch-roster:tourDone'); } catch (e) { /* 무시 */ }
    if (!seen) startTour();
  }
  $('#btnTour').onclick = () => startTour();
  $('#btnLogin').onclick = async () => {
    $('#loginErr').textContent = '';
    try { await store.login($('#email').value.trim(), $('#pw').value); $('#pw').value = ''; await start(); }
    catch (e) { $('#loginErr').innerHTML = await loginErrText(e); }
  };
  $('#pw').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btnLogin').click(); });
  // 로그인 실패 이유를 나눠서 보여 줌 (비밀번호 틀림 / 서버 연결 막힘 / 브라우저 저장 막힘)
  async function loginErrText(e) {
    const m = String((e && (e.message || e.name)) || e);
    if (/invalid login credentials|invalid_credentials/i.test(m))
      return '아이디(이메일)나 비밀번호가 틀립니다.<br><span class="note">Caps Lock이 켜져 있지 않은지, 한/영 키가 영문인지 확인하세요. 아이디는 이메일 전체입니다.</span>';
    if (/email not confirmed/i.test(m)) return '아직 확인되지 않은 계정입니다. 관리자에게 알려 주세요.';
    let reach = '';
    try {
      const r = await fetch(CFG.SUPABASE_URL + '/auth/v1/health', { headers: { apikey: CFG.SUPABASE_ANON_KEY } });
      reach = r.ok ? 'ok' : 'http ' + r.status;
    } catch (x) { reach = 'blocked'; }
    if (reach === 'blocked' || /fetch|network|load failed/i.test(m))
      return '<b>저장소 서버에 연결하지 못했습니다.</b> 비밀번호 문제가 아닙니다.<br><span class="note">이 PC의 네트워크(국방망 등)가 <b>supabase.co</b> 주소를 막고 있는 것 같습니다. 휴대폰이나 다른 PC에서는 됩니다. 보안 담당에게 이 주소 허용을 요청해야 합니다.</span>' +
        '<div class="note" style="margin-top:4px">자세히: ' + esc(m) + ' / 연결 검사: ' + reach + '</div>';
    if (/storage|quota|securityerror/i.test(m))
      return '이 브라우저가 로그인 정보를 저장하지 못하게 막혀 있습니다 (시크릿 창이거나 보안 설정). 일반 창의 크롬·엣지로 열어 보세요.<div class="note">자세히: ' + esc(m) + '</div>';
    return '로그인하지 못했습니다.<div class="note">자세히: ' + esc(m) + ' / 연결 검사: ' + reach + '</div>';
  }
  $('#pw').addEventListener('keyup', e => {
    const caps = e.getModifierState && e.getModifierState('CapsLock');
    const han = /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test($('#pw').value);
    const w = caps ? 'Caps Lock이 켜져 있습니다.' : han ? '비밀번호가 한글로 입력되고 있습니다. 한/영 키를 눌러 주세요.' : '';
    if (w) $('#loginErr').textContent = w;
    else if (/^(Caps Lock|비밀번호가 한글)/.test($('#loginErr').textContent)) $('#loginErr').textContent = '';
  });
  $('#btnLogout').onclick = async () => { await flush(); await store.logout(); location.reload(); };
  $('#btnReload').onclick = async () => { await flush(); await loadAll(); toast('최신 내용을 불러왔습니다.'); };
  start().catch(e => { document.body.innerHTML = '<div class="card err" style="margin:20px">시작하지 못했습니다: ' + esc(e.message) + '</div>'; });
})();
