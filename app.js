/* 이길선님의 하루 — 잠금·복호화·탭 렌더링 */
(() => {
  'use strict';

  const ENC_URL = 'data.enc.json';
  const SESSION_KEY = 'mydash.key.v1';
  const TODO_KEY = 'mydash.todo.v1';
  const AUTO_LOCK_MS = 30 * 60 * 1000;

  const $ = (id) => document.getElementById(id);
  const el = {
    lock: $('lock'), lockCard: document.querySelector('.lock-card'),
    dots: [...document.querySelectorAll('#dots i')],
    keypad: $('keypad'), lockError: $('lockError'), remember: $('remember'),
    app: $('app'), todayTitle: $('todayTitle'), heroEyebrow: $('heroEyebrow'),
    heroLine: $('heroLine'),
    badgeToday: $('badgeTodayEvents'), badgeWeek: $('badgeWeekEvents'), badgeTodo: $('badgeTodoLeft'),
    todayList: $('todayList'), todayCount: $('todayCount'), upcomingList: $('upcomingList'),
    todoList: $('todoList'), todoDone: $('todoDone'), todoTotal: $('todoTotal'),
    progressFill: $('progressFill'), progressSub: $('progressSub'),
    mailList: $('mailList'), mailCount: $('mailCount'),
    contactSearch: $('contactSearch'), searchClear: $('searchClear'),
    contactList: $('contactList'), contactSummary: $('contactSummary'),
    floorList: $('floorList'), officeImg: $('officeImg'), officeUpdated: $('officeUpdated'),
    ob3Lecture: $('ob3Lecture'), ob3Events: $('ob3Events'),
    ob2Today: $('ob2Today'), ob2Todo: $('ob2Todo'),
    ob1Mail: $('ob1Mail'), ob1Courier: $('ob1Courier'),
    qs3L: $('qs3L'), qs3E: $('qs3E'),
    qs2T: $('qs2T'), qs2Todo: $('qs2Todo'),
    qs1M: $('qs1M'), qs1C: $('qs1C'),
    refreshBtn: $('refreshBtn'), lockBtn: $('lockBtn'), toast: $('toast'),
  };

  let KEY = null;
  let DATA = null;
  let PIN = '';
  let busy = false;
  let hiddenAt = 0;
  let todoState = readTodos();

  /* ── 작은 도우미 ─────────────────────────────── */
  const b64ToBytes = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const bytesToB64 = (bytes) => {
    let s = '';
    bytes.forEach((b) => { s += String.fromCharCode(b); });
    return btoa(s);
  };
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => ymd(new Date());
  const WD = ['일', '월', '화', '수', '목', '금', '토'];

  function parseDateStr(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function diffDays(a, b) {
    return Math.round((parseDateStr(a) - parseDateStr(b)) / 86400000);
  }
  function fmtMonthDay(s) {
    const d = parseDateStr(s);
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  }
  function longDate(s) {
    const d = parseDateStr(s);
    return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WD[d.getDay()]}요일`;
  }
  function dday(s) {
    const d = diffDays(s, todayStr());
    if (d === 0) return '오늘';
    if (d === 1) return '내일';
    if (d === 2) return '모레';
    if (d > 0) return `D-${d}`;
    return `D+${-d}`;
  }

  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.toast.hidden = true; }, 2200);
  }

  function readTodos() {
    try { return JSON.parse(localStorage.getItem(TODO_KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function writeTodos() {
    try { localStorage.setItem(TODO_KEY, JSON.stringify(todoState)); } catch (e) { /* 저장 불가 */ }
  }

  /* ── 암호화 데이터 ───────────────────────────── */
  async function fetchEncrypted() {
    const res = await fetch(`${ENC_URL}?ts=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('데이터를 불러오지 못했어요');
    return res.json();
  }

  async function deriveKey(pin, kdf) {
    const base = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: b64ToBytes(kdf.salt),
        iterations: kdf.iterations || 100000,
        hash: 'SHA-256',
      },
      base,
      { name: 'AES-GCM', length: 256 },
      true,
      ['decrypt']);
  }

  async function decryptFile(file, key) {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(file.cipher.iv) },
      key,
      b64ToBytes(file.ciphertext));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  /* ── 잠금 화면 ───────────────────────────────── */
  function setDots() {
    el.dots.forEach((d, i) => d.classList.toggle('on', i < PIN.length));
  }
  function setError(msg) {
    el.lockError.textContent = msg || '';
  }
  function setBusy(on) {
    busy = on;
    el.keypad.querySelectorAll('button').forEach((b) => { b.disabled = on; });
    if (on) setError('확인 중…');
  }
  function resetPin() {
    PIN = '';
    setDots();
  }
  function failLock(msg) {
    el.lock.classList.add('shake');
    setTimeout(() => el.lock.classList.remove('shake'), 400);
    setError(msg || '비밀번호가 맞지 않아요');
    resetPin();
  }

  async function tryUnlock(pin) {
    if (busy) return;
    setBusy(true);
    try {
      const file = await fetchEncrypted();
      const key = await deriveKey(pin, file.kdf);
      const data = await decryptFile(file, key);
      KEY = key;
      DATA = data;
      if (el.remember.checked) {
        const raw = await crypto.subtle.exportKey('raw', key);
        sessionStorage.setItem(SESSION_KEY, bytesToB64(new Uint8Array(raw)));
      } else {
        sessionStorage.removeItem(SESSION_KEY);
      }
      setError('');
      resetPin();
      showApp();
    } catch (e) {
      if (e && (e.name === 'OperationError' || e.name === 'DataError')) {
        failLock('비밀번호가 맞지 않아요');
      } else {
        failLock('잠시 후 다시 시도해 주세요');
        console.warn(e);
      }
    } finally {
      setBusy(false);
      if (!DATA) el.keypad.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }

  async function restoreSession() {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (!saved) return false;
    try {
      const file = await fetchEncrypted();
      const key = await crypto.subtle.importKey(
        'raw', b64ToBytes(saved), { name: 'AES-GCM' }, true, ['decrypt']);
      const data = await decryptFile(file, key);
      KEY = key;
      DATA = data;
      return true;
    } catch (e) {
      sessionStorage.removeItem(SESSION_KEY);
      return false;
    }
  }

  function showApp() {
    el.lock.hidden = true;
    el.app.hidden = false;
    renderAll();
    window.scrollTo(0, 0);
  }

  function lockNow() {
    KEY = null;
    DATA = null;
    sessionStorage.removeItem(SESSION_KEY);
    resetPin();
    setError('');
    el.app.hidden = true;
    el.lock.hidden = false;
    window.scrollTo(0, 0);
  }

  /* ── 렌더 ───────────────────────────────────── */
  function sortEvents(list) {
    return [...list].sort((a, b) => (a.date + (a.start || '00:00'))
      .localeCompare(b.date + (b.start || '00:00')));
  }

  function weekRange() {
    const now = new Date();
    const shift = (now.getDay() + 6) % 7; // 월요일 시작
    const mon = new Date(now);
    mon.setDate(now.getDate() - shift);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    return [ymd(mon), ymd(sun)];
  }

  function eventTimeHtml(ev) {
    if (ev.allDay) return `<div class="event-time">종일<small>하루</small></div>`;
    const end = ev.end ? `<small>~${esc(ev.end)}</small>` : '';
    return `<div class="event-time">${esc(ev.start || '')}${end}</div>`;
  }

  function eventChip(ev) {
    if (ev.kind === 'lecture') return '<span class="chip lecture">특강</span>';
    if (ev.kind === 'reservation') return '<span class="chip reservation">예약</span>';
    if (ev.kind === 'holiday') return '<span class="chip holiday">휴일</span>';
    if (ev.kind === 'reminder') return '<span class="chip">알림</span>';
    return '';
  }

  function renderToday() {
    const today = todayStr();
    const events = sortEvents(DATA.events || []);
    const todayEvents = events.filter((e) => e.date === today);
    const [wStart, wEnd] = weekRange();
    const weekEvents = events.filter((e) => e.date >= wStart && e.date <= wEnd);
    const remaining = (DATA.todos || []).filter((t) => !todoState[t.id]).length;

    el.todayTitle.textContent = longDate(today);
    el.heroEyebrow.textContent = `오늘의 요약 · ${fmtMonthDay(today)}`;
    el.badgeToday.textContent = todayEvents.length;
    el.badgeWeek.textContent = weekEvents.length;
    el.badgeTodo.textContent = remaining;
    el.todayCount.textContent = todayEvents.length ? `${todayEvents.length}개` : '';

    if (todayEvents.length) {
      const first = todayEvents.find((e) => e.start) || todayEvents[0];
      el.heroLine.textContent = first.start
        ? `${first.start} ${first.title} 일정으로 하루가 시작돼요.`
        : `${first.title} 일정이 있어요.`;
    } else {
      el.heroLine.textContent = '오늘은 적어둔 일정이 없어요. 천천히 쉬어 가도 좋아요.';
    }

    el.todayList.innerHTML = todayEvents.length
      ? todayEvents.map((ev) => `
        <article class="event">
          ${eventTimeHtml(ev)}
          <div class="event-body">
            <p class="event-title">${esc(ev.title)}</p>
            ${ev.note ? `<p class="event-note">${esc(ev.note)}</p>` : ''}
            ${eventChip(ev)}
          </div>
        </article>`).join('')
      : '<p class="empty">오늘은 비어 있어요 ☁️</p>';

    const upcoming = events.filter((e) => e.date > today);
    if (!upcoming.length) {
      el.upcomingList.innerHTML = '<p class="empty">다가오는 일정이 없어요</p>';
      return;
    }
    const byDate = new Map();
    upcoming.forEach((e) => {
      if (!byDate.has(e.date)) byDate.set(e.date, []);
      byDate.get(e.date).push(e);
    });
    el.upcomingList.innerHTML = [...byDate.entries()].map(([date, list]) => {
      const d = parseDateStr(date);
      const tag = dday(date);
      return `
        <div class="tline-day">
          <div class="tline-date">
            <span class="tline-badge">${d.getMonth() + 1}/${d.getDate()}</span>
            <span class="tline-weekday">${WD[d.getDay()]}요일</span>
            <span class="tline-dday${tag === '오늘' ? ' today' : ''}">${tag}</span>
          </div>
          <div class="tline-events">
            ${list.map((ev) => `
              <div class="tline-ev">
                <span class="t">${ev.allDay ? '종일' : esc(ev.start || '')}</span>
                <span class="n">${esc(ev.title)}${ev.note ? `<small>${esc(ev.note)}</small>` : ''}</span>
              </div>`).join('')}
          </div>
        </div>`;
    }).join('');
  }

  function dueChip(t) {
    if (!t.due) return '<span class="due">기한 없음</span>';
    const d = diffDays(t.due, todayStr());
    if (d < 0) return `<span class="due over">${-d}일 지남</span>`;
    if (d === 0) return '<span class="due today">오늘 마감</span>';
    if (d <= 7) return `<span class="due soon">D-${d}</span>`;
    return `<span class="due">D-${d}</span>`;
  }

  function renderTodos() {
    const todos = DATA.todos || [];
    const done = todos.filter((t) => todoState[t.id]).length;
    const total = todos.length;
    el.todoDone.textContent = done;
    el.todoTotal.textContent = total;
    el.progressFill.style.width = total ? `${Math.round((done / total) * 100)}%` : '0%';
    el.progressSub.textContent = done === total && total
      ? '오늘 할 일을 모두 마쳤어요. 수고하셨어요! 🎉'
      : '체크하면 오늘 탭과 사무실 탭 숫자도 함께 바뀌어요.';

    const order = [...todos].sort((a, b) => {
      const da = a.due || '9999-12-31';
      const db = b.due || '9999-12-31';
      return da.localeCompare(db);
    });
    el.todoList.innerHTML = order.map((t) => {
      const isDone = !!todoState[t.id];
      return `
        <article class="todo${isDone ? ' done' : ''}" data-todo="${esc(t.id)}">
          <button class="todo-check" data-check="${esc(t.id)}"
                  aria-label="${isDone ? '완료 취소' : '완료 체크'}" aria-pressed="${isDone}">
            ${isDone ? '✓' : ''}
          </button>
          <div class="todo-body">
            <p class="todo-text">${esc(t.text)}</p>
            <div class="todo-meta">
              ${dueChip(t)}
              ${t.category ? `<span class="todo-note">${esc(t.category)}</span>` : ''}
              ${t.note ? `<span class="todo-note">· ${esc(t.note)}</span>` : ''}
            </div>
          </div>
        </article>`;
    }).join('') || '<p class="empty">할 일이 없어요</p>';
  }

  function mailWhen(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const key = ymd(d);
    const today = todayStr();
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (key === today) return `오늘 ${hm}`;
    const y = new Date();
    y.setDate(y.getDate() - 1);
    if (key === ymd(y)) return `어제 ${hm}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }

  function renderMails() {
    const mails = [...(DATA.mails || [])].sort((a, b) => {
      if (!!a.important !== !!b.important) return a.important ? -1 : 1;
      return (b.date || '').localeCompare(a.date || '');
    });
    el.mailCount.textContent = `${mails.length}통`;
    el.mailList.innerHTML = mails.map((m) => `
      <article class="mail${m.important ? ' important' : ''}">
        <div class="mail-top">
          <span class="mail-src${m.source === '네이버' ? ' naver' : ''}">${esc(m.source || '메일')}</span>
          <span class="mail-time">${esc(mailWhen(m.date))}</span>
        </div>
        <p class="mail-from">${esc(m.from)}</p>
        <p class="mail-subject">${esc(m.subject)}</p>
        ${m.summary ? `<p class="mail-sum">${esc(m.summary)}</p>` : ''}
        ${m.tag ? `<span class="mail-tag">${esc(m.tag)}</span>` : ''}
      </article>`).join('') || '<p class="empty">메일이 없어요</p>';
  }

  function renderContacts() {
    const all = DATA.contacts || [];
    const q = (el.contactSearch.value || '').trim();
    const qLower = q.toLowerCase();
    const qDigits = q.replace(/[^0-9]/g, '');
    const list = all.filter((c) => {
      if (!q) return true;
      if (c.name.toLowerCase().includes(qLower)) return true;
      return qDigits.length > 0 && c.phone.replace(/[^0-9]/g, '').includes(qDigits);
    });
    el.searchClear.hidden = !q;
    el.contactSummary.textContent = q
      ? `‘${q}’ 검색 결과 ${list.length}명`
      : `전체 ${all.length}명 · 이름이나 번호로 찾아보세요`;

    el.contactList.innerHTML = list.length
      ? list.map((c) => {
        const initial = c.name.replace(/[#\s]/g, '').slice(0, 1) || '?';
        const tel = c.phone.replace(/[^0-9+]/g, '');
        return `
          <article class="contact">
            <span class="avatar">${esc(initial)}</span>
            <div class="contact-main">
              <p class="contact-name">${esc(c.name)}${c.tag ? `<span class="contact-tag">${esc(c.tag)}</span>` : ''}</p>
              <p class="contact-phone">${esc(c.phone)}</p>
            </div>
            <a class="call-btn" href="tel:${esc(tel)}" aria-label="${esc(c.name)}에게 전화">📞 전화</a>
          </article>`;
      }).join('')
      : '<p class="no-result">찾는 연락처가 없어요.<br>이름의 일부나 번호 몇 자리로 다시 찾아보세요.</p>';
  }

  function renderOffice() {
    const today = todayStr();
    const events = DATA.events || [];
    const todayEvents = events.filter((e) => e.date === today);
    const todos = DATA.todos || [];
    const remaining = todos.filter((t) => !todoState[t.id]).length;
    const courierLeft = todos.filter((t) => t.category === '택배' && !todoState[t.id]).length;
    const mails = DATA.mails || [];
    const upcomingLectures = events.filter((e) => e.kind === 'lecture' && e.date >= today).length;
    const monthPrefix = today.slice(0, 7);
    const monthEvents = events.filter((e) => e.date.startsWith(monthPrefix) && e.date >= today).length;

    const badgeSets = [
      [{ n: mails.length, label: '메일' }, { n: courierLeft, label: '택배 남음' }],
      [{ n: todayEvents.length, label: '오늘 일정' }, { n: remaining, label: '남은 할 일' }],
      [{ n: upcomingLectures, label: '다가오는 특강' }, { n: monthEvents, label: '이번 달 일정' }],
    ];

    const floors = (DATA.office && DATA.office.floors) || [];
    const floorIds = ['floor-1', 'floor-2', 'floor-3'];
    el.floorList.innerHTML = floors.map((f, i) => `
      <article class="floor" id="${floorIds[i] || `floor-${i + 1}`}">
        <div class="floor-top">
          <span class="floor-emoji" aria-hidden="true">${esc(f.emoji || '🏢')}</span>
          <div>
            <p class="floor-name">${esc(f.name)}</p>
            <p class="floor-desc">${esc(f.desc || '')}</p>
          </div>
          <span class="floor-chip">${esc(f.floor || '')}</span>
        </div>
        <div class="floor-badges">
          ${(badgeSets[i] || []).map((b) => `<span class="fbadge"><b>${b.n}</b>${esc(b.label)}</span>`).join('')}
        </div>
      </article>`).join('');

    // 일러스트 위 오버레이 라이브 배지 연동
    if (el.ob3Lecture) el.ob3Lecture.textContent = upcomingLectures;
    if (el.ob3Events) el.ob3Events.textContent = monthEvents;
    if (el.ob2Today) el.ob2Today.textContent = todayEvents.length;
    if (el.ob2Todo) el.ob2Todo.textContent = remaining;
    if (el.ob1Mail) el.ob1Mail.textContent = mails.length;
    if (el.ob1Courier) el.ob1Courier.textContent = courierLeft;

    // 그림 바로 밑 한눈에 보기 카드 연동
    if (el.qs3L) el.qs3L.textContent = upcomingLectures;
    if (el.qs3E) el.qs3E.textContent = monthEvents;
    if (el.qs2T) el.qs2T.textContent = todayEvents.length;
    if (el.qs2Todo) el.qs2Todo.textContent = remaining;
    if (el.qs1M) el.qs1M.textContent = mails.length;
    if (el.qs1C) el.qs1C.textContent = courierLeft;

    // 배지 클릭 시 해당 층 상세 카드로 스크롤
    document.querySelectorAll('[data-jump]').forEach((item) => {
      item.onclick = () => {
        const targetId = item.dataset.jump;
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          targetEl.style.transition = 'box-shadow 0.3s';
          targetEl.style.boxShadow = '0 0 0 3px #f78fb3';
          setTimeout(() => { targetEl.style.boxShadow = ''; }, 1200);
        }
      };
    });

    const updated = DATA.meta && DATA.meta.updated ? new Date(DATA.meta.updated) : null;
    el.officeUpdated.textContent = updated && !isNaN(updated)
      ? `${updated.getMonth() + 1}/${updated.getDate()} ${pad(updated.getHours())}:${pad(updated.getMinutes())} 기준`
      : '';
  }

  function renderAll() {
    if (!DATA) return;
    renderToday();
    renderTodos();
    renderMails();
    renderContacts();
    renderOffice();
  }

  /* ── 탭 ─────────────────────────────────────── */
  function switchTab(name) {
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.hidden = p.id !== `tab-${name}`;
    });
    document.querySelectorAll('.tab').forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ── 이벤트 연결 ─────────────────────────────── */
  el.keypad.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn || busy) return;
    const k = btn.dataset.key;
    if (k === 'del') {
      PIN = PIN.slice(0, -1);
      setDots();
      setError('');
      return;
    }
    if (k && PIN.length < 4) {
      PIN += k;
      setDots();
      setError('');
      if (PIN.length === 4) setTimeout(() => tryUnlock(PIN), 120);
    }
  });

  $('keyHelp').addEventListener('click', () => {
    setError('이길선님이 정한 4자리 비밀번호예요. 잊으셨다면 봄날에게 말씀해 주세요.');
  });

  document.querySelectorAll('.tab').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
  });

  el.todoList.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-check]');
    if (!btn) return;
    const id = btn.dataset.check;
    todoState[id] = !todoState[id];
    if (!todoState[id]) delete todoState[id];
    writeTodos();
    renderTodos();
    renderToday();
    renderOffice();
  });

  el.contactSearch.addEventListener('input', renderContacts);
  el.searchClear.addEventListener('click', () => {
    el.contactSearch.value = '';
    renderContacts();
    el.contactSearch.focus();
  });

  el.lockBtn.addEventListener('click', lockNow);

  el.refreshBtn.addEventListener('click', async () => {
    if (!KEY) return;
    el.refreshBtn.disabled = true;
    el.refreshBtn.textContent = '불러오는 중…';
    try {
      const file = await fetchEncrypted();
      DATA = await decryptFile(file, KEY);
      renderAll();
      toast('최신 정보로 새로고침했어요');
    } catch (e) {
      toast('새로고침에 실패했어요. 잠시 후 다시 시도해 주세요');
    } finally {
      el.refreshBtn.disabled = false;
      el.refreshBtn.textContent = '🔄 최신 정보로 새로고침';
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (el.lock.hidden) return;
    if (/^[0-9]$/.test(ev.key) && PIN.length < 4) {
      PIN += ev.key;
      setDots();
      setError('');
      if (PIN.length === 4) setTimeout(() => tryUnlock(PIN), 120);
    } else if (ev.key === 'Backspace') {
      PIN = PIN.slice(0, -1);
      setDots();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!DATA) return;
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
    } else if (hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS) {
      hiddenAt = 0;
      lockNow();
      toast('30분 자리를 비워 자동으로 잠겼어요');
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }

  /* ── 시작 ───────────────────────────────────── */
  (async () => {
    setDots();
    const ok = await restoreSession();
    if (ok) showApp();
  })();
})();
