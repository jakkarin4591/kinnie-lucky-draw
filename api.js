(function () {
  const TIMEOUT_MS = 40000;

  async function request(body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      // ไม่ตั้ง Content-Type เป็น JSON เพราะ Apps Script ไม่รองรับ CORS preflight
      const options = body ? { method: 'POST', body: JSON.stringify(body) } : {};
      const response = await fetch(window.API_URL, { ...options, signal: controller.signal });
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // คำสั่งทุกตัวส่งซ้ำได้โดยไม่เกิดรายการซ้ำ จึงลองใหม่ให้เองเมื่อเน็ตสะดุด
  window.callApi = async function (body) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request(body);
      } catch (error) {
        if (attempt === 3) return { ok: false, code: 'network', message: 'เชื่อมต่อไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่' };
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1) + Math.random() * 2000));
      }
    }
  };

  window.formatTime = function (iso) {
    const date = new Date(iso);
    if (isNaN(date)) return iso;
    return date.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' น.';
  };
})();
