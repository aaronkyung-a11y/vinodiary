import { CRITIC_NAMES, hostOf, safeStr, priceLabel, fmtDW } from "./lib.js";
import { useBackClose } from "./back.js";

const { useState, useEffect, useRef } = React;

// ---------- 색(인라인 스타일용). CSS 변수와 같은 값 — style.css 참고 ----------
export const C = {
  bg: "#14100D", panel: "#1E1914", panel2: "#28221B", line: "#332C23", line2: "#4B4133",
  gold: "#D3AE5C", goldDim: "#94897A", text: "#F0EADD", sub: "#B3A998", slate: "#92BCC6",
  wine: "#BC4B62", whisky: "#CD8A48", ink: "#1D160A",
  serif: 'Spectral,system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif',
};

// ---------- 아이콘: 24칸, 굵기 1.6 한 벌 ----------
const P = {
  feed: "M5 4.5h11.5A1.5 1.5 0 0 1 18 6v13.5H6.5A1.5 1.5 0 0 1 5 18V4.5ZM5 17.8A1.8 1.8 0 0 1 6.8 16H18M9 8.5h5",
  glass: "M7.8 3.5h8.4l.5 5.2a4.7 4.7 0 0 1-9.4 0l.5-5.2ZM7.4 8.2h9.2M12 13.4v7M8.7 20.5h6.6",
  cellar: "M10.3 2.8h3.4v4.6c0 1.7 2.3 2.4 2.3 5.2v7.2a1.2 1.2 0 0 1-1.2 1.2H9.2A1.2 1.2 0 0 1 8 19.8v-7.2c0-2.8 2.3-3.5 2.3-5.2V2.8ZM8 13.4h8M8 17.6h8",
  compass: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17ZM15.4 8.6l-2 4.8-4.8 2 2-4.8 4.8-2Z",
  medal: "M12 3.2a5.6 5.6 0 1 1 0 11.2 5.6 5.6 0 0 1 0-11.2ZM8.6 13.4 7 20.8l5-2.6 5 2.6-1.6-7.4M10.6 8.2 12.2 7v4.6",
  camera: "M4 8h3.4l1.4-2.2h6.4L16.6 8H20v11H4V8ZM12 10.2a3.1 3.1 0 1 1 0 6.2 3.1 3.1 0 0 1 0-6.2Z",
  image: "M4 5h16v14H4V5ZM4 16l4.6-4.6 3.6 3.6 2.6-2.6L20 17M15.4 8.6h.01",
  search: "M10.8 4.5a6.3 6.3 0 1 1 0 12.6 6.3 6.3 0 0 1 0-12.6ZM15.4 15.4l4.3 4.3",
  x: "M6 6l12 12M18 6 6 18", plus: "M12 5v14M5 12h14", minus: "M5 12h14", check: "M5 12.6l4.6 4.6L19 7.4",
  refresh: "M19.5 11A7.6 7.6 0 0 0 5.6 7.8M4.5 13a7.6 7.6 0 0 0 13.9 3.2M5 3.8v4.4h4.4M19 20.2v-4.4h-4.4",
  down: "M6 9.5l6 6 6-6", up: "M6 14.5l6-6 6 6", right: "M9.5 6l6 6-6 6", left: "M14.5 6l-6 6 6 6", bolt: "M13 3.5 5.5 13.5H12l-1 7 7.5-10H12l1-7Z",
  tune: "M4 7.5h9M17.5 7.5H20M4 16.5h2.5M11 16.5h9M15.2 5.3a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4ZM8.8 14.3a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4Z",
  rows: "M4 6.5h16M4 12h16M4 17.5h16", cards: "M4 5h16v6H4V5ZM4 14h16v5H4v-5Z",
  list: "M6 3.5h12v17H6v-17ZM9 8h6M9 12h6M9 16h3.5",
  edit: "M4.5 19.5l.9-4L16 4.9a1.6 1.6 0 0 1 2.2 0l.9.9a1.6 1.6 0 0 1 0 2.2L8.5 18.6l-4 .9ZM14.5 6.5l3 3",
  trash: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10.2 10.5v5.6M13.8 10.5v5.6",
  share: "M12 14.5V4M8 7.8 12 3.8l4 4M5.5 12.5v7h13v-7", undo: "M8.5 5 4.5 9l4 4M4.5 9h9.5a5 5 0 0 1 0 10H9",
  save: "M12 4v10.5M8 10.8l4 4 4-4M5.5 19.5h13", clock: "M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16ZM12 7.8V12l3 2",
  wish: "M7 4.5h10v15l-5-3.8-5 3.8v-15Z", fork: "M8 3.5v6M5.6 3.5v4a2.4 2.4 0 0 0 4.8 0v-4M8 10v10.5M16.5 20.5v-7.2M16.5 13.3c-2-.4-2.6-2.4-2.6-5s1-4.8 2.6-4.8v9.8Z",
  merge: "M5 5.5h9v9H5v-9ZM10 14.5v4h9v-9h-5", won: "M4 7l3.2 10L10.4 8h3.2l3.2 9L20 7M4 11.5h16",
  star: "M12 4l2.4 5 5.4.7-4 3.8 1 5.4-4.8-2.6-4.8 2.6 1-5.4-4-3.8L9.6 9 12 4Z",
  warn: "M12 4.5 20.5 19h-17L12 4.5ZM12 10v4.2M12 16.6h.01", pin: "M12 20.5s6-5.6 6-10.3a6 6 0 0 0-12 0c0 4.7 6 10.3 6 10.3ZM12 8a2.2 2.2 0 1 1 0 4.4A2.2 2.2 0 0 1 12 8Z",
  out: "M9 5H5v14h14v-4M13 5h6v6M19 5l-8.5 8.5", person: "M12 4.5a3.7 3.7 0 1 1 0 7.4 3.7 3.7 0 0 1 0-7.4ZM5 20c.5-3.8 3.2-5.6 7-5.6s6.5 1.8 7 5.6",
};
export function Icon({ n, s = 22, w = 1.6, cls = "" }) {
  return (
    <svg className={"i " + cls} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>
  );
}
export const Spin = ({ s = 20 }) => (
  <svg className="i spin" width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
    strokeLinecap="round" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 1 1-8.5 8.5" /></svg>
);

// ---------- 작은 부품 ----------
export const Chip = ({ on, children, ...p }) => <button type="button" className="chip" aria-pressed={!!on} {...p}>{children}</button>;
export const KindDot = ({ kind }) => <span className={"kd" + (kind === "whisky" ? " whisky" : "")} />;
export const kindName = (k) => (k === "whisky" ? "위스키" : "와인");
export function Search({ value, onChange, placeholder, onDone, label }) {
  return (
    <div className="srch">
      <Icon n="search" s={20} />
      <input className="in" type="search" enterKeyHint="search" value={value} placeholder={placeholder} aria-label={label || placeholder}
        onChange={(e) => onChange(e.target.value)} onBlur={onDone}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
      {value ? <button type="button" className="ib" aria-label="지우기" onMouseDown={(e) => e.preventDefault()} onClick={() => onChange("")}><Icon n="x" s={18} /></button> : null}
    </div>
  );
}
export const Toggle = ({ on, onChange, children }) => (
  <button type="button" className="tg" role="switch" aria-checked={!!on} onClick={() => onChange(!on)}><span>{children}</span><i /></button>
);
// 누구 취향으로·누가 쓴 글·누구 점수 — 사람 고르기
export function People({ items, isOn, onPick, onAdd }) {
  return (
    <div className="chips">
      {items.map(([k, label]) => <Chip key={k} on={isOn(k)} onClick={() => onPick(k)}>{label}</Chip>)}
      {onAdd && <button type="button" className="chip add" onClick={onAdd}><Icon n="plus" s={15} />친구</button>}
    </div>
  );
}
export const Note = ({ t, children }) => (children ? <div className="nt"><h3>{t}</h3><div>{children}</div></div> : null);
// 프로파일·당신에게·페어링·서빙 팁 — 분석·메뉴판·추천·셀러가 같이 씀
export function Details({ d, skip }) {
  if (!d) return null;
  return (
    <>
      <Note t="프로파일">{safeStr(d.profile)}</Note>
      <Note t="당신에게">{safeStr(d.forYou)}</Note>
      {!(skip && skip.pairing) && <Note t="페어링">{safeStr(d.pairing)}</Note>}
      <Note t="서빙 팁">{safeStr(d.serving)}</Note>
    </>
  );
}
export function InfoTable({ inf, kind, uncertain, only }) {
  if (!inf) return null;
  const rows = (kind === "whisky"
    ? [["캐스크", inf.cask], ["지역", inf.caskRegion], ["서빙", inf.servingTemp]]
    : [["품종", inf.grapes], ["지역", inf.region], ["서빙 온도", inf.servingTemp]])
    .concat([["시음 적기", inf.drinkWindow ? fmtDW(inf.drinkWindow) + " (추정)" : ""], ["가격", priceLabel(inf)]])
    .map(([k, v]) => [k, safeStr(v).trim()]).filter((r) => r[1] && (!only || only.includes(r[0])));
  if (!rows.length) return null;
  return (
    <div className="panel in2" style={{ marginTop: 14 }}>
      <dl className="inf">{rows.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
      {uncertain && <div className="tiny" style={{ marginTop: 6 }}>일부는 추정한 정보예요</div>}
    </div>
  );
}
// 시간이 걸리는 일: 얼마나 지났는지 보여주고, 다른 일을 해도 된다고 알려준다
export function Waiting({ t, hint }) {
  const [sec, setSec] = useState(0);
  useEffect(() => { const t0 = Date.now(); const id = setInterval(() => setSec(Math.round((Date.now() - t0) / 1000)), 1000); return () => clearInterval(id); }, []);
  return (
    <div className="panel" role="status" style={{ marginTop: 18 }}>
      <div className="waitb"><Spin s={26} />
        <div><div style={{ fontWeight: 600 }}>{t}{sec >= 3 ? <span className="sub" style={{ fontWeight: 400 }}> {sec}초</span> : null}</div>
          <div className="tiny">{hint || "다른 탭을 봐도 계속돼요. 끝나면 알려드려요."}</div></div></div>
      <div className="sk" style={{ height: 14, marginTop: 18, width: "72%" }} />
      <div className="sk" style={{ height: 14, marginTop: 9 }} />
      <div className="sk" style={{ height: 14, marginTop: 9, width: "46%" }} />
    </div>
  );
}
export function MoreOnScroll({ onMore }) {
  const ref = useRef(null), cb = useRef(onMore);
  cb.current = onMore;
  useEffect(() => {
    if (!ref.current) return;
    if (typeof IntersectionObserver === "undefined") { cb.current(); return; }
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) cb.current(); }, { rootMargin: "1400px 0px" });
    io.observe(ref.current);
    return () => io.disconnect();
  });
  return <div ref={ref} style={{ height: 1 }} />;
}

// ---------- 창 ----------
let locks = 0;
export function useLock() {
  useEffect(() => {
    locks++; document.body.classList.add("lock");
    return () => { if (!--locks) document.body.classList.remove("lock"); };
  }, []);
}
export function Sheet({ onClose, title, sub, full, children }) {
  const box = useRef(null);
  useBackClose(true, onClose);
  useLock();
  useEffect(() => {
    const was = document.activeElement;
    if (box.current) box.current.focus({ preventScroll: true });
    return () => { try { was && was.focus && was.focus({ preventScroll: true }); } catch (e) {} };
  }, []);
  return (
    <div className="shade" onClick={onClose}>
      <div ref={box} className={"sheet" + (full ? " full" : "")} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        onClick={(e) => e.stopPropagation()}>
        <header>
          <div><h2 className="h2">{title}</h2>{sub ? <div className="tiny" style={{ marginTop: 2 }}>{sub}</div> : null}</div>
          <button type="button" className="ib" aria-label="닫기" onClick={onClose}><Icon n="x" /></button>
        </header>
        <div className="bd">{children}</div>
      </div>
    </div>
  );
}
// 물어보기: const 이름 = await ask({ title, input: true }) — 취소하면 null
let askOpen = null;
export const ask = (o) => new Promise((done) => (askOpen ? askOpen({ ...o, done }) : done(null)));
export function AskHost() {
  const [q, setQ] = useState(null);
  useEffect(() => { askOpen = setQ; return () => { askOpen = null; }; }, []);
  return q ? <AskBox key={q.title} q={q} close={(v) => { q.done(v); setQ(null); }} /> : null;
}
function AskBox({ q, close }) {
  const [v, setV] = useState(q.value || "");
  useBackClose(true, () => close(null));
  useLock();
  const ok = () => { if (q.input && !v.trim()) return; close(q.input ? v.trim() : true); };
  return (
    <div className="shade mid" onClick={() => close(null)}>
      <form className="dlg" role="alertdialog" aria-modal="true" aria-label={q.title} onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); ok(); }}>
        <div className="h2">{q.title}</div>
        {q.text && <div className="sub" style={{ marginTop: 6 }}>{q.text}</div>}
        {q.input && <input className="in" autoFocus value={v} placeholder={q.placeholder || ""} aria-label={q.title} onChange={(e) => setV(e.target.value)} />}
        <div className="row">
          <button type="button" className="btn q" onClick={() => close(null)}>취소</button>
          <button type="submit" autoFocus={!q.input} className={"btn " + (q.danger ? "bad" : "p")} disabled={q.input && !v.trim()}>{q.ok || "확인"}</button>
        </div>
      </form>
    </div>
  );
}
// 그리다 오류가 나도 까만 화면으로 끝나지 않게
export class Guard extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { console.error(err); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="empty" style={{ paddingTop: "24vh" }}>
        <b>화면을 그리다 문제가 생겼어요</b>
        기록은 안전하게 저장돼 있어요. 다시 열어도 같으면 아래 글을 보내 주세요.
        <div className="tiny" style={{ marginTop: 12 }}>{String((this.state.err && this.state.err.message) || this.state.err).slice(0, 200)}</div>
        <button className="btn p" onClick={() => location.reload()}>다시 열기</button>
      </div>
    );
  }
}

// ---------- 점수 ----------
export function ScoreInput({ onSubmit, initial, ok = "저장" }) {
  const [val, setVal] = useState(initial != null ? initial : 85);
  const set = (v) => setVal(Math.max(0, Math.min(100, Math.round(Number(v)) || 0)));
  return (
    <div>
      <div className="sc-in">
        <input type="range" min="0" max="100" value={val} aria-label="점수" onChange={(e) => set(e.target.value)} />
        <input type="number" inputMode="numeric" min="0" max="100" value={val} aria-label="점수 직접 입력"
          onFocus={(e) => e.target.select()} onChange={(e) => set(e.target.value)} />
      </div>
      <div className="quick">
        {[60, 70, 75, 80, 85, 90, 95].map((s) => <button key={s} type="button" aria-pressed={val === s} onClick={() => setVal(s)}>{s}</button>)}
      </div>
      <button type="button" className="btn p w" onClick={() => onSubmit(val)}>{val}점{ok.includes("저장") && ok !== "저장" ? "으로 " : " "}{ok}</button>
    </div>
  );
}
const clampScore = (v) => (v == null || v === "" || isNaN(Number(v)) ? null : Math.max(0, Math.min(100, Math.round(Number(v)))));
export function ScoreNum({ mine, pred }) {
  const m = clampScore(mine), p = clampScore(pred);
  if (m == null && p == null) return null;
  return <span className="scr"><span className={"num" + (m == null ? " est" : "")}>{m != null ? m : p}</span>{m != null ? "내 점수" : "예측 점수"}</span>;
}
export function ScoreRing({ value, size = 78, predicted = false }) {
  const v = clampScore(value), r = size / 2 - 4, len = 2 * Math.PI * r, col = predicted ? C.slate : C.gold;
  return (
    <svg width={size} height={size} style={{ flexShrink: 0 }} role="img" aria-label={(predicted ? "예측 " : "") + (v == null ? "점수 없음" : v + "점")}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.line} strokeWidth="3" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={col} strokeWidth="3" strokeLinecap="round"
        strokeDasharray={len} strokeDashoffset={len * (1 - (v || 0) / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="52%" textAnchor="middle" dominantBaseline="middle" fill={col} fontSize={size * 0.4} fontWeight="600" fontFamily="Spectral, serif">{v == null ? "–" : v}</text>
    </svg>
  );
}
export const AXIS_LABELS = {
  mineral: "미네랄", acidity: "산도", salinity: "짠맛", body: "바디",
  texture: "질감", fruit: "과실", complexity: "복합미",
  peat: "피트", sherry: "셰리", spice: "스파이스", oiliness: "오일리", abv: "도수감",
};
export function AxisBars({ axes }) {
  if (!axes || typeof axes !== "object") return null;
  const keys = Object.keys(axes);
  if (!keys.length) return null;
  return (
    <div className="ax">
      {keys.map((k) => {
        const v = Math.max(0, Math.min(5, Number(axes[k]) || 0));
        return (
          <React.Fragment key={k}>
            <span>{AXIS_LABELS[k] || k}</span>
            <div role="img" aria-label={`5점 중 ${v}`}>{[1, 2, 3, 4, 5].map((i) => <u key={i} className={v >= i - 0.25 ? "on" : ""} />)}</div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

// ---------- 평론가 점수·TOP 100 ----------
export function CriticBadges({ c, quiet, onRetry }) {
  const [open, setOpen] = useState(false);
  if (!c || c.unsupported) return null;
  if (c.error) {
    if (quiet || !onRetry) return null;
    return (
      <div className="tiny" style={{ marginTop: 8 }}>평론가 점수를 찾지 못했어요{" "}
        <button type="button" className="lnk" onClick={(ev) => { ev.stopPropagation(); onRetry(); }}>다시 찾기</button></div>
    );
  }
  if (c.loading) return <div className="tiny" style={{ marginTop: 8 }}>평론가 점수와 병 사진을 찾는 중이에요(수십 초)</div>;
  const list = c.scores || [];
  if (!list.length) return quiet ? null : <div className="tiny" style={{ marginTop: 8 }}>확인된 평론가 점수 없음</div>;
  const vt = (sc) => (/^\d{4}$/.test(String(sc.vintage)) ? "'" + String(sc.vintage).slice(-2) : String(sc.vintage));
  return (
    <div onClick={(ev) => ev.stopPropagation()}>
      <div className="tags">
        {list.map((sc, i) => (
          <span key={i} className="tag" title={CRITIC_NAMES[sc.critic] || sc.critic}><b>{sc.critic}</b>{sc.score}
            {sc.sameVintage === false && sc.vintage ? <i>{vt(sc)}</i> : null}</span>
        ))}
        <button type="button" className="lnk" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "접기" : "출처"}</button>
      </div>
      {open && (
        <div className="tiny" style={{ marginTop: 6 }}>
          {list.map((sc, i) => (
            <div key={i}>{(CRITIC_NAMES[sc.critic] || sc.critic) + " " + sc.score}
              {sc.vintage ? ` (${sc.vintage}${sc.sameVintage === false ? ", 다른 빈티지" : ""})` : ""}{" "}
              <a href={sc.url} target="_blank" rel="noopener noreferrer">{hostOf(sc.url)}</a></div>
          ))}
          <div>웹 검색으로 출처가 확인된 점수만 보여요</div>
        </div>
      )}
    </div>
  );
}
export function T100Photos({ items, fetchCritics }) {
  const key = (items || []).map((x) => x.name).join("|");
  useEffect(() => {
    if (items && items.length) fetchCritics(items.map((x) => ({ name: x.name, kind: "wine" })));
  }, [key]);
  return null;
}
export function T100Badges({ matches, onOpen }) {
  if (!matches || !matches.length) return null;
  return (
    <div className="tags" onClick={(ev) => ev.stopPropagation()}>
      {matches.map((m, i) => (
        <button key={i} type="button" className="tag hit" onClick={() => onOpen && onOpen(m.list.id, m.item.rank)}
          title={m.list.title + (m.sameVintage === true ? "" : " — 목록의 빈티지: " + (m.listVint || "?"))}>
          {m.list.short} {m.item.rank}위{m.sameVintage !== true && m.listVint ? <i>{m.listVint}{m.sameVintage === false ? " 빈티지" : ""}</i> : null}
        </button>
      ))}
    </div>
  );
}

// ---------- 병 사진 ----------
// 판매점·생산자 페이지의 대표 사진. 흰 배경은 백악색 바탕에 녹여 어두운 화면에서 튀지 않게 한다.
// 가로로 긴 사진은 병이 가운데 작게 들어 있어 꽉 채워 보여 준다(전체는 크게 보기에서).
export function BottleThumb({ c, h, w, wide }) {
  const [tryIdx, setTryIdx] = useState(0);
  const [land, setLand] = useState(false);
  const [zoom, setZoom] = useState(false);
  const list = c && c.image ? [c.image].concat(c.alts || []) : [];
  const first = list[0] || "";
  useEffect(() => { setTryIdx(0); }, [first]); // 사진이 바뀌면(나중에 병 사진을 찾음 등) 처음부터
  const src = list[tryIdx];
  if (!src) return c && c.fallback ? <BottleThumb c={c.fallback} h={h} w={w} wide={wide} /> : null;
  const onLoad = (ev) => {
    const im = ev.currentTarget;
    if (im.naturalWidth && im.naturalHeight) setLand(im.naturalWidth > im.naturalHeight * 1.15);
  };
  return (
    <>
      <button type="button" aria-label="사진 크게 보기" onClick={(ev) => { ev.stopPropagation(); setZoom(true); }}
        className={"ph" + (land || c.own ? " cov" : "")}
        style={{ width: wide ? "100%" : (w || Math.round(h * 0.78)), height: h, marginTop: wide ? 16 : 0 }}>
        <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onLoad={onLoad} onError={() => setTryIdx((i) => i + 1)} />
        {c.own && h > 80 ? <em>내 사진</em> : null}
      </button>
      {zoom && ReactDOM.createPortal(<Zoom c={c} src={src} onClose={() => setZoom(false)} />, document.body)}
    </>
  );
}
function Zoom({ c, src, onClose }) {
  useBackClose(true, onClose);
  useLock();
  return (
    <div className="zoom" role="dialog" aria-modal="true" aria-label="사진" onClick={(ev) => { ev.stopPropagation(); onClose(); }}>
      <img src={c.own && c.full ? c.full : src} alt="" referrerPolicy="no-referrer"
        onError={(ev) => { if (ev.currentTarget.src !== src) ev.currentTarget.src = src; }} />
      <div className="row">
        {c.imagePage && <a className="btn s" href={c.imagePage} target="_blank" rel="noopener noreferrer" onClick={(ev) => ev.stopPropagation()}>출처 페이지<Icon n="out" s={16} /></a>}
        <button type="button" className="btn s" onClick={(ev) => { ev.stopPropagation(); onClose(); }}>닫기</button>
      </div>
    </div>
  );
}

// 와인 산지·품종 칩(퀴즈 화면에서만 씀)
export function WineVisual({ data }) {
  const grapes = (data.grapes || "").split(/[,·]/).map((g) => g.trim()).filter(Boolean).slice(0, 5);
  return <InfoTable inf={{ region: data.region, grapes: grapes.join(", ") }} kind="wine" />;
}
