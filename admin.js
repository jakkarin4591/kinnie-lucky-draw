(function () {
  const REFRESH_MS = 10000;
  const $ = (id) => document.getElementById(id);
  const dialog = $('dialog');
  let password = sessionStorage.getItem('draw.admin') || '';
  let data = null;
  let cancelling = null;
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
      .filter((p) => !query || String(p.number) === query || `${p.name} ${p.code}`.toLowerCase().includes(query))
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
    $('code-head').textContent = data.codeLabel;
    $('toggle').textContent = data.open ? 'ปิดรับการเลือกเบอร์' : 'เปิดรับการเลือกเบอร์';
    $('summary').textContent = `เลือกแล้ว ${data.picks.length} คน เหลือ ${data.total - data.picks.length} จาก ${data.total} เบอร์ (${data.open ? 'เปิดรับอยู่' : 'ปิดรับแล้ว'})`;
    renderBranches();
    renderRows();
  }

  function renderRows() {
    const picks = visiblePicks();
    $('rows').replaceChildren(...picks.map((p) => {
      const row = document.createElement('tr');
      for (const value of [p.number, p.name, p.code, p.branch, formatTime(p.time)]) {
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

  function askCancel(pick) {
    cancelling = pick;
    $('dialog-title').textContent = `ยกเลิกเบอร์ ${pick.number} ของ ${pick.name}?`;
    setError('dialog-error');
    dialog.showModal();
  }

  $('cancel').addEventListener('click', async () => {
    $('cancel').disabled = true;
    const result = await callApi('draw_cancel', { p_password: password, p_number: cancelling.number, p_code: cancelling.code });
    $('cancel').disabled = false;
    // not_found เกิดได้เมื่อระบบส่งซ้ำหลังเน็ตหลุด แปลว่ายกเลิกไปแล้ว
    if (!result.ok && result.code !== 'not_found') return setError('dialog-error', result.message);
    dialog.close();
    data.picks = data.picks.filter((p) => p.number !== cancelling.number);
    render();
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
    const lines = [['เบอร์', 'ชื่อ-นามสกุล', data.codeLabel, 'สาขา', 'เวลา'], ...visiblePicks().map((p) => [p.number, p.name, p.code, p.branch, formatTime(p.time)])];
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
