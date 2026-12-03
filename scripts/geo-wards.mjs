// Lấy tọa độ 431 phường/xã mới (wards-src.json) qua Nominatim (OSM). 1,2 s/lần (quy định ≤ 1/s), ghi dần ra wards-geo.json
// (chạy lại thì bỏ qua đơn vị đã có). Kiểm: kết quả phải cách tâm tỉnh/thành ≤ MAXKM, không thì ghi lỗi để xem tay.
import fs from 'fs';
const dir = new URL('../data/', import.meta.url);   // data/wards-src.json → data/wards-geo.json
const src = JSON.parse(fs.readFileSync(new URL('wards-src.json', dir)));
const outF = new URL('wards-geo.json', dir);
const out = fs.existsSync(outF) ? JSON.parse(fs.readFileSync(outF)) : {};
const CTX = { 'tp-ho-chi-minh': ['Thành phố Hồ Chí Minh', 10.78, 106.70, 150], 'binh-duong': ['Thành phố Hồ Chí Minh', 10.98, 106.65, 150],
    'ba-ria-vung-tau': ['Thành phố Hồ Chí Minh', 10.4, 107.1, 260], 'ha-noi': ['Hà Nội', 21.03, 105.85, 80], 'da-nang': ['Đà Nẵng', 16.05, 108.2, 60],
    'hai-phong': ['Hải Phòng', 20.85, 106.68, 150], 'can-tho': ['Cần Thơ', 10.03, 105.78, 70], 'hue': ['Huế', 16.46, 107.59, 90] };
const TYPE = { P: 'Phường', X: 'Xã', D: 'Đặc khu' };
const km = (a, b, c, d) => { const R = 6371, r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return R * Math.hypot(x, y); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0, bad = 0;
for (const c of src.cities) {
    const [ctx, clat, clon, maxkm] = CTX[c.area];
    for (const [dist, wards] of c.districts) for (const w of wards) {
        const key = `${c.area}|${w}`;
        if (out[key] && out[key].lat) continue;
        const name = `${TYPE[w[0]]} ${w.slice(2)}`;
        let hit = null, tries = [`${name}, ${ctx}`, `${w.slice(2)}, ${ctx}`];
        for (const q of tries) {
            const u = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', limit: '5', countrycodes: 'vn' });
            let j = [];
            try { j = await (await fetch(u, { headers: { 'User-Agent': 'calendar-weather-points/1.0 (one-off offline build)' } })).json(); } catch (e) { }
            await sleep(1200);
            hit = j.map(x => ({ x, d: km(clat, clon, +x.lat, +x.lon) })).filter(o => o.d <= maxkm)
                .sort((a, b) => (/suburb|city_district|town|village|quarter|municipality/.test(b.x.addresstype) - /suburb|city_district|town|village|quarter|municipality/.test(a.x.addresstype)) || a.d - b.d)[0];
            if (hit) break;
        }
        out[key] = hit ? { dist, name, lat: +(+hit.x.lat).toFixed(4), lon: +(+hit.x.lon).toFixed(4), osm: hit.x.name, type: hit.x.addresstype }
            : { dist, name, err: 'không tìm thấy' };
        if (!hit) bad++;
        n++;
        fs.writeFileSync(outF, JSON.stringify(out, null, 1));
        if (n % 25 === 0) console.log(n, 'đã lấy,', bad, 'lỗi');
    }
}
console.log('XONG', Object.keys(out).length, 'đơn vị,', Object.values(out).filter(o => o.err).length, 'lỗi');
