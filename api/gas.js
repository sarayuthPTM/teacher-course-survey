/**
 * Vercel Serverless Proxy สำหรับเชื่อมต่อ Google Apps Script Web App (Google Sheets)
 * - อ่าน GAS_API_URL จาก Vercel Environment Variables (ซ่อน URL จริงไม่ให้เปิดเผยใน GitHub/Frontend)
 * - รองรับ INTERNAL_API_SECRET (ไม่บังคับ) เพื่อยืนยันคำขอระหว่าง Vercel กับ Code.gs
 */
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  const envUrl = (process.env.GAS_API_URL || '').trim();
  const headerUrl = typeof req.headers['x-gas-url'] === 'string' ? req.headers['x-gas-url'].trim() : '';
  const targetUrl = envUrl || headerUrl;

  if (!targetUrl) {
    return res.status(400).json({
      ok: false,
      success: false,
      notConfigured: true,
      error: 'ยังไม่ได้ตั้งค่า GAS_API_URL ใน Vercel Environment Variables'
    });
  }

  // SSRF guard: อนุญาตเฉพาะ Google Apps Script Web App URL มาตรฐาน
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(targetUrl)) {
    return res.status(400).json({
      ok: false,
      success: false,
      error: 'รูปแบบ GAS_API_URL ไม่ถูกต้อง (ต้องเป็น https://script.google.com/macros/s/.../exec)'
    });
  }

  const internalSecret = (process.env.INTERNAL_API_SECRET || '').trim();

  try {
    let gasRes;
    if (req.method === 'GET') {
      const params = new URLSearchParams();
      if (req.query && typeof req.query === 'object') {
        for (const [k, v] of Object.entries(req.query)) {
          if (v !== undefined && v !== null) {
            params.set(k, Array.isArray(v) ? String(v[0]) : String(v));
          }
        }
      }
      if (internalSecret) {
        params.set('secret', internalSecret);
      }
      const qs = params.toString();
      const fullUrl = qs ? `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}${qs}` : targetUrl;
      gasRes = await fetch(fullUrl, { method: 'GET', redirect: 'follow' });
    } else if (req.method === 'POST') {
      let bodyObj = {};
      if (typeof req.body === 'string' && req.body.trim()) {
        try {
          bodyObj = JSON.parse(req.body);
        } catch (parseErr) {
          return res.status(400).json({
            ok: false,
            success: false,
            error: 'รูปแบบข้อมูลที่ส่งมาไม่ใช่ JSON ที่ถูกต้อง'
          });
        }
      } else if (req.body && typeof req.body === 'object') {
        bodyObj = { ...req.body };
      }

      if (internalSecret) {
        bodyObj.secret = internalSecret;
      }

      gasRes = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(bodyObj),
        redirect: 'follow'
      });
    } else {
      return res.status(405).json({
        ok: false,
        success: false,
        error: 'Method Not Allowed'
      });
    }

    const text = await gasRes.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return res.status(502).json({
        ok: false,
        success: false,
        error: 'Google Apps Script ตอบกลับไม่ใช่ JSON (โปรดตรวจสอบการ Deploy Web App และตั้งค่าการเข้าถึงเป็น Anyone)'
      });
    }

    return res.status(gasRes.ok ? 200 : 502).json(parsed);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      success: false,
      error: 'ไม่สามารถติดต่อ Google Apps Script: ' + (err && err.message ? err.message : String(err))
    });
  }
};
