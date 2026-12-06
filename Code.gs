/**
 * ============================================================================
 * ระบบสำรวจความสนใจหลักสูตรอบรมครู (3 หลักสูตร 13 รายวิชา เลือก 4 รายวิชา)
 * Backend API: Google Apps Script + Google Sheets
 * ============================================================================
 * Google Sheets ID: 1nfkdcxIUqv_bx6zBEwSdUwKCn6wbzMmh2J0D7-FDfSE
 *
 * วิธีติดตั้งและใช้งาน:
 * 1. เปิดโปรเจกต์ Apps Script แล้ววางโค้ดนี้ทั้งหมดลงใน Code.gs จากนั้นกดบันทึก
 * 2. เลือกฟังก์ชัน setupDatabase ด้านบนแล้วกด "เรียกใช้" (Run) เพื่อสร้างชีตเริ่มต้นและอนุญาตสิทธิ์
 * 3. กด "ทำให้ใช้งานได้" (Deploy) -> "การทำให้ใช้งานได้รายการใหม่" (New deployment)
 *    - ประเภท: เว็บแอป (Web app)
 *    - ดำเนินการในฐานะ: ฉัน (Me)
 *    - ผู้ที่มีสิทธิ์เข้าถึง: ทุกคน (Anyone)
 * 4. คัดลอก Web App URL (.../exec) ไปตั้งค่าใน Vercel Environment Variable ชื่อ GAS_API_URL
 * ============================================================================
 */

const SPREADSHEET_ID = '1nfkdcxIUqv_bx6zBEwSdUwKCn6wbzMmh2J0D7-FDfSE';
const SHEET_TEACHERS = 'Teachers';
const SHEET_RESPONSES = 'Responses';
const SHEET_SETTINGS = 'Settings';
const SHEET_AUDIT_LOG = 'AuditLog';

const DEFAULT_ADMIN_PIN = '123456';
const CACHE_KEY_ALL = 'teacher_course_survey_all_v1';
const CACHE_TTL_SECONDS = 60;
const TIMEZONE = 'Asia/Bangkok';

const VALID_SUBJECT_IDS = [
  'C1-01', 'C1-02', 'C1-03', 'C1-04',
  'C2-01', 'C2-02', 'C2-03', 'C2-04', 'C2-05',
  'C3-01', 'C3-02', 'C3-03', 'C3-04'
];
const REQUIRED_CHOICES_COUNT = 4;

/**
 * เชื่อมต่อ Spreadsheet เป้าหมาย (รองรับทั้งแบบ Bound และ Standalone Script)
 */
function getSpreadsheet_() {
  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active && active.getId() === SPREADSHEET_ID) {
      return active;
    }
  } catch (e) {
    // Fallback to openById
  }
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

// ============================================================================
// 1. DATABASE INITIALIZATION
// ============================================================================
function setupDatabase() {
  const ss = getSpreadsheet_();
  ensureDatabaseStructure_(ss);
  invalidateCache_();
  Logger.log('สร้างโครงสร้างฐานข้อมูล Google Sheets เรียบร้อยแล้ว');
  return { ok: true, message: 'Setup completed successfully' };
}

function ensureDatabaseStructure_(ss) {
  // 1) Teachers Sheet
  let tSheet = ss.getSheetByName(SHEET_TEACHERS);
  if (!tSheet) {
    tSheet = ss.insertSheet(SHEET_TEACHERS);
  }
  if (tSheet.getLastRow() === 0) {
    tSheet.appendRow(['id', 'name', 'dept', 'createdAt']);
    formatHeaderRow_(tSheet, 4);
    tSheet.setColumnWidth(1, 140);
    tSheet.setColumnWidth(2, 260);
    tSheet.setColumnWidth(3, 260);
    tSheet.setColumnWidth(4, 170);
  }

  // 2) Responses Sheet
  let rSheet = ss.getSheetByName(SHEET_RESPONSES);
  if (!rSheet) {
    rSheet = ss.insertSheet(SHEET_RESPONSES);
  }
  if (rSheet.getLastRow() === 0) {
    rSheet.appendRow([
      'timestamp', 'name', 'dept',
      'choice1', 'choice2', 'choice3', 'choice4',
      'choicesJson', 'suggestion'
    ]);
    formatHeaderRow_(rSheet, 9);
    rSheet.setColumnWidth(1, 150);
    rSheet.setColumnWidth(2, 240);
    rSheet.setColumnWidth(3, 240);
    rSheet.setColumnWidths(4, 4, 95);
    rSheet.setColumnWidth(8, 220);
    rSheet.setColumnWidth(9, 280);
  }

  // 3) Settings Sheet
  let sSheet = ss.getSheetByName(SHEET_SETTINGS);
  if (!sSheet) {
    sSheet = ss.insertSheet(SHEET_SETTINGS);
  }
  if (sSheet.getLastRow() === 0) {
    sSheet.appendRow(['key', 'value']);
    formatHeaderRow_(sSheet, 2);
    sSheet.getRange(2, 1, 2, 2).setNumberFormat('@').setValues([
      ['adminPin', DEFAULT_ADMIN_PIN],
      ['deviceLock', 'FALSE']
    ]);
    sSheet.setColumnWidth(1, 180);
    sSheet.setColumnWidth(2, 240);
  }

  // 4) AuditLog Sheet
  let aSheet = ss.getSheetByName(SHEET_AUDIT_LOG);
  if (!aSheet) {
    aSheet = ss.insertSheet(SHEET_AUDIT_LOG);
  }
  if (aSheet.getLastRow() === 0) {
    aSheet.appendRow(['timestamp', 'action', 'actor', 'detail']);
    formatHeaderRow_(aSheet, 4);
    aSheet.setColumnWidth(1, 160);
    aSheet.setColumnWidth(2, 160);
    aSheet.setColumnWidth(3, 200);
    aSheet.setColumnWidth(4, 380);
  }
}

function formatHeaderRow_(sheet, numCols) {
  const headerRange = sheet.getRange(1, 1, 1, numCols);
  headerRange
    .setFontWeight('bold')
    .setBackground('#1e3a8a')
    .setFontColor('#ffffff');
  sheet.setFrozenRows(1);
}

// ============================================================================
// 2. HTTP ENTRY POINTS (JSON API)
// ============================================================================
function doGet(e) {
  try {
    if (!verifyInternalSecret_(e && e.parameter ? e.parameter.secret : '')) {
      return jsonResponse_({ ok: false, error: 'Unauthorized request' });
    }

    const action = (e && e.parameter && e.parameter.action)
      ? String(e.parameter.action).trim()
      : 'getAll';

    if (action === 'health') {
      const ss = getSpreadsheet_();
      ensureDatabaseStructure_(ss);
      const tCount = Math.max(0, ss.getSheetByName(SHEET_TEACHERS).getLastRow() - 1);
      const rCount = Math.max(0, ss.getSheetByName(SHEET_RESPONSES).getLastRow() - 1);
      return jsonResponse_({
        ok: true,
        status: 'online',
        teacherCount: tCount,
        responseCount: rCount,
        serverTime: getThaiTimestamp_()
      });
    }

    if (action === 'getAll') {
      const noCache = e && e.parameter && String(e.parameter.nocache) === '1';
      return jsonResponse_(getAllData_(noCache));
    }

    return jsonResponse_({ ok: false, error: 'ไม่รู้จัก action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: 'เกิดข้อผิดพลาดฝั่งเซิร์ฟเวอร์: ' + err.message });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let hasLock = false;
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: 'ไม่พบข้อมูลที่ส่งมา (Empty request body)' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง' });
    }

    if (!verifyInternalSecret_(payload.secret || (e.parameter ? e.parameter.secret : ''))) {
      return jsonResponse_({ ok: false, error: 'Unauthorized request' });
    }

    const action = String(payload.action || '').trim();
    if (!action) {
      return jsonResponse_({ ok: false, error: 'ไม่ได้ระบุ action' });
    }

    // verifyPin ไม่ต้องใช้ write lock แต่ตรวจสิทธิ์ทันที
    if (action === 'verifyPin') {
      const ss = getSpreadsheet_();
      ensureDatabaseStructure_(ss);
      const isValid = verifyAdminPin_(ss, payload.pin);
      if (!isValid) {
        return jsonResponse_({
          ok: true,
          valid: false,
          error: 'รหัส PIN ไม่ถูกต้อง กรุณาลองใหม่'
        });
      }
      return jsonResponse_({ ok: true, valid: true, message: 'ยืนยันรหัส PIN สำเร็จ' });
    }

    // Acquire ScriptLock สำหรับทุก operation ที่อ่าน-เขียนข้อมูลร่วมกัน
    lock.waitLock(15000);
    hasLock = true;

    const ss = getSpreadsheet_();
    ensureDatabaseStructure_(ss);

    // Public action: ส่งแบบสำรวจ
    if (action === 'submitVote') {
      return jsonResponse_(handleSubmitVote_(ss, payload));
    }

    // Admin actions: ต้องตรวจ PIN ถูกต้องก่อนทุกครั้ง
    if (!verifyAdminPin_(ss, payload.pin)) {
      return jsonResponse_({ ok: false, error: 'สิทธิ์ไม่ถูกต้อง (รหัส PIN แอดมินไม่ถูกต้อง)' });
    }

    switch (action) {
      case 'updateSettings':
        return jsonResponse_(handleUpdateSettings_(ss, payload));
      case 'addTeacher':
        return jsonResponse_(handleAddTeacher_(ss, payload));
      case 'bulkAddTeachers':
        return jsonResponse_(handleBulkAddTeachers_(ss, payload));
      case 'unlockTeacher':
        return jsonResponse_(handleUnlockTeacher_(ss, payload));
      case 'deleteTeacher':
        return jsonResponse_(handleDeleteTeacher_(ss, payload));
      case 'changePin':
        return jsonResponse_(handleChangePin_(ss, payload));
      default:
        return jsonResponse_({ ok: false, error: 'ไม่รู้จัก action: ' + action });
    }
  } catch (err) {
    return jsonResponse_({ ok: false, error: 'ไม่สามารถดำเนินการได้: ' + err.message });
  } finally {
    if (hasLock) {
      lock.releaseLock();
    }
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================================
// 3. DATA READERS & CACHE
// ============================================================================
function getAllData_(bypassCache) {
  const cache = CacheService.getScriptCache();
  if (!bypassCache) {
    try {
      const cached = cache.get(CACHE_KEY_ALL);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (e) {
      // Ignore cache read error
    }
  }

  const ss = getSpreadsheet_();
  ensureDatabaseStructure_(ss);

  const teachers = readTeachers_(ss);
  const responses = readResponses_(ss);
  const settingsMap = readSettingsMap_(ss);

  const result = {
    ok: true,
    teachers: teachers,
    responses: responses,
    settings: {
      deviceLock: parseBoolean_(settingsMap.deviceLock)
    },
    serverTime: getThaiTimestamp_()
  };

  try {
    const serialized = JSON.stringify(result);
    if (serialized.length < 95000) {
      cache.put(CACHE_KEY_ALL, serialized, CACHE_TTL_SECONDS);
    }
  } catch (e) {
    // Ignore cache size/put limits
  }

  return result;
}

function invalidateCache_() {
  try {
    CacheService.getScriptCache().remove(CACHE_KEY_ALL);
  } catch (e) {
    // Ignore cache error
  }
}

function readTeachers_(ss) {
  const sheet = ss.getSheetByName(SHEET_TEACHERS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
  const list = [];
  for (let i = 0; i < values.length; i++) {
    const id = String(values[i][0] || '').trim();
    const name = String(values[i][1] || '').trim();
    const dept = String(values[i][2] || '').trim();
    if (name) {
      list.push({
        id: id || ('T' + (i + 1)),
        name: name,
        dept: dept
      });
    }
  }
  return list;
}

function readResponses_(ss) {
  const sheet = ss.getSheetByName(SHEET_RESPONSES);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  const list = [];
  for (let i = values.length - 1; i >= 0; i--) {
    const row = values[i];
    const name = String(row[1] || '').trim();
    if (!name) continue;

    let choices = [];
    const jsonRaw = String(row[7] || '').trim();
    if (jsonRaw) {
      try {
        const parsed = JSON.parse(jsonRaw);
        if (Array.isArray(parsed)) {
          choices = parsed.map(c => String(c).trim()).filter(Boolean);
        }
      } catch (e) {
        // Fallback below
      }
    }
    if (choices.length === 0) {
      choices = [row[3], row[4], row[5], row[6]]
        .map(c => String(c || '').trim())
        .filter(Boolean);
    }

    list.push({
      timestamp: formatTimestampCell_(row[0]),
      name: name,
      dept: String(row[2] || '').trim(),
      choices: choices,
      suggestion: String(row[8] || '').trim()
    });
  }
  return list;
}

function readSettingsMap_(ss) {
  const sheet = ss.getSheetByName(SHEET_SETTINGS);
  const lastRow = sheet.getLastRow();
  const map = {};
  if (lastRow < 2) return map;

  const values = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
  for (let i = 0; i < values.length; i++) {
    const key = String(values[i][0] || '').trim();
    const val = String(values[i][1] || '').trim();
    if (key) map[key] = val;
  }
  return map;
}

// ============================================================================
// 4. MUTATION HANDLERS
// ============================================================================
function handleSubmitVote_(ss, payload) {
  const name = String(payload.name || '').trim();
  const dept = String(payload.dept || '').trim();
  const suggestion = String(payload.suggestion || '').trim();
  const rawChoices = Array.isArray(payload.choices) ? payload.choices : [];

  if (!name) {
    return { ok: false, error: 'กรุณาเลือกชื่อ-นามสกุลของท่าน' };
  }
  if (!dept) {
    return { ok: false, error: 'กรุณาเลือกกลุ่มสาระการเรียนรู้ / สังกัด' };
  }

  // ตรวจสอบว่ามีรายชื่อในชีต Teachers จริง
  const teachers = readTeachers_(ss);
  const matchedTeacher = teachers.find(t => t.name.toLowerCase() === name.toLowerCase());
  if (!matchedTeacher) {
    return { ok: false, error: 'ไม่พบรายชื่อของท่านในฐานข้อมูล กรุณาติดต่อผู้ดูแลระบบ' };
  }

  // ตรวจสอบว่ายังไม่เคยส่งแบบสำรวจซ้ำ
  const responses = readResponses_(ss);
  const alreadyVoted = responses.some(r => r.name.toLowerCase() === matchedTeacher.name.toLowerCase());
  if (alreadyVoted) {
    return { ok: false, error: 'รายชื่อนี้ประเมินเรียบร้อยแล้ว ไม่สามารถส่งซ้ำได้ครับ' };
  }

  // ตรวจสอบรายวิชาที่เลือก (ต้องครบ 4 รายวิชา ไม่ซ้ำ และอยู่ในรายการที่อนุญาต)
  const uniqueChoices = [];
  for (let i = 0; i < rawChoices.length; i++) {
    const code = String(rawChoices[i] || '').trim();
    if (VALID_SUBJECT_IDS.indexOf(code) !== -1 && uniqueChoices.indexOf(code) === -1) {
      uniqueChoices.push(code);
    }
  }
  if (uniqueChoices.length !== REQUIRED_CHOICES_COUNT) {
    return { ok: false, error: 'กรุณาเลือกรายวิชาที่ถูกต้องให้ครบ ' + REQUIRED_CHOICES_COUNT + ' รายวิชา' };
  }

  const timestamp = getThaiTimestamp_();
  const rSheet = ss.getSheetByName(SHEET_RESPONSES);
  const nextRow = rSheet.getLastRow() + 1;
  rSheet.getRange(nextRow, 1, 1, 9).setNumberFormat('@').setValues([[
    timestamp,
    matchedTeacher.name,
    dept,
    uniqueChoices[0],
    uniqueChoices[1],
    uniqueChoices[2],
    uniqueChoices[3],
    JSON.stringify(uniqueChoices),
    suggestion
  ]]);

  appendAuditLog_(ss, 'submitVote', matchedTeacher.name, uniqueChoices.join(', '));
  invalidateCache_();

  return {
    ok: true,
    entry: {
      timestamp: timestamp,
      name: matchedTeacher.name,
      dept: dept,
      choices: uniqueChoices,
      suggestion: suggestion
    }
  };
}

function handleUpdateSettings_(ss, payload) {
  const deviceLock = Boolean(payload.deviceLock);
  const valueText = deviceLock ? 'TRUE' : 'FALSE';
  upsertSetting_(ss, 'deviceLock', valueText);
  appendAuditLog_(ss, 'updateSettings', 'Admin', 'deviceLock=' + valueText);
  invalidateCache_();
  return { ok: true, settings: { deviceLock: deviceLock } };
}

function handleAddTeacher_(ss, payload) {
  const name = String(payload.name || '').trim();
  const dept = String(payload.dept || '').trim();
  if (!name) {
    return { ok: false, error: 'กรุณากรอกชื่อ-นามสกุลครู' };
  }

  const teachers = readTeachers_(ss);
  const exists = teachers.some(t => t.name.toLowerCase() === name.toLowerCase());
  if (exists) {
    return { ok: false, error: 'มีรายชื่อนี้อยู่ในระบบแล้วครับ' };
  }

  const id = 'T' + Utilities.getUuid().slice(0, 8).toUpperCase();
  const now = getThaiTimestamp_();
  const tSheet = ss.getSheetByName(SHEET_TEACHERS);
  const nextRow = tSheet.getLastRow() + 1;
  tSheet.getRange(nextRow, 1, 1, 4).setNumberFormat('@').setValues([[id, name, dept, now]]);

  appendAuditLog_(ss, 'addTeacher', 'Admin', name + (dept ? ' (' + dept + ')' : ''));
  invalidateCache_();

  return {
    ok: true,
    teacher: { id: id, name: name, dept: dept }
  };
}

function handleBulkAddTeachers_(ss, payload) {
  const items = Array.isArray(payload.teachers) ? payload.teachers : [];
  if (items.length === 0) {
    return { ok: false, error: 'ไม่พบรายชื่อที่ต้องการนำเข้า' };
  }

  const existing = readTeachers_(ss);
  const existingSet = {};
  existing.forEach(t => {
    existingSet[t.name.toLowerCase()] = true;
  });

  const now = getThaiTimestamp_();
  const added = [];
  const rowsToWrite = [];

  for (let i = 0; i < items.length; i++) {
    const name = String(items[i] && items[i].name ? items[i].name : '').trim();
    const dept = String(items[i] && items[i].dept ? items[i].dept : '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (existingSet[key]) continue;

    existingSet[key] = true;
    const id = 'T' + Utilities.getUuid().slice(0, 8).toUpperCase();
    added.push({ id: id, name: name, dept: dept });
    rowsToWrite.push([id, name, dept, now]);
  }

  if (rowsToWrite.length === 0) {
    return { ok: false, error: 'รายชื่อทั้งหมดมีอยู่ในระบบแล้วครับ' };
  }

  const tSheet = ss.getSheetByName(SHEET_TEACHERS);
  const startRow = tSheet.getLastRow() + 1;
  tSheet.getRange(startRow, 1, rowsToWrite.length, 4).setNumberFormat('@').setValues(rowsToWrite);

  appendAuditLog_(ss, 'bulkAddTeachers', 'Admin', 'นำเข้า ' + added.length + ' รายชื่อ');
  invalidateCache_();

  return {
    ok: true,
    added: added,
    addedCount: added.length
  };
}

function handleUnlockTeacher_(ss, payload) {
  const name = String(payload.name || '').trim();
  if (!name) {
    return { ok: false, error: 'ไม่พบชื่อครูที่ต้องการปลดล็อก' };
  }

  const removed = deleteRowsByName_(ss.getSheetByName(SHEET_RESPONSES), 2, name);
  appendAuditLog_(ss, 'unlockTeacher', 'Admin', name + ' (ลบผลโหวต ' + removed + ' แถว)');
  invalidateCache_();

  return { ok: true, removedCount: removed };
}

function handleDeleteTeacher_(ss, payload) {
  const id = String(payload.id || '').trim();
  const name = String(payload.name || '').trim();
  if (!id && !name) {
    return { ok: false, error: 'ไม่พบข้อมูลครูที่ต้องการลบ' };
  }

  const tSheet = ss.getSheetByName(SHEET_TEACHERS);
  const lastRow = tSheet.getLastRow();
  let deletedName = name;
  let deletedTeachers = 0;

  if (lastRow >= 2) {
    const values = tSheet.getRange(2, 1, lastRow - 1, 2).getValues();
    for (let i = values.length - 1; i >= 0; i--) {
      const rowId = String(values[i][0] || '').trim();
      const rowName = String(values[i][1] || '').trim();
      const matchById = id && rowId === id;
      const matchByName = name && rowName.toLowerCase() === name.toLowerCase();
      if (matchById || matchByName) {
        if (!deletedName) deletedName = rowName;
        tSheet.deleteRow(i + 2);
        deletedTeachers++;
      }
    }
  }

  // ลบผลโหวตของครูที่ถูกลบออกด้วย เพื่อให้ตัวเลขสรุปตรงกัน 100%
  let deletedResponses = 0;
  if (deletedName) {
    deletedResponses = deleteRowsByName_(ss.getSheetByName(SHEET_RESPONSES), 2, deletedName);
  }

  appendAuditLog_(ss, 'deleteTeacher', 'Admin', (deletedName || id) + ' (ลบครู ' + deletedTeachers + ', โหวต ' + deletedResponses + ')');
  invalidateCache_();

  return { ok: true, deletedTeachers: deletedTeachers, deletedResponses: deletedResponses };
}

function handleChangePin_(ss, payload) {
  const newPin = String(payload.newPin || '').trim();
  if (!/^\d{6}$/.test(newPin)) {
    return { ok: false, error: 'รหัส PIN ใหม่ต้องเป็นตัวเลข 6 หลักเท่านั้น' };
  }
  upsertSetting_(ss, 'adminPin', newPin);
  appendAuditLog_(ss, 'changePin', 'Admin', 'เปลี่ยนรหัส PIN สำเร็จ');
  return { ok: true, message: 'เปลี่ยนรหัส PIN เรียบร้อยแล้ว' };
}

// ============================================================================
// 5. HELPERS & SECURITY
// ============================================================================
function verifyInternalSecret_(providedSecret) {
  const expected = PropertiesService.getScriptProperties().getProperty('INTERNAL_API_SECRET');
  if (!expected) return true; // ไม่ได้ตั้ง Secret ไว้ -> อนุญาตปกติ
  return String(providedSecret || '') === String(expected);
}

function verifyAdminPin_(ss, pinInput) {
  const settingsMap = readSettingsMap_(ss);
  const propPin = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
  const activePin = String(propPin || settingsMap.adminPin || DEFAULT_ADMIN_PIN).trim();
  return String(pinInput || '').trim() === activePin;
}

function upsertSetting_(ss, key, value) {
  const sSheet = ss.getSheetByName(SHEET_SETTINGS);
  const lastRow = sSheet.getLastRow();
  if (lastRow >= 2) {
    const keys = sSheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0] || '').trim() === key) {
        sSheet.getRange(i + 2, 2).setNumberFormat('@').setValue(String(value));
        return;
      }
    }
  }
  const nextRow = Math.max(2, lastRow + 1);
  sSheet.getRange(nextRow, 1, 1, 2).setNumberFormat('@').setValues([[key, String(value)]]);
}

function deleteRowsByName_(sheet, nameColOneBased, targetName) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;

  const targetLower = String(targetName || '').trim().toLowerCase();
  const names = sheet.getRange(2, nameColOneBased, lastRow - 1, 1).getValues();
  let removed = 0;
  for (let i = names.length - 1; i >= 0; i--) {
    if (String(names[i][0] || '').trim().toLowerCase() === targetLower) {
      sheet.deleteRow(i + 2);
      removed++;
    }
  }
  return removed;
}

function parseBoolean_(val) {
  if (val === true) return true;
  if (val === false || val === null || val === undefined) return false;
  const s = String(val).trim().toUpperCase();
  return s === 'TRUE' || s === '1' || s === 'YES';
}

function getThaiTimestamp_() {
  const now = new Date();
  const dd = Utilities.formatDate(now, TIMEZONE, 'dd');
  const mm = Utilities.formatDate(now, TIMEZONE, 'MM');
  const yyyy = Number(Utilities.formatDate(now, TIMEZONE, 'yyyy')) + 543;
  const hhmm = Utilities.formatDate(now, TIMEZONE, 'HH:mm');
  return dd + '/' + mm + '/' + yyyy + ' ' + hhmm;
}

function formatTimestampCell_(val) {
  if (val instanceof Date) {
    const dd = Utilities.formatDate(val, TIMEZONE, 'dd');
    const mm = Utilities.formatDate(val, TIMEZONE, 'MM');
    const yyyy = Number(Utilities.formatDate(val, TIMEZONE, 'yyyy')) + 543;
    const hhmm = Utilities.formatDate(val, TIMEZONE, 'HH:mm');
    return dd + '/' + mm + '/' + yyyy + ' ' + hhmm;
  }
  return String(val || '').trim();
}

function appendAuditLog_(ss, action, actor, detail) {
  try {
    const aSheet = ss.getSheetByName(SHEET_AUDIT_LOG);
    if (!aSheet) return;
    const nextRow = aSheet.getLastRow() + 1;
    aSheet.getRange(nextRow, 1, 1, 4).setNumberFormat('@').setValues([[
      getThaiTimestamp_(),
      String(action || ''),
      String(actor || ''),
      String(detail || '')
    ]]);
  } catch (e) {
    // Non-fatal audit logging
  }
}
