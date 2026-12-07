// Lấy dự báo MET Norway cho 63 khu vực (points.json) → gộp theo NGÀY giờ Việt Nam → <out>/vn.json
// Chạy: node scripts/build.mjs <thư mục out>   (out chứa sẵn vn.json + state.json của lượt trước nếu có)
// Điều khoản MET (api.met.no/doc/TermsOfService): User-Agent định danh, ≤ 4 số lẻ toạ độ, tôn trọng If-Modified-Since,
// không quá 20 request/giây → ở đây gọi TUẦN TỰ, nghỉ 1 s giữa 2 lần.
import fs from 'fs';
import path from 'path';
import { advancePast, mergeToday } from './today.mjs';

const OUT = process.argv[2] || 'out';
const UA = 'ai-xem-lich-weather/1.0 github.com/ai-xem-lich/ai-xem-lich-weather';
const TZ = 7 * 3600e3;            // giờ Việt Nam
const GAP_MS = 1000;
const FULL_DAY_HOURS = 18;        // ngày (trừ hôm nay) phải có dữ liệu phủ ≥ 18 giờ mới xuất
const SRC = 'MET Norway Locationforecast — CC BY 4.0 (api.met.no)';

const points = JSON.parse(fs.readFileSync(new URL('../points.json', import.meta.url)));
const read = f => { try { return JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')); } catch { return null; } };
const prev = read('vn.json');
const state = read('state.json') || { lastmod: {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const vnDate = ms => new Date(ms + TZ).toISOString().slice(0, 10);
const vnHour = ms => new Date(ms + TZ).getUTCHours();
const round1 = x => Math.round(x * 10) / 10;

// symbol_code của MET → 8 icon của app
function sky(code) {
    const c = code.replace(/_(day|night|polartwilight)$/, '');
    if (c === 'clearsky' || c === 'fair') return 'sun';
    if (c === 'partlycloudy') return 'pcloud';
    if (c === 'fog') return 'fog';
    return 'cloud';
}
function pickIcon(codes, mm) {
    if (codes.some(c => c.includes('thunder'))) return 'thunder';
    if (mm >= 10) return 'heavy';
    if (mm >= 1) {
        const wet = codes.filter(c => /rain|sleet|snow/.test(c));
        // không có mã mưa nào (mưa rơi ban đêm) → mưa rào, GIỐNG pickKind (trước đây ra 'rain' → icon mưa mà chữ "Mưa rào nhẹ", 18/850 ngày 1/12)
        return wet.filter(c => c.includes('showers')).length * 2 >= wet.length ? 'shower' : 'rain';
    }
    const n = { sun: 0, pcloud: 0, cloud: 0, fog: 0 };
    codes.forEach(c => n[sky(c)]++);
    // bằng nhau → nghiêng về nhiều mây (dự báo nắng mà trời âm u khó chịu hơn ngược lại)
    return ['cloud', 'pcloud', 'sun', 'fog'].reduce((a, b) => (n[b] > n[a] ? b : a), 'cloud');
}

// Loại hình CHI TIẾT (14 loại, user 2026-11-18: như thẻ thời tiết Google) — symbol_code MET → mã app:
// clear fair pcloud cloud fog · lshower shower hshower (mưa rào nhẹ / rào / rào to) · lrain rain hrain · tshower train (kèm giông) · snow
const base = c => c.replace(/_(day|night|polartwilight)$/, '');
function pickKind(codes, mm) {
    const c = codes.map(base);
    if (c.some(x => /snow|sleet/.test(x))) return 'snow';
    const thunder = c.filter(x => x.includes('thunder'));
    const wet = c.filter(x => /rain/.test(x));
    const showers = wet.filter(x => x.includes('showers')).length * 2 >= wet.length;
    if (thunder.length) return thunder.filter(x => x.includes('showers')).length * 2 >= thunder.length ? 'tshower' : 'train';
    // mưa ≥ 1 mm mà ban ngày không có mã mưa (mưa rơi ban đêm) → vẫn là mưa, mặc định mưa rào (khớp icon pickIcon)
    if (mm >= 1) {
        const lvl = mm >= 10 ? 'h' : mm >= 5 ? '' : 'l';
        return lvl + (showers ? 'shower' : 'rain');
    }
    // đếm theo NHÓM như pickIcon (trời quang + ít mây = nắng) rồi mới tách quang / ít mây — trước đây đếm riêng nên ngày
    // 5 giờ quang + 4 giờ ít mây + 6 giờ nhiều mây ra "Nhiều mây" trong khi icon ngày là mặt trời (8/850 ngày 1/12)
    const n = { sun: 0, pcloud: 0, cloud: 0, fog: 0 };
    let clear = 0, fair = 0;
    for (const x of c) {
        if (x === 'clearsky') { n.sun++; clear++; } else if (x === 'fair') { n.sun++; fair++; } else if (x === 'partlycloudy') n.pcloud++;
        else if (x === 'fog') n.fog++; else n.cloud++;
    }
    // bằng nhau → nghiêng về nhiều mây hơn (cùng thứ tự pickIcon)
    const g = ['cloud', 'pcloud', 'sun', 'fog'].reduce((a, k) => (n[k] > n[a] ? k : a), 'cloud');
    return g === 'sun' ? (clear > fair ? 'clear' : 'fair') : g;
}
// 1 mã symbol_code (1 giờ / mốc "hiện tại") → loại hình. Mưa: mức nhỏ / vừa / to theo LƯỢNG MƯA 1 GIỜ (mm) nếu có — cấp cường độ
// thông dụng (AMS/WMO): < 2,5 nhỏ · 2,5–7,6 vừa · > 7,6 to (user 2026-12-03: MET ghi "heavyrain" cho 1,7 mm/giờ ở TP.HCM → app hiện
// "Mưa to" trong khi trời nắng). Không có lượng mưa → đọc tiền tố light / heavy của mã như trước.
function kindOf(sym, mm) {
    const c = base(sym);
    if (/snow|sleet/.test(c)) return 'snow';
    if (c.includes('thunder')) return c.includes('showers') ? 'tshower' : 'train';
    if (c.includes('rain')) {
        const lv = typeof mm === 'number' ? (mm < 2.5 ? 'l' : mm <= 7.6 ? '' : 'h') : (c.startsWith('light') ? 'l' : c.startsWith('heavy') ? 'h' : '');
        return lv + (c.includes('showers') ? 'shower' : 'rain');
    }
    return { clearsky: 'clear', fair: 'fair', partlycloudy: 'pcloud', fog: 'fog' }[c] || 'cloud';
}
const kmh = ms => Math.round(ms * 3.6);
// thứ tự mã loại hình trong bảng theo giờ (app weather.js giữ CÙNG thứ tự)
const KIND_ORDER = ['clear', 'fair', 'pcloud', 'cloud', 'fog', 'lshower', 'shower', 'hshower', 'lrain', 'rain', 'hrain', 'tshower', 'train', 'snow'];

// 1 bản tin MET (complete) → { days: { 'YYYY-MM-DD': [icon, min, max, mm, kind, ẩm %, gió km/h, hướng °, cảm giác °C, UV, giờ phủ] }, now }
function daily(json) {
    const days = {};
    let last1h = -Infinity;
    for (const x of json.properties.timeseries) {
        const t = Date.parse(x.time), k = vnDate(t), h = vnHour(t), I = x.data.instant.details;
        const d = days[k] ||= { mn: Infinity, mx: -Infinity, mm: 0, hours: 0, codes: [], hum: [], wind: -1, dir: 0, feel: -Infinity, uv: null, noon: false };
        const T = I.air_temperature;
        d.mn = Math.min(d.mn, T); d.mx = Math.max(d.mx, T);
        if (h >= 6 && h <= 18 && I.relative_humidity != null) d.hum.push(I.relative_humidity);
        if (I.wind_speed != null && I.wind_speed > d.wind) { d.wind = I.wind_speed; d.dir = I.wind_from_direction || 0; }
        if (I.apparent_air_temperature != null) d.feel = Math.max(d.feel, I.apparent_air_temperature);
        // MET chỉ có UV trong ~62 giờ dự báo theo giờ → ngày bị cắt trước 12:00 giờ VN (đỉnh UV) ghi null, không ghi số thấp sai
        // (vd lượt 19:17 cắt ngày thứ 4 lúc ~09:00 → UV ~2 trong khi trưa ~9; user 2026-12-01). Hôm nay qua trưa: phần ghép với
        // lượt trước giữ số cao nhất đã thấy.
        if (I.ultraviolet_index_clear_sky != null) {
            d.uv = Math.max(d.uv ?? 0, I.ultraviolet_index_clear_sky);
            if (h === 12) d.noon = true;
        }
        const n1 = x.data.next_1_hours, n6 = x.data.next_6_hours;
        if (n6) {
            const { air_temperature_min: a, air_temperature_max: b } = n6.details;
            if (a != null) d.mn = Math.min(d.mn, a);
            if (b != null) d.mx = Math.max(d.mx, b);
        }
        if (n1) {
            d.mm += n1.details.precipitation_amount || 0; d.hours += 1; last1h = t;
            if (h >= 6 && h <= 18) d.codes.push(n1.summary.symbol_code);
        } else if (n6 && t >= last1h + 3600e3) {
            // phần 6 giờ/mốc sau khi hết dữ liệu theo giờ (không cộng trùng phần đã có next_1_hours)
            d.mm += n6.details.precipitation_amount || 0; d.hours += 6;
            if (h >= 5 && h <= 14) d.codes.push(n6.summary.symbol_code); // khung bắt đầu 07h hoặc 13h giờ VN = ban ngày
        }
    }
    const out = {};
    for (const [k, d] of Object.entries(days)) {
        if (!d.codes.length && d.hours < FULL_DAY_HOURS) continue;
        const hum = d.hum.length ? Math.round(d.hum.reduce((a, b) => a + b, 0) / d.hum.length) : null;
        out[k] = [pickIcon(d.codes, d.mm), Math.round(d.mn), Math.round(d.mx), round1(d.mm), pickKind(d.codes, d.mm),
            hum, d.wind < 0 ? null : kmh(d.wind), Math.round(d.dir), d.feel === -Infinity ? null : Math.round(d.feel), d.uv == null || !d.noon ? null : round1(d.uv), d.hours];
    }
    // "hiện tại" = mốc giờ đầu của bản tin (MET bắt đầu từ giờ đang diễn ra): giờ, nhiệt độ, cảm giác, ẩm, gió, hướng, loại hình
    const x0 = json.properties.timeseries[0], I0 = x0.data.instant.details, s0 = (x0.data.next_1_hours || x0.data.next_6_hours || {}).summary;
    const now = { t: x0.time, temp: Math.round(I0.air_temperature), feel: I0.apparent_air_temperature == null ? null : Math.round(I0.apparent_air_temperature),
        hum: Math.round(I0.relative_humidity), wind: kmh(I0.wind_speed || 0), dir: Math.round(I0.wind_from_direction || 0), kind: s0 ? kindOf(s0.symbol_code, x0.data.next_1_hours ? x0.data.next_1_hours.details.precipitation_amount : undefined) : null };
    // bảng 24 GIỜ TỚI (user 2026-11-18, phương án B): app tự lấy đúng giờ hiện tại + dải theo giờ trong popup.
    // h = { t: giờ đầu (ISO), T: nhiệt độ, F: cảm giác, K: loại hình (chỉ số KIND_ORDER, +20 = ban đêm), P: mưa mm/giờ,
    //       H: độ ẩm %, W: gió km/h, D: hướng gió °, U: UV (null nếu MET không có) — 4 dãy sau thêm 2026-12-02 để popup hôm nay
    //       hiện số THEO GIỜ đang chọn (user) }
    const H = json.properties.timeseries.filter(x => x.data.next_1_hours).slice(0, 24);
    const hourly = H.length ? {
        t: H[0].time,
        T: H.map(x => Math.round(x.data.instant.details.air_temperature)),
        F: H.map(x => Math.round(x.data.instant.details.apparent_air_temperature ?? x.data.instant.details.air_temperature)),
        K: H.map(x => { const c = x.data.next_1_hours.summary.symbol_code; return KIND_ORDER.indexOf(kindOf(c, x.data.next_1_hours.details.precipitation_amount)) + (/_night$/.test(c) ? 20 : 0); }),
        P: H.map(x => round1(x.data.next_1_hours.details.precipitation_amount || 0)),
        H: H.map(x => x.data.instant.details.relative_humidity == null ? null : Math.round(x.data.instant.details.relative_humidity)),
        W: H.map(x => x.data.instant.details.wind_speed == null ? null : kmh(x.data.instant.details.wind_speed)),
        D: H.map(x => Math.round(x.data.instant.details.wind_from_direction || 0)),
        U: H.map(x => x.data.instant.details.ultraviolet_index_clear_sky == null ? null : round1(x.data.instant.details.ultraviolet_index_clear_sky))
    } : null;
    // mã giờ 6–18 từng ngày (hôm nay: chỉ phần còn lại) — để gộp loại hình hôm nay với phần đã qua (today.mjs)
    const codes = Object.fromEntries(Object.entries(days).map(([k, d]) => [k, d.codes]));
    return { days: out, now, hourly, codes };
}

async function fetchArea(a) {
    const url = `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${a.lat.toFixed(4)}&lon=${a.lon.toFixed(4)}`;
    const headers = { 'User-Agent': UA };
    if (state.lastmod[a.id]) headers['If-Modified-Since'] = state.lastmod[a.id];
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    if (r.status === 304) return { status: 304 };
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const json = await r.json();
    state.lastmod[a.id] = r.headers.get('last-modified') || state.lastmod[a.id];
    return { status: 200, ...daily(json) };
}

// dữ liệu lượt trước của 1 khu vực → { date: [icon, mn, mx, mm] }
function prevDays(id) {
    const p = prev?.areas?.[id];
    if (!p) return {};
    const out = {};
    p.d.forEach((v, i) => { out[vnDate(Date.parse(p.s) + i * 864e5 - TZ)] = v; });
    return out;
}

const now = Date.now(), today = vnDate(now);
const areas = {}, stat = { 200: 0, 304: 0, err: 0 }, pastNext = {};
const t0 = Date.now();
// 63 khu vực + điểm du lịch có toạ độ riêng (points.json dests[].lat) — cùng 1 vòng, cùng khoá trong areas
// + điểm QUẬN/HUYỆN CŨ của 8 thành phố (subs.json, sinh bởi make-subs.mjs; user 2026-12-03)
const subsF = new URL('../subs.json', import.meta.url);
const subs = fs.existsSync(subsF) ? JSON.parse(fs.readFileSync(subsF, 'utf8')) : [];
const targets = [...points.provinces.flatMap(p => p.areas), ...(points.dests || []).filter(d => d.lat != null), ...subs];
for (const a of targets) {
    const old = prevDays(a.id);
    let days, ok = prev?.areas?.[a.id]?.t, nowBlk = prev?.areas?.[a.id]?.n || null, hrBlk = prev?.areas?.[a.id]?.h || null;
    try {
        const r = await fetchArea(a);
        stat[r.status]++;
        if (r.status === 304) days = old;
        else {
            ok = new Date(now).toISOString();
            nowBlk = r.now;
            hrBlk = r.hourly;
            days = {};
            for (const [k, v] of Object.entries(r.days)) {
                // ngày đã đi qua (dù ngày cuối chưa đủ 18 giờ dữ liệu) → bỏ ngày cuối thiếu
                if (k !== today && v[10] < FULL_DAY_HOURS) continue;
                days[k] = v.slice(0, 10);
            }
            // HÔM NAY = phần đã qua (bảng giờ các lượt trước, cộng dồn trong state.json) + phần còn lại của lượt mới — today.mjs
            const o = old[today], n = days[today];
            if (n && r.hourly) {
                const p = advancePast(state.past?.[a.id], prev?.areas?.[a.id]?.h, Date.parse(r.hourly.t), today, KIND_ORDER);
                pastNext[a.id] = p;
                days[today] = mergeToday(n, o, p, r.codes[today] || [], pickIcon, pickKind);
            } else if (o && !n) days[today] = o;
        }
    } catch (e) {
        stat.err++;
        console.error(`✗ ${a.id}: ${e.message}`);
        days = old;
    }
    // 304 / lỗi: giữ phần đã qua của hôm nay (bảng giờ cũ vẫn còn nên lượt sau cộng tiếp từ p.end, không trùng)
    if (!pastNext[a.id] && state.past?.[a.id]?.d === today) pastNext[a.id] = state.past[a.id];
    const keys = Object.keys(days).filter(k => k >= today).sort();
    if (keys.length) {
        // dãy liên tục từ ngày đầu; thiếu ngày giữa chừng thì dừng ở đó
        const d = [];
        for (let i = 0; i < keys.length; i++) {
            const k = vnDate(Date.parse(keys[0]) + i * 864e5 - TZ + 12 * 3600e3);
            if (!days[k]) break;
            d.push(days[k]);
        }
        areas[a.id] = { t: ok, s: keys[0], d, ...(nowBlk ? { n: nowBlk } : {}), ...(hrBlk ? { h: hrBlk } : {}) };
    }
    await sleep(GAP_MS);
}

const total = targets.length;
if (stat.err > total / 2) { console.error(`Lỗi ${stat.err}/${total} khu vực — giữ nguyên dữ liệu cũ`); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const vn = { v: 1, src: SRC, generated: new Date(now).toISOString(), areas };
fs.writeFileSync(path.join(OUT, 'vn.json'), JSON.stringify(vn));
state.past = pastNext;
fs.writeFileSync(path.join(OUT, 'state.json'), JSON.stringify(state));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
const size = fs.statSync(path.join(OUT, 'vn.json')).size;
console.log(`200: ${stat[200]} · 304: ${stat[304]} · lỗi: ${stat.err} · ${((Date.now() - t0) / 1000).toFixed(0)} s · vn.json ${size} B`);
