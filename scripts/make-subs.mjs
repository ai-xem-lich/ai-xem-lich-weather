// Điểm dự báo theo QUẬN/HUYỆN CŨ cho 8 thành phố (user 2026-12-03, phương án C): dự báo 1 điểm / quận-huyện cũ, app chọn &
// hiển thị theo phường/xã MỚI (NQ UBTVQH15 6/2025). Đầu vào: wards-src.json (phường/xã mới theo quận/huyện cũ) + wards-geo.json
// (tọa độ từng phường/xã mới, OSM Nominatim). Đầu ra:
//   subs.json (repo này) — [{id, name, area, lat, lon}] điểm dự báo mới; build.mjs đọc cùng points.json
//   ../calendar/www/js/wx-places.js — window.WX_PLACES cho app (quận/huyện cũ → điểm + danh sách phường/xã mới)
// Tọa độ quận/huyện cũ = phường/xã CÙNG TÊN nếu có (vd "Xã Củ Chi" cho Củ Chi, "Phường Gò Vấp"), không thì trung bình các phường/xã.
// Quận/huyện có sẵn điểm (trung tâm tỉnh cũ, điểm du lịch) thì DÙNG LẠI mã cũ — máy đang chọn điểm đó không mất lựa chọn.
// Chạy: node scripts/make-subs.mjs   (đọc data/wards-src.json + data/wards-geo.json; tọa độ mới: node scripts/geo-wards.mjs trước)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const dir = process.argv[2] || fileURLToPath(new URL('../data/', import.meta.url));
const src = JSON.parse(fs.readFileSync(path.join(dir, 'wards-src.json'), 'utf8'));
const geo = JSON.parse(fs.readFileSync(path.join(dir, 'wards-geo.json'), 'utf8'));
const points = JSON.parse(fs.readFileSync(new URL('../points.json', import.meta.url), 'utf8'));

const PREFIX = { 'tp-ho-chi-minh': 'hcm', 'binh-duong': 'bd', 'ba-ria-vung-tau': 'brvt', 'ha-noi': 'hn', 'da-nang': 'dn', 'hai-phong': 'hp', 'can-tho': 'ct', 'hue': 'hue' };
// dùng lại điểm có sẵn: [vùng, quận/huyện cũ] → mã điểm
const REUSE = { 'tp-ho-chi-minh|Quận 1': 'tp-ho-chi-minh', 'binh-duong|Thủ Dầu Một': 'binh-duong', 'ba-ria-vung-tau|Vũng Tàu': 'ba-ria-vung-tau',
    'ba-ria-vung-tau|Đất Đỏ': 'phuoc-hai', 'ba-ria-vung-tau|Côn Đảo': 'con-dao', 'ha-noi|Hoàn Kiếm': 'ha-noi', 'da-nang|Hải Châu': 'da-nang',
    'can-tho|Ninh Kiều': 'can-tho', 'hai-phong|Cát Hải': 'cat-ba' };
const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fold = s => slug(s).replace(/-/g, ' ');
const km = (a, b, c, d) => { const r = Math.PI / 180; return 6371 * Math.hypot((d - b) * r * Math.cos((a + c) / 2 * r), (c - a) * r); };
const allPts = [...points.provinces.flatMap(p => p.areas), ...(points.dests || []).filter(d => d.lat != null)];
const ptById = Object.fromEntries(allPts.map(p => [p.id, p]));

const subs = [], places = {}, problems = [];
for (const c of src.cities) {
    const list = [];
    // điểm tỉnh cũ (Hải Phòng, Huế): dùng lại cho quận/huyện cũ có tâm GẦN nó nhất
    const own = ptById[c.area];
    const cents = c.districts.map(([dname, wards]) => {
        const g = wards.map(w => geo[`${c.area}|${w}`]).filter(o => o && o.lat);
        if (g.length < wards.length) problems.push(`${c.name} › ${dname}: thiếu tọa độ ${wards.length - g.length}/${wards.length}`);
        const same = wards.map(w => [w, geo[`${c.area}|${w}`]]).find(([w, o]) => o && o.lat && fold(w.slice(2)) === fold(dname));
        const lat = same ? same[1].lat : g.reduce((s, o) => s + o.lat, 0) / (g.length || 1);
        const lon = same ? same[1].lon : g.reduce((s, o) => s + o.lon, 0) / (g.length || 1);
        return { dname, wards, lat: +lat.toFixed(4), lon: +lon.toFixed(4), from: same ? 'cùng tên' : `TB ${g.length}` };
    });
    let ownD = null;
    if (own && !Object.keys(REUSE).some(k => k.startsWith(c.area + '|') && REUSE[k] === c.area))
        ownD = cents.reduce((b, x) => (km(own.lat, own.lon, x.lat, x.lon) < km(own.lat, own.lon, b.lat, b.lon) ? x : b), cents[0]).dname;
    for (const x of cents) {
        const id = REUSE[`${c.area}|${x.dname}`] || (x.dname === ownD ? c.area : `${PREFIX[c.area]}-${slug(x.dname)}`);
        const reused = !!ptById[id];
        if (!reused) subs.push({ id, name: x.dname, area: c.area, lat: x.lat, lon: x.lon });
        const p = reused ? ptById[id] : x;
        list.push([id, x.dname, +p.lat.toFixed(3), +p.lon.toFixed(3), x.wards]);
        if (reused) { const d = km(p.lat, p.lon, x.lat, x.lon); if (d > 12) problems.push(`${c.name} › ${x.dname}: điểm dùng lại ${id} cách tâm phường/xã ${d.toFixed(1)} km`); }
    }
    places[c.area] = list;
}
const ids = new Set(), dup = [];
for (const s of subs) { if (ids.has(s.id) || ptById[s.id]) dup.push(s.id); ids.add(s.id); }
if (dup.length) { console.error('TRÙNG MÃ:', dup.join(', ')); process.exit(1); }

fs.writeFileSync(new URL('../subs.json', import.meta.url), JSON.stringify(subs, null, 1) + '\n');
const appFile = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../calendar/www/js/wx-places.js');
fs.writeFileSync(appFile, `// SINH TỰ ĐỘNG bởi ai-xem-lich-weather/scripts/make-subs.mjs — đừng sửa tay.
// Điểm dự báo theo quận/huyện cũ (8 thành phố) + phường/xã mới (NQ UBTVQH15 6/2025). Tiền tố tên: P phường, X xã, D đặc khu.
// window.WX_PLACES[mã tỉnh cũ] = [[mã điểm, tên quận/huyện cũ, lat, lon, [phường/xã mới…]], …]
window.WX_PLACES = ${JSON.stringify(places)};
`);
console.log(`điểm MỚI: ${subs.length} | quận/huyện cũ: ${Object.values(places).reduce((a, l) => a + l.length, 0)} | phường/xã: ${Object.values(places).reduce((a, l) => a + l.reduce((b, x) => b + x[4].length, 0), 0)}`);
console.log('app:', appFile, fs.statSync(appFile).size, 'B');
for (const p of problems) console.log('⚠️', p);
