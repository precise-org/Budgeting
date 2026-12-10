# คู่มือสไตล์ของระบบ (Theme & UI)

สไตล์หลักของเว็บนี้อ้างอิงคู่มือที่เจ้าของระบบกำหนด — **ใช้เป็นหลักจนกว่าเจ้าของระบบจะสั่งเปลี่ยนบางอย่าง**
ค่าจริงอยู่ที่ `css/style.css` (token ที่ `:root` บนสุด และ "Theme layer" ท้ายไฟล์) ไฟล์นี้เป็นแผนที่ ไม่ใช่ต้นฉบับ

## หลักการ

- Component ชนิดเดียวกันต้องหน้าตาเหมือนกันทุกหน้า — ก่อนทำปุ่ม / dropdown / แท็บ / หัวหน้า / สวิตช์ / modal ใหม่ ให้หา class ที่มีอยู่แล้วแล้ว reuse ตรงๆ ห้ามสร้าง variant ต่อหน้า
- ถ้าต้องต่างจริง (ตำแหน่ง / ระยะ) เติม modifier ที่แตะแค่ layout เท่านั้น ห้ามแตะขนาด / ฟอนต์ / สี
- ธีมสว่างอย่างเดียว (`<html data-theme="light">`) ไม่มี build step (HTML / CSS / JS ล้วน, stylesheet เดียว)
- ห้ามใช้ hex ตรงๆ ใน component ใหม่ถ้ามี token — ต้องการสีใหม่ให้ถามผู้ใช้ก่อน
- ข้อความที่ไม่มีข้อมูล ขึ้น "ไม่มีข้อมูล" / "–" ห้ามแต่งตัวเลข
- เอกสารที่พิมพ์ (ใบเบิกใช้งบ, Memo, แบบฟอร์มขออนุมัติ) เป็นขาวดำตามแบบฟอร์ม ไม่ใช้เงา / สีของธีม · ใบเบิกใช้งบมี 2 แผ่น (`article.doc` + `article.doc.doc-prev` หน้าท้าย "รายการที่เคยเบิกใช้ไปแล้ว") แยกเป็นกระดาษคนละแผ่นทั้งตอน Preview บนจอ (เว้นระยะ `--s-5`) และตอนพิมพ์ (`break-before: page`)

## ฟอนต์ (Google Fonts ใน `<head>`)

| ใช้กับ | ฟอนต์ |
|---|---|
| เนื้อความ / ฟอร์ม / ตาราง / เมนู | Sarabun (fallback Noto Sans Thai) |
| หัวข้อ h1–h3, ตัวเลขเด่น (`.kpi-value`, `.total-amount`) | Kanit |
| รหัส / โค้ด (`.mono`, `code`) | IBM Plex Mono |

ขนาด: ชื่อหน้า 22px (ทุกหน้า รวมมือถือ) · หัวข้อย่อย 18px · หัวแผง 16.5px · เนื้อหา / ตาราง / เมนู 13px · ป้ายเล็ก 11–12.5px · ตัวเลขใน stat tile 28px (Kanit 700)

## สี (token ใน `:root`)

| Token | ค่า | ใช้กับ |
|---|---|---|
| `--paper` | `#F4F7FB` | พื้นหลังหน้า |
| `--surface` / `--surface-2` | `#FFFFFF` / `#EDF2F8` | การ์ด แผง หัว เมนู / hover พื้นรอง ปุ่ม disabled |
| `--ink` / `--ink-soft` | `#16233A` / `#5B6A80` | ตัวอักษรหลัก / รอง |
| `--line` / `--line-strong` | `#DDE4EE` / `#BFCAD9` | เส้นขอบทั่วไป / ปุ่มและช่องกรอก |
| `--brand` / `--brand-soft` | `#1B4F8A` / `#E8EFF7` | ปุ่มหลัก แท็บที่เลือก สวิตช์ |
| `--decision` / `--decision-soft` | `#8E6B1C` / `#F6EFDC` | กล่องคำเตือนโทนเหลือง |
| `--app-accent` / `-soft` / `--app-brand-text` | `#2563EB` / `#EAF1FE` / `#1A9AD6` | เมนูซ้ายที่เลือก ไอคอนผู้ใช้ ปุ่มกลับ / ชื่อระบบ |
| `--rd` `--prod` `--main-dept` | `#1B4F8A` `#0E6E7F` `#6B4FA0` | สีประจำสาย (แท็ก) — CAPEX = `--main-dept`, OPEX = `--prod` |
| `--ok` `--warn` `--bad` (+ `-bg`) | `#15803D` `#B45309` `#C53030` | ป้ายสถานะ ok / wip / fail |
| `--shadow` | `0 1px 2px rgba(22,35,58,.06), 0 4px 14px rgba(22,35,58,.06)` | เงาการ์ด |

ชื่อเดิมที่โค้ดใช้อยู่ (`--bg`, `--text`, `--muted`, `--border`, `--primary` ฯลฯ) ชี้ไปที่ token ด้านบนแล้ว

## โครงหน้า

- Header: สูง ≥ 72px พื้นขาว เส้นล่าง `--line` sticky — ชื่อระบบ Sarabun 700 21px สี `--app-brand-text` (ไม่มีโลโก้) ขวา = ชิปผู้ใช้
  - **กระดิ่งแจ้งเตือน** (`#bellMenu` ข้างเมนูผู้ใช้ · v39): ปุ่ม `.bell-btn` 36px ไอคอนเส้น + ตัวเลข `.count` พื้น `--bad` ตัวขาวมุมขวาบน · แผง `.user-dropdown.bell-panel` (กว้าง ≤ 380px สูง ≤ 70vh เลื่อนได้) แถวละ `button`: `strong` ชื่อเรื่อง · `span` ใครทำอะไร · `small` หมายเหตุ / วันเวลา · แถวที่ยังไม่อ่านพื้น `--primary-soft` (`.unread`) · ไม่มีแจ้งเตือนใหม่ = ไม่มีตัวเลข · ข้อความเด้งใช้ `.sync-bar` เดิม
- เมนูซ้าย (`.sidebar` / `#nav`): กว้าง 216px sticky หัวกลุ่ม 11px uppercase รายการ 13px ไอคอน 20px รายการที่เลือก = พื้น `--app-accent-soft` ตัว `--app-accent`
  - กลุ่มเมนูผู้ดูแลระบบอยู่ต่อจากเมนูรายงาน: หัวกลุ่ม `.nav-label.nav-group` (เว้นระยะด้านบน) + รายการ ผู้ใช้ · บทบาทและสิทธิ์ · ข้อมูลหลัก · Log การทำงาน — หมวดย่อยของแอป Admin ใช้เมนูซ้ายแทนแท็บในหน้า
- เนื้อหา (`main`): padding `20px clamp(16px, 4vw, 48px) 56px`
- มือถือ (≤ 900px): เมนูซ้ายซ่อน เปิดด้วยปุ่มแฮมเบอร์เกอร์

## Component (class ที่มีอยู่ — ใช้ตรงๆ)

| Component | Class |
|---|---|
| หัวหน้า | `.page-head` > `h1` (22px/700 Kanit), ปุ่มหลัก / ตัวเลือกวางขวาแถวเดียวกัน (`.head-actions`) |
| Dropdown | `select` (+ `.select-wrap` / `.input-wrap`) — Sarabun 13px สูง ~37px มุม 8px ขอบ `--line` ลูกศร SVG |
| Dropdown ค้นหาได้ | `select` ที่มีตัวเลือกตั้งแต่ 8 รายการ ใช้ `.ss-pop` (กล่องค้นหา `.ss-search` + รายการ `.ss-list` > `.ss-opt` — hover `--brand-soft` ที่เลือก `--brand`) เปิดเองอัตโนมัติ (js `initSearchSelect`) ไม่ต้องทำ markup เพิ่ม · ไม่ต้องการให้ใช้กับ select ไหน ใส่ `data-native` |
| ประวัติการดำเนินการ | การ์ด `.side-title` + `.timeline` แสดงล่าสุด 3 รายการ · ที่เหลือเป็นลิงก์ข้อความ `.history-more > a` "ดูประวัติทั้งหมด (N รายการ)" ไปหน้า `#/timeline/:kind/:id` (มีปุ่มย้อนกลับ `.back-link` กลับหน้าเดิม) |
| แท็บ | `.tabs` > `a` (13.5px/600, เส้นใต้ `--brand` เมื่อเลือก) · แท็บมีตัวเลข `.task-tabs` ไม่มีแถบเลื่อน (จอแคบตัดขึ้นบรรทัดใหม่) |
| สวิตช์พิลล์ | `.seg` > `a.active` (พื้น `--brand` ตัวขาว) |
| ปุ่ม | `.btn` (13px/600 มุม 6px), `.btn.primary` (พื้น `--brand`), `.btn.bad`, `.btn.small`; disabled เป็นเทา · **การกระทำ (ทำ / แก้ไข Memo · ฉบับพิมพ์ · เปิด Memo · แก้ไขร่าง · วาง Plan Cashflow · จัดการ Item ย่อย · ใส่ GL ฯลฯ) ใช้ปุ่ม `.btn.small` เสมอ ไม่ใช้ลิงก์ข้อความ** — ลิงก์ข้อความใช้เฉพาะชื่อ / รหัสเอกสารที่พาไปดูรายละเอียด |
| การ์ด / แผง | `.card`, `.table-wrap` (มุม 14px ขอบ `--line` เงา `--shadow`) |
| การ์ดตัวเลข | `.stat-tiles` > `.stat-tile` (`.stat-label` / `.stat-value` Kanit 28px / `.stat-sub` / `.stat-tile-link` ปุ่มพิลล์ลิงก์) มุม 12px เงา · `.stat-tiles.cols-3` 3 คอลัมน์ · การ์ดเตือน `.stat-tile.is-warn` (พื้น `--warn-bg`) / ผ่าน `.stat-tile.is-ok` (พื้น `--ok-bg`) · สีตัวเลข `.stat-value.is-accent / .is-warn / .is-ok` · บรรทัดท้ายการ์ด `.stat-foot` |
| หน้า Plan Cashflow (`#/budget/:id/cashflow`) | หัวหน้า + การ์ดปี `.stat-tile.cf-year` · แถวการ์ดตัวเลข `.stat-tiles` (ช่องหัวการ์ด `.stat-head` + `.stat-unit` หน่วย "บาท" · การ์ดเด่น `.stat-tile.is-brand` พื้น `--brand` ตัวอักษร `--surface`) · การ์ดสัดส่วน `.cf-share` ใช้ `.bar` + `.bar .plan` (สี `--brand`) · การ์ดกรอกแผน `.cf-plan` (`.cf-plan-head` ปุ่มขวา · `.cf-note` กล่องหมายเหตุ `--brand-soft` · ตารางรายเดือน `.cf-table-wrap` > `table.rr-data-table.cf-plan-table` 4 คอลัมน์ เดือน / ปี (ชื่อเดือน + ครึ่งปีแรก / หลังเป็น `.small-note`) · แผนรายเดือน (ช่องกรอกชิดขวา · เดือนที่ผ่านมาเป็น `.cf-plan-ro` แก้ไม่ได้) · ใช้จริง / Actual · สถานะการวางแผน (`.badge.plan` พื้น `--brand-soft` "มีแผนแล้ว" · `.badge` เทา "ยังไม่วางแผน" · `.badge.closed` "ผ่านแล้ว") · แถวผ่านแล้ว `.is-past` พื้น `--surface-2` · แถวรวมท้ายตาราง `tfoot .cf-total` พื้น `--brand-soft` "รวมแผนที่ระบุ") · `.cf-foot` สรุปจำนวนเดือน · แถบบันทึกล่าง `.form-bar` |
| หน้าส่งออกข้อมูล (`#/export`) | `section.card.form-section` ตัวกรอง (`.form-grid` 2 คอลัมน์ 4 ช่อง: ปี / บริษัท / ประเภท / โครงการ (งบ) — โครงการเป็น `.field` เดียวกับช่องอื่น ไม่มีกล่องแยก) · ช่องโครงการ = Dropdown เลือกหลายรายการค้นหาได้ `.bud-pick` (ปุ่มหน้าตาเหมือน select `.bud-pick-btn` แสดง "ทั้งหมด" เมื่อไม่เลือก / รหัสงบ / "เลือก N งบ: รหัส…" ข้อความยาวตัด … · แผงตัวเลือก `.bud-pick-pop` = `.input-wrap.search` + `.bud-pick-opts` เลื่อนได้ ของ `.bud-opt[aria-selected]` + ไอคอนติ๊ก — "ทั้งหมด" / "เลือกทั้งหมดที่ค้นเจอ" / รายการงบ · เลือกแล้ว Dropdown ยังเปิดอยู่ · ไม่มีลิสต์ที่เลือกใต้ Dropdown · แผงใช้ token เดียวกับเมนูผู้ใช้) · ส่วนข้อมูลที่ต้องการ `.export-list` ของ `.export-opt` + ปุ่มดาวน์โหลด `.btn.primary` |
| หน้ารายงาน (`#/dashboard`, `#/dashboard/cashflow`) | เส้นทางเล็ก `.crumb` เหนือ h1 · ตัวกรอง `section.card.rp-filters` (ปี / บริษัท / ประเภท 3 ช่อง · **ติดใต้แถบหัวเว็บตอนเลื่อน** `position: sticky; top: var(--topbar-h)` เมื่อจอกว้างกว่า 760px · ใช้ชุดเดียวทั้งหน้า ไม่มีตัวกรองซ้ำในแผงตาราง · เปลี่ยนตัวกรองแล้วคงตำแหน่งเลื่อนหน้าเดิม ไม่เด้งขึ้นบนสุด) · กลุ่ม `.rp-sec` (หัว `.side-title`) · การ์ดตามประเภท `.type-cards` > `.card.type-card.is-CAPEX / .is-CBS` (สี `--capex` / `--cbs` · `.type-card-head` เรียงแนวตั้งเสมอ: `.type-pct` Kanit 36px บรรทัดบน รายละเอียดใต้ (ทั้ง CAPEX / OPEX เหมือนกัน) · `.bar` ใช้แล้ว / จอง · `.type-vals`) · ตารางบริษัท `.rr-panel.rp-panel` > `.rr-data-table.rp-table` (แถวบริษัท `.co-row` + ปุ่มพับ `.rp-toggle` — ไอคอนลูกศรไม่มีกรอบ 28px วงกลม สี `--ink-soft` ชี้แล้วพื้น `--brand-soft` / สี `--brand` · หุบแล้วหมุน −90° · แถวฝ่าย `.dept-row`) · แถบลิงก์ต่อ `.rp-banner` (พื้น `--brand-soft`) |
| หน้าสรุปการใช้งบ (`#/budget-summary`) | `.crumb` + หัวหน้า · ตัวกรอง `section.card.rp-filters.cols-4` (4 ช่อง → 2 ช่อง ≤1100px → 1 ช่อง ≤760px) **ไม่ค้างขอบบน (เฉพาะหน้านี้ ต่างจากหน้ารายงาน) — ให้หัวตาราง `thead th` ค้างใต้แถบหัวเว็บแทนที่จอ ≥1280px** (`.bs-panel` ใช้ `overflow: clip` · `.bs-scroll` `overflow: visible` เพื่อให้ sticky ทำงาน · จอแคบกว่านั้นเลื่อนแนวนอนตามเดิมและไม่ค้าง) — บริษัท / หน่วยงานเป็น Dropdown เลือกหลายรายการ `.bud-pick` (แบบหน้าส่งออก: ปุ่ม `.bud-pick-btn` ข้อความยาวตัด … · ตัวเลือก `.bud-opt[aria-selected]` + ไอคอนติ๊ก · เลือกแล้ว Dropdown ยังเปิดอยู่) · ตาราง `.rr-panel.rp-panel` > `table.rr-data-table.rp-table` 3 ระดับ: `tr.co-row` (ปุ่มย่อ `.rp-toggle`) → `tr.dept-row.parent-row` (แถบเทา เตี้ย: ช่องบน-ล่าง `--s-2`) → `tr.bud-row` (เยื้อง 96px / 48px บนมือถือ  · รหัสงบเป็นลิงก์ · งบปิดแล้วมี `badge closed`) → `tr.led-row` รายการดำเนินการ (แสดงตลอด ไม่มีปุ่มเปิด / ปิด · แถวเตี้ยบรรทัดเดียว ตัวอักษร `--fs-sm` ช่องบน-ล่าง `--s-1` · **เฉพาะตัวเลขในคอลัมน์** ช่องชื่อเว้นว่าง — วันที่ / ชนิดรายการ / เลขที่ใบเบิก / หมายเหตุอยู่ใน `title` ของแถว · รายการที่ตัวเลขไม่เปลี่ยนไม่ขึ้น) · การปรับปรุงงบ `.pos` (+) / `.neg` · tfoot รวม + `rp-note` · `rr-panel-foot.rp-foot` |
| หน้ารายละเอียดงบ — ปิดงบ | ปุ่ม "ปิดงบ" / "แก้ไขรายละเอียดการปิดงบ" (ลิงก์ `.btn`) / "เปิดงบอีกครั้ง" ใช้ `.btn` ปกติใน `.head-actions` (เฉพาะผู้คุมงบ) · งบที่ปิดแล้วมีแถบ `.alert.warn#closedNote` (เหตุผล) + การ์ด `#closeAssetsCard` ตาราง `.rr-data-table` (รหัส / ชื่อ / จำนวนเงิน) ใต้หัวหน้า และป้าย `.badge.closed` "ปิดงบ" ที่ eyebrow / ตารางรายการงบ |
| หน้าปิดงบ (`#/budget/:id/close`) | `.crumb` + หัวหน้า · ฟอร์ม `#budgetCloseForm.budget-form > .form-main` (ทุกการ์ดอยู่ใน `.form-main` ให้ช่องไฟเท่ากัน): การ์ด `.form-section` `.facts` (วงเงิน / ตัดงบแล้ว / จอง / คงเหลือ) · การ์ด `.form-section` เหตุผล = `.alert.warn` (เมื่อยังเหลือ) + `textarea` + การ์ด Asset: `.section-head` (ปุ่ม `+ เพิ่ม Asset` · `label.btn.file-btn` Import · ปุ่มไฟล์ตัวอย่าง) ตาราง `.edit-table` (รหัส / ชื่อ / จำนวนเงิน `.right` / ปุ่มลบ `.btn.small.bad` + `ICO.close`) `tfoot` ยอดรวม · ปุ่มบันทึกถูก `guard()` ปิดจนกว่าข้อมูลครบ (ข้อความ hint อยู่ใต้ปุ่มล่าง — ผูกกับ `#closeSubmitActions`) |
| หน้าปรับปรุงงบ (`#/adjust`) | `.crumb` + หัวหน้า (ปุ่ม "จัดการวงเงินงบประมาณ" `.btn`) · การ์ด `section.card.adj-card` > แท็บ `.tabs.adj-tabs` (โยกงบ / เพิ่มงบ / ลดงบ — ใช้ `.tabs` เดิม) + `.adj-body` (`.section-title` + `.section-hint`) · ฟอร์ม `.adj-grid` = ช่องกรอก `.adj-fields` (`.form-grid` · คำอธิบายใต้ช่อง `.small-note`) + การ์ดสรุปขวา `.total-card.adj-side` (พื้น `--surface-2` · `.side-title` · `.total-amount` · `.kv`) · ปุ่มยืนยันชิดขวา `.adj-actions` · ประวัติ `.rr-panel.adj-history` (ยอดรวมขวา `.adj-total.is-brand / .is-warn` · ยอดในตาราง `.adj-amt.is-ok` เพิ่ม / `.is-warn` ลด · สถานะ `.badge.approved` "บันทึกแล้ว" · ท้ายแผง `.adj-foot-note`) |
| แผงตาราง | `.rr-panel` > `.rr-panel-head` (`.rr-panel-title` Kanit 16.5px + `.rr-count` พิลล์จำนวนรายการ + `.rr-panel-filters` ตัวกรองชิดขวา) · `.rr-filter-row` (ค้นหา + dropdown 3 ช่อง) · `.rr-table-scroll` > `.rr-data-table` (หัวตารางพื้น `--surface-2`, หัวคอลัมน์เรียงได้ใช้ `.th-sort` + `.sort-ind` ↕ / ▲ / ▼) · `.rr-panel-foot` (แบ่งหน้า) |
| ตาราง | `table` 13px, `th` พื้น `--surface-2`, ตัวเลข `td.num` (tabular-nums) |
| ป้ายสถานะ | `.badge.approved` (ok) `.pending` (wip) `.rejected` / `.cancelled` (fail) `.draft` / `.closed` (none); ป้ายประเภท `.badge.CAPEX` / `.badge.CBS` เป็นแท็กเส้นขอบสีประจำสาย |
| แบนเนอร์เตือน | `.alert.info` / `.success` / `.error` / `.warn` (warn ใช้ `--decision`) |
| สถานะว่าง | `.empty` |
| แถบสถานะการบันทึก (โหมด Supabase) | `.sync-bar` (วางมุมขวาล่าง) ครอบ `.alert.info` / `.warn` / `.error` — จัดวางเท่านั้น สีใช้ของ `.alert` |
| ช่องรหัสผ่าน | ทุก `input[type=password]` ได้ปุ่มรูปตา `.pw-toggle` (ครอบด้วย `.pw-wrap`) แสดง / ซ่อนรหัสที่พิมพ์ — ใส่อัตโนมัติใน `js/app.js` ไม่ต้องเขียนเองในแต่ละฟอร์ม · สี `--muted` / hover `--surface-2` |
| ข้อความเด้งแจ้งงานใหม่ | ใช้ `.sync-bar` ครอบ `.alert.info` + `.actions` (ปุ่ม `.btn.small.primary` "ดูงาน" / `.btn.small` "ปิด") เหมือนแถบสถานะการบันทึก — ไม่มี component ใหม่ · ซ่อนเองหลัง 20 วินาที |
| Modal / ตัวแสดงไฟล์ | `.viewer` (พื้นมืด `rgba(20,20,15,.45)`), panel มุม 14px |
| ฟอร์มใน Modal (เช่น เพิ่ม/แก้ผู้ใช้) | `.viewer` > `.viewer-panel.is-form` (กว้าง ≤ 680px สูงตามเนื้อหา) > `.viewer-head` + `.viewer-form` · ปิดด้วยปุ่ม ✕ / ยกเลิก / Esc / คลิกพื้นหลัง · แจ้งข้อผิดพลาดใน Modal ด้วย `.alert.error` |
| เลือกบทบาท → ติ๊กสิทธิ์ (Admin → บทบาทและสิทธิ์) | `.role-split` (ซ้าย `.card.role-list-card` > `.role-list` > `button.role-item` / `.active` = พื้น `--app-accent-soft` ตัว `--app-accent` เหมือนเมนูซ้าย · ขวา `.card.role-panel` ใช้ `.perm-matrix` + `.role-foot` ปุ่มยกเลิก/บันทึก + `.badge.pending` "ยังไม่ได้บันทึก") · สร้าง/แก้ชื่อบทบาทใช้ Modal `.viewer-panel.is-form` · มือถือ ≤ 900px เรียงบนล่าง |
| ข้อมูลหลัก → บริษัท / หน่วยงาน (แยกเมนู) | ตารางแบน `.edit-table` ตัวเดียวกับข้อมูลหลักทุกชนิด: บริษัท = รหัส · ชื่อ · โลโก้ / หน่วยงาน = รหัสหน่วยงาน · ชื่อหน่วยงาน (ชื่อเต็ม) · รหัสที่บันทึกแล้วเป็น `input.locked` (แก้ไม่ได้) · ไม่มีการจัดกลุ่มหน่วยงานใต้บริษัท |
| ช่องค้นหาในตาราง | `.admin-filters.table-search` > `.input-wrap.search` + `.search-count` (แสดง "แสดง X จาก Y รายการ") — สร้างให้อัตโนมัติโดย `enhanceSearchableTables()`: ตารางข้อมูลหลักใส่ `data-searchable="always"` (บริษัทและหน่วยงานใส่ `data-search-groups` ค้นแบบกลุ่ม) · ตารางรายการทั่วไป (`.table-wrap`) ที่มี ≥ 12 แถวได้เองยกเว้นหน้าที่มีตัวกรองของตัวเอง · แถวที่เพิ่งเพิ่มและยังไม่บันทึกแสดงเสมอ · ไม่พบ = `.search-empty` |
| หมายเหตุเล็ก | `.small-note` (12px) — ดึงชิดฟิลด์ / หัวข้อด้านบนด้วย margin −8px ได้เฉพาะเมื่อกล่องด้านบนมี margin ล่างอยู่แล้ว · ถ้าตามหลังกล่องที่ไม่มี margin (`.table-wrap` `.bar` `.groups-box` `.stat-tiles` `.alert` `summary` `table` `.actions` `.card` `.kv`) ระบบเว้น 8px ให้เอง (ห้ามให้ข้อความทับกล่อง) · ข้อความสองบรรทัดซ้อนกัน (เช่น หัว + หมายเหตุ · ชื่อ + รองในเซลล์) เว้นอย่างน้อย 3–4px |
| ฟอร์ม | `.field` (label + input / select), ช่องจำเป็นมี `*` สีแดง |

## Memo (รูปแบบใหม่ — ตามไฟล์ Memo ที่ทีมผู้ใช้ส่งมา)
- หัวกระดาษ: โลโก้ + "Memo" · ตารางหัว เรียน / วันที่ · เลขที่ · รหัสงบ / เรื่อง / เอกสารแนบ (ไม่มีสำเนาถึง)
- เนื้อหา: 1. เรื่องสืบเนื่อง · 2. เรื่องเพื่อพิจารณา + "รายละเอียดงานที่ขออนุมัติ" (ตารางรายการ) · 3. เรื่องเสนอเพื่อพิจารณาอนุมัติ · ยอดรวมตัวอักษร + "รวมภาษีมูลค่าเพิ่ม 7% แล้ว" · ขนาดโครงการ · Company Delegation of Authority (ฉบับที่ / ข้อ) · เห็นชอบโดย / อนุมัติโดย · ผู้ลงนามเสนอ · ตารางผู้ทบทวน (☐ เห็นชอบ ☐ ไม่เห็นชอบ) / ผู้พิจารณาอนุมัติ (☐ อนุมัติ ☐ ไม่อนุมัติ)
- ช่องกรอกแทรกในประโยคใช้ `.mf.mf-inline` + ขนาด `.mf-w-s / .mf-w-m / .mf-w-l` · บรรทัดข้อความ `.memo-line`

## ตรวจก่อนส่งงาน
- รัน `supabase/tests/web_layout.js` (สแกนทุกหน้า ทุกบทบาท ทั้งจอ 1366 และมือถือ 390: กล่องซ้อนกัน · ข้อความทับกัน · ข้อความถูกตัด · หน้าล้นจอ · ข้อความชิดกันเกินไป) — ต้องขึ้น `LAYOUT OK`

- เทียบ `getComputedStyle` ของ component ใหม่กับตัวเดิมในหน้าอื่น (font-family / size / height / radius / color)
- ทดสอบที่ ~1440px และ ~390px (หน้าห้ามล้นแนวนอน)
- ถ้าผู้ใช้บอก "ยังไม่เปลี่ยน" ทั้งที่ทดสอบผ่าน → สงสัย cache ก่อน (เลขเวอร์ชันใน `index.html` + hard refresh)

## ฟอร์มผู้ใช้ (Modal แก้ไข / เพิ่มผู้ใช้)

- โครง: `.viewer-panel.is-form.user-form-panel` (สูงคงที่ ≤ 680px / 88vh — เนื้อหาเลื่อนในตัว) > หัว `.viewer-head` + `form.viewer-body-form` > `.viewer-form` (พื้นที่เลื่อน) + **`.viewer-foot`** (แถบล่างค้างเสมอ: หมายเหตุซ้าย · ปุ่ม ยกเลิก / บันทึก ขวา)
- แต่ละส่วนเป็นการ์ด `.card.form-section` + `.section-head` + `.step` (01 ข้อมูลผู้ใช้ · 02 บทบาทและสิทธิ์ · 03 บริษัทและหน่วยงาน)
- บทบาท = `.role-pick` (กริด 3 คอลัมน์ ตัวเลือก `.choice-opt` ชื่อ + คำอธิบาย) · บริษัท = `.chip` · หน่วยงาน = ช่องค้นหา `.input-wrap.search` + รายการ `.dept-pick` (`.choice-opt` แถวเดียว: รหัส + ชื่อเต็ม · แถว "ทั้งหมด" เฉพาะธุรการ) · ตัวนับ "เลือกแล้ว N" = `.pick-count`
- ส่วน 03: บริษัท (`.chip` หลายอัน) และหน่วยงาน (ค้นหา + `.dept-pick`) แสดงตามบทบาท — Business: ทั้งสองอย่าง (บริษัทที่มีสิทธิ์ + หน่วยงานที่มีสิทธิ์) · ธุรการ: หน่วยงาน · ผู้คุมงบ / บัญชี / จัดซื้อ: บริษัท · บริษัทสังกัด (ส่วน 01) ไม่บังคับและแยกจากสิทธิ์
- ดาวบังคับของ `input[required]` มี CSS ใส่ให้อยู่แล้ว — ใช้ `.req-mark` เฉพาะช่องที่บังคับตามเงื่อนไข (เช่น บริษัทสังกัดของ Business)

## เมนูจุดสามจุดท้ายแถวตาราง (Action เมนู)

- ปุ่ม `.btn.small.icon-btn` (ไอคอน ⋯ · `data-row-menu` · `aria-haspopup="menu"`) ท้ายแถว (`td.row-actions`) แทนปุ่ม Action หลายอัน — กดแล้วเปิดเมนูลอย `.user-dropdown.row-menu` (หน้าตาเดียวกับเมนูผู้ใช้มุมขวาบน · `position: fixed` วางตามปุ่ม ไม่ถูกตัดโดย `.table-wrap` · ปิดด้วย Esc / คลิกนอกเมนู / เลื่อนหน้า)
- รายการอันตราย (เช่น ปิดใช้งาน) ใช้ `.danger` คั่นด้วย `<hr>` · รายการที่ใช้ไม่ได้เป็น `disabled` + `title` บอกเหตุผล
- คอลัมน์ชื่อ / อีเมลของหน้าผู้ใช้ไม่ตัดบรรทัด (`.nowrap`) — ใช้กับหน้าตารางอื่นได้เมื่อมี Action ตั้งแต่ 3 ปุ่มขึ้นไป
