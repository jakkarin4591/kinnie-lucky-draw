(function () {
  const TIMEOUT_MS = 20000;

  async function request(name, params) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(`${window.SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: window.SUPABASE_KEY },
        body: JSON.stringify(params),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // คำสั่งทุกตัวส่งซ้ำได้โดยไม่เกิดรายการซ้ำ จึงลองใหม่ให้เองเมื่อเน็ตสะดุด
  window.callApi = async function (name, params = {}) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request(name, params);
      } catch (error) {
        if (attempt === 2) return { ok: false, code: 'network', message: 'เชื่อมต่อไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่' };
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1) + Math.random() * 1000));
      }
    }
  };

  window.formatTime = function (iso) {
    const date = new Date(iso);
    if (isNaN(date)) return iso;
    return date.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' น.';
  };
})();
