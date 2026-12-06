# ระบบสำรวจความสนใจหลักสูตรอบรมครู

ระบบสำรวจความสนใจหลักสูตรอบรมครู (3 หลักสูตร 13 รายวิชา เลือก 4 รายวิชา) พร้อมแดชบอร์ดสรุปผลแบบเรียลไทม์และหน้าจัดการรายชื่อแอดมิน ทำงานบน **Vercel + GitHub + Google Sheets (Apps Script)**

## โครงสร้างไฟล์

- `index.html` — หน้าเว็บหลัก (แบบฟอร์มสำรวจ + ช่องค้นหาชื่อครู + Dashboard + Admin PIN)
- `api/gas.js` — Vercel Serverless Proxy สำหรับซ่อน `GAS_API_URL` และเชื่อมต่อ Google Apps Script
- `Code.gs` — โค้ดหลังบ้าน Google Apps Script เชื่อมต่อ Google Sheet (`1nfkdcxIUqv_bx6zBEwSdUwKCn6wbzMmh2J0D7-FDfSE`)
- `vercel.json` — ตั้งค่า Routing และ Headers สำหรับ Vercel
- `package.json` — ข้อมูลโปรเจกต์สำหรับ Vercel Node.js Runtime

---

## ขั้นตอนการติดตั้งและ Deploy

### ขั้นที่ 1: ตั้งค่า Google Apps Script (`Code.gs`)
1. เปิดโปรเจกต์ Google Apps Script ของคุณ: `https://script.google.com/u/1/home/projects/1FvTEP_yCMaJisTk5JsElYGkQr3NU5iQMwOUx2IhQelQ26sjRP1AaTA5O/edit`
2. นำโค้ดทั้งหมดจากไฟล์ `Code.gs` ไปวางทับในโปรเจกต์แล้วกดบันทึก (**Ctrl+S**)
3. เลือกฟังก์ชัน `setupDatabase` ด้านบนแล้วกด **เรียกใช้ (Run)** เพื่อสร้างชีต `Teachers`, `Responses`, `Settings`, `AuditLog` และกดอนุญาตสิทธิ์การเข้าถึง Google Sheets
4. กด **ทำให้ใช้งานได้ (Deploy)** → **การทำให้ใช้งานได้รายการใหม่ (New deployment)**
   - ประเภท: **เว็บแอป (Web app)**
   - ดำเนินการในฐานะ: **ฉัน (Me)**
   - ผู้ที่มีสิทธิ์เข้าถึง: **ทุกคน (Anyone)**
5. คัดลอก **Web App URL** ที่ลงท้ายด้วย `/exec` เก็บไว้

### ขั้นที่ 2: นำโค้ดขึ้น GitHub
```bash
git init
git add .
git commit -m "Initial commit: Teacher course survey system (Vercel + Google Sheets)"
git branch -M main
git remote add origin <URL-ของ-GitHub-Repository>
git push -u origin main
```

### ขั้นที่ 3: เชื่อมต่อและตั้งค่าบน Vercel
1. เข้า [Vercel Dashboard](https://vercel.com) → **Add New Project** → เลือก Repository จาก GitHub
2. ในหน้า **Environment Variables** ให้เพิ่มตัวแปร:
   - **Name:** `GAS_API_URL`
   - **Value:** วาง Web App URL ที่ได้จากขั้นที่ 1 (`https://script.google.com/macros/s/.../exec`)
3. กด **Deploy** แล้วเปิดลิงก์เว็บที่ได้เพื่อใช้งานจริงได้ทันที

### การใช้งาน Admin
- กดปุ่ม **แอดมิน** มุมขวาบน (รหัส PIN เริ่มต้น: `123456` สามารถแก้ได้ในชีต `Settings` คอลัมน์ `adminPin` หรือใน Script Properties)
- สามารถเพิ่มรายชื่อครูทีละคน หรือวางจาก Excel/Word ทีละหลายคน (Bulk) ได้ทันที
- สามารถเปิด/ปิด **ล็อก 1 เครื่อง ต่อ 1 สิทธิ์ (Device Lock)** และปลดล็อกรายบุคคลได้
