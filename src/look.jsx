import { api, SERVER, getProfile, DEFAULT_PROFILE, matchOwn, normNm, yearOf, priceLabel, kstNow } from "./lib.js";
import { Icon, Spin, useLock, ask } from "./ui.jsx";
import { useBackClose } from "./back.js";

const { useState, useEffect, useRef, useMemo } = React;

// ── 비춰 보기 ──
// 병을 비추다 잠깐 멈추면 알아서 한 장 찍어 이름 → 예상 평점·가격 순으로 채운다.
// 한 병을 읽으면 카메라를 끈다. 다음 병은 단추를 눌러야 다시 켜진다(보는 동안 엉뚱한 것을 계속 분석하지 않게).
// 본 병은 점수순 목록으로 쌓이고, 기기에 남는다(프로필별).
const LOOK_REV = 20261228;     // look·lookRate가 있는 서버. 그 전 서버면 있던 기능(후보 찾기·점수·가격)으로 대신한다
const TICK = 140;              // 화면을 살피는 간격(ms)
const STILL = 4;               // 이만큼 연달아 멈춰 있으면 찍는다(약 0.6초)
// 아래 값은 실제 병 사진으로 재서 정했다(밝기·대비를 맞춘 뒤의 차이라 어두운 매장에서도 같다)
const MOVE = 16;               // 한 번에 화면의 2~4%보다 많이 움직이면 '움직이는 중'
const CHANGE = 22, NEAR = 9;   // 방금 찍은 장면과 다르다고 보는 차이 / 크게 움직였다 온 뒤에는 조금만 달라도 새 병으로 본다(닮은 라벨)
const SHARP = 150, BLUR = 40;  // 이만큼 또렷하면 찍는다 / 오래 멈춰 있으면 덜 또렷해도 찍는다
const MISS = 3, IDLE = 60000;  // 못 읽거나 실패가 이만큼 이어지면 / 이만큼 아무 병도 못 찾으면 카메라를 끈다
const SW = 48, SH = 64, FW = 150, FH = 200;
const GUIDE = { w: 0.7, h: 0.5, y: 0.33 }; // 화면 위쪽 가운데. 결과는 그 바로 아래에 겹쳐 나온다

const lsKey = () => "vinodiary:look:" + getProfile();
function readList() { try { const a = JSON.parse(localStorage.getItem(lsKey()) || "[]"); return Array.isArray(a) ? a.filter((x) => x && x.id && x.name) : []; } catch (e) { return []; } }
function writeList(a) { try { localStorage.setItem(lsKey(), JSON.stringify(a.slice(0, 60))); } catch (e) {} }
export function lookCount() { return readList().length; }

// 본 병의 사진(피드에 올릴 때 쓴다). 커서 목록과 따로 기기 캐시에 둔다
const PICS = "vinodiary-look-1", picKey = (id) => "./look-pic/" + id;
async function picPut(id, url) { try { await (await caches.open(PICS)).put(picKey(id), new Response(url)); return true; } catch (e) { return false; } }
async function picGet(id) { try { const r = await (await caches.open(PICS)).match(picKey(id)); return r ? await r.text() : ""; } catch (e) { return ""; } }
async function picDrop(ids) { try { const c = await caches.open(PICS); for (const id of ids) await c.delete(picKey(id)); } catch (e) {} }

const late = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("응답이 너무 늦어요")), ms))]);
const need = (r) => { if (!r || r.error) throw new Error((r && r.error) || "빈 응답"); return r; };
async function readLabel(imageData) {
  if (SERVER.rev >= LOOK_REV) return need(await late(api({ action: "look", imageData }), 40000));
  const r = need(await late(api({ action: "analyzeCandidates", imageData, text: "" }), 60000));
  const c = (r.candidates || [])[0];
  return c && c.name ? { found: true, name: c.name, nameKo: c.nameKo || "", kind: c.kind || "wine", tagPrice: 0 } : { found: false };
}
async function rateName(name, kind) {
  if (SERVER.rev >= LOOK_REV) return need(await late(api({ action: "lookRate", name, kind }), 40000));
  const me = getProfile() === DEFAULT_PROFILE ? "me" : getProfile();
  const [s, p] = await late(Promise.all([
    api({ action: "scoreForRaters", name, kind, raters: [me] }).catch(() => null),
    api({ action: "estimatePrice", name, kind }).catch(() => null)]), 60000);
  const one = s && !s.error && (s.scores || [])[0];
  if (!one && !(p && p.price)) throw new Error("빈 응답");
  return { score: one ? one.score : null, why: one ? one.why : "", price: (p && p.price) || "", same: "" };
}

// 화면에서 병이 놓이는 칸이 원본 영상의 어디인지. seen은 화면에 보이는 부분 전체
function cropOf(v, padW = 1, padH = 1, seen = false) {
  const bw = v.clientWidth, bh = v.clientHeight, vw = v.videoWidth, vh = v.videoHeight;
  const k = Math.max(bw / vw, bh / vh), sw = bw / k, sh = bh / k;
  if (seen) return [(vw - sw) / 2, (vh - sh) / 2, sw, sh];
  const w = sw * Math.min(1, GUIDE.w * padW), h = sh * Math.min(1, GUIDE.h * padH);
  const y = Math.max(0, Math.min(sh - h, sh * GUIDE.y - h / 2)); // 덧댄 만큼 화면 밖으로 나가지 않게
  return [(vw - w) / 2, (vh - sh) / 2 + y, w, h];
}
function gray(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11;
  return g;
}
// 밝기와 대비를 맞춘다(자동 노출, 어두운 매장)
function even(g) {
  let m = 0, v = 0; const n = g.length;
  for (let i = 0; i < n; i++) m += g[i];
  m /= n;
  for (let i = 0; i < n; i++) v += (g[i] - m) * (g[i] - m);
  const k = 50 / Math.max(6, Math.sqrt(v / n));
  for (let i = 0; i < n; i++) g[i] = (g[i] - m) * k;
  return g;
}
function diff(a, b, dx = 0, dy = 0) {
  let s = 0, n = 0;
  for (let y = Math.max(0, dy); y < SH + Math.min(0, dy); y++) for (let x = Math.max(0, dx); x < SW + Math.min(0, dx); x++) { s += Math.abs(a[y * SW + x] - b[(y - dy) * SW + x - dx]); n++; }
  return s / n;
}
// 손이 조금 움직인 것은 같은 장면으로 보도록, 살짝 밀어 가며 가장 비슷한 자리의 차이를 쓴다
function apart(a, b) {
  let m = 999;
  for (let dy = -6; dy <= 6; dy += 2) for (let dx = -6; dx <= 6; dx += 2) m = Math.min(m, diff(a, b, dx, dy));
  return m;
}
function sharpness(g, w, h) {
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
    s += l; s2 += l * l; n++;
  }
  return s2 / n - (s / n) * (s / n);
}

export function Look({ entries, onDetail, onWish, onFeed, onOpen, onClose }) {
  const [items, setItems] = useState(readList);
  const [cam, setCam] = useState("start");     // start · on · rest(꺼 둠) · off(허용 안 함·카메라 없음)
  const [reading, setReading] = useState(false);
  const [hint, setHint] = useState("");
  const [torch, setTorch] = useState(null);    // null: 손전등 없음
  const [open, setOpen] = useState(null);
  const [still, setStill] = useState(null);    // 찍은 장면 { url, id }. id가 있으면 그 병의 결과를 사진 위에 겹친다
  const vid = useRef(null), body = useRef(null), seenList = useRef(null), last = useRef({}), stream = useRef(null), file = useRef(null), alive = useRef(true);
  const list = useRef(items); list.current = items;
  const st = useRef({ prev: null, still: 0, last: null, busy: false, wait: 0, fails: 0, miss: 0, sh: 0, moved: 0, run: 0, t: 0 });
  const want = useRef(true), camera = useRef(null); // 켜 두려는지 / 켜기·끄기
  useBackClose(true, onClose);
  useLock();

  const put = (fn) => setItems((p) => { const n = fn(p).slice(0, 60); writeList(n); return n; });
  // 받는 사이 화면을 닫았으면 기기에 적어 둔다(다음에 열면 보임)
  const patch = (id, o) => { const f = (p) => p.map((x) => (x.id === id ? { ...x, ...o } : x)); if (alive.current) put(f); else writeList(f(readList())); };

  // 카메라 켜기·끄기: 앱이 뒤로 가면 끄고, 돌아오면 다시 켠다
  useEffect(() => {
    alive.current = true;
    let gone = false;
    const stop = () => { const s = stream.current; stream.current = null; if (s) s.getTracks().forEach((t) => t.stop()); };
    const start = async () => {
      if (stream.current || document.hidden || !want.current) return;
      const md = navigator.mediaDevices;
      if (!md || !md.getUserMedia) { setCam("off"); return; }
      try {
        const s = await md.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (gone || document.hidden || !want.current || stream.current) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        const tr = s.getVideoTracks()[0], cap = (tr.getCapabilities && tr.getCapabilities()) || {};
        setTorch(cap.torch ? false : null);
        if ((cap.focusMode || []).includes("continuous")) tr.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
        if (vid.current) { vid.current.srcObject = s; await vid.current.play().catch(() => {}); }
        if (stream.current !== s) return; // 켜지는 사이에 멈추기를 눌렀다
        Object.assign(st.current, { prev: null, still: 0, sh: 0, moved: 0, t: Date.now() });
        setCam("on");
      } catch (e) { if (!gone && want.current) setCam("off"); }
    };
    const vis = () => { if (document.hidden) { stop(); setCam((c) => (c === "on" ? "start" : c)); } else start(); };
    camera.current = { start, stop };
    start();
    document.addEventListener("visibilitychange", vis);
    // 서버를 미리 깨우고 내 점수 기록을 준비시킨다
    if (SERVER.rev >= LOOK_REV) api({ action: "lookWarm" }).catch(() => {});
    return () => { gone = true; alive.current = false; document.removeEventListener("visibilitychange", vis); stop(); };
  }, []);

  // 카메라를 끈다. 받는 중이던 라벨 읽기도 버린다
  function rest(msg) {
    want.current = cam === "off"; st.current.run++; st.current.busy = false;
    camera.current.stop(); setTorch((t) => (t === null ? null : false));
    setReading(false); setStill(null); setHint(msg || ""); setCam((c) => (c === "off" ? c : "rest"));
  }
  function again() {
    want.current = true; Object.assign(st.current, { fails: 0, miss: 0, wait: 0 });
    setHint(""); setOpen(null); setStill(null); setCam("start"); body.current.scrollTop = 0; camera.current.start();
  }
  function shot() {
    const v = vid.current; if (!v || !v.videoWidth) return null;
    const c = cropOf(v, 1.15, 1.44), k = Math.min(1, 1200 / Math.max(c[2], c[3]));
    const cv = document.createElement("canvas"); cv.width = Math.round(c[2] * k); cv.height = Math.round(c[3] * k);
    cv.getContext("2d").drawImage(v, ...c, 0, 0, cv.width, cv.height);
    const a = cropOf(v, 1, 1, true), j = Math.min(1, 900 / a[2]), all = document.createElement("canvas");
    all.width = Math.round(a[2] * j); all.height = Math.round(a[3] * j); all.getContext("2d").drawImage(v, ...a, 0, 0, all.width, all.height);
    // 피드에 올릴 사진: 화면에 안 보이던 옆까지 살려 4:5로
    const vw = v.videoWidth, vh = v.videoHeight, pw = Math.min(vw, vh * 0.8), ph = pw * 1.25, pic = document.createElement("canvas"), z = Math.min(1, 1080 / pw);
    const py = Math.max(0, Math.min(vh - ph, a[1] + a[3] * GUIDE.y - ph / 2));
    pic.width = Math.round(pw * z); pic.height = Math.round(ph * z); pic.getContext("2d").drawImage(v, (vw - pw) / 2, py, pw, ph, 0, 0, pic.width, pic.height);
    return { ...pack(cv), view: all.toDataURL("image/jpeg", 0.8), pic };
  }
  function pack(cv) {
    const t = document.createElement("canvas"), k = Math.min(108 / cv.width, 156 / cv.height); t.width = Math.round(cv.width * k); t.height = Math.round(cv.height * k);
    t.getContext("2d").drawImage(cv, 0, 0, t.width, t.height);
    return { data: cv.toDataURL("image/jpeg", 0.8).split(",")[1], thumb: t.toDataURL("image/jpeg", 0.7) };
  }

  async function take(s) {
    const q = st.current;
    if (!s || q.busy) return;
    const run = ++q.run;
    q.busy = true; q.still = 0;
    if (vid.current) vid.current.pause(); // 찍은 장면에서 화면을 멈춰, 폰을 내려도 된다는 것을 알린다
    const url = s.view || "data:image/jpeg;base64," + s.data;
    setStill({ url, id: null });
    setReading(true); setHint("");
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) {} }
    const t0 = performance.now();
    try {
      const r = await readLabel(s.data);
      if (!alive.current || run !== q.run) return;
      q.fails = 0;
      if (r.found) { const [id, seen] = add(r, s, Math.round(performance.now() - t0)); rest(seen ? "이미 본 병이에요" : ""); setStill({ url, id });
        last.current = { id, url: s.pic.toDataURL("image/jpeg", 0.85) };
        picPut(id, last.current.url);
        return; }
      setStill(null);
      if (++q.miss >= MISS && cam !== "off") { rest("라벨을 못 읽어서 카메라를 껐어요"); return; }
      setHint("라벨을 못 읽었어요. 조금 더 가까이 비춰 주세요.");
    } catch (e) {
      if (!alive.current || run !== q.run) return;
      setStill(null); q.last = null; q.wait = Date.now() + 3000;
      if (++q.fails >= MISS && cam !== "off") { rest("연결이 안 돼서 카메라를 껐어요"); return; }
      setHint("읽지 못했어요. 잠시 뒤 다시 해 볼게요.");
    }
    q.busy = false; q.prev = null; setReading(false);
    if (vid.current) vid.current.play().catch(() => {});
  }

  function add(r, s, ms) {
    const key = normNm(r.name), had = list.current.find((x) => normNm(x.name) === key);
    if (had) {
      put((p) => [{ ...had, pic: true, at: kstNow(), tag: r.tagPrice || had.tag || 0 }, ...p.filter((x) => x.id !== had.id)]);
      if (had.pred == null && had.err) rate(had);
      return [had.id, true];
    }
    const it = { id: Date.now(), at: kstNow(), name: r.name, nameKo: r.nameKo || "", kind: r.kind || "wine", tag: r.tagPrice || 0, thumb: s.thumb, pic: true, readMs: ms, pred: null };
    put((p) => [it, ...p]);
    setOpen(null);
    // 이미 점수를 줬거나 예상을 받아 둔 술이고 가격도 있으면 다시 묻지 않는다
    const m = matchOwn(entries, it.name), e = m && m.exact ? m.e : null;
    if (e && (e.myScore != null || e.predictedScore != null) && e.info && e.info.price) return [it.id, false];
    rate(it);
    return [it.id, false];
  }
  async function rate(it) {
    patch(it.id, { wait: true, err: false });
    const t0 = performance.now();
    try {
      const r = await rateName(it.name, it.kind);
      patch(it.id, { wait: false, pred: r.score, why: r.why || "", price: r.price || "", same: r.same || "", rateMs: Math.round(performance.now() - t0) });
    } catch (e) { patch(it.id, { wait: false, err: true }); }
  }
  // 앱을 닫아 끊긴 것은 다시 묻기 단추로
  useEffect(() => { put((p) => p.map((x) => (x.wait ? { ...x, wait: false, err: true } : x))); }, []);

  // 멈춤 감지
  useEffect(() => {
    if (cam !== "on") return;
    const a = document.createElement("canvas"), b = document.createElement("canvas");
    a.width = SW; a.height = SH; b.width = FW; b.height = FH;
    const ca = a.getContext("2d", { willReadFrequently: true }), cb = b.getContext("2d", { willReadFrequently: true });
    const id = setInterval(() => {
      const v = vid.current, q = st.current;
      if (!v || q.busy || v.readyState < 2 || !v.videoWidth || document.hidden) return;
      if (Date.now() - q.t > IDLE) { rest("한동안 병이 안 보여서 카메라를 껐어요"); return; }
      const c = cropOf(v);
      ca.drawImage(v, ...c, 0, 0, SW, SH);
      const g = even(gray(ca, SW, SH)), mv = q.prev ? diff(g, q.prev) : 99;
      q.prev = g;
      if (mv > MOVE) { q.still = 0; q.sh = 0; if (mv > MOVE * 1.5) q.moved++; return; }
      q.still++;
      if (q.still < STILL || Date.now() < q.wait) return;
      if (q.last && q.still < 18 && apart(g, q.last) < (q.moved > 2 ? NEAR : CHANGE)) return; // 방금 찍은 그 장면(2.5초 넘게 들고 있으면 찍는다)
      cb.drawImage(v, ...c, 0, 0, FW, FH);
      const sh = sharpness(even(gray(cb, FW, FH)), FW, FH), up = sh > q.sh * 1.15, long = q.still >= 16;
      q.sh = sh;
      if (long ? sh < BLUR : sh < SHARP || up) return; // 초점이 맞아 가는 중이면 기다린다
      q.sh = 0; q.moved = 0; q.last = g;
      take(shot());
    }, TICK);
    return () => clearInterval(id);
  }, [cam]);

  function byHand() { st.current.last = st.current.prev; st.current.moved = 0; take(shot()); }
  function onFile(ev) {
    const f = ev.target.files && ev.target.files[0]; ev.target.value = "";
    if (!f) return;
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => {
      const k = Math.min(1, 1200 / Math.max(img.width, img.height)), cv = document.createElement("canvas");
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
      take({ ...pack(cv), pic: cv });
    };
    img.onerror = () => { URL.revokeObjectURL(url); setHint("이 사진은 열 수 없어요."); };
    img.src = url;
  }
  function light() {
    const tr = stream.current && stream.current.getVideoTracks()[0]; if (!tr) return;
    const on = !torch; tr.applyConstraints({ advanced: [{ torch: on }] }).then(() => setTorch(on)).catch(() => setTorch(null));
  }
  async function clear() {
    if (await ask({ title: "본 병 목록을 비울까요?", text: "셀러와 위시리스트에 담은 것은 그대로 있어요.", ok: "비우기", danger: true })) { picDrop(items.map((x) => x.id)); put(() => []); st.current.last = null; setOpen(null); }
  }

  // 내 기록과 맞춰 본 뒤 점수순. 아직 점수가 없는 것은 아래로
  const rows = useMemo(() => {
    const l = items.map((it) => {
      const by = it.same ? entries.find((e) => e.name === it.same) : null;
      const m = matchOwn(entries, it.name) || (by ? { e: by, exact: yearOf(by.name) === yearOf(it.name) } : null);
      const own = m && m.exact ? m.e : null, mine = own ? own.myScore : null;
      const pred = own && own.predictedScore != null ? own.predictedScore : it.pred;
      return { it, own, other: m && !m.exact ? m.e : null, mine, pred, score: mine != null ? Number(mine) : pred != null ? Number(pred) : -1 };
    });
    const by = l.slice().sort((a, b) => b.score - a.score);
    let rank = 0, prev = null;
    by.forEach((x, i) => { if (x.score !== prev) { rank = i + 1; prev = x.score; } x.rank = x.score < 0 ? null : rank; });
    return { now: l[0] || null, by };
  }, [items, entries]);

  const drop = (id) => { put((p) => p.filter((i) => i.id !== id)); picDrop([id]); setOpen(null); setStill((s) => (s && s.id === id ? null : s)); };
  const acts = (x) => (
    <div className="acts lk-a">
      {x.own && <button type="button" className="btn s" onClick={() => onOpen(x.own)}><Icon n="cellar" s={18} />내 기록 보기</button>}
      <button type="button" className="btn s" onClick={() => onDetail(x.it.name, x.it.kind)}><Icon n="glass" s={18} />자세히 분석</button>
      {!x.own && <button type="button" className="btn s" onClick={() => onWish({ ...x.it, pred: x.pred })}><Icon n="wish" s={18} />위시에 담기</button>}
      {x.it.pic && <button type="button" className="btn s" onClick={async () => onFeed({ ...x.it, pred: x.pred, own: x.own, photo: last.current.id === x.it.id ? last.current.url : await picGet(x.it.id) })}><Icon n="edit" s={18} />피드에 올리기</button>}
    </div>
  );
  const facts = (x) => {
    const own = x.own, price = priceLabel(own && own.info && own.info.price ? own.info : { price: x.it.price });
    return (
      <div className="meta lk-f">
        {price && <span>{price}</span>}
        {x.it.tag > 0 && <span className="lk-tag">가격표 {x.it.tag.toLocaleString("ko-KR")}원</span>}
        {own && (Number(own.stock) || 0) > 0 && <span className="st">보유 {Number(own.stock)}병</span>}
        {own && own.status === "wishlist" && <span>위시에 있음</span>}
        {x.other && <span>{yearOf(x.other.name) ? yearOf(x.other.name) + " 빈티지" : "다른 빈티지"}{x.other.myScore != null ? `에 ${x.other.myScore}점 줌` : "는 기록에 있음"}</span>}
      </div>
    );
  };
  const scoreOf = (x) => (x.it.wait && x.score < 0 ? <span className="tiny row" style={{ gap: 6 }}><Spin s={16} />예상 평점 계산 중</span>
    : x.score < 0 ? <button type="button" className="btn s" onClick={(ev) => { ev.stopPropagation(); rate(x.it); }}><Icon n="refresh" s={16} />평점 다시 받기</button> : null);

  const now = rows.now, sec = (ms) => (ms / 1000).toFixed(1) + "초", live = cam === "on" || cam === "start";
  const over = !live && still && now && still.id === now.it.id; // 찍은 사진 위에 결과를 겹쳐 보인다
  const say = reading ? "찍었어요. 라벨 읽는 중" : hint || (cam === "on" ? "병을 가운데 두고 잠깐 멈춰 주세요" : cam === "start" ? "카메라 켜는 중" : "");
  const toList = () => { if (live) rest(); setTimeout(() => seenList.current && seenList.current.scrollIntoView({ block: "start", behavior: "smooth" }), 60); };
  const card = () => {
    const at = rows.by.find((x) => x.it.id === now.it.id);
    return (
      <section className={over ? "lk-card" : "lk-now"} key={now.it.id}>
        <div className="row" style={{ alignItems: "flex-start", gap: 14 }}>
          <div className="g">
            <div className="tiny">{(over && hint) || "방금 본 병"}</div>
            <div className="name l">{now.it.name}</div>
            {now.it.nameKo && <div className="ko">{now.it.nameKo}</div>}
          </div>
          <div className="lk-big">{now.score >= 0 ? <><b className={now.mine != null ? "" : "est"}>{now.score}</b><span>{now.mine != null ? "내 점수" : "예상 평점"}</span></> : null}</div>
        </div>
        {scoreOf(now)}
        <div className="row lk-i">
          {!over && now.it.thumb && <img src={now.it.thumb} alt="" />}
          <div className="g">{facts(now)}
            {now.mine == null && now.it.why && <div className="sub" style={{ marginTop: 4 }}>{now.it.why}</div>}</div>
        </div>
        <div className="lk-e">
          {rows.by.length > 1 && over && <button type="button" className="lnk" onClick={toList}>본 병 {rows.by.length}종{at && at.rank ? ` 중 ${at.rank}위` : ""}, 비교해 보기</button>}
          {acts(now)}
          <div className="row lk-t">
            <span className="tiny g">{now.it.readMs > 0 && `이름 ${sec(now.it.readMs)}${now.it.rateMs ? `, 평점과 가격 ${sec(now.it.rateMs)}` : ""} 걸림`}</span>
            <button type="button" className="lnk" onClick={() => drop(now.it.id)}>목록에서 빼기</button>
          </div>
        </div>
      </section>
    );
  };
  const stage = live || over || reading;
  return (
    <div className="look" role="dialog" aria-modal="true" aria-label="비춰 보기">
      <div className={"lk-l" + (live || reading ? " fix" : "")} ref={body}>
        {stage ? (
          <div className="lk-v">
            {live && <video ref={vid} muted playsInline autoPlay aria-label="카메라 화면" />}
            {still && <img className="lk-s" src={still.url} alt="" />}
            {!over && <div className={"lk-g" + (reading ? " go" : "")} style={{ width: GUIDE.w * 100 + "%", height: GUIDE.h * 100 + "%", top: GUIDE.y * 100 + "%" }} aria-hidden="true"><i /><i /><i /><i /></div>}
            <div className="lk-top">
              <button type="button" className="lk-b" aria-label="닫기" onClick={onClose}><Icon n="x" /></button>
              <span className="g" />
              {live && torch !== null && <button type="button" className="lk-b" aria-label="손전등" aria-pressed={torch} onClick={light}><Icon n="bolt" s={20} /></button>}
            </div>
            {!over && say && <div className="lk-say" role="status">{reading && <Spin s={16} />}{say}</div>}
            {over && card()}
          </div>
        ) : (
          <>
            <div className="lk-bar">
              <button type="button" className="ib" aria-label="닫기" onClick={onClose}><Icon n="x" /></button>
              <h2 className="h2 g">비춰 보기</h2>
              <span className="tiny" role="status">{hint || (cam === "off" ? "" : "카메라 꺼짐")}</span>
            </div>
            {cam === "off" && <div className="lk-off"><b>카메라를 쓸 수 없어요</b>브라우저 설정에서 이 앱의 카메라를 허용해 주세요. 사진을 골라도 똑같이 볼 수 있어요.</div>}
            {now ? card() : <div className="sub lk-off">병을 비추고 잠깐 멈추면 이름, 대략 가격, 내 예상 평점이 사진 위에 나와요. 한 병을 읽으면 카메라는 꺼지고, 본 병은 여기에 점수순으로 쌓여요.</div>}
          </>
        )}
        {!live && !reading && rows.by.length > 1 && (
          <section className="lk-r" ref={seenList}>
            <div className="row"><h2 className="h2 g">본 병 {rows.by.length}종, 평점순</h2><button type="button" className="lnk" onClick={clear}>비우기</button></div>
            {rows.by.map((x) => (
              <article key={x.it.id} className="li sm">
                <div className="li-h">
                  <div className="rk" style={{ fontSize: 20, minWidth: 22 }}>{x.rank || ""}</div>
                  <div className="li-m" onClick={() => setOpen(open === x.it.id ? null : x.it.id)}>
                    <div className="name" role="button" tabIndex={0} aria-expanded={open === x.it.id}
                      onKeyDown={(ev) => { if (ev.key === "Enter") setOpen(open === x.it.id ? null : x.it.id); }}>{x.it.name}</div>
                    {facts(x)}
                  </div>
                  <div className="r">{x.score >= 0 ? <><div className={"num" + (x.mine != null ? "" : " est")}>{x.score}</div>{x.mine != null ? "내 점수" : "예상"}</> : x.it.wait ? <Spin s={18} /> : "-"}</div>
                </div>
                {open === x.it.id && <div>{x.score < 0 && !x.it.wait ? <div style={{ marginTop: 10 }}>{scoreOf(x)}</div> : null}
                  {x.mine == null && x.it.why && <div className="sub" style={{ marginTop: 8 }}>{x.it.why}</div>}{acts(x)}
                  <button type="button" className="lnk" style={{ marginTop: 10 }} onClick={() => drop(x.it.id)}>목록에서 빼기</button></div>}
              </article>
            ))}
          </section>
        )}
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={onFile} />
      <div className="lk-foot">
        {live ? (
          <>
            <span>{items.length > 0 && <button type="button" className="btn s q" onClick={toList}>본 병 {items.length}종</button>}</span>
            <button type="button" className="lk-shot" aria-label="지금 찍기" disabled={reading || cam !== "on"} onClick={byHand} />
            <span><button type="button" className="btn s" onClick={() => rest()}>멈추기</button></span>
          </>
        ) : cam === "off" ? <button type="button" className="btn p" disabled={reading} onClick={() => file.current.click()}><Icon n="image" s={20} />사진 고르기</button>
          : <button type="button" className="btn p" onClick={again}><Icon n="camera" s={20} />{now ? "다음 병 비추기" : "병 비추기"}</button>}
      </div>
    </div>
  );
}
