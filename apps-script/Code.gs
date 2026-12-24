/**
 * ระบบหลังบ้านของเว็บจับสลากปีใหม่
 * วางไฟล์นี้ใน Google Sheet > ส่วนขยาย > Apps Script แล้วสั่งรัน setup หนึ่งครั้ง
 */
const SHEET_PICKS = 'ผลการเลือกเบอร์';
const SHEET_SETTINGS = 'ตั้งค่า';
const SHEET_BRANCHES = 'สาขา';
const SHEET_CANCELLED = 'ประวัติยกเลิก';

const PICK_HEADERS = ['เวลา', 'เบอร์', 'ชื่อ-นามสกุล', 'รหัส', 'สาขา', 'รหัสอ้างอิง (ห้ามแก้)'];
/** รายชื่อเริ่มต้นตอนรัน setup หลังจากนั้นให้แก้ในแผ่นงาน สาขา */
const DEFAULT_BRANCHES = [
  'ออลซีซั่น', 'พหลโยธิน', 'ศุภาลัย', 'สรรพากร', 'วังน้อย',
  'วชิระ', 'จามจุรี', 'OCC', 'เดอะสตรีท', 'ราชวิถี',
  'YWCA', 'ทศมินทร์', 'กรุงศรีพระราม3', 'กรุงศรีเพลินจิต', 'O-nes',
  'รัฐสภา', 'ธรรมศาสตร์', 'One Bangkok', 'เสริมมิตร',
];
const STATE_CACHE_KEY = 'state';
const STATE_CACHE_SECONDS = 10;
const MIN_PASSWORD_LENGTH = 8;

/** สร้างแผ่นงานที่ต้องใช้ รันซ้ำได้โดยข้อมูลเดิมไม่หาย */
function setup() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  book.setSpreadsheetTimeZone('Asia/Bangkok');

  createSheet_(book, SHEET_PICKS, [PICK_HEADERS]);
  createSheet_(book, SHEET_SETTINGS, [
    ['หัวข้อ', 'ค่า', 'คำอธิบาย'],
    ['ชื่อกิจกรรม', 'จับสลากปีใหม่ Kinnie Food', 'ข้อความหัวเว็บ'],
    ['จำนวนเบอร์', '195', 'เบอร์จะเริ่มจาก 1 ถึงจำนวนนี้'],
    ['สถานะ', 'เปิด', 'พิมพ์ เปิด หรือ ปิด เพื่อเปิดหรือปิดรับการเลือกเบอร์'],
    ['ชื่อช่องรหัส', 'รหัสพนักงาน', 'ใช้กันคนเดียวเลือกสองเบอร์ ถ้าไม่มีรหัสพนักงาน เปลี่ยนเป็น เบอร์โทรศัพท์ ได้'],
    ['รหัสผ่าน admin', randomPassword_(), 'ใช้เข้าหน้า admin.html ต้องยาวอย่างน้อย ' + MIN_PASSWORD_LENGTH + ' ตัว'],
  ]);
  createSheet_(book, SHEET_BRANCHES, [['รายชื่อสาขา (แถวละหนึ่งสาขา ถ้าเว้นว่าง พนักงานจะพิมพ์ชื่อสาขาเอง)']]
    .concat(DEFAULT_BRANCHES.map(function (name) { return [name]; })));
  createSheet_(book, SHEET_CANCELLED, [['เวลาที่ยกเลิก'].concat(PICK_HEADERS)]);
  CacheService.getScriptCache().remove(STATE_CACHE_KEY);
}

function createSheet_(book, name, rows) {
  if (book.getSheetByName(name)) return;
  const sheet = book.insertSheet(name);
  const range = sheet.getRange(1, 1, rows.length, rows[0].length);
  range.setNumberFormat('@');
  range.setValues(rows);
  sheet.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function randomPassword_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 12);
}

function doGet() {
  return respond_(getState_);
}

function doPost(e) {
  return respond_(function () {
    const body = JSON.parse(e.postData.contents);
    switch (body.action) {
      case 'pick': return pick_(body);
      case 'check': return check_(body);
      case 'list': return list_(body);
      case 'cancel': return cancel_(body);
      default: return fail_('bad_request', 'คำสั่งไม่ถูกต้อง');
    }
  });
}

function respond_(handler) {
  let result;
  try {
    result = handler();
  } catch (error) {
    console.error(error);
    result = fail_('server_error', 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่');
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, message, extra) {
  return Object.assign({ ok: false, code: code, message: message }, extra || {});
}

/** ข้อมูลที่ทุกคนเห็นได้ มีแค่เบอร์ที่ถูกเลือก ไม่มีชื่อพนักงาน */
function getState_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(STATE_CACHE_KEY);
  if (cached) return JSON.parse(cached);

  const settings = readSettings_();
  const state = {
    ok: true,
    title: settings.title,
    total: settings.total,
    open: settings.open,
    codeLabel: settings.codeLabel,
    branches: readBranches_(),
    taken: readPicks_().map(function (p) { return p.number; }),
  };
  cache.put(STATE_CACHE_KEY, JSON.stringify(state), STATE_CACHE_SECONDS);
  return state;
}

function pick_(body) {
  const number = Number(body.number);
  const name = clean_(body.name, 100);
  const code = normalizeCode_(body.code);
  const branch = clean_(body.branch, 100);
  const token = clean_(body.token, 64);
  const settings = readSettings_();

  if (!name || !code || !branch || !token) return fail_('invalid', 'กรุณากรอกข้อมูลให้ครบทุกช่อง');
  if (!Number.isInteger(number) || number < 1 || number > settings.total) return fail_('invalid', 'เบอร์ไม่ถูกต้อง');

  // ล็อกให้บันทึกได้ทีละคน ตั้งแต่ตรวจว่าเบอร์ว่างจนเขียนลงชีตเสร็จ
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail_('busy', 'มีคนเลือกพร้อมกันจำนวนมาก กรุณากดยืนยันอีกครั้ง');
  try {
    const picks = readPicks_();
    const mine = picks.find(function (p) { return p.code === code; });
    if (mine) {
      // เครื่องเดิมส่งซ้ำเพราะเน็ตหลุด ให้ตอบผลเดิมกลับไป
      if (mine.token === token) return { ok: true, pick: publicPick_(mine) };
      return fail_('already_picked', settings.codeLabel + 'นี้เลือกเบอร์ ' + mine.number + ' ไปแล้ว หากไม่ใช่คุณ กรุณาแจ้ง admin');
    }
    if (!settings.open) return fail_('closed', 'ปิดรับการเลือกเบอร์แล้ว');
    if (picks.some(function (p) { return p.number === number; })) {
      return fail_('taken', 'เบอร์ ' + number + ' เพิ่งถูกเลือกไป กรุณาเลือกเบอร์อื่น', {
        taken: picks.map(function (p) { return p.number; }),
      });
    }

    const time = new Date();
    appendRow_(sheet_(SHEET_PICKS), [time, number, name, code, branch, token], ['yyyy-mm-dd hh:mm:ss', '0', '@', '@', '@', '@']);
    SpreadsheetApp.flush();
    CacheService.getScriptCache().remove(STATE_CACHE_KEY);
    return { ok: true, pick: { number: number, name: name, branch: branch, time: time.toISOString() } };
  } finally {
    lock.releaseLock();
  }
}

/** เครื่องที่เคยเลือกแล้วใช้ตรวจว่าเบอร์ยังอยู่ หรือถูก admin ยกเลิกไปแล้ว */
function check_(body) {
  const token = clean_(body.token, 64);
  const mine = token && readPicks_().find(function (p) { return p.token === token && p.number === Number(body.number); });
  return { ok: true, pick: mine ? publicPick_(mine) : null };
}

function list_(body) {
  const settings = readSettings_();
  if (!isAdmin_(body, settings)) return fail_('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  return {
    ok: true,
    title: settings.title,
    total: settings.total,
    open: settings.open,
    codeLabel: settings.codeLabel,
    sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl(),
    picks: readPicks_().map(function (p) {
      return Object.assign(publicPick_(p), { code: p.code });
    }),
  };
}

function cancel_(body) {
  if (!isAdmin_(body, readSettings_())) return fail_('unauthorized', 'รหัสผ่านไม่ถูกต้อง');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail_('busy', 'ระบบกำลังบันทึกข้อมูลอื่นอยู่ กรุณาลองใหม่');
  try {
    const pick = readPicks_().find(function (p) {
      return p.number === Number(body.number) && p.code === String(body.code);
    });
    if (!pick) return fail_('not_found', 'ไม่พบรายการนี้ อาจถูกยกเลิกไปแล้ว');
    appendRow_(sheet_(SHEET_CANCELLED),
      [new Date(), pick.time, pick.number, pick.name, pick.code, pick.branch, pick.token],
      ['yyyy-mm-dd hh:mm:ss', 'yyyy-mm-dd hh:mm:ss', '0', '@', '@', '@', '@']);
    sheet_(SHEET_PICKS).deleteRow(pick.row);
    SpreadsheetApp.flush();
    CacheService.getScriptCache().remove(STATE_CACHE_KEY);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function isAdmin_(body, settings) {
  return settings.password.length >= MIN_PASSWORD_LENGTH && String(body.password || '') === settings.password;
}

function publicPick_(p) {
  return {
    number: p.number,
    name: p.name,
    branch: p.branch,
    time: p.time && p.time.toISOString ? p.time.toISOString() : String(p.time),
  };
}

function sheet_(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('ไม่พบแผ่นงาน ' + name + ' กรุณารัน setup ก่อน');
  return sheet;
}

function appendRow_(sheet, values, formats) {
  const row = sheet.getLastRow() + 1;
  if (row > sheet.getMaxRows()) sheet.insertRowAfter(sheet.getMaxRows());
  const range = sheet.getRange(row, 1, 1, values.length);
  range.setNumberFormats([formats]);
  range.setValues([values]);
}

function readPicks_() {
  const sheet = sheet_(SHEET_PICKS);
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  return sheet.getRange(2, 1, count, PICK_HEADERS.length).getValues().map(function (r, i) {
    return {
      row: i + 2, time: r[0], number: Number(r[1]), name: String(r[2]),
      code: normalizeCode_(r[3]), branch: String(r[4]), token: String(r[5]),
    };
  }).filter(function (p) { return p.number > 0; });
}

function readSettings_() {
  const map = {};
  sheet_(SHEET_SETTINGS).getDataRange().getDisplayValues().forEach(function (r) {
    map[r[0].trim()] = r[1].trim();
  });
  return {
    title: map['ชื่อกิจกรรม'] || 'จับสลากปีใหม่',
    total: parseInt(map['จำนวนเบอร์'], 10) || 195,
    open: map['สถานะ'] === 'เปิด',
    codeLabel: map['ชื่อช่องรหัส'] || 'รหัสพนักงาน',
    password: map['รหัสผ่าน admin'] || '',
  };
}

function readBranches_() {
  const sheet = sheet_(SHEET_BRANCHES);
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  return sheet.getRange(2, 1, count, 1).getDisplayValues()
    .map(function (r) { return r[0].trim(); })
    .filter(String);
}

/** ตัดช่องว่างเกิน และตัดอักขระนำหน้าที่ Google Sheet จะตีความเป็นสูตร */
function clean_(value, maxLength) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').replace(/^[\s=+\-@']+/, '').trim().slice(0, maxLength);
}

/** ทำให้ " ab-01 " "AB01" และ "AB๐๑" นับเป็นรหัสเดียวกัน */
function normalizeCode_(value) {
  return clean_(value, 40)
    .replace(/[๐-๙]/g, function (d) { return String(d.charCodeAt(0) - 0x0e50); })
    .replace(/[\s\-]/g, '')
    .toUpperCase();
}
