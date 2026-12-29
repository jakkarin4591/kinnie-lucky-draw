// หิมะตกด้านหลังเนื้อหา ตอนนี้เป็นตัวอย่าง แสดงเฉพาะลิงก์ที่ลงท้ายด้วย ?snow
(function () {
  if (!new URLSearchParams(location.search).has('snow')) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const FRAME_MS = 33; // ราว 30 ภาพต่อวินาที เพื่อประหยัดแบตเตอรี่
  const canvas = document.createElement('canvas');
  canvas.className = 'snow';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  let width, height, flakes = [];

  function makeFlake(anywhere) {
    const depth = Math.random(); // 0 ไกล 1 ใกล้
    return {
      x: Math.random() * width,
      y: anywhere ? Math.random() * height : -10,
      radius: 1.6 + depth * 3.4,
      speed: 28 + depth * 50, // พิกเซลต่อวินาที
      sway: 8 + Math.random() * 18,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.6 + depth * 0.4,
    };
  }

  function resize() {
    if (width === canvas.clientWidth && height === canvas.clientHeight) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#fff';
    const count = Math.min(140, Math.round(width * height / 5500));
    flakes = Array.from({ length: count }, () => makeFlake(true));
  }

  let last = 0;
  function draw(now) {
    requestAnimationFrame(draw); // เบราว์เซอร์หยุดให้เองเมื่อสลับไปแท็บอื่น
    if (now - last < FRAME_MS - 4) return;
    const seconds = Math.min(now - last, 100) / 1000;
    last = now;
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.y += f.speed * seconds;
      f.phase += seconds;
      if (f.y > height + 10) flakes[i] = makeFlake(false);
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      ctx.arc(f.x + Math.sin(f.phase) * f.sway, f.y, f.radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  resize();
  addEventListener('resize', resize);
  requestAnimationFrame(draw);
})();
