(function () {
  const REFRESH_MS = 10000;
  const $ = (id) => document.getElementById(id);
  const personForm = $('person-form');
  const dialog = $('dialog');

  let state = null;
  let selected = null;
  let submitting = false;

  const store = {
    get(key) { try { return JSON.parse(localStorage.getItem('draw.' + key)); } catch { return null; } },
    set(key, value) { try { localStorage.setItem('draw.' + key, JSON.stringify(value)); } catch { /* โหมดส่วนตัวบางเครื่องเก็บข้อมูลไม่ได้ */ } },
    clear() { try { for (const key of ['ticket', 'token', 'person']) localStorage.removeItem('draw.' + key); } catch { /* เหมือนด้านบน */ } },
  };

  let person = store.get('person');
  let token = store.get('token') || newToken();

  function newToken() {
    const value = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    store.set('token', value);
    return value;
  }

  function show(view) {
    personForm.hidden = view !== 'person';
    $('board-view').hidden = view !== 'board';
    $('ticket-view').hidden = view !== 'ticket';
    $('reload').hidden = view !== 'error';
  }

  function freeNumbers() {
    const taken = new Set(state.taken);
    return state.numbers.filter((n) => !taken.has(n));
  }

  // สร้างป้ายใหม่เฉพาะตอนชุดเบอร์เปลี่ยน
  let boardKey = null;
  function buildBoard() {
    const key = state.numbers.join();
    if (key === boardKey) return;
    boardKey = key;
    $('board').replaceChildren(...state.numbers.map((number) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = number > 999 ? 'tag long' : 'tag';
      button.dataset.number = number;
      button.append(Object.assign(document.createElement('span'), { textContent: number }));
      return button;
    }));
  }

  function render() {
    document.title = state.title;
    $('title').textContent = state.title;
    buildBoard();

    const free = new Set(freeNumbers());
    for (const button of $('board').children) {
      const number = Number(button.dataset.number);
      const isFree = free.has(number);
      button.disabled = !isFree || !state.open;
      button.classList.toggle('gone', !isFree);
      button.setAttribute('aria-label', isFree ? `เบอร์ ${number}` : `เบอร์ ${number} ถูกเลือกแล้ว`);
    }
    $('person-bar').hidden = !person;
    if (person) $('person').textContent = `${person.name}, ${person.branch}`;
    $('random').hidden = !state.open || free.size === 0;
    $('remaining').textContent = `${free.size} / ${state.total}`;
    $('remaining-pill').hidden = false;
    $('status').textContent =
      free.size === 0 ? 'ทุกเบอร์ถูกเลือกครบแล้ว'
      : !state.open ? 'ขณะนี้ปิดรับการเลือกเบอร์'
      : `เหลือ ${free.size} จาก ${state.total} เบอร์`;
  }

  // สร้างรายชื่อสาขาใหม่เฉพาะตอนข้อมูลเปลี่ยน จะได้ไม่ล้างค่าที่กำลังเลือก
  let branchKey = null;
  function renderBranches() {
    const key = JSON.stringify(state.branches);
    if (key === branchKey) return;
    branchKey = key;
    const current = $('branch').value || (person && person.branch) || '';
    $('branch').replaceChildren(new Option('เลือกสาขา', ''), ...state.branches.map((b) => new Option(b, b)));
    if (state.branches.includes(current)) $('branch').value = current;
  }

  function showPersonForm(message) {
    if (person) {
      $('branch').value = person.branch;
      personForm.elements.name.value = person.name;
    }
    setError('person-error', message);
    show('person');
    window.scrollTo(0, 0);
  }

  function setError(id, message) {
    $(id).textContent = message || '';
    $(id).hidden = !message;
  }

  function showTicket(pick) {
    $('ticket-number').textContent = pick.number;
    $('ticket-number').classList.toggle('long', pick.number > 999);
    $('ticket-name').textContent = pick.name;
    $('ticket-meta').textContent = `${pick.branch}, ${formatTime(pick.time)}`;
    $('remaining-pill').hidden = true;
    $('status').textContent = 'สวัสดีปีใหม่ ขอให้โชคดี';
    show('ticket');
    window.scrollTo(0, 0);
  }

  async function refresh() {
    const result = await callApi('draw_state');
    if (!result.ok) return result;
    state = result;
    if (!$('ticket-view').hidden) return result;
    render();
    renderBranches();
    return result;
  }

  async function load() {
    show(null);
    if (!window.SUPABASE_URL) {
      $('status').textContent = 'เว็บนี้ยังตั้งค่าไม่เสร็จ กรุณาลองใหม่ภายหลัง';
      return;
    }
    $('status').textContent = 'กำลังโหลดเบอร์…';

    const ticket = store.get('ticket');
    if (ticket) {
      const result = await callApi('draw_check', { p_number: ticket.number, p_token: token });
      if (!result.ok || result.pick) return showTicket(result.pick || ticket);
      store.clear();
      if (person) store.set('person', person);
      token = newToken();
    }

    const result = await refresh();
    if (!result.ok) {
      $('status').textContent = result.message;
      return show('error');
    }
    const canPick = state.open && state.taken.length < state.total;
    if (person || !canPick) show('board');
    else showPersonForm();
    if (ticket) $('status').textContent = `เบอร์ ${ticket.number} ของคุณถูก admin ยกเลิกแล้ว กรุณาเลือกใหม่`;
  }

  function openDialog(number) {
    selected = number;
    $('picked').textContent = number;
    $('confirm').textContent = `ยืนยันเบอร์ ${number}`;
    $('dialog-person').textContent = `${person.name}, ${person.branch}`;
    setError('dialog-error');
    dialog.showModal();
  }

  function setSubmitting(value) {
    submitting = value;
    $('confirm').disabled = value;
    $('back').disabled = value;
    $('confirm').textContent = value ? 'กำลังบันทึก…' : `ยืนยันเบอร์ ${selected}`;
  }

  $('board').addEventListener('click', (event) => {
    const button = event.target.closest('.tag');
    if (button && !button.disabled) openDialog(Number(button.dataset.number));
  });

  $('random').addEventListener('click', () => {
    const free = freeNumbers();
    if (free.length) openDialog(free[Math.floor(Math.random() * free.length)]);
  });

  $('back').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (submitting) event.preventDefault(); });

  personForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const { name, branch } = Object.fromEntries(new FormData(personForm));
    if (!name.trim()) return setError('person-error', 'กรุณากรอกชื่อ-นามสกุล');
    person = { name: name.trim().replace(/\s+/g, ' '), branch };
    store.set('person', person);
    render();
    show('board');
    window.scrollTo(0, 0);
  });

  $('edit-person').addEventListener('click', () => showPersonForm());

  $('confirm').addEventListener('click', async () => {
    if (submitting) return;
    setSubmitting(true);
    setError('dialog-error');
    const result = await callApi('draw_pick', { p_number: selected, p_name: person.name, p_branch: person.branch, p_token: token });
    setSubmitting(false);

    if (result.ok) {
      store.set('ticket', result.pick);
      dialog.close();
      return showTicket(result.pick);
    }
    if (result.taken) {
      state.taken = result.taken;
      render();
    }
    if (result.code === 'already_picked' || result.code === 'invalid') {
      dialog.close();
      return showPersonForm(result.message);
    }
    if (result.code === 'closed' || result.code === 'gone') refresh();
    setError('dialog-error', result.message);
  });

  $('next-person').addEventListener('click', () => {
    store.clear();
    person = null;
    personForm.reset();
    token = newToken();
    load();
  });
  $('reload').addEventListener('click', load);

  setInterval(() => { if (!document.hidden && state && $('ticket-view').hidden && !submitting) refresh(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state && $('ticket-view').hidden && !submitting) refresh(); });

  load();
})();
