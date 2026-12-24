(function () {
  const REFRESH_MS = 30000;
  const $ = (id) => document.getElementById(id);
  const form = $('form');
  const dialog = $('dialog');

  let state = null;
  let selected = null;
  let submitting = false;

  const store = {
    get(key) { try { return JSON.parse(localStorage.getItem('draw.' + key)); } catch { return null; } },
    set(key, value) { try { localStorage.setItem('draw.' + key, JSON.stringify(value)); } catch { /* โหมดส่วนตัวบางเครื่องเก็บข้อมูลไม่ได้ */ } },
    clear() { try { localStorage.removeItem('draw.ticket'); localStorage.removeItem('draw.token'); } catch { /* เหมือนด้านบน */ } },
  };

  let token = store.get('token') || newToken();

  function newToken() {
    const value = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    store.set('token', value);
    return value;
  }

  function show(view) {
    $('board-view').hidden = view !== 'board';
    $('ticket-view').hidden = view !== 'ticket';
    $('reload').hidden = view !== 'error';
  }

  function freeNumbers() {
    const taken = new Set(state.taken);
    return Array.from({ length: state.total }, (_, i) => i + 1).filter((n) => !taken.has(n));
  }

  function buildBoard() {
    $('board').replaceChildren(...Array.from({ length: state.total }, (_, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tag';
      button.dataset.number = i + 1;
      button.append(Object.assign(document.createElement('span'), { textContent: i + 1 }));
      return button;
    }));
  }

  function render() {
    document.title = state.title;
    $('title').textContent = state.title;
    $('code-label').textContent = state.codeLabel;
    if ($('board').childElementCount !== state.total) buildBoard();

    const free = new Set(freeNumbers());
    for (const button of $('board').children) {
      const number = Number(button.dataset.number);
      const isFree = free.has(number);
      button.disabled = !isFree || !state.open;
      button.classList.toggle('gone', !isFree);
      button.setAttribute('aria-label', isFree ? `เบอร์ ${number}` : `เบอร์ ${number} ถูกเลือกแล้ว`);
    }
    $('random').hidden = !state.open || free.size === 0;
    $('status').textContent =
      free.size === 0 ? 'ทุกเบอร์ถูกเลือกครบแล้ว'
      : !state.open ? 'ขณะนี้ปิดรับการเลือกเบอร์'
      : `เหลือ ${free.size} จาก ${state.total} เบอร์`;
  }

  // สร้างช่องสาขาเฉพาะตอนรายชื่อเปลี่ยน จะได้ไม่ล้างค่าที่กำลังกรอก
  let branchKey = null;
  function renderBranch() {
    const key = JSON.stringify(state.branches);
    if (key === branchKey) return;
    branchKey = key;
    let field;
    if (state.branches.length) {
      field = document.createElement('select');
      field.append(new Option('เลือกสาขา', ''), ...state.branches.map((b) => new Option(b, b)));
    } else {
      field = document.createElement('input');
      field.maxLength = 100;
    }
    field.name = 'branch';
    field.required = true;
    $('branch-slot').replaceChildren(field);
  }

  function showTicket(pick) {
    $('ticket-number').textContent = pick.number;
    $('ticket-name').textContent = pick.name;
    $('ticket-meta').textContent = `${pick.branch}, ${formatTime(pick.time)}`;
    $('status').textContent = 'สวัสดีปีใหม่ ขอให้โชคดี';
    show('ticket');
    window.scrollTo(0, 0);
  }

  async function refresh() {
    const result = await callApi();
    if (!result.ok) return result;
    state = result;
    if (!$('ticket-view').hidden) return result;
    render();
    if (!dialog.open) renderBranch();
    return result;
  }

  async function load() {
    show(null);
    if (!window.API_URL) {
      $('status').textContent = 'เว็บนี้ยังตั้งค่าไม่เสร็จ (ยังไม่ได้ใส่ URL ใน config.js)';
      return;
    }
    $('status').textContent = 'กำลังโหลดเบอร์…';

    const ticket = store.get('ticket');
    if (ticket) {
      const result = await callApi({ action: 'check', token, number: ticket.number });
      if (!result.ok || result.pick) return showTicket(result.pick || ticket);
      store.clear();
      token = newToken();
    }

    const result = await refresh();
    if (!result.ok) {
      $('status').textContent = result.message;
      return show('error');
    }
    show('board');
    if (ticket) $('status').textContent = `เบอร์ ${ticket.number} ของคุณถูก admin ยกเลิกแล้ว กรุณาเลือกใหม่`;
  }

  function openDialog(number) {
    selected = number;
    $('picked').textContent = number;
    $('confirm').textContent = `ยืนยันเบอร์ ${number}`;
    $('form-error').hidden = true;
    renderBranch();
    dialog.showModal();
  }

  function showError(message) {
    $('form-error').textContent = message;
    $('form-error').hidden = false;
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

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    $('form-error').hidden = true;
    const { name, code, branch } = Object.fromEntries(new FormData(form));
    const result = await callApi({ action: 'pick', number: selected, name, code, branch, token });
    setSubmitting(false);

    if (result.ok) {
      store.set('ticket', result.pick);
      form.reset();
      dialog.close();
      return showTicket(result.pick);
    }
    if (result.taken) {
      state.taken = result.taken;
      render();
    }
    if (result.code === 'closed') refresh();
    showError(result.message);
  });

  $('next-person').addEventListener('click', () => {
    store.clear();
    token = newToken();
    load();
  });
  $('reload').addEventListener('click', load);

  setInterval(() => { if (!document.hidden && !$('board-view').hidden && !submitting) refresh(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('board-view').hidden && !submitting) refresh(); });

  load();
})();
