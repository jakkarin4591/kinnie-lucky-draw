(function () {
  const REFRESH_MS = 10000;
  const $ = (id) => document.getElementById(id);
  const dialog = $('dialog');
  let password = sessionStorage.getItem('draw.admin') || '';
  let data = null;
  let confirmAction = null;
  let editingBranch = null;
  let latestRequest = 0;

  function setError(id, message) {
    $(id).textContent = message || '';
    $(id).hidden = !message;
  }

  function showLogin(message) {
    latestRequest++;
    password = '';
    data = null;
    sessionStorage.removeItem('draw.admin');
    $('rows').replaceChildren();
    $('panel').hidden = true;
    $('login').hidden = false;
    setError('login-error', message);
  }

  async function refresh() {
    const request = ++latestRequest;
    const result = await callApi('draw_list', { p_password: password });
    if (request !== latestRequest) return; // มีคำขอใหม่กว่าแล้ว อย่าให้ข้อมูลเก่าทับ
    if (!result.ok) {
      if (result.code === 'unauthorized' || !data) return showLogin(result.message);
      return setError('panel-error', result.message);
    }
    sessionStorage.setItem('draw.admin', password);
    data = result;
    setError('panel-error');
    $('login').hidden = true;
    $('panel').hidden = false;
    render();
  }

  function visiblePicks() {
    const query = $('search').value.trim().toLowerCase();
    const branch = $('branch').value;
    const byNumber = $('sort').value === 'number';
    return data.picks
      .filter((p) => !branch || p.branch === branch)
      .filter((p) => !query || String(p.number) === query || p.name.toLowerCase().includes(query))
      .sort((a, b) => (byNumber ? a.number - b.number : b.time.localeCompare(a.time)));
  }

  function renderBranches() {
    const counts = new Map();
    for (const p of data.picks) counts.set(p.branch, (counts.get(p.branch) || 0) + 1);
    const current = $('branch').value;
    const names = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'th'));
    $('branch').replaceChildren(new Option('ทุกสาขา', ''), ...names.map((n) => new Option(`${n} (${counts.get(n)})`, n)));
    if (counts.has(current)) $('branch').value = current;
  }

  function render() {
    $('title').textContent = data.title;
    $('toggle').textContent = data.open ? 'ปิดรับการเลือกเบอร์' : 'เปิดรับการเลือกเบอร์';
    $('summary').textContent = `เลือกแล้ว ${data.picks.length} คน เหลือ ${data.total - data.picks.length} จาก ${data.total} เบอร์ (${data.open ? 'เปิดรับอยู่' : 'ปิดรับแล้ว'})`;
    renderBranches();
    renderRows();
    renderSettings();
  }

  function renderRows() {
    const picks = visiblePicks();
    $('rows').replaceChildren(...picks.map((p) => {
      const row = document.createElement('tr');
      for (const value of [p.number, p.name, p.branch, formatTime(p.time)]) {
        row.append(Object.assign(document.createElement('td'), { textContent: value }));
      }
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'ยกเลิก' });
      button.setAttribute('aria-label', `ยกเลิกเบอร์ ${p.number} ของ ${p.name}`);
      button.addEventListener('click', () => askCancel(p));
      const cell = document.createElement('td');
      cell.append(button);
      row.append(cell);
      return row;
    }));
    $('empty').hidden = picks.length > 0;
    $('empty').textContent = data.picks.length ? 'ไม่พบรายการที่ค้นหา' : 'ยังไม่มีพนักงานเลือกเบอร์';
  }

  // เปิดกล่องยืนยัน action ต้องคืนผลจาก API ถ้าไม่สำเร็จจะแสดงข้อความในกล่อง
  function askConfirm({ title, body, label, action }) {
    $('dialog-title').textContent = title;
    $('dialog-body').textContent = body;
    $('proceed').textContent = label;
    confirmAction = action;
    setError('dialog-error');
    dialog.showModal();
  }

  function askCancel(pick) {
    askConfirm({
      title: `ยกเลิกเบอร์ ${pick.number} ของ ${pick.name}?`,
      body: 'เบอร์นี้จะกลับไปว่างให้คนอื่นเลือกได้ และพนักงานคนนี้จะเลือกใหม่ได้อีกครั้ง',
      label: 'ยกเลิกเบอร์',
      async action() {
        const result = await callApi('draw_cancel', { p_password: password, p_number: pick.number, p_name: pick.name });
        // not_found เกิดได้เมื่อระบบส่งซ้ำหลังเน็ตหลุด แปลว่ายกเลิกไปแล้ว
        if (!result.ok && result.code !== 'not_found') return result;
        data.picks = data.picks.filter((p) => p.number !== pick.number);
        render();
        return { ok: true };
      },
    });
  }

  function askRemoveBranch(name) {
    const count = data.picks.filter((p) => p.branch === name).length;
    askConfirm({
      title: `ลบสาขา ${name}?`,
      body: count
        ? `พนักงานจะเลือกสาขานี้ไม่ได้อีก ส่วน ${count} คนที่เลือกเบอร์ไปแล้วยังอยู่ในรายชื่อ`
        : 'พนักงานจะเลือกสาขานี้ไม่ได้อีก เพิ่มกลับภายหลังได้',
      label: 'ลบสาขา',
      action: () => callApi('draw_remove_branch', { p_password: password, p_name: name }),
    });
  }

  // แสดงเบอร์ที่เรียงกันเป็นช่วง เช่น 1-200, 222, 333
  function toRanges(numbers) {
    const ranges = [];
    for (const n of numbers) {
      const last = ranges[ranges.length - 1];
      if (last && n === last[1] + 1) last[1] = n;
      else ranges.push([n, n]);
    }
    return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
  }

  function makeButton(text, label, onClick) {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: text });
    button.setAttribute('aria-label', label);
    button.addEventListener('click', onClick);
    return button;
  }

  function renderSettings() {
    $('numbers-summary').textContent = `ตอนนี้มี ${data.total} เบอร์: ${toRanges(data.numbers)}`;
    if (editingBranch !== null) return; // อย่าล้างชื่อที่กำลังแก้
    $('branch-list').replaceChildren(...data.branches.map((name) => {
      const item = document.createElement('li');
      const count = data.picks.filter((p) => p.branch === name).length;
      const text = Object.assign(document.createElement('span'), { textContent: count ? `${name} (เลือกแล้ว ${count} คน)` : name });
      item.append(text, makeButton('แก้ชื่อ', `แก้ชื่อสาขา ${name}`, () => editBranch(item, name)), makeButton('ลบ', `ลบสาขา ${name}`, () => askRemoveBranch(name)));
      return item;
    }));
  }

  function editBranch(item, name) {
    editingBranch = null;
    renderSettings();
    item = $('branch-list').children[data.branches.indexOf(name)];
    editingBranch = name;
    const form = document.createElement('form');
    const input = Object.assign(document.createElement('input'), { value: name, required: true, maxLength: 100 });
    input.setAttribute('aria-label', `ชื่อใหม่ของสาขา ${name}`);
    const save = Object.assign(document.createElement('button'), { type: 'submit', className: 'link', textContent: 'บันทึก' });
    const stop = () => { editingBranch = null; renderSettings(); };
    form.append(input, save, makeButton('ไม่แก้', 'ไม่แก้ชื่อสาขา', stop));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (input.value.trim() === name) return stop();
      save.disabled = true;
      const result = await callApi('draw_rename_branch', { p_password: password, p_name: name, p_new_name: input.value });
      save.disabled = false;
      showMessage('branch-message', result, `เปลี่ยนชื่อเป็น ${input.value.trim()} แล้ว`);
      if (!result.ok) return;
      editingBranch = null;
      refresh();
    });
    item.replaceChildren(form);
    input.focus();
  }

  function showMessage(id, result, success) {
    $(id).textContent = result.ok ? success : result.message;
    $(id).className = result.ok ? 'success' : 'error';
    $(id).hidden = false;
  }

  $('numbers-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const adding = !event.submitter || event.submitter.value === 'add';
    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => { b.disabled = true; });
    const result = await callApi(adding ? 'draw_add_numbers' : 'draw_remove_numbers', { p_password: password, p_numbers: form.elements.numbers.value });
    buttons.forEach((b) => { b.disabled = false; });
    showMessage('numbers-message', result, adding
      ? `เพิ่มแล้ว ${result.added} เบอร์${result.skipped ? ` (มีอยู่แล้ว ${result.skipped} เบอร์)` : ''}`
      : `ลบแล้ว ${result.removed} เบอร์`);
    if (result.ok) form.reset();
    refresh();
  });

  $('branch-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button');
    const name = form.elements.name.value.trim();
    button.disabled = true;
    const result = await callApi('draw_add_branch', { p_password: password, p_name: name });
    button.disabled = false;
    showMessage('branch-message', result, `เพิ่มสาขา ${name} แล้ว`);
    if (result.ok) form.reset();
    refresh();
  });

  for (const tab of document.querySelectorAll('[data-tab]')) {
    tab.addEventListener('click', () => {
      for (const t of document.querySelectorAll('[data-tab]')) {
        t.setAttribute('aria-pressed', String(t === tab));
        $('tab-' + t.dataset.tab).hidden = t !== tab;
      }
    });
  }

  $('proceed').addEventListener('click', async () => {
    $('proceed').disabled = true;
    const result = await confirmAction();
    $('proceed').disabled = false;
    if (!result.ok) return setError('dialog-error', result.message);
    dialog.close();
    refresh();
  });
  $('keep').addEventListener('click', () => dialog.close());

  $('login').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('login').querySelector('button');
    password = $('login').elements.password.value.trim();
    button.disabled = true;
    await refresh();
    button.disabled = false;
    if (data) $('login').reset();
  });
  $('toggle').addEventListener('click', async () => {
    $('toggle').disabled = true;
    const result = await callApi('draw_set_open', { p_password: password, p_open: !data.open });
    await refresh();
    $('toggle').disabled = false;
    if (!result.ok) setError('panel-error', result.message);
  });
  $('logout').addEventListener('click', () => showLogin());

  $('search').addEventListener('input', renderRows);
  $('branch').addEventListener('change', renderRows);
  $('sort').addEventListener('change', renderRows);

  $('export').addEventListener('click', () => {
    // เติม ' หน้าข้อความที่ Excel จะตีความเป็นสูตร
    const quote = (value) => `"${String(value).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
    const lines = [['เบอร์', 'ชื่อ-นามสกุล', 'สาขา', 'เวลา'], ...visiblePicks().map((p) => [p.number, p.name, p.branch, formatTime(p.time)])];
    // BOM ทำให้ Excel อ่านภาษาไทยถูกต้อง
    const blob = new Blob(['\ufeff' + lines.map((l) => l.map(quote).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'ผลจับสลาก.csv' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });

  setInterval(() => { if (data && !document.hidden && !dialog.open) refresh(); }, REFRESH_MS);

  if (!window.SUPABASE_URL) showLogin('เว็บนี้ยังตั้งค่าไม่เสร็จ');
  else if (password) refresh();
  else showLogin();
})();
