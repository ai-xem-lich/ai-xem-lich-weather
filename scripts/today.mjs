// HÔM NAY: MET chỉ dự báo từ giờ hiện tại trở đi → phần ĐÃ QUA của ngày lấy từ bảng 24 giờ của lượt trước (mỗi giờ theo lượt
// gần nhất có giờ đó, tức dự báo sát giờ nhất) và cộng dồn trong state.json; số cả ngày = phần đã qua + phần còn lại của lượt mới.
// Trước 2026-12-07 gộp bằng Math.max với số hôm nay của lượt trước → lượng mưa chỉ TĂNG cả ngày (1 lượt dự báo cao là giữ tới tối),
// loại hình lại lấy theo phần còn lại → 23/184 điểm "Nắng" kèm 2–7 mm mưa (user 2026-12-07).
const TZ = 7 * 3600e3;
export const vnDate = ms => new Date(ms + TZ).toISOString().slice(0, 10);
export const vnHour = ms => new Date(ms + TZ).getUTCHours();
const round1 = x => Math.round(x * 10) / 10;
// loại hình (chỉ số bảng giờ) → 1 symbol_code đại diện, để pickKind / pickIcon đếm chung với mã của lượt mới
export const KIND2CODE = { clear: 'clearsky', fair: 'fair', pcloud: 'partlycloudy', cloud: 'cloudy', fog: 'fog',
    lshower: 'lightrainshowers', shower: 'rainshowers', hshower: 'heavyrainshowers', lrain: 'lightrain', rain: 'rain', hrain: 'heavyrain',
    tshower: 'rainshowersandthunder', train: 'rainandthunder', snow: 'snow' };

// p = phần đã qua { d, end (ms, hết giờ cuối đã cộng), mm, mn, mx, codes (mã giờ 6–18), partial }
// ph = bảng giờ của lượt trước { t, T, K, P }; start = giờ đầu của lượt mới (ms). Trả p mới.
export function advancePast(p, ph, start, today, KIND_ORDER) {
    const midnight = Date.parse(today + 'T00:00:00+07:00');
    if (!p || p.d !== today) p = { d: today, end: midnight, mm: 0, mn: null, mx: null, codes: [], partial: false };
    else p = { ...p, codes: [...p.codes] };
    if (!ph || !Array.isArray(ph.T)) { if (p.end < start) p.partial = true; return p; }
    const pt = Date.parse(ph.t);
    // giờ chưa ai cộng giữa p.end và đầu bảng lượt trước (mới triển khai / mất lượt cả ngày) → thiếu, đánh dấu partial.
    // Kể cả khi bảng lượt trước bắt đầu ĐÚNG giờ lượt mới (2 lượt cùng giờ) — lần chạy thử đầu quên trường hợp này, mất mưa buổi sáng
    if (pt > p.end && p.end < start) p.partial = true;
    ph.T.forEach((T, i) => {
        const t = pt + i * 3600e3;
        if (t < p.end || t >= start || vnDate(t) !== today) return;
        p.mm += ph.P[i] || 0;
        p.mn = p.mn == null ? T : Math.min(p.mn, T);
        p.mx = p.mx == null ? T : Math.max(p.mx, T);
        const h = vnHour(t), k = KIND_ORDER[(ph.K[i] ?? 0) % 20];
        if (h >= 6 && h <= 18 && KIND2CODE[k]) p.codes.push(KIND2CODE[k]);
        p.end = t + 3600e3;
    });
    p.mm = round1(p.mm);
    return p;
}

// n = số hôm nay của lượt mới (phần còn lại), o = số hôm nay đã xuất lượt trước, codes = mã giờ 6–18 còn lại của lượt mới.
// → [icon, mn, mx, mm, kind, ẩm, gió, hướng, cảm giác, UV]
export function mergeToday(n, o, p, codes, pickIcon, pickKind) {
    const mx = (x, y) => x == null ? y : y == null ? x : Math.max(x, y);
    const mn = (x, y) => x == null ? y : y == null ? x : Math.min(x, y);
    let lo = mn(p.mn, n[1]), hi = mx(p.mx, n[2]), mm = round1(p.mm + n[3]);
    // phần đã qua chưa đủ (ngày triển khai) → không để số thấp hơn cách cũ
    if (p.partial && o) { lo = mn(o[1], lo); hi = mx(o[2], hi); mm = Math.max(o[3], mm); }
    const all = [...p.codes, ...codes];
    // ẩm lấy bản mới; gió, cảm giác, UV giữ mức cao nhất đã thấy trong ngày (như trước)
    return [pickIcon(all, mm), lo, hi, mm, pickKind(all, mm), n[5] ?? (o && o[5]),
        mx(o && o[6], n[6]), ((o && o[6]) ?? -1) > (n[6] ?? -1) ? o[7] : n[7], mx(o && o[8], n[8]), mx(o && o[9], n[9])];
}
