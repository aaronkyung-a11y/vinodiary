import { WINE_REGIONS } from "./regions.js";

const { useState, useEffect, useRef, useMemo, useCallback } = React;

// ============================================================
// VINO·DIARY — 와인·위스키 취향 다이어리
// v0.2  (GitHub Pages + Google Sheets via Apps Script)
//
// 데이터/AI는 모두 Apps Script Web App 경유.
// 앱 첫 실행 시 API URL을 입력받아 localStorage에 저장(설정만 로컬).
// 시음 기록 자체는 Google Sheet에 저장 → 기기 간 동기화됨.
// ============================================================

const API_KEY_LS = "vinodiary:apiUrl";
const NAME_LS = "vinodiary:userName";
const APP_VERSION = "v1.77";
const APP_BUILD = "__BUILD__"; // build.mjs가 채움

// 한국시간(KST, UTC+9) 기준 "YYYY-MM-DD HH:mm"
// 기기(올리는 지역)의 로컬 시간 기준. "YYYY-MM-DD HH:mm"
function pad2(n) { return String(n).padStart(2, "0"); }
function kstNow() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
         `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
// 로컬 날짜만 "YYYY-MM-DD"
function kstDate() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// 기록(객체)마다 한 번만 계산해 두는 값. 기록이 바뀌면 새 객체가 되므로 저절로 다시 계산된다.
function memoE(fn) {
  const m = new WeakMap();
  return (e) => {
    if (!e || typeof e !== "object") return fn(e);
    let v = m.get(e);
    if (v === undefined) { v = fn(e); m.set(e, v); }
    return v;
  };
}

// ---------- API 레이어 ----------
function getApiUrl() {
  return localStorage.getItem(API_KEY_LS) || "";
}
const PROFILE_LS = "vinodiary:profile"; // 현재 선택된 프로필명
const PROFILES_LS = "vinodiary:profiles"; // 프로필 목록 JSON
const ENTRIES_CACHE_PREFIX = "vinodiary:cache:entries:"; // 프로필별 entries 캐시
// 깨진 java Object 문자열 방어(표시용). 복구 전 데이터가 화면에 노출되지 않도록.
function safeStr(v) {
  if (v == null) return "";
  // AI가 문자열 대신 배열·객체로 반환하는 경우 이름만 뽑아 문자열화
  if (Array.isArray(v)) return v.map(safeStr).filter(Boolean).join(", ");
  if (typeof v === "object") return safeStr(v.name || v.title || v.text || "");
  const s = String(v);
  return /\[L?java\.lang\.Object;@|\[Ljava|\[object Object\]/.test(s) ? "" : s;
}
// 최근 검색어(셀러) — 기기별 로컬 저장
const SEARCH_HIST_KEY = "vinodiary:searchHist";
const SEARCH_HIST_MAX = 8;
function readSearchHist() {
  try {
    const a = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}
function pushSearchHist(q) {
  const t = String(q || "").trim();
  if (t.length < 2) return readSearchHist(); // 한 글자는 저장하지 않음
  const prev = readSearchHist().filter((x) => x !== t);
  const next = [t, ...prev].slice(0, SEARCH_HIST_MAX);
  try { localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(next)); } catch (e) {}
  return next;
}

// 지난 추천 결과 — 기기별 로컬 저장
const REC_HIST_KEY = "vinodiary:recHist";
const REC_HIST_MAX = 10;
function readRecHist() {
  try {
    const a = JSON.parse(localStorage.getItem(REC_HIST_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}
function pushRecHist(rec) {
  if (!rec || !rec.items || !rec.items.length) return readRecHist();
  const next = [rec, ...readRecHist()].slice(0, REC_HIST_MAX);
  try { localStorage.setItem(REC_HIST_KEY, JSON.stringify(next)); } catch (e) {}
  return next;
}

// 지난 분석 결과 — 기기별 로컬 저장. 같은 술·같은 평가자면 API 재호출 없이 불러온다.
const ANA_HIST_KEY = "vinodiary:anaHist";
const ANA_HIST_MAX = 40;
function anaNorm(x) { return String(x || "").toLowerCase().replace(/[\s'’"`.,·\-()]/g, ""); }
function readAnaHist() {
  try {
    const a = JSON.parse(localStorage.getItem(ANA_HIST_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}
function findAnaHist(name, rater) {
  const k = anaNorm(name);
  if (!k) return null;
  return readAnaHist().find((h) => h.rater === rater &&
    (h.keys || []).some((x) => x === k)) || null;
}
function pushAnaHist(entry) {
  const keys = Array.from(new Set((entry.keys || []).map(anaNorm).filter(Boolean)));
  const prev = readAnaHist();
  const old = prev.find((h) => h.rater === entry.rater && (h.keys || []).some((x) => keys.includes(x)));
  const merged = { ...entry, keys: Array.from(new Set([...(old ? old.keys : []), ...keys])),
    at: entry.at || (old && old.at) || Date.now() };
  let next = [merged, ...prev.filter((h) => h !== old)].slice(0, ANA_HIST_MAX);
  for (let i = 0; i < 4; i++) {
    try { localStorage.setItem(ANA_HIST_KEY, JSON.stringify(next)); break; }
    catch (e) { next = next.slice(0, Math.max(1, Math.floor(next.length / 2))); } // 용량 초과 시 오래된 것부터 버림
  }
  return next;
}

// ---------- 평론가 점수(v1.53) ----------
// 서버가 웹 검색으로 출처를 확인한 점수만 돌려준다(AI 기억으로 만든 점수는 표시하지 않음).
const CRITIC_LS = "vinodiary:critics";
const CRITIC_TTL = 30 * 24 * 3600 * 1000;
const CRITIC_NAMES = {
  RP: "Robert Parker Wine Advocate", JS: "James Suckling", WS: "Wine Spectator", V: "Vinous",
  JD: "Jeb Dunnuck", D: "Decanter", WE: "Wine Enthusiast", JR: "Jancis Robinson(20점 만점)",
  WhA: "Whisky Advocate", JM: "Jim Murray Whisky Bible",
};
const _criticKeys = new Map();
function criticKey(n) {
  const s = String(n || "");
  let k = _criticKeys.get(s);
  if (k === undefined) { k = s.toLowerCase().replace(/[^a-z0-9가-힣]/g, ""); _criticKeys.set(s, k); }
  return k;
}
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return String(u || "").slice(0, 40); } }
function CriticBadges({ c, quiet, onRetry }) {
  const [open, setOpen] = useState(false);
  if (!c || c.unsupported) return null;
  if (c.error) {
    if (quiet || !onRetry) return null;
    return (
      <div style={{ fontSize: 11, color: C.sub, marginTop: 6 }}>
        평론가 점수 검색 실패
        <button onClick={(ev) => { ev.stopPropagation(); onRetry(); }}
          style={{ marginLeft: 6, fontSize: 11, color: C.gold, background: "none", border: `1px solid ${C.goldDim}`,
            borderRadius: 8, padding: "1px 8px", cursor: "pointer" }}>다시 찾기</button>
      </div>
    );
  }
  if (c.loading) return <div style={{ fontSize: 11, color: C.sub, marginTop: 6 }}>평론가 점수·병 사진 찾는 중… (웹 검색이라 수십 초 걸려요)</div>;
  const list = c.scores || [];
  if (!list.length) return quiet ? null : <div style={{ fontSize: 11, color: C.sub, marginTop: 6 }}>확인된 평론가 점수 없음</div>;
  return (
    <div style={{ marginTop: 8 }} onClick={(ev) => ev.stopPropagation()}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
        {list.map((sc, i) => (
          <span key={i} title={CRITIC_NAMES[sc.critic] || sc.critic}
            style={{ fontSize: 11, padding: "2px 7px", borderRadius: 10, border: `1px solid ${C.goldDim}`,
              color: C.gold, whiteSpace: "nowrap" }}>
            <b>{sc.critic}</b> {sc.score}
            {sc.sameVintage === false && sc.vintage
              ? <span style={{ color: C.sub }}> · {/^\d{4}$/.test(String(sc.vintage)) ? "'" + String(sc.vintage).slice(-2) : String(sc.vintage)}</span> : null}
          </span>
        ))}
        <button onClick={() => setOpen(!open)}
          style={{ fontSize: 10, color: C.sub, background: "none", border: "none", cursor: "pointer", padding: "2px 4px" }}>
          {open ? "출처 접기" : "출처"}
        </button>
      </div>
      {open && (
        <div style={{ marginTop: 5, fontSize: 11, color: C.sub, lineHeight: 1.7 }}>
          {list.map((sc, i) => (
            <div key={i}>
              {(CRITIC_NAMES[sc.critic] || sc.critic) + " " + sc.score}
              {sc.vintage ? ` (${sc.vintage}${sc.sameVintage === false ? " · 다른 빈티지" : ""})` : ""}
              {" — "}
              <a href={sc.url} target="_blank" rel="noopener noreferrer" style={{ color: C.goldDim }}>{hostOf(sc.url)}</a>
            </div>
          ))}
          <div style={{ marginTop: 2 }}>웹 검색으로 출처가 확인된 점수만 표시해요</div>
        </div>
      )}
    </div>
  );
}

// ---------- TOP 100 (v1.68) ----------
// 평론지 연간 Top 100 목록(top100.json, 레포에 함께 배포). 분석·메뉴판·추천·셀러에서 목록에 든 술이면 배지 표시.
const SHOW_QUIZ = false; // 퀴즈 탭은 숨김(코드는 유지 — true로 바꾸면 다시 보임)
const T100_LS = "vinodiary:top100";
const T100_GENERIC = new Set(("champagne brut extra nature wine vino vin rouge rosso tinto red doc docg aoc aop igt " +
  "chateau domaine tenuta bodega bodegas cantina cantine weingut famille familia famiglia maison vina vinedos winery " +
  "grand gran cru classe premier 1er the and de du des la le les di del della dei d l y e et il lo da do of").split(" "));
function t100Toks(name) {
  const raw = String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .split(/[^a-z0-9#]+/).filter(Boolean)
    .map((t) => ({ st: "saint", ste: "sainte", mt: "mount", ch: "chateau" }[t] || t));
  let vint = "";
  const toks = new Set(), order = [];
  raw.forEach((t) => {
    if (/^(19|20)\d\d$/.test(t)) { vint = t; return; }
    if (t === "nv") { vint = "NV"; return; }
    if (T100_GENERIC.has(t) || t.length < 2) return; // 이니셜(G.B., M.) 등 한 글자 제외
    if (!toks.has(t)) order.push(t);
    toks.add(t);
  });
  return { toks, vint, order };
}
const t100SearchObj = memoE((it) => ({ name: it.name, nameKo: "",
  info: { region: [it.country, it.region].join(" ") }, subtype: it.color || "" }));
function t100BuildIndex(data) {
  const idx = [];
  ((data && data.lists) || []).forEach((list) => (list.items || []).forEach((item) => {
    const t = t100Toks(item.name);
    // 생산자 단어: WS는 생산자 칸, 그 외는 이름 앞 두 단어 — 이 중 하나는 반드시 겹쳐야 같은 술(다른 생산자 오인 방지)
    const prod = item.producer ? t100Toks(item.producer).toks : new Set(t.order.slice(0, 2));
    if (t.toks.size >= 2) idx.push({ list, item, toks: t.toks, vint: t.vint, prod });
  }));
  return idx;
}
// 목록 술의 핵심 단어 75% 이상 + 내 술 이름 단어의 60% 이상이 겹쳐야 같은 술로 봄(퀴베가 다른 술 오인 방지)
function t100MatchName(name, idx) {
  const q = t100Toks(name);
  if (q.toks.size < 2) return [];
  const best = {};
  idx.forEach((x) => {
    let inter = 0;
    x.toks.forEach((t) => { if (q.toks.has(t)) inter++; });
    if (inter < 2) return;
    let prodHit = false;
    x.prod.forEach((t) => { if (q.toks.has(t)) prodHit = true; });
    if (x.prod.size && !prodHit) return;
    const covItem = inter / x.toks.size, covQ = inter / q.toks.size;
    if (covItem < 0.75 || covQ < 0.6) return;
    const sc = covItem + covQ;
    const prev = best[x.list.id];
    if (!prev || sc > prev.sc) best[x.list.id] = { list: x.list, item: x.item, sc,
      sameVintage: (q.vint && x.vint) ? q.vint === x.vint : null, listVint: x.vint };
  });
  return Object.values(best).sort((a, b) => (a.list.date < b.list.date ? 1 : -1));
}
// ── v1.76: 찾기 — 같은 술을 다르게 적은 한글 표기도 같은 것으로 ──
// 수입사·매장마다 한글 표기가 다르다(찰스 하이직 / 샤를 에드시크, 끼안티 / 키안티). 찾을 때는
// (1) 한글 글자 차이를 접고(된소리→거센소리, ㅐ→ㅔ, 쟈→자 등) (2) 아래 표에서 같은 줄에 든 표기를
// 서로 같은 것으로 보고 (3) 영문 이름(대개 기록·TOP 100의 영문명)과도 맞춘다. 띄어쓰기·붙임표·악센트는 무시.
// 새 표기는 줄에 덧붙이거나 줄을 새로 넣으면 된다. 첫 칸은 영문.
const NAME_VARIANTS = [
  // 샴페인 하우스
  ["charles", "찰스", "샤를", "샤를르"],
  ["heidsieck", "하이직", "에드시크", "하이드시크", "에이드시크", "하이드직", "하이직크", "에드식"],
  ["piper", "파이퍼", "피페"],
  ["moet", "모엣", "모에", "모에트"],
  ["chandon", "샹동"],
  ["dom perignon", "돔페리뇽", "동페리뇽"],
  ["perignon", "페리뇽"],
  ["krug", "크룩", "크뤼그", "크루그"],
  ["ruinart", "루이나", "루이나르", "뤼나르", "뤼나", "뤼이나르"],
  ["veuve", "뵈브", "뵈부"],
  ["clicquot", "클리코", "클리꼬", "끌리꼬", "클리쿼"],
  ["roederer", "로드레", "뢰더러", "로더러", "로데레", "뢰데레"],
  ["cristal", "크리스탈", "크리스털"],
  ["pol roger", "폴로저", "뽈로제", "폴로제"],
  ["bollinger", "볼랭저", "볼린저", "볼링거", "볼린져"],
  ["taittinger", "테탱저", "떼땅져", "테땅제", "테탱제", "떼땡저", "테탕제", "테텡저"],
  ["comtes de champagne", "꽁뜨드샹파뉴", "콩트드샹파뉴"],
  ["billecart", "빌카르", "빌까르", "빌레카르", "빌르카르"],
  ["salmon", "살몽"],
  ["laurent perrier", "로랑페리에"],
  ["perrier jouet", "페리에주에", "페리에쥬에"],
  ["jacquesson", "자크송", "자끄송", "쟈크송"],
  ["deutz", "도이츠", "되츠"],
  ["gosset", "고세", "고쎄"],
  ["salon", "살롱"],
  ["delamotte", "들라모뜨", "들라모트"],
  ["pommery", "포메리", "뽀메리"],
  ["mumm", "멈", "뭄"],
  ["lanson", "랑송"],
  ["henriot", "앙리오"],
  ["philipponnat", "필리포나", "필리뽀나"],
  ["drappier", "드라피에", "드라삐에"],
  ["ayala", "아얄라"],
  ["duval leroy", "뒤발르루아"],
  ["feuillatte", "푀이야트", "푀이야뜨"],
  ["blanc des millenaires", "블랑데밀레네르", "블랑데밀레네흐"],
  ["millenaires", "밀레네르", "밀레네흐"],
  ["rare", "레어"],
  // 그로워 샴페인
  ["agrapart", "아그라파르", "아그라빠르"],
  ["larmandier", "라르망디에"],
  ["bernier", "베르니에"],
  ["egly", "에글리"],
  ["ouriet", "우리에"],
  ["selosse", "셀로스", "셀로세", "셀로즈"],
  ["jacques", "자크", "자끄", "쟈크"],
  ["peters", "페테르스", "페테르", "피터스"],
  ["bereche", "베레슈", "베레쉬"],
  ["chartogne", "샤르토뉴", "샤르또뉴"],
  ["prevost", "프레보", "프레보스트"],
  ["leclapart", "레클라파", "르클라파", "레끌라빠"],
  ["vouette", "부에트", "부에뜨"],
  ["ulysse collin", "율리스콜랭", "윌리스콜랭"],
  ["marguet", "마르게"],
  ["vilmart", "빌마르"],
  ["savart", "사바르"],
  ["lassaigne", "라세뉴"],
  // 이탈리아·칠레 등 — 최근 찾아본 것부터
  ["casanova di neri", "카사노바디네리"],
  ["castello di ama", "카스텔로디아마"],
  ["le chiuse", "레끼우제", "레키우제"],
  ["san felice", "산펠리체"],
  ["il grigio", "일그리지오"],
  ["gran selezione", "그란셀레지오네", "그란셀레찌오네", "그란셀리지오네"],
  ["sena", "세냐"],
  // 라벨에 흔한 낱말 — 영문 이름만 있는 기록·TOP 100을 한글로 찾을 때
  ["classico", "클라시코", "클라씨코"],
  ["riserva", "리제르바", "리세르바", "리저바"],
  ["reserva", "레세르바"],
  ["reserve", "리저브", "리제르브", "레제르브"],
  ["tenuta", "테누타"],
  ["castello", "카스텔로"],
  ["chateau", "샤토", "샤또"],
  ["domaine", "도멘", "도메인"],
  ["grand cru", "그랑크뤼", "그랑크루"],
  ["premier cru", "1er cru", "프리미에크뤼", "프르미에크뤼", "프리미에르크뤼"],
  ["cuvee", "퀴베", "뀌베", "큐베"],
  ["millesime", "밀레짐"],
  ["rosso", "로쏘", "로소"],
  ["bianco", "비앙코"],
  ["vigna", "비냐"],
  ["vineyard", "빈야드"],
  ["vieilles vignes", "비에유비뉴", "비에이유비뉴"],
  ["blanc de blancs", "블랑드블랑", "블랑데블랑"],
  ["blanc de noirs", "블랑드누아", "블랑데누아"],
  ["pas dose", "파도제", "빠도제"],
  ["non dose", "논도제", "농도제"],
  ["brut nature", "브뤼나뛰르", "브뤼나투르"],
];
const KO_FOLD_L = [0, 15, 2, 3, 16, 5, 6, 7, 17, 9, 9, 11, 12, 14, 14, 15, 16, 17, 18];   // ㄲ→ㅋ ㄸ→ㅌ ㅃ→ㅍ ㅆ→ㅅ ㅉ→ㅊ
const KO_FOLD_V = [0, 5, 2, 7, 4, 5, 6, 7, 8, 9, 11, 11, 12, 13, 14, 11, 16, 17, 18, 19, 20];  // ㅐ→ㅔ ㅒ→ㅖ ㅙ·ㅞ→ㅚ
const KO_FOLD_JV = [0, 1, 0, 3, 4, 5, 4, 5, 8, 9, 10, 11, 8, 13, 14, 15, 16, 13, 18, 19, 20]; // ㅈ·ㅊ 뒤 ㅑ→ㅏ ㅕ→ㅓ ㅖ→ㅔ ㅛ→ㅗ ㅠ→ㅜ
function srchFold(s) {
  const t = String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").normalize("NFC");
  let out = "";
  for (const ch of t) {
    const c = ch.charCodeAt(0);
    if (c < 0xAC00 || c > 0xD7A3) { out += ch; continue; }
    const i = c - 0xAC00;
    const L = KO_FOLD_L[Math.floor(i / 588)];
    let V = KO_FOLD_V[Math.floor((i % 588) / 28)];
    let T = i % 28;
    if (L === 12 || L === 14) V = KO_FOLD_JV[V];
    if (T === 2) T = 1; else if (T === 20) T = 19;
    out += String.fromCharCode(0xAC00 + L * 588 + V * 28 + T);
  }
  return out;
}
function srchSqz(s) { return String(s || "").replace(/[\s\-‐‑–—·・'’`.,&()]+/g, ""); }
const srchKey = (s) => srchSqz(srchFold(s));
let SRCH_NV = null, SRCH_KA = null, SRCH_Q = { raw: null, terms: [] };
function srchNvIndex() {
  if (SRCH_NV) return SRCH_NV;
  SRCH_NV = new Map();
  for (const g of NAME_VARIANTS) {
    const alts = Array.from(new Set(g.map(srchKey))).filter(Boolean);
    for (const a of alts) SRCH_NV.set(a, Array.from(new Set((SRCH_NV.get(a) || []).concat(alts))));
  }
  return SRCH_NV;
}
function srchKaIndex(koAlias) {
  if (SRCH_KA) return SRCH_KA;
  SRCH_KA = new Map();
  Object.keys(koAlias || {}).forEach((k) => SRCH_KA.set(srchKey(k), (koAlias[k] || []).map(srchKey).filter(Boolean)));
  return SRCH_KA;
}
// 검색어 → 조건 목록. 조건마다 "이 중 하나라도 들어 있으면" 통과, 조건끼리는 모두 맞아야(AND).
function searchTerms(raw, koAlias) {
  const r = String(raw || "");
  if (SRCH_Q.raw === r) return SRCH_Q.terms;
  const nv = srchNvIndex(), ka = srchKaIndex(koAlias);
  const known = (k) => nv.has(k) || ka.has(k);
  const altsOf = (k) => Array.from(new Set([k].concat(nv.get(k) || [], ka.get(k) || [])));
  const toks = srchFold(r).split(/[\s\-‐‑–—·・,]+/).map(srchSqz).filter(Boolean);
  const terms = [];
  for (let i = 0; i < toks.length;) {
    let took = 0;
    for (let j = Math.min(toks.length, i + 5); j > i + 1 && !took; j--) {   // 띄어 쓴 여러 낱말이 한 표기(카사노바 디 네리)
      const k = toks.slice(i, j).join("");
      if (known(k)) { terms.push(altsOf(k)); took = j - i; }
    }
    if (took) { i += took; continue; }
    const t = toks[i++];
    if (known(t)) { terms.push(altsOf(t)); continue; }
    let sp = null;                                                          // 붙여 쓴 두 낱말(찰스하이직)
    for (let p = 1; p < t.length && !sp; p++) if (known(t.slice(0, p)) && known(t.slice(p))) sp = [t.slice(0, p), t.slice(p)];
    terms.push(sp ? { or: [t], and: [altsOf(sp[0]), altsOf(sp[1])] } : [t]);
  }
  SRCH_Q = { raw: r, terms };
  return terms;
}
// 찾는 대상: 영문명·한글명·타입·품종·지역·닮은 것·메모 — 접고 띄어쓰기 없앤 한 줄
const searchHayOf = memoE((e) => {
  const inf = (e && e.info) || {};
  return srchKey([e && e.name, e && e.nameKo, e && e.subtype, e && e.resembles,
    inf.grapes, inf.region, inf.cask, inf.caskRegion, e && e.note].map((x) => safeStr(x)).filter(Boolean).join(" "));
});
function searchMatch(e, raw, koAlias) {
  const terms = searchTerms(raw, koAlias);
  if (!terms.length) return true;
  const hay = searchHayOf(e);
  const has = (alts) => alts.some((a) => a && hay.includes(a));
  return terms.every((t) => Array.isArray(t) ? has(t) : (has(t.or) || t.and.every(has)));
}
// 한글 검색어 → 영문 별칭. 품종·지역·스타일이 영문으로 저장돼 있어 한글로는 안 잡히던 문제 대응.
// 주의: 부분 문자열이 아니라 '검색어 토큰 정확 일치'일 때만 확장한다
// (과거 substring 충돌 사례: "salon"이 Menetou-Salon을, "roa"가 Laphroaig를 잡던 버그).
const KO_ALIAS = {
  // 화이트 품종
  "샤르도네": ["chardonnay"], "소비뇽블랑": ["sauvignon blanc"], "소비뇽": ["sauvignon"],
  "리슬링": ["riesling"], "슈냉블랑": ["chenin"], "슈냉": ["chenin"],
  "게뷔르츠트라미너": ["gewurztraminer", "gewürztraminer"], "피노그리": ["pinot gris", "pinot grigio"],
  "피노그리지오": ["pinot grigio"], "비오니에": ["viognier"], "세미용": ["semillon", "sémillon"],
  "알바리뇨": ["albarino", "albariño"], "그뤼너": ["gruner", "grüner"], "베르멘티노": ["vermentino"],
  "뮈스카데": ["muscadet", "melon de bourgogne"], "가르가네가": ["garganega"], "코르테제": ["cortese"],
  "피아노": ["fiano"], "그레코": ["greco"], "말바지아": ["malvasia"], "트레비아노": ["trebbiano"],
  "실바너": ["silvaner", "sylvaner"], "아씨르티코": ["assyrtiko"], "푸르민트": ["furmint"],
  // 레드 품종
  "피노누아": ["pinot noir"], "피노": ["pinot"], "카베르네": ["cabernet"],
  "까베르네": ["cabernet"], "카베르네소비뇽": ["cabernet sauvignon"], "카베르네프랑": ["cabernet franc"],
  "메를로": ["merlot"], "메를롯": ["merlot"], "시라": ["syrah"], "쉬라즈": ["shiraz"],
  "그르나슈": ["grenache", "garnacha"], "무르베드르": ["mourvedre", "mourvèdre", "monastrell"],
  "산지오베제": ["sangiovese"], "산지오베세": ["sangiovese"], "네비올로": ["nebbiolo"],
  "바르베라": ["barbera"], "돌체토": ["dolcetto"], "코르비나": ["corvina"],
  "몬테풀치아노": ["montepulciano"], "알리아니코": ["aglianico"], "프리미티보": ["primitivo"],
  "네그로아마로": ["negroamaro"], "네렐로": ["nerello"], "템프라니요": ["tempranillo"],
  "템프라니오": ["tempranillo"], "가르나차": ["garnacha"], "말벡": ["malbec"],
  "카르메네르": ["carmenere", "carménère"], "진판델": ["zinfandel"], "피노타지": ["pinotage"],
  "가메": ["gamay"], "무니에": ["meunier"], "쁘띠베르도": ["petit verdot"], "타나": ["tannat"],
  "츠바이겔트": ["zweigelt"], "블라우프렌키슈": ["blaufrankisch", "blaufränkisch"],
  // 프랑스 지역
  "부르고뉴": ["bourgogne", "burgundy"], "버건디": ["burgundy", "bourgogne"],
  "보르도": ["bordeaux"], "샴페인": ["champagne"], "샹파뉴": ["champagne"],
  "론": ["rhone", "rhône"], "루아르": ["loire"], "알자스": ["alsace"],
  "프로방스": ["provence"], "랑그독": ["languedoc"], "보졸레": ["beaujolais"],
  "샤블리": ["chablis"], "뫼르소": ["meursault"], "볼네": ["volnay"], "본로마네": ["vosne-romanee", "vosne"],
  "쥬브레샹베르탱": ["gevrey"], "샹볼": ["chambolle"], "뉘생조르주": ["nuits-saint-georges", "nuits"],
  "포므롤": ["pomerol"], "생테밀리옹": ["saint-emilion", "st-emilion"], "메독": ["medoc", "médoc"],
  "포이약": ["pauillac"], "마고": ["margaux"], "생줄리앙": ["saint-julien"], "소테른": ["sauternes"],
  "상세르": ["sancerre"], "부브레": ["vouvray"], "에르미타주": ["hermitage"], "코트로티": ["cote-rotie", "côte-rôtie"],
  "샤토네프": ["chateauneuf", "châteauneuf"], "쥐라": ["jura"], "사부아": ["savoie"],
  // 이탈리아·스페인·기타 지역
  "이탈리아": ["italy", "italia"], "토스카나": ["tuscany", "toscana"], "피에몬테": ["piedmont", "piemonte"],
  "바롤로": ["barolo"], "바르바레스코": ["barbaresco"], "키안티": ["chianti"],
  "몬탈치노": ["montalcino"], "브루넬로": ["brunello"], "베네토": ["veneto"],
  "아마로네": ["amarone"], "프로세코": ["prosecco"], "프란치아코르타": ["franciacorta"],
  "에트나": ["etna"], "시칠리아": ["sicily", "sicilia"], "풀리아": ["puglia", "apulia"],
  "스페인": ["spain", "españa"], "리오하": ["rioja"], "리베라": ["ribera"],
  "프리오랏": ["priorat"], "카바": ["cava"], "헤레스": ["jerez", "sherry"], "셰리": ["sherry", "jerez"],
  "포르투갈": ["portugal"], "포트": ["port", "porto"], "도루": ["douro"],
  "독일": ["germany", "deutschland"], "모젤": ["mosel"], "라인가우": ["rheingau"],
  "오스트리아": ["austria"], "미국": ["usa", "california", "united states"],
  "캘리포니아": ["california"], "나파": ["napa"], "소노마": ["sonoma"], "오리건": ["oregon"],
  "칠레": ["chile"], "아르헨티나": ["argentina"], "멘도사": ["mendoza"],
  "호주": ["australia"], "뉴질랜드": ["new zealand"], "말보로": ["marlborough"],
  "남아공": ["south africa"], "그리스": ["greece"], "헝가리": ["hungary"], "토카이": ["tokaj"],
  // 위스키 지역·캐스크·스타일
  "스코틀랜드": ["scotland", "scotch"], "스카치": ["scotch"], "아일라": ["islay"],
  "아일러": ["islay"], "스페이사이드": ["speyside"], "하이랜드": ["highland"],
  "로우랜드": ["lowland"], "캠벨타운": ["campbeltown"], "아일랜드": ["ireland", "irish"],
  "일본": ["japan", "japanese"], "버번": ["bourbon"], "라이": ["rye"],
  "셰리캐스크": ["sherry cask", "sherry"], "버번캐스크": ["bourbon cask", "bourbon"],
  "포트캐스크": ["port cask"], "피트": ["peat", "peated"], "논피트": ["unpeated"],
  "싱글몰트": ["single malt"], "블렌디드": ["blended"],
  // 스타일
  "스파클링": ["sparkling", "champagne", "cava", "prosecco"], "레드": ["red"], "화이트": ["white"],
  "로제": ["rose", "rosé"], "오렌지": ["orange"], "내추럴": ["natural"],
  "브뤼": ["brut"], "엑스트라브뤼": ["extra brut"], "블랑드블랑": ["blanc de blancs"],
  "블랑드누아": ["blanc de noirs"], "그로워": ["grower"], "빈티지": ["vintage", "millesime"],
};
// ── 찾기 끝 ──

// ── 이름 맞추기(이미 있는 술인지) ──
function normNm(s) {
  let t = (s || "").toLowerCase().replace(/[\s\u00b7.,'"()\-]/g, "");
  // 한국어 음차 변형 통일(샤또->샤토 등 된소리/흔한 변형)
  NORM_REP.forEach((p) => { t = t.split(p[0]).join(p[1]); });
  return t;
}
const NORM_REP = [
  ["샤또", "샤토"], ["까베", "카베"], ["꺼", "꿤"], ["뚜", "트"], ["빠", "파"], ["욜", "와"], ["컴", "콤"],
  ["쇼비뇑", "소비뇑"], ["부르고난", "버건디"],
  ["쇼비뇽", "소비뇽"], ["부르고뉴", "버건디"],
];
const cellarKeys = memoE((e) => [normNm(e.name), normNm(e.nameKo)].filter(Boolean));
const ownedKey = memoE((e) => ownedNorm(e.name));
function ownedNorm(s) { return String(s || "").toLowerCase().replace(/[\s·,'"\-()]/g, ""); }

// ── 셀러 목록 고르기·줄 세우기 ──
function cellarList(entries, kind, q, sortBy) {
  const query = String(q || "").trim();
  const num = (v) => (v != null ? v : -1);
  const newest = (a, b) => Number(b.id) - Number(a.id);
  const out = entries.filter((e) => {
    if (kind === "wishlist") { if (e.status !== "wishlist") return false; }
    // '보유 중'은 위시 상태여도 재고가 있으면 포함 — 셀러 리스트와 같은 기준
    else if (kind === "stock") { if (!((Number(e.stock) || 0) > 0)) return false; }
    else {
      // 찾는 중에는 위시리스트도 함께 찾는다(같은 술이 위시 상태로 재고를 갖고 있는 경우)
      if (e.status === "wishlist" && !query) return false;
      if (!(kind === "all" || e.kind === kind)) return false;
    }
    return !query || searchMatch(e, query, KO_ALIAS);
  });
  const by = {
    recent: newest,
    oldest: (a, b) => -newest(a, b),
    scoreHigh: (a, b) => num(b.myScore) - num(a.myScore) || newest(a, b),
    scoreLow: (a, b) => num(a.myScore) - num(b.myScore) || newest(a, b),
    predHigh: (a, b) => num(b.predictedScore) - num(a.predictedScore) || newest(a, b),
  };
  let cmp = by[sortBy];
  if (!cmp && sortBy.startsWith("friend:")) {
    const nm = sortBy.slice(7), of = (e) => (e.scores && e.scores[nm] != null ? e.scores[nm] : -1);
    cmp = (a, b) => of(b) - of(a) || newest(a, b);
  }
  return out.sort(cmp || newest);
}
// 서버에서 받은 목록 중 바뀌지 않은 기록은 화면이 들고 있던 것을 그대로 쓴다(다시 그리지 않게)
function keepSame(prev, list) {
  const had = new Map((prev || []).map((x) => [String(x.id), x]));
  let same = (prev || []).length === list.length;
  const next = list.map((x, i) => {
    const o = had.get(String(x.id));
    if (o && JSON.stringify(o) === JSON.stringify(x)) { if (prev[i] !== o) same = false; return o; }
    same = false;
    return x;
  });
  return same ? prev : next;
}
// 아주 긴 목록은 화면에 가까운 만큼만 그리고, 아래로 내려오면 이어서 그린다
function MoreOnScroll({ onMore }) {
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

// ── 나의 TOP: 위스키(증류주) 가려내기 ──
// 종류 칸(kind)이 "whisky"가 아닌데도 위스키인 기록이 있다: 칸이 빈 기록, 영문 이름을 못 알아봐 "wine"으로 저장된 기록.
// 그래서 종류 칸만 믿지 않고 이름·정보까지 본다. 순서:
// ① 저장된 종류가 위스키 ② 이름이 확실한 위스키(증류소·브랜드·"위스키" 글자)
// ③ 품종 정보가 없는데 캐스크 정보가 있거나 이름이 글렌…으로 시작 ④ 위스키 맛 축으로 분석된 기록
// ⑤ 여기까지 안 걸린, 와인으로 저장·분석된 기록은 와인 ⑥ 종류 칸이 비고 단서도 없으면 넓은 단어·숙성 연수로 짐작.
// 한글 낱말은 다른 이름 속에 묻혀 있을 수 있어 조심해서 넣는다(예: '그라파'는 '아그라파르'에, '산토리'는 '산토리니'에 들어 있음).
const MYTOP_SPIRIT_RE = new RegExp([
  "whisk(?:e)?y|위스키|single\\s*malt|싱글\\s*몰트|\\bscotch\\b|스카치(?![가-힣])|cask\\s*strength|캐스크\\s*스트렝스",
  "\\bbourbon\\b(?!\\s*barrel)|버번(?!\\s*배럴)|버본(?!\\s*배럴)",
  "hibiki|히비키|nikka|닛카|johnnie\\s*walker|조니\\s*워커|ballantine|발렌타인|royal\\s*salute|로얄\\s*살루트|\\bchivas\\b|시바스\\s*리갈",
  "monkey\\s*shoulder|몽키\\s*숄더|dewar'?s|compass\\s*box|컴파스\\s*박스|michel\\s*couvreur|미셸\\s*쿠브레",
  "longrow|롱로우|hazelburn|헤이즐번|kilkerran|킬커란|edradour|에드라두어|port\\s*ellen|포트\\s*엘런|rosebank|로즈뱅크|\\bbrora\\b",
  "linkwood|링크우드|aultmore|올트모어|ben\\s*nevis|벤\\s*네비스|tomintoul|토민타울|speyburn|스페이번|benrinnes|royal\\s*brackla|royal\\s*lochnagar",
  "\\bsignatory\\b|시그나토리|gordon\\s*(?:&|and)?\\s*macphail|고든\\s*앤\\s*맥페일|cadenhead|카덴헤드",
  "teeling|bushmills|부시밀|\\bmidleton\\b|\\bjameson\\b|redbreast|레드브레스트",
  "jack\\s*daniel|잭\\s*다니엘|blanton'?s|블랑톤|michter|믹터스|\\bpappy\\b|van\\s*winkle|knob\\s*creek|놉\\s*크릭|bulleit",
  "whistlepig|휘슬피그|\\bwillett\\b|angel'?s\\s*envy|엔젤스\\s*엔비|russell'?s\\s*reserve|러셀\\s*리저브",
  "\\bamrut\\b|paul\\s*john\\b|akkeshi",
  "baijiu|白酒|바이주|고량주|cognac|코냑|꼬냑|armagnac|아르마냑|calvados|칼바도스|tequila|데킬라|mezcal|vodka|보드카|\\brum\\b|\\bgin\\b|\\bbrandy\\b|브랜디|\\bgrappa\\b|\\bsoju\\b",
].join("|"), "i");
const MYTOP_SPIRIT_LOOSE_RE = /\bmalt\b|몰트|suntory|산토리(?!니)|distiller|증류|\barran\b|\boban\b|\bstagg\b/i;
const MYTOP_AGE_RE = /\b\d{1,2}\s*(?:years?\s*old|yo|y\.o\.?)(?![a-z])/i; // 한글 'N년'은 빈티지(18년 = 2018)로도 쓰여 넣지 않는다
const MYTOP_FORTIFIED_RE = /tawny|토니|colheita|madeira|마데이라|marsala|vin\s*santo|sherry(?!\s*(?:cask|butt|oak))|셰리(?!\s*캐스크)|\bport\b(?!\s*(?:cask|finish|wood|pipe))|포트(?!\s*(?:캐스크|피니시))/i;
const MYTOP_WHISKY_AX = ["peat", "sherry", "spice", "oiliness"];
const MYTOP_WINE_AX = ["mineral", "acidity", "salinity", "texture", "fruit"];
const mytopSquash = (s) => String(s || "").toLowerCase().replace(/[\s'’`\-·.]+/g, "");
// 지도에 쓰는 증류소 이름 목록을 그대로 쓴다. 와인 이름과 겹칠 수 있는 짧은 이름·사람 이름은 뺀다.
let _mytopDistilleries = null;
function mytopDistilleries() {
  if (_mytopDistilleries) return _mytopDistilleries;
  const skip = { russell: 1, booker: 1, "베이커스": 1 };
  const out = [];
  for (const key in WINE_REGIONS) {
    const R = WINE_REGIONS[key];
    if (!R || R.kind !== "whisky") continue;
    (R.villages || []).forEach((v) => (v.al || []).forEach((a) => {
      const s = mytopSquash(a);
      if (!s || skip[s] || out.indexOf(s) >= 0) return;
      if (/^[\x00-\x7f]+$/.test(s) ? s.length <= 5 : s.length <= 2) return;
      out.push(s);
    }));
  }
  _mytopDistilleries = out;
  return out;
}
const _isWhisky = memoE((e) => {
  if (!e) return false;
  const kind = String(e.kind || "").trim().toLowerCase();
  if (kind === "whisky" || kind === "whiskey" || kind === "위스키") return true;
  if (String(e.subtype || "").trim().toLowerCase() === "whisky") return true;
  const nm = (String(e.name || "") + " " + String(e.nameKo || "")).toLowerCase();
  if (MYTOP_SPIRIT_RE.test(nm)) return true;
  const sq = mytopSquash(nm);
  if (mytopDistilleries().some((a) => sq.indexOf(a) >= 0)) return true;
  const inf = (e.info && typeof e.info === "object") ? e.info : {};
  const has = (v) => !!String(v == null ? "" : v).trim();
  const grapes = has(inf.grapes);
  if (!grapes && (has(inf.cask) || has(inf.caskRegion) || /\bglen|글렌/.test(nm))) return true;
  const ax = (e.axes && typeof e.axes === "object") ? e.axes : {};
  const wAx = MYTOP_WHISKY_AX.some((k) => ax[k] != null);
  const vAx = MYTOP_WINE_AX.some((k) => ax[k] != null);
  if (wAx && !vAx) return true;
  if (grapes || vAx || kind === "wine" || kind === "와인") return false;
  return MYTOP_SPIRIT_LOOSE_RE.test(nm) || (MYTOP_AGE_RE.test(nm) && !MYTOP_FORTIFIED_RE.test(nm));
});
function isWhiskyEntry(e) { return _isWhisky(e); }

// ── 나의 TOP: 내가 준 점수로 줄 세운 내 와인 ──
// 종류(샴페인·화이트·레드)로 나누지 않는다: 옛 기록에는 종류가 비어 있는 것이 많아
// 이름으로 짐작하면 블랑 드 블랑 샴페인이 화이트로 가는 식으로 틀린다(v1.71에서 확인).
// 저장된 종류가 있을 때만 카드에 꼬리표로 보여준다.
const MYTOP_SUB = { champagne: "샴페인", white: "화이트", red: "레드", rose: "로제", sweet: "스위트" };
// 점수 높은 순, 같은 점수는 같은 순위(1·1·3…)로 두고 최근 기록을 먼저.
// "위스키가 아니면 와인"으로 본다. kind === "wine"으로 거르면 종류 칸이 빈 와인이 빠지고(v1.72),
// kind !== "whisky"로만 거르면 종류 칸이 틀린 위스키가 들어온다(v1.73). 그래서 isWhiskyEntry로 판정.
function myTopList(entries) {
  const arr = (entries || []).filter((e) => e && !isWhiskyEntry(e) && e.status !== "wishlist" && e.myScore != null && e.myScore !== "")
    .sort((a, b) => Number(b.myScore) - Number(a.myScore) || Number(b.id) - Number(a.id));
  let rank = 0, prev = null;
  return arr.map((e, i) => {
    if (Number(e.myScore) !== prev) { rank = i + 1; prev = Number(e.myScore); }
    return { e, rank };
  });
}
// ── 나의 위시 TOP: 위시리스트에 담은 와인을 예측 점수로 줄 세운 것 ──
// 셀러의 "위시리스트 + 예측 점수 높은순"과 같은 기준. 위스키는 나의 TOP과 같은 판정으로 뺀다.
// 예측 점수가 아직 없는 위시는 순위를 매길 수 없어 빼고, 몇 종인지만 알려준다(unscored).
function myWishTopList(entries) {
  const wish = (entries || []).filter((e) => e && e.status === "wishlist" && !isWhiskyEntry(e));
  const arr = wish.filter((e) => e.predictedScore != null && e.predictedScore !== "" && !isNaN(Number(e.predictedScore)))
    .sort((a, b) => Number(b.predictedScore) - Number(a.predictedScore) || Number(b.id) - Number(a.id));
  let rank = 0, prev = null;
  const items = arr.map((e, i) => {
    if (Number(e.predictedScore) !== prev) { rank = i + 1; prev = Number(e.predictedScore); }
    return { e, rank };
  });
  return { items, unscored: wish.length - arr.length };
}

function T100Photos({ items, fetchCritics }) {
  const key = (items || []).map((x) => x.name).join("|");
  useEffect(() => {
    if (items && items.length) fetchCritics(items.map((x) => ({ name: x.name, kind: "wine" })));
  }, [key]);
  return null;
}
function T100Badges({ matches, onOpen }) {
  if (!matches || !matches.length) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 6 }} onClick={(ev) => ev.stopPropagation()}>
      {matches.map((m, i) => {
        const exact = m.sameVintage === true;
        return (
          <button key={i} onClick={() => onOpen && onOpen(m.list.id, m.item.rank)}
            title={m.list.title + (exact ? "" : " — 목록의 빈티지: " + (m.listVint || "?"))}
            style={{ fontSize: 11, padding: "2px 8px", borderRadius: 10, cursor: "pointer", whiteSpace: "nowrap",
              border: `1px solid ${C.gold}`, background: exact ? C.gold : "transparent",
              color: exact ? "#1B160C" : C.gold, fontWeight: 700 }}>
            🏆 {m.list.short} #{m.item.rank}
            {!exact && m.listVint ? <span style={{ fontWeight: 400 }}> · {m.listVint}{m.sameVintage === false ? " 빈티지" : ""}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

// 목록형 창(셀러 리스트·지난 분석·지난 추천)의 오른쪽 위 고정 닫기 — 길게 스크롤해도 항상 보이게
function ModalClose({ onClose }) {
  return (
    <button onClick={(ev) => { ev.stopPropagation(); onClose(); }} aria-label="닫기"
      style={{ position: "fixed", top: 12, right: 12, zIndex: 92, padding: "8px 14px", borderRadius: 20,
        background: C.panel2, color: C.text, border: `1px solid ${C.goldDim}`, fontSize: 13, cursor: "pointer",
        boxShadow: "0 4px 16px rgba(0,0,0,0.5)" }}>✕ 닫기</button>
  );
}

// 병 사진: 판매점·생산자 페이지의 대표 사진. 누르면 크게 보기(출처 페이지 링크 포함). 못 불러오면 조용히 숨김.
// wide: 카드 폭 전체를 쓰는 큰 사진(분석 결과). 아니면 오른쪽 썸네일. 가로로 긴 사진(SNS용 대표 이미지)은
// 병이 가운데 작게 들어 있는 경우가 많아 꽉 채워(양옆 여백 잘라) 병이 크게 보이게 한다. 전체는 크게 보기에서.
// 내가 찍은 사진(구글 드라이브) → 썸네일용 작은 주소 + 실패 시 대체 주소들
function ownPhoto(url) {
  if (!url) return null;
  const m = String(url).match(/[-\w]{25,}/);
  const id = m ? m[0] : null;
  const small = /lh3\.googleusercontent\.com\/d\//.test(url) ? String(url).replace(/=w\d+$/, "=w500") : url;
  const alts = id ? ["https://drive.google.com/thumbnail?id=" + id + "&sz=w500",
    "https://drive.google.com/uc?export=view&id=" + id] : [];
  return { image: small, alts, full: url, imagePage: "", own: true };
}
function BottleThumb({ c, h, w, wide }) {
  const [tryIdx, setTryIdx] = useState(0);
  const [land, setLand] = useState(false);
  const [zoom, setZoom] = useState(false);
  const list = c && c.image ? [c.image].concat(c.alts || []) : [];
  const first = list[0] || "";
  useEffect(() => { setTryIdx(0); }, [first]); // 사진이 바뀌면(나중에 병 사진을 찾음 등) 처음부터
  const src = list[tryIdx];
  if (!src) return c && c.fallback ? <BottleThumb c={c.fallback} h={h} w={w} wide={wide} /> : null;
  const onErr = () => setTryIdx((i) => i + 1); // 다음 대체 주소, 없으면 숨김
  const onLoad = (ev) => {
    const im = ev.currentTarget;
    if (im.naturalWidth && im.naturalHeight) setLand(im.naturalWidth > im.naturalHeight * 1.15);
  };
  return (
    <>
      <div title="크게 보기" onClick={(ev) => { ev.stopPropagation(); setZoom(true); }}
        style={{ flexShrink: 0, width: wide ? "100%" : (w || Math.round(h * 0.78)), height: h, borderRadius: 10,
          background: "#fff", display: "flex", alignItems: "center", justifyContent: "center",
          overflow: "hidden", cursor: "zoom-in", marginTop: wide ? 14 : 0, position: "relative" }}>
        <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" onLoad={onLoad} onError={onErr}
          style={(land || c.own)
            ? { width: "100%", height: "100%", objectFit: "cover" }
            : { maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
        {c.own && (
          <span style={{ position: "absolute", left: 4, bottom: 4, fontSize: 10, padding: "1px 5px", borderRadius: 6,
            background: "rgba(0,0,0,0.55)", color: "#fff" }}>내 사진</span>
        )}
      </div>
      {zoom && (
        <div onClick={(ev) => { ev.stopPropagation(); setZoom(false); }}
          style={{ position: "fixed", inset: 0, background: "rgba(10,8,4,0.94)", zIndex: 95,
            display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 18 }}>
          <img src={c.own && c.full ? c.full : src} alt="" referrerPolicy="no-referrer"
            onError={(ev) => { if (ev.currentTarget.src !== src) ev.currentTarget.src = src; }}
            style={{ maxWidth: "92vw", maxHeight: "78vh", objectFit: "contain", background: "#fff", borderRadius: 12 }} />
          <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
            {c.imagePage && (
              <a href={c.imagePage} target="_blank" rel="noopener noreferrer" onClick={(ev) => ev.stopPropagation()}
                style={{ padding: "9px 16px", borderRadius: 10, border: `1px solid ${C.goldDim}`, color: C.gold,
                  fontSize: 13, textDecoration: "none" }}>출처 페이지 ↗</a>
            )}
            <button onClick={(ev) => { ev.stopPropagation(); setZoom(false); }}
              style={{ padding: "9px 16px", borderRadius: 10, border: `1px solid ${C.line}`, background: "transparent",
                color: C.sub, fontSize: 13, cursor: "pointer" }}>닫기</button>
          </div>
        </div>
      )}
    </>
  );
}

function RegionMapSvg({ info, name }) {
    const regionKey = detectRegion(info, name);
    if (!regionKey) return null;
    const R = WINE_REGIONS[regionKey];
    const hit = matchVillageIn(regionKey, info, name); // {name,ko,x,y} 또는 null

    // 위스키(스코틀랜드 등): 세로형 지도 + 증류소 별 + 지역명. 와인과 렌더 분리.
    if (R.kind === "whisky") {
      const W = R.W || 800, H = R.H || 1000;
      const dist = hit; // 증류소 매칭(있으면 별)
      return (
        <div style={{ marginTop: 10, background: "#EAF0F2", borderRadius: 10,
          border: `1px solid ${C.line}`, padding: 8 }}>
          <div style={{ fontSize: 12, color: C.goldDim, fontWeight: 700, marginBottom: 4 }}>
            {R.title}
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxHeight: 420, display: "block" }}>
            <path d={R.path} fill="#DCE4E0" stroke="#9DB0A8" strokeWidth="2" fillRule="evenodd" />
            {R.villages.map((v) => (
              (!dist || v.name !== dist.name) &&
                <circle key={v.name} cx={v.x} cy={v.y} r="6" fill="#B0A48A" />
            ))}
            {dist && (() => {
              const dv = R.villages.find((v) => v.name === dist.name);
              const toRight = dv.x < W / 2;
              const lx = toRight ? dv.x + 24 : dv.x - 24;
              const anchor = toRight ? "start" : "end";
              return (
                <g>
                  <text x={dv.x} y={dv.y + 16} fontSize="52" fill="#7C2A3A" textAnchor="middle">★</text>
                  <text x={lx} y={dv.y - 6} fontSize="44" fontWeight="700" fill="#7C2A3A" textAnchor={anchor}>{dv.ko}</text>
                  <text x={lx} y={dv.y + 34} fontSize="30" fill="#8C7637" textAnchor={anchor}>{dv.sub} · {dist.estimated ? "이 술의 증류소(추정)" : "이 술의 증류소"}</text>
                </g>
              );
            })()}
          </svg>
          <div style={{ fontSize: 11, color: C.sub, marginTop: 4, lineHeight: 1.5 }}>
            {dist
              ? "★ 증류소는 실제 좌표예요. 회색 점은 다른 주요 증류소. 경계는 개략도."
              : "증류소를 특정하지 못해 스코틀랜드 전체와 주요 증류소만 표시했어요(경계는 개략도)."}
          </div>
        </div>
      );
    }

    // 하우스 블렌드(여러 마을·지역 블렌드) 감지 — 별을 못 찍는 게 정상인 경우 안내용
    const blendHay = ((info && info.region ? info.region : "") + " " + (name || "")).toLowerCase();
    const looksBlend = /collection|brut premier|multi.?vintage|여러|블렌드|blend|리비에르|nv\b|non.?vintage/.test(blendHay)
      || (info && info.grapes && (info.grapes.match(/,/g) || []).length >= 2);

    // 참조 마을: 그 지역 앞쪽 5개(hit과 겹치면 제외)
    let refs = R.villages.slice(0, 5).map((v) => ({ name: v.name, x: v.x, y: v.y, ko: v.ko, star: false }));
    if (hit) refs = refs.filter((v) => v.name !== hit.name);

    const VB_L = -280, VB_R = 1280, VB_W = VB_R - VB_L;
    const labels = refs.map((v) => ({ ...v }));
    if (hit) labels.push({ name: hit.name, x: hit.x, y: hit.y, ko: hit.ko || hit.name, star: true, estimated: hit.estimated });
    // 좌/우 분배: 점 x가 500 기준
    const left = labels.filter((l) => l.x <= 500).sort((a, b) => a.y - b.y);
    const right = labels.filter((l) => l.x > 500).sort((a, b) => a.y - b.y);
    const layoutSide = (arr, side) => {
      const n = arr.length;
      const top = 100, bottom = 650, gap = n > 1 ? (bottom - top) / (n - 1) : 0;
      arr.forEach((l, i) => {
        l.ly = n > 1 ? top + gap * i : (top + bottom) / 2;
        l.lx = side === "L" ? VB_L + 40 : VB_R - 40;
        l.anchor = side === "L" ? "start" : "end";
        l.side = side;
      });
    };
    layoutSide(left, "L");
    layoutSide(right, "R");
    const allLabels = left.concat(right);

    return (
      <div style={{ marginTop: 10, background: "#EEF4F0", borderRadius: 10,
        border: `1px solid ${C.line}`, padding: 8 }}>
        <div style={{ fontSize: 12, color: C.goldDim, fontWeight: 700, marginBottom: 4 }}>
          {R.title} 지역
        </div>
        <svg viewBox={`${VB_L} 0 ${VB_W} 760`} style={{ width: "100%", display: "block" }}>
          <path d={R.path} fill="#E4EAD9" stroke="#B9A96E" strokeWidth="3" />
          {allLabels.map((l) => {
            const lineX = l.side === "L" ? l.lx + 6 : l.lx - 6;
            return <line key={"ln" + l.name} x1={lineX} y1={l.ly} x2={l.x} y2={l.y}
              stroke="#A89A7C" strokeWidth={l.star ? 2.5 : 1.8} />;
          })}
          {allLabels.map((l) => (
            l.star
              ? <text key={"st" + l.name} x={l.x} y={l.y + 26} fontSize="80" fill="#7C2A3A" textAnchor="middle">★</text>
              : <circle key={"c" + l.name} cx={l.x} cy={l.y} r="12" fill="#8C7637" />
          ))}
          {allLabels.map((l) => (
            l.star ? (
              <g key={"tx" + l.name}>
                <text x={l.lx} y={l.ly} fontSize="102" fontWeight="700" fill="#7C2A3A"
                  textAnchor={l.anchor}>{l.ko}</text>
                <text x={l.lx} y={l.ly + 52} fontSize="50" fill="#8C7637"
                  textAnchor={l.anchor}>{l.estimated ? "이 술의 산지(추정)" : "이 술의 산지"}</text>
              </g>
            ) : (
              <text key={"tx" + l.name} x={l.lx} y={l.ly + 22} fontSize="66"
                fontWeight="500" fill="#241F18" textAnchor={l.anchor}>{l.ko}</text>
            )
          ))}
        </svg>
        <div style={{ fontSize: 11, color: C.sub, marginTop: 4, lineHeight: 1.5 }}>
          {hit
            ? "★ 산지 마을은 실제 좌표예요. 경계는 행정구역 개략도(포도밭 구획 아님)."
            : (looksBlend
                ? "여러 마을·지역을 섞은 블렌드라 특정 산지 마을이 없어요. 지역 전체를 표시했어요(경계는 개략도)."
                : "산지 마을을 특정하지 못해 지역만 표시했어요(경계는 개략도).")}
        </div>
      </div>
    );
  }


// ===== 실제 지도(Leaflet + 타일) =====
// RegionMap은 App 바깥(최상위)에 둔다 — App 안에 정의하면 리렌더마다 컴포넌트가 새로 만들어져
// 지도가 매번 다시 마운트됨. Leaflet은 처음 지도를 열 때만 지연 로딩하고,
// 로딩 실패·오프라인·타일 미수신이면 기존 SVG 개략도로 폴백한다.
let _leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (_leafletP) return _leafletP;
  _leafletP = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "assets/leaflet.css";
    document.head.appendChild(css);
    const st = document.createElement("style");
    st.textContent =
      ".vd-tip{background:rgba(255,255,255,.92);border:1px solid #c9b98a;color:#241F18;" +
      "font-size:11px;padding:1px 5px;border-radius:4px;box-shadow:none;font-family:system-ui,sans-serif}" +
      ".vd-tip:before{display:none}" +
      ".vd-tip-hit{background:#7C2A3A;border-color:#7C2A3A;color:#fff;font-size:12px;font-weight:700}" +
      ".vd-tip-near{background:rgba(255,255,255,.8);color:#6b6252;border-style:dashed}" +
      ".leaflet-container{font-family:system-ui,sans-serif}";
    document.head.appendChild(st);
    const sc = document.createElement("script");
    sc.src = "assets/leaflet.js";
    sc.onload = () => (window.L ? resolve(window.L) : reject(new Error("leaflet")));
    sc.onerror = () => { _leafletP = null; reject(new Error("leaflet")); };
    document.head.appendChild(sc);
    setTimeout(() => { if (!window.L) { _leafletP = null; reject(new Error("timeout")); } }, 8000);
  });
  return _leafletP;
}
function kmBetween(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const NEAR_KM = 60;      // 다른 지역 산지를 '인근'으로 보는 반경
const LABEL_MAX = 10;    // 상시 라벨 후보 수(겹치면 디클러터로 숨김, 확대 시 다시 표시)

function RealMap({ regionKey, hit, onFail }) {
  const boxRef = useRef(null);
  const mapRef = useRef(null);
  const [unlocked, setUnlocked] = useState(false);
  const hitName = hit ? hit.name : "";

  useEffect(() => {
    let alive = true;
    let failTimer = null;
    loadLeaflet().then((L) => {
      if (!alive || !boxRef.current) return;
      const R = WINE_REGIONS[regionKey];
      const own = R.villages.filter((v) => v.lat != null);
      const center = hit && hit.lat != null ? [hit.lat, hit.lon]
        : [own.reduce((t, v) => t + v.lat, 0) / own.length, own.reduce((t, v) => t + v.lon, 0) / own.length];
      // 인근 다른 지역 산지(반경 NEAR_KM)
      const near = [];
      for (const k in WINE_REGIONS) {
        if (k === regionKey) continue;
        for (const v of WINE_REGIONS[k].villages) {
          if (v.lat == null) continue;
          const d = kmBetween(center, [v.lat, v.lon]);
          if (d <= NEAR_KM) near.push({ v, d, rt: WINE_REGIONS[k].title });
        }
      }
      near.sort((a, b) => a.d - b.d);
      const nearTop = near.slice(0, 8);

      const map = L.map(boxRef.current, {
        zoomControl: true, attributionControl: true, scrollWheelZoom: false,
        dragging: false, touchZoom: false, doubleClickZoom: true, tap: false,
      });
      mapRef.current = map;
      // OSM 표준 타일(키 불필요). CARTO는 키 없으면 워터마크가 찍혀 사용 불가.
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 17,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);
      // 타일이 하나도 안 뜨면(오프라인 등) SVG로 폴백
      let anyTile = false;
      tiles.on("tileload", () => { anyTile = true; });
      failTimer = setTimeout(() => { if (alive && !anyTile) onFail && onFail(); }, 7000);

      // 라벨 대상: 이 술의 산지에서 가까운 같은 지역 산지 순
      const byDist = own.slice().sort((a, b) =>
        kmBetween(center, [a.lat, a.lon]) - kmBetween(center, [b.lat, b.lon]));
      const labeled = new Set(byDist.filter((v) => v.name !== hitName).slice(0, LABEL_MAX).map((v) => v.name));

      const pts = [];
      const tipOrder = []; // 라벨 우선순위: 이 술의 산지 → 가까운 같은 지역 산지
      own.forEach((v) => {
        if (v.name === hitName) return;
        const mk = L.circleMarker([v.lat, v.lon], {
          radius: 5, color: "#fff", weight: 1.5, fillColor: "#8C7637", fillOpacity: 1,
        }).addTo(map);
        mk.bindTooltip(v.ko || v.name, { permanent: labeled.has(v.name), direction: "right", offset: [6, 0], className: "vd-tip" });
        if (labeled.has(v.name)) { pts.push([v.lat, v.lon]); tipOrder.push({ mk, d: kmBetween(center, [v.lat, v.lon]) }); }
      });
      nearTop.forEach(({ v, rt }) => {
        const mk = L.circleMarker([v.lat, v.lon], {
          radius: 4, color: "#8C7637", weight: 1.5, fillColor: "#fff", fillOpacity: 1, dashArray: "2,2",
        }).addTo(map);
        mk.bindTooltip((v.ko || v.name) + " · " + rt, { permanent: false, direction: "right", offset: [6, 0], className: "vd-tip vd-tip-near" });
      });
      if (hit && hit.lat != null) {
        const hm = L.circleMarker([hit.lat, hit.lon], {
          radius: 9, color: "#fff", weight: 2, fillColor: "#7C2A3A", fillOpacity: 1,
        }).addTo(map);
        tipOrder.push({ mk: hm, d: -1 });
        hm.bindTooltip("★ " + (hit.ko || hit.name) + (hit.estimated ? " (추정)" : ""), {
          permanent: true, direction: "top", offset: [0, -8], className: "vd-tip vd-tip-hit",
        });
        pts.push([hit.lat, hit.lon]);
      }
      if (!pts.length) own.forEach((v) => pts.push([v.lat, v.lon]));
      if (pts.length === 1) map.setView(pts[0], 11);
      else map.fitBounds(pts, { padding: [28, 28], maxZoom: 12 });
      // 라벨 겹침 제거: 우선순위대로 배치하고 이미 놓인 라벨과 겹치면 숨김
      tipOrder.sort((a, b) => a.d - b.d);
      const declutter = () => {
        const placed = [];
        tipOrder.forEach(({ mk }) => {
          const t = mk.getTooltip && mk.getTooltip();
          const el = t && t.getElement && t.getElement();
          if (!el) return;
          el.style.visibility = "visible";
          const r = el.getBoundingClientRect();
          const clash = placed.some((q) => !(r.right < q.left - 2 || r.left > q.right + 2 || r.bottom < q.top - 1 || r.top > q.bottom + 1));
          if (clash) el.style.visibility = "hidden"; else placed.push(r);
        });
      };
      map.on("zoomend moveend", declutter);
      setTimeout(declutter, 60);
    }).catch(() => { if (alive) onFail && onFail(); });
    return () => {
      alive = false;
      if (failTimer) clearTimeout(failTimer);
      if (mapRef.current) { try { mapRef.current.remove(); } catch (e) {} mapRef.current = null; }
    };
  }, [regionKey, hitName]);

  // 스크롤을 가로채지 않도록 기본은 잠금 — 버튼으로 드래그·핀치 해제
  function toggleLock() {
    const m = mapRef.current; if (!m) return;
    const next = !unlocked;
    if (next) { m.dragging.enable(); m.touchZoom.enable(); }
    else { m.dragging.disable(); m.touchZoom.disable(); }
    setUnlocked(next);
  }

  return (
    // zIndex 0 + isolation: Leaflet 내부 z-index(400~1000)가 하단 메뉴·모달 위로 새지 않게 가둠
    <div style={{ position: "relative", zIndex: 0, isolation: "isolate" }}>
      <div ref={boxRef} style={{ height: 270, borderRadius: 8, overflow: "hidden", background: "#E8E4DA" }} />
      <button onClick={toggleLock}
        style={{ position: "absolute", right: 8, bottom: 22, zIndex: 500, padding: "4px 9px",
          fontSize: 11, borderRadius: 6, border: "1px solid #b9a96e",
          background: unlocked ? "#7C2A3A" : "rgba(255,255,255,.92)", color: unlocked ? "#fff" : "#241F18",
          cursor: "pointer" }}>
        {unlocked ? "지도 고정" : "지도 조작"}
      </button>
    </div>
  );
}

function RegionMap({ info, name }) {
  const [fallback, setFallback] = useState(false);
  const regionKey = detectRegion(info, name);
  if (!regionKey) return null;
  const R = WINE_REGIONS[regionKey];
  const hit = matchVillageIn(regionKey, info, name);
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (fallback || offline) return <RegionMapSvg info={info} name={name} />;
  const isWhisky = R.kind === "whisky";
  const blendHay = ((info && info.region ? info.region : "") + " " + (name || "")).toLowerCase();
  const looksBlend = /collection|brut premier|multi.?vintage|여러|블렌드|blend|nv\b|non.?vintage/.test(blendHay);
  return (
    <div style={{ marginTop: 10, background: "#EEF4F0", borderRadius: 10,
      border: `1px solid ${C.line}`, padding: 8 }}>
      <div style={{ fontSize: 12, color: C.goldDim, fontWeight: 700, marginBottom: 6 }}>
        {R.title}{isWhisky ? "" : " 지역"}
      </div>
      <RealMap regionKey={regionKey} hit={hit} onFail={() => setFallback(true)} />
      <div style={{ fontSize: 11, color: C.sub, marginTop: 6, lineHeight: 1.6 }}>
        <span style={{ color: "#7C2A3A", fontWeight: 700 }}>●</span> {isWhisky ? "이 술의 증류소" : "이 술의 산지"}
        {"  "}<span style={{ color: "#8C7637" }}>●</span> 같은 지역 {isWhisky ? "증류소" : "주요 산지"}
        {"  "}<span style={{ color: "#8C7637" }}>○</span> 인근 {NEAR_KM}km 내 다른 지역(탭하면 이름)
        <br />
        {hit
          ? (hit.estimated ? "산지는 AI 판정이라 추정이에요. 좌표 자체는 OSM 검증값." : "좌표는 OSM 검증값이에요.")
          : (looksBlend
              ? "여러 마을·지역 블렌드라 특정 산지가 없어 지역 전체를 표시했어요."
              : "산지 마을을 특정하지 못해 지역 전체를 표시했어요.")}
      </div>
    </div>
  );
}

function entriesCacheKey(prof) { return ENTRIES_CACHE_PREFIX + (prof || ""); }
function readEntriesCache(prof) {
  try {
    const raw = localStorage.getItem(entriesCacheKey(prof));
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : null;
  } catch (e) { return null; }
}
function writeEntriesCache(prof, list) {
  // 용량 초과 등 실패는 조용히 무시(캐시는 부가기능, 없어도 동작)
  try { localStorage.setItem(entriesCacheKey(prof), JSON.stringify(list || [])); }
  catch (e) {}
}
// 저장할 때마다 전체 목록을 쓰면 화면이 끊긴다 → 잠깐 모았다가 한 번에, 앱이 뒤로 가면 바로 쓴다
let _cacheJob = null;
function flushEntriesCache() {
  if (!_cacheJob) return;
  const j = _cacheJob; _cacheJob = null;
  clearTimeout(j.t);
  writeEntriesCache(j.prof, j.list);
}
function queueEntriesCache(prof, list) {
  if (_cacheJob && _cacheJob.prof !== prof) flushEntriesCache();
  if (_cacheJob) clearTimeout(_cacheJob.t);
  _cacheJob = { prof, list, t: setTimeout(flushEntriesCache, 700) };
}
document.addEventListener("visibilitychange", () => { if (document.hidden) flushEntriesCache(); });
// '닫히는 중' 표시는 pagehide 리스너 가운데 가장 먼저 켜져야 한다 — 뒤에 있으면 그 사이 끊긴 요청이 '실패'로 처리돼 이어받기 기록이 지워진다
let VD_UNLOADING = false;
window.addEventListener("pagehide", () => { VD_UNLOADING = true; });
window.addEventListener("pageshow", () => { VD_UNLOADING = false; });
window.addEventListener("pagehide", flushEntriesCache);
const DEFAULT_PROFILE = "호빈";
function getProfile() {
  try { return localStorage.getItem(PROFILE_LS) || DEFAULT_PROFILE; }
  catch (e) { return DEFAULT_PROFILE; }
}
function storeProfile(v) {
  try { localStorage.setItem(PROFILE_LS, v); } catch (e) {}
}
function getProfiles() {
  try {
    const raw = localStorage.getItem(PROFILES_LS);
    const arr = raw ? JSON.parse(raw) : null;
    if (Array.isArray(arr) && arr.length) return arr;
  } catch (e) {}
  return [DEFAULT_PROFILE];
}
function saveProfiles(arr) {
  try { localStorage.setItem(PROFILES_LS, JSON.stringify(arr)); } catch (e) {}
}

// 산지/이름으로 해당 와인 지역을 판정. 없으면 null.
function detectRegion(info, name) {
  const hay = (
    (info && info.region ? info.region : "") + " " +
    (info && info.caskRegion ? info.caskRegion : "") + " " +
    (name || "")
  ).toLowerCase();
  for (const key in WINE_REGIONS) {
    const re = new RegExp(WINE_REGIONS[key].match, "i");
    if (re.test(hay)) return key;
  }
  return null;
}
// 해당 지역 내에서 '검증된 좌표가 있는' 마을을 찾음. 없으면 null(추정 금지).
function matchVillageIn(regionKey, info, name) {
  if (!regionKey || !WINE_REGIONS[regionKey]) return null;
  const hay = (
    (info && info.region ? info.region : "") + " " + (name || "")
  ).toLowerCase();
  // 1) 코드 별칭으로 매칭(검증된 것: 마을명·확인된 생산자/큐베). 추정 아님.
  let best = null;
  for (const v of WINE_REGIONS[regionKey].villages) {
    for (const a of v.al) {
      if (a && hay.indexOf(a) >= 0) {
        if (!best || a.length > best._len) best = { name: v.name, ko: v.ko, x: v.x, y: v.y, lat: v.lat, lon: v.lon, _len: a.length, estimated: false };
      }
    }
  }
  if (best) return best;
  // 2) 코드 별칭이 없으면 AI가 판정한 info.village를 검증 좌표 목록과 대조.
  //    목록에 있을 때만 별을 찍되, AI 판정이므로 estimated 표시. 없으면 null(추정 좌표 안 씀).
  if (info && info.village && String(info.village).trim()) {
    const vil = String(info.village).trim().toLowerCase();
    for (const v of WINE_REGIONS[regionKey].villages) {
      const names = [v.name.toLowerCase(), (v.ko || "").toLowerCase()].concat(v.al || []);
      if (names.some((n) => n && (n === vil || vil.indexOf(n) >= 0 || n.indexOf(vil) >= 0))) {
        // AI가 준 마을이 검증 좌표에 있음 → 별 표시하되 추정 플래그
        return { name: v.name, ko: v.ko, x: v.x, y: v.y, lat: v.lat, lon: v.lon, _len: 0, estimated: !!(info && info.infoUncertain) };
      }
    }
  }
  return null;
}

async function apiSend(payload) {
  const url = getApiUrl();
  if (!url) throw new Error("API URL이 설정되지 않았습니다.");
  // 현재 프로필을 owner로 자동 주입(이미 지정된 경우 유지)
  const withOwner = (payload && payload.owner) ? payload : { ...payload, owner: getProfile() };
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" }, // CORS 프리플라이트 회피
      body: JSON.stringify(withOwner),
    });
  } catch (e) {
    // 새로고침·종료로 끊긴 것이면 이 대기가 끝나기 전에 페이지가 사라진다 → 실패 처리 없이 다음 실행 때 이어받는다
    await new Promise((r) => setTimeout(r, 120));
    throw e;
  }
  return parseApiResponse(res);
}

// ---------- 백그라운드 이어받기 ----------
// reqId를 붙인 요청은 서버(Code.gs v1.50+)가 결과를 6시간 보관한다.
// 앱이 뒤로 가거나 닫혀 응답을 못 받아도 같은 reqId로 결과만 다시 받아온다(재분석 없음).
// 구버전 서버는 jobResult를 모르므로 그때는 같은 요청을 다시 보낸다.
function waitVisible() {
  return new Promise((resolve) => {
    if (!document.hidden) return resolve();
    const h = () => {
      if (!document.hidden) { document.removeEventListener("visibilitychange", h); resolve(); }
    };
    document.addEventListener("visibilitychange", h);
  });
}
async function jobResultOnce(reqId) {
  try {
    const r = await apiSend({ action: "jobResult", reqId });
    if (r && r._status) return r;
  } catch (e) {}
  return { _status: "none" }; // 구버전 서버(unknown action) 또는 네트워크 오류
}
async function pollJob(reqId, maxMs) {
  const until = Date.now() + (maxMs || 6 * 60 * 1000);
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 4000));
    await waitVisible();
    const st = await jobResultOnce(reqId);
    if (st._status === "done") return st.data;
    if (st._status !== "running") return null;
  }
  return null;
}
// 이어받기 진행 상황을 화면(App 토스트)에 알리는 이벤트
function vdStatus(msg, kind) {
  try { window.dispatchEvent(new CustomEvent("vd-status", { detail: { msg, kind: kind || "loading" } })); } catch (e) {}
}
// 서버가 결과 보관(jobResult)을 지원하는지: true(v1.50+) / false(구버전) / null(모름)
let VD_SERVER_KEEPS = null;
async function detectServer() {
  try {
    const r = await apiSend({ action: "jobResult", reqId: "probe" });
    VD_SERVER_KEEPS = !!(r && r._status);
  } catch (e) { /* 네트워크 오류면 판단 보류 */ }
  return VD_SERVER_KEEPS;
}
async function api(payload) {
  const rid = payload && payload.reqId;
  if (!rid) return apiSend(payload);
  let wentHidden = document.hidden;
  let recovering = false;
  const onVis = () => { if (document.hidden) wentHidden = true; };
  document.addEventListener("visibilitychange", onVis);
  try {
    let r;
    try {
      r = await apiSend(payload);
    } catch (e) {
      // 앱이 뒤로 간 사이 연결이 끊긴 경우만 이어받기(그 외 오류는 그대로 던짐)
      if (!wentHidden && !document.hidden) throw e;
      await waitVisible();
      vdStatus("앱이 뒤에 있는 사이 연결이 끊겼어요 — 서버 결과 확인 중…");
      recovering = true;
      const st = await jobResultOnce(rid);
      if (st._status === "done") r = st.data;
      else if (st._status === "running") {
        vdStatus("서버는 계속 처리 중이에요 — 끝나면 바로 받아와요");
        r = await pollJob(rid);
      }
      // 서버에 결과가 없으면 다시 보냄(신버전 서버는 같은 reqId 중복 실행 안 함)
      if (r == null) {
        vdStatus(VD_SERVER_KEEPS === false
          ? "서버가 구버전이라 처음부터 다시 요청해요 (Code.gs 재배포 필요)"
          : "결과를 못 받아 다시 요청하는 중…");
        r = await apiSend(payload);
      }
    }
    if (r && r._pending) {
      recovering = true;
      const d = await pollJob(rid);
      if (d == null) throw new Error("서버 작업이 아직 끝나지 않았어요 — 잠시 후 다시 시도해 주세요");
      r = d;
    }
    // 이어받기 안내 토스트는 '진행 중'이라 스스로 안 사라짐 → 결과를 받았으면 완료로 바꿔 닫는다
    if (recovering) vdStatus("결과를 받아왔어요", "done");
    return r;
  } catch (err) {
    if (recovering) vdStatus("결과를 받지 못했어요 — 다시 시도해 주세요", "error");
    throw err;
  } finally {
    document.removeEventListener("visibilitychange", onVis);
  }
}

// ---------- 백그라운드 작업·저장 대기열(로컬) ----------
const JOBS_LS = "vinodiary:jobs";        // 진행 중 작업 — 앱이 닫혀도 다음 실행 때 이어받기
const OUTBOX_LS = "vinodiary:outbox";    // 서버 전송 대기 중인 저장
const NOTIF_ASKED_LS = "vinodiary:notifAsked";
// 페이지가 닫히는 중(새로고침·종료)에는 끊긴 요청을 '실패'로 처리하지 않는다 — 기록을 남겨 다음 실행 때 이어받기
const VD_BOOT_AT = Date.now();
let VD_TOUCHED = false; // 앱을 연 뒤 화면을 한 번이라도 눌렀는지
["pointerdown", "keydown"].forEach((t) => window.addEventListener(t, () => { VD_TOUCHED = true; }, { once: true, capture: true }));
function newReqId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function readLS(key, def) {
  try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? def : v; }
  catch (e) { return def; }
}
function writeLS(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; }
}
const VD_WHISKY_RE = /whisk|scotch|bourbon|single\s*malt|위스키|버번|싱글\s*몰트|글렌|맥캘란|스프링뱅크|야마자키|히비키|하쿠슈|라프로익|아드벡|탈리스커|발베니|글렌알라키/i;
// 영문 이름(GlenAllachie 등)은 위 목록에 없어 "wine"으로 저장되곤 했다. 나의 TOP과 같은 판정을 함께 쓴다(v1.74).
function guessKindFromName(n) { const t = String(n || ""); return (VD_WHISKY_RE.test(t) || isWhiskyEntry({ name: t })) ? "whisky" : "wine"; }
function shortName(n) { const t = String(n || "").trim(); return t.length > 22 ? t.slice(0, 21) + "…" : t; }
// 오래 걸리는 작업을 처음 시작할 때 한 번만 알림 권한을 묻는다(거절해도 다시 묻지 않음)
function askNotifyOnce() {
  try {
    if (!("Notification" in window) || Notification.permission !== "default") return;
    if (localStorage.getItem(NOTIF_ASKED_LS)) return;
    localStorage.setItem(NOTIF_ASKED_LS, "1");
    const pr = Notification.requestPermission();
    if (pr && pr.catch) pr.catch(() => {});
  } catch (e) {}
}
// 앱이 뒤에 있을 때 작업이 끝나면 폰 알림(누르면 해당 탭으로)
function notifyIfHidden(body, tab) {
  try {
    if (!document.hidden) return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    if (!navigator.serviceWorker) return;
    navigator.serviceWorker.ready.then((reg) => reg.showNotification("Vino·Diary", {
      body, tag: "vd-" + (tab || "job"), icon: "icon-192.png", badge: "icon-192.png", data: { tab },
    })).catch(() => {});
  } catch (e) {}
}

// Apps Script가 JSON 대신 HTML 오류 페이지를 반환하는 경우가 있다
// (실행 시간 초과, 권한 문제 등). 원문 대신 원인 안내를 던진다.
async function parseApiResponse(res) {
  const text = await res.text();
  const head = text.slice(0, 200).trim();
  if (head.startsWith("<")) {
    if (/로그인|signin|accounts\.google/i.test(head)) {
      throw new Error("서버 접근 권한 오류 — Apps Script 배포 권한을 '모든 사용자'로 확인해 주세요");
    }
    throw new Error("서버가 응답을 완료하지 못했어요(시간 초과 추정). 잠시 후 다시 시도해 주세요");
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error("서버 응답을 해석하지 못했어요 — 다시 시도해 주세요");
  }
}
async function apiList() {
  const url = getApiUrl();
  const res = await fetch(url + "?action=list&owner=" + encodeURIComponent(getProfile()));
  return parseApiResponse(res);
}

const CELLAR_STEP = 14;
// ---------- UI 토큰 ----------
const C = {
  bg: "#13110E", panel: "#1C1916", panel2: "#24201B", line: "#3A332A",
  gold: "#C9A24B", goldDim: "#8C7637", text: "#EAE3D6", sub: "#9A9081",
  wine: "#7C2A3A", whisky: "#A6612A",
};

// 축 라벨 한글화
const AXIS_LABELS = {
  mineral: "미네랄", acidity: "산도", salinity: "짠맛", body: "바디",
  texture: "질감", fruit: "과실", complexity: "복합미",
  peat: "피트", sherry: "셰리", spice: "스파이스", oiliness: "오일리", abv: "도수감",
};

// 점수 입력: 슬라이더 + 직접 입력 + 빠른 버튼. 0~100 임의 점수 가능.
// 와인 외관·산지·품종 시각화(앱이 직접 그림, 저작권 무관).
// 색은 kind/subtype에서 추정한 대표색이며 실물과 다를 수 있어 '추정 외관'으로 표기.
function WineVisual({ data }) {
  const C2 = { gold: "#C9A24B", goldDim: "#8C7637", line: "#3A332A", panel: "#1C1916",
    panel2: "#24201B", text: "#EAE3D6", sub: "#9A9081" };
  // grapes 문자열 -> 칩
  const grapes = (data.grapes || "").split(/[,·]/).map((g) => g.trim()).filter(Boolean).slice(0, 5);
  return (
    <div style={{ marginBottom: 12 }}>
      {/* 산지 */}
      {data.region && (
        <div style={{ background: C2.panel, border: `1px solid ${C2.line}`, borderRadius: 12,
          padding: "10px 14px", marginBottom: 10 }}>
          <span style={{ fontSize: 12, color: C2.goldDim }}>🗺️ 산지 </span>
          <span style={{ fontSize: 13, color: C2.text }}>{data.region}</span>
        </div>
      )}
      {/* 품종 */}
      {grapes.length > 0 && (
        <div style={{ background: C2.panel, border: `1px solid ${C2.line}`, borderRadius: 12, padding: "10px 14px" }}>
          <div style={{ fontSize: 12, color: C2.goldDim, marginBottom: 6 }}>🍇 품종</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {grapes.map((g, i) => (
              <span key={i} style={{ fontSize: 12, color: C2.text, background: C2.panel2,
                border: `1px solid ${C2.line}`, padding: "3px 10px", borderRadius: 12 }}>{g}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ScoreInput({ onSubmit, accent }) {
  const C2 = { gold: "#C9A24B", goldDim: "#7C6A3A", line: "#3A332A", panel2: "#1F1B15",
    text: "#EAE3D6", sub: "#9A9081" };
  const [val, setVal] = React.useState(85);
  const col = accent || C2.gold;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
        <input type="range" min="0" max="100" value={val}
          onChange={(e) => setVal(Number(e.target.value))}
          style={{ flex: 1, accentColor: col }} />
        <input type="number" min="0" max="100" value={val}
          onChange={(e) => {
            let v = Number(e.target.value);
            if (isNaN(v)) v = 0; v = Math.max(0, Math.min(100, v));
            setVal(v);
          }}
          style={{ width: 54, background: C2.panel2, border: `1px solid ${C2.line}`,
            borderRadius: 8, color: col, padding: "6px 8px", fontSize: 15, fontWeight: 700,
            textAlign: "center" }} />
        <button onClick={() => onSubmit(val)}
          style={{ padding: "8px 14px", background: col, color: "#1B160C", border: "none",
            borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>입력</button>
      </div>
      <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
        {[60, 70, 75, 80, 85, 90, 95].map((s) => (
          <button key={s} onClick={() => setVal(s)}
            style={{ flex: "1 0 12%", padding: "5px 0", fontSize: 12, background: C2.panel2,
              color: val === s ? col : C2.sub, border: `1px solid ${val === s ? col : C2.line}`,
              borderRadius: 6, cursor: "pointer" }}>{s}</button>
        ))}
      </div>
    </div>
  );
}

function AxisBars({ axes }) {
  if (!axes || typeof axes !== "object") return null;
  const keys = Object.keys(axes);
  if (!keys.length) return null;
  return (
    <div style={{ marginTop: 4 }}>
      {keys.map((k) => {
        const v = Math.max(0, Math.min(5, Number(axes[k]) || 0));
        return (
          <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5 }}>
            <span style={{ width: 58, fontSize: 11, color: "#9A9081", flexShrink: 0, textAlign: "right" }}>
              {AXIS_LABELS[k] || k}
            </span>
            <div style={{ flex: 1, height: 6, background: "#24201B", borderRadius: 3, overflow: "hidden" }}>
              <div style={{ width: `${(v / 5) * 100}%`, height: "100%", background: "#C9A24B",
                borderRadius: 3 }} />
            </div>
            <span style={{ width: 14, fontSize: 11, color: "#C9A24B", textAlign: "right" }}>{v}</span>
          </div>
        );
      })}
    </div>
  );
}

function ScoreRing({ value, size = 64, predicted = false }) {
  const r = size / 2 - 5;
  const circ = 2 * Math.PI * r;
  // 표시값도 0~100으로 안전하게 보정(저장된 손상값 방어). null/undefined면 "–".
  const clamped = (value == null || value === "" || isNaN(Number(value)))
    ? null : Math.max(0, Math.min(100, Math.round(Number(value))));
  const pct = (clamped == null ? 0 : clamped) / 100;
  // 예측 점수는 청록빛 은색, 실제 내 점수는 금색으로 구분
  const ringColor = predicted ? "#6FA8B5" : C.gold;
  return (
    <svg width={size} height={size} style={{ flexShrink: 0 }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.line} strokeWidth="4" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={ringColor} strokeWidth="4"
        strokeDasharray={circ} strokeDashoffset={circ * (1 - pct)} strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle"
        fill={C.text} fontSize={size * 0.28} fontWeight="600" fontFamily="Georgia, serif">
        {clamped ?? "–"}
      </text>
      {predicted && (
        <text x="50%" y="72%" textAnchor="middle" dominantBaseline="middle"
          fill="#6FA8B5" fontSize={size * 0.14} fontFamily="system-ui">예측</text>
      )}
    </svg>
  );
}
function App() {
  const [ready, setReady] = useState(!!getApiUrl());
  const [urlInput, setUrlInput] = useState(getApiUrl());
  const [tab, setTab] = useState("add");
  const [entries, setEntries] = useState(() => readEntriesCache(getProfile()) || []);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const [criticFillProg, setCriticFillProg] = useState(null); // {done,total} 평론가 점수·사진 일괄 채우기
  const [text, setText] = useState("");
  const [imageData, setImageData] = useState(null);
  const [menuImages, setMenuImages] = useState([]); // 메뉴판 여러 장(base64 배열, 최대 4)
  const [menuPreviews, setMenuPreviews] = useState([]); // 미리보기 dataURL 배열
  const MENU_IMG_MAX = 4;
  // 파일(여러 장) -> 리사이즈 -> menuImages에 추가
  function onPickMenuImages(e) {
    const files = Array.from((e.target && e.target.files) || []);
    if (!files.length) return;
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxW = 1600;
          let w = img.width, h = img.height;
          if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          canvas.getContext("2d").drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
          setMenuImages((prev) => prev.length >= MENU_IMG_MAX ? prev : [...prev, dataUrl.split(",")[1]]);
          setMenuPreviews((prev) => prev.length >= MENU_IMG_MAX ? prev : [...prev, dataUrl]);
        };
        img.onerror = () => {
          setMenuImages((prev) => prev.length >= MENU_IMG_MAX ? prev : [...prev, reader.result.split(",")[1]]);
          setMenuPreviews((prev) => prev.length >= MENU_IMG_MAX ? prev : [...prev, reader.result]);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
    if (e.target) e.target.value = ""; // 같은 파일 다시 선택 가능
  }
  function removeMenuImage(idx) {
    setMenuImages((prev) => prev.filter((_, i) => i !== idx));
    setMenuPreviews((prev) => prev.filter((_, i) => i !== idx));
  }
  const [imagePreview, setImagePreview] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState(null);
  const [cellarMatch, setCellarMatch] = useState(null); // 분석한 술이 이미 셀러/위시에 있으면
  const [error, setError] = useState(null);
  const [recs, setRecs] = useState(null);
  const [recLoading, setRecLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncTry, setSyncTry] = useState(""); // 재시도 진행 표시(예: "2/3")
  const [searchHist, setSearchHist] = useState(() => readSearchHist()); // 최근 검색어
  const [recHist, setRecHist] = useState(() => readRecHist());          // 지난 추천
  const [showRecHist, setShowRecHist] = useState(false);
  const [anaHist, setAnaHist] = useState(() => readAnaHist());          // 지난 분석
  const [showAnaHist, setShowAnaHist] = useState(false);
  const [anaHistQ, setAnaHistQ] = useState("");
  const [resultFromHist, setResultFromHist] = useState(null);            // 불러온 기록의 분석 시각
  const candRef = useRef(null);                                         // 후보 목록 위치('보기' 이동용)
  const anaInputRef = useRef("");                                        // 사용자가 입력한 원문(기록 검색 키로 추가)
  const anaMetaRef = useRef(null);
  // 평론가 점수: 이름키 → {loading} | {scores, at} | {error} | {unsupported}. 확인된 점수는 기기에 30일 보관.
  const [critics, setCritics] = useState(() => {
    const all = readLS(CRITIC_LS, {}), now = Date.now(), out = {};
    // 찾은 점수는 계속 보관, '없음' 결과만 30일 뒤 다시 확인(그사이 새 평가가 나올 수 있음)
    Object.keys(all).forEach((k) => {
      const v = all[k];
      if (v && ((v.scores && v.scores.length) || v.image || now - (v.at || 0) < CRITIC_TTL)) out[k] = v;
    });
    return out;
  });
  const criticsRef = useRef(critics);
  const criticAliasRef = useRef({}); // 결과 이름 키 → 분석 시작 때 미리 찾은 후보 이름 키                                       // {rater, asked, kind} 현재 결과의 저장 키
  const [kindFilter, setKindFilter] = useState("all"); // all | wine | whisky | wishlist
  const [expandedIds, setExpandedIds] = useState(() => new Set()); // 펼쳐진 카드 id들(다중)
  // 카드 펼침 토글: 열 때 해당 카드 상단이 보이도록 스크롤(제목부터)
  function toggleExpand(id) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        const en = (entriesRef.current || []).find((x) => x.id === id);
        if (en && cellarNeedsCritics(en)) setTimeout(() => fetchCritics([{ name: en.name, kind: en.kind }]), 0);
        setTimeout(() => {
          try {
            const el = document.getElementById("cellar-item-" + id);
            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
          } catch (e) {}
        }, 60);
      }
      return next;
    });
  }
  const [recDetail, setRecDetail] = useState({});
  const [recDone, setRecDone] = useState({}); // 추천별 처리완료 {name: {status, score}}
  const [recDetailLoading, setRecDetailLoading] = useState(null);
  const [recFor, setRecFor] = useState("me"); // 추천 기준: me | common | 친구이름
  const [recCondition, setRecCondition] = useState(""); // 자유 추천 조건(예: 이탈리아 와인)
  const [raters, setRaters] = useState([]);    // 등록된 친구 목록
  const [ratingFor, setRatingFor] = useState({}); // {entryId: "친구이름"} 평가자 선택
  const [axesLoading, setAxesLoading] = useState(null);
  const [priceFillProg, setPriceFillProg] = useState(null); // {done,total} 가격 일괄 채우기 진행
  const [showCellarList, setShowCellarList] = useState(false); // 내 셀러 리스트(메뉴판 뷰)
  const [listPair, setListPair] = useState({}); // 셀러 리스트: id별 {loading,data,open} 페어링
  const recentPickRef = useRef([]); // 소믈리에가 최근 추천한 병 이름(반복 추천 억제용)
  const [pairOnlyStock, setPairOnlyStock] = useState(false);   // 페어링: 보유 병에서만(소믈리에)
  const detailCacheRef = useRef({}); // 이름별 detail 응답 캐시 — 저장 반복 시 재조회 방지
  const [stockOnSave, setStockOnSave] = useState(0); // 분석 저장 시 실물 셀러 입고 병 수
  const [resultSaved, setResultSaved] = useState(null); // {status} 저장 완료 후에도 결과 화면 유지
  const [pairingLoading, setPairingLoading] = useState(null);
  const [foodText, setFoodText] = useState("");
  const [foodResult, setFoodResult] = useState(null);
  const [foodLoading, setFoodLoading] = useState(false);
  const [foodWishDone, setFoodWishDone] = useState({}); // 페어링 추천→위시 담기 완료 {name:true}
  // 페어링 추천 술을 위시리스트로 담기 (중복 방지)
  async function addPairingToWish(p) {
    const dup = findInCellar(p.name);
    if (dup) {
      showToast(dup.status === "wishlist" ? "이미 위시리스트에 있어요" : "이미 셀러에 있어요", "error");
      setFoodWishDone((prev) => ({ ...prev, [p.name]: true }));
      return;
    }
    const entry = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      date: kstNow(),
      name: p.name, kind: p.kind || "",
      resembles: p.why || "",
      predictedScore: p.predictedScore ?? null,
      reason: p.why || "",
      myScore: null, image: "",
      status: "wishlist",
      axes: null, subtype: "",
      info: null, infoUncertain: false,
      nameKo: p.nameKo || "",
    };
    queueSave(entry, { doneMsg: "위시리스트에 담음" });
    setFoodWishDone((prev) => ({ ...prev, [p.name]: true }));
  }
  const [profile, setProfile] = useState(null);     // 취향 분석 결과
  const [profileLoading, setProfileLoading] = useState(false);
  const [toast, setToast] = useState(null); // {msg, kind: "loading"|"done"|"error"}
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("recent"); // recent | score
  const [cellarShown, setCellarShown] = useState(CELLAR_STEP); // 셀러에 그려 둔 카드 수
  const searchLate = React.useDeferredValue(search); // 글자 입력을 먼저, 목록은 뒤따라
  const cellarItems = useMemo(() => cellarList(entries, kindFilter, searchLate, sortBy), [entries, kindFilter, searchLate, sortBy]);
  // 한가할 때 찾기용 글자를 미리 접어 둔다(첫 글자를 칠 때 멈칫하던 원인)
  useEffect(() => {
    let i = 0, id = 0;
    const idle = window.requestIdleCallback || ((f) => setTimeout(() => f({ timeRemaining: () => 8 }), 60));
    const cancel = window.cancelIdleCallback || clearTimeout;
    const step = (d) => {
      while (i < entries.length && d.timeRemaining() > 2) { searchHayOf(entries[i]); cellarKeys(entries[i]); i++; }
      if (i < entries.length) id = idle(step);
    };
    id = idle(step);
    return () => cancel(id);
  }, [entries]);
  const hasDup = useMemo(() => {
    const seen = new Set();
    return entries.some((e) => {
      const n = (e.name || "").toLowerCase().replace(/\s+/g, "");
      if (!n) return false;
      if (seen.has(n)) return true;
      seen.add(n); return false;
    });
  }, [entries]);
  const [analyzeMode, setAnalyzeMode] = useState("single"); // single | menu
  const [analyzeForMulti, setAnalyzeForMulti] = useState(["me"]); // 한 병 분석 사람 선택(메뉴판식 다중)
  // 한 병 분석 사람 토글: 메뉴판 toggleMenuFor와 동일 규칙("다 같이" 단독, 최소 1명)
  function toggleAnalyzeFor(k) {
    setAnalyzeForMulti((prev) => {
      if (k === "common") return ["common"];
      let next = prev.filter((x) => x !== "common");
      if (next.includes(k)) {
        next = next.filter((x) => x !== k);
        if (next.length === 0) next = ["me"];
      } else {
        next = [...next, k];
      }
      return next;
    });
  }
  const [raterScores, setRaterScores] = useState(null); // 비교 결과 [{rater,score,why,confidence}]
  // 분석 결과가 바뀔 때마다(가격·상세·다같이 점수 보완 포함) 기록에 최신본 저장
  useEffect(() => {
    const meta = anaMetaRef.current;
    if (!result || !result.name || !meta) return;
    const t = setTimeout(() => {
      setAnaHist(pushAnaHist({
        keys: [meta.asked, meta.input, result.name, result.nameKo],
        rater: meta.rater, at: meta.at,
        name: result.name, nameKo: result.nameKo || "", kind: result.kind || meta.kind || "",
        score: result.predictedScore != null ? result.predictedScore : null,
        result, raterScores: raterScores || null,
      }));
    }, 600);
    return () => clearTimeout(t);
  }, [result, raterScores]);
  const [menuFor, setMenuFor] = useState(["me"]); // 메뉴판 분석 기준 평가자(다중 선택)
  // 메뉴 평가자 토글: "다 같이"는 단독, 개별은 복수 선택
  function toggleMenuFor(k) {
    setMenuFor((prev) => {
      if (k === "common") return ["common"];
      let next = prev.filter((x) => x !== "common"); // 개별 고르면 '다 같이' 해제
      if (next.includes(k)) {
        next = next.filter((x) => x !== k);
        if (next.length === 0) next = ["me"]; // 최소 1명
      } else {
        next = [...next, k];
      }
      return next;
    });
  }
  // menuFor 배열 → 사람이 읽는 라벨
  function menuForLabel() {
    if (menuFor.includes("common")) return "다 같이";
    return menuFor.map((k) => (k === "me" || k === "나") ? myLabel : k).join(", ");
  }
  const [userName, setUserName] = useState(() => {
    try { return localStorage.getItem(NAME_LS) || ""; } catch (e) { return ""; }
  });
  const [curProfile, setCurProfileState] = useState(() => getProfile()); // 현재 프로필
  const [profiles, setProfilesState] = useState(() => getProfiles()); // 프로필 목록
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [companions, setCompanions] = useState(""); // 함께한 사람
  const [note, setNote] = useState(""); // 메모
  const [posts, setPosts] = useState(null); // 피드 포스트 목록
  const [feedAuthor, setFeedAuthor] = useState("all"); // 피드 필터: all | me | 친구
  const [feedLimit, setFeedLimit] = useState(5); // 피드 표시 개수(더보기)
  const [composing, setComposing] = useState(false); // 포스트 작성 중
  const [postText, setPostText] = useState("");
  const [postImageData, setPostImageData] = useState(null);
  const [postImagePreview, setPostImagePreview] = useState(null);
  const [postAuthor, setPostAuthor] = useState("me"); // 새 포스트 작성자
  const [posting, setPosting] = useState(false);
  const [postWineName, setPostWineName] = useState(""); // 연동할 술 이름
  const [postAdding, setPostAdding] = useState(null);   // '셀러에 담기' 이름 입력 중인 글 id
  const [postAddName, setPostAddName] = useState("");
  const [postWine, setPostWine] = useState(null); // 분석 결과(axes·예측 등)
  const [postWineLoading, setPostWineLoading] = useState(false);
  const [postWineScore, setPostWineScore] = useState(null); // 이 술에 줄 점수(셀러 반영)
  const postFileRef = useRef(null);
  const postCameraRef = useRef(null);
  const [editingPost, setEditingPost] = useState(null); // 편집 중 포스트 id
  const [editText, setEditText] = useState("");
  const [editAuthor, setEditAuthor] = useState("me");
  const [editImageData, setEditImageData] = useState(undefined); // undefined=유지, null=삭제, string=교체
  const [editImagePreview, setEditImagePreview] = useState(null);
  const [editSaving, setEditSaving] = useState(false);
  const editFileRef = useRef(null);
  const [menuResult, setMenuResult] = useState(null);
  const [menuDone, setMenuDone] = useState({}); // 메뉴 항목별 처리 {name: 'wishlist'|'tasted'}
  const [menuDetail, setMenuDetail] = useState({}); // 메뉴 항목 상세 {name: {...detail, _open}}
  const [menuDetailLoading, setMenuDetailLoading] = useState(null); // 상세 로딩중인 이름
  const [menuLoading, setMenuLoading] = useState(false);
  const [candidates, setCandidates] = useState(null); // 단일 분석 후보 목록
  const [candLoading, setCandLoading] = useState(false);
  // ── Vino Quiz 상태 ──
  const [quizStage, setQuizStage] = useState("setup"); // setup | intro | playing | result
  const [quizWineInput, setQuizWineInput] = useState(""); // 텍스트 입력
  const [quizKind, setQuizKind] = useState(""); // 셀러에서 넘어온 종류(wine/whisky), 텍스트 입력이면 빈값
  const [quizSubtype, setQuizSubtype] = useState(""); // 셀러에서 넘어온 세부(champagne/white/red/rose/sweet), 재판정 방지
  // WSET 모의고사 모드
  const [quizMode, setQuizMode] = useState("taste"); // "taste"(시음) | "exam"(모의고사)
  const [examSubject, setExamSubject] = useState("wine"); // wine | spirits
  const [examLevel, setExamLevel] = useState(1); // 1~3
  const [examStage, setExamStage] = useState("setup"); // setup | loading | taking | result
  const [examData, setExamData] = useState(null); // {questions, tip, ...}
  const [examIdx, setExamIdx] = useState(0); // 현재 문항
  const [examSel, setExamSel] = useState({}); // {문항index: 선택한 보기index}
  const [examLoading, setExamLoading] = useState(false);
  const [examFetchingMore, setExamFetchingMore] = useState(false); // 뒤 문항 백그라운드 로딩 중
  const [quizImageData, setQuizImageData] = useState(null); // 라벨 사진 base64
  const [quizImagePreview, setQuizImagePreview] = useState(null);
  const [quizData, setQuizData] = useState(null); // 백엔드 생성 결과
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizPlayers, setQuizPlayers] = useState(["me"]); // 참여자
  const [quizQIndex, setQuizQIndex] = useState(0); // 현재 문항
  const [quizAnswers, setQuizAnswers] = useState({}); // {playerKey: {qIndex: 선택}}
  const [quizScores, setQuizScores] = useState({}); // {playerKey: 점수}
  const [quizSelById, setQuizSelById] = useState({}); // 이 문항의 참여자별 선택 {playerKey: [..]}
  const quizRef = useRef(null);
  const resultRef = useRef(null); // 단일 분석 결과 위치
  const menuResultRef = useRef(null); // 메뉴판 결과 위치
  // 특정 참여자의 이 문항 선택 토글(아로마=다중, level=단일)
  function toggleQuizSel(player, q, val) {
    setQuizSelById((prev) => {
      const cur = prev[player] || [];
      let next;
      if (q.type === "aroma") {
        next = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
      } else {
        next = [val];
      }
      return { ...prev, [player]: next };
    });
  }

  function toggleQuizPlayer(k) {
    setQuizPlayers((prev) => {
      if (k === "common") return prev; // 퀴즈는 개인별 채점이라 '다같이' 미사용
      let next = prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k];
      if (next.length === 0) next = ["me"];
      return next;
    });
  }
  function quizPlayerLabel(k) { return (k === "me" || k === "나") ? myLabel : k; }

  // ===== WSET 모의고사 =====
  const EXAM_TOTAL = 10;      // 총 문항
  const EXAM_FIRST = 3;       // 먼저 받을 문항
  const EXAM_SEEN_KEY = "vinodiary:examSeen"; // 지난 회차 문제(주제·과목·레벨별)
  const EXAM_SEEN_MAX = 40;   // 회피 목록으로 넘길 최대 개수

  function examSeenKey(subject, level) { return subject + ":" + level; }
  function readExamSeen(subject, level) {
    try {
      const all = JSON.parse(localStorage.getItem(EXAM_SEEN_KEY) || "{}");
      const arr = all[examSeenKey(subject, level)];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  // 새로 출제된 문제를 누적 저장 — 다음 시험에서 같은 문제가 안 나오게
  function pushExamSeen(subject, level, questions) {
    try {
      const all = JSON.parse(localStorage.getItem(EXAM_SEEN_KEY) || "{}");
      const k = examSeenKey(subject, level);
      const prev = Array.isArray(all[k]) ? all[k] : [];
      const added = (questions || []).map((q) => q && q.q).filter(Boolean);
      all[k] = added.concat(prev.filter((x) => added.indexOf(x) < 0)).slice(0, EXAM_SEEN_MAX);
      localStorage.setItem(EXAM_SEEN_KEY, JSON.stringify(all));
    } catch (e) {}
  }
  async function startExam() {
    setExamLoading(true);
    setExamStage("loading");
    setExamFetchingMore(false);
    try {
      // 1차: 앞 3문항만 빠르게
      // 지난 회차에 나온 문제들을 회피 목록으로 함께 보낸다(같은 문제 반복 방지)
      const seen = readExamSeen(examSubject, examLevel);
      const r = await api({ action: "examQuiz", subject: examSubject, level: examLevel,
        count: EXAM_FIRST, avoid: seen });
      if (r.error) throw new Error(r.error);
      if (!r.questions || !r.questions.length) throw new Error("문제를 만들지 못했어요");
      pushExamSeen(examSubject, examLevel, r.questions);
      setExamData(r);
      setExamIdx(0);
      setExamSel({});
      setExamStage("taking");
      setExamLoading(false);
      // 2차: 나머지 문항을 백그라운드로 이어받기(앞 문제와 중복 회피)
      fetchMoreExam(r);
    } catch (e) {
      showToast("모의고사 생성 실패: " + String(e.message || e).slice(0, 60), "error");
      setExamStage("setup");
      setExamLoading(false);
    }
  }
  async function fetchMoreExam(firstBatch) {
    const need = EXAM_TOTAL - (firstBatch.questions ? firstBatch.questions.length : 0);
    if (need <= 0) return;
    setExamFetchingMore(true);
    try {
      const avoid = firstBatch.questions.map((q) => q.q).filter(Boolean)
        .concat(readExamSeen(examSubject, examLevel)).slice(0, 40);
      const r2 = await api({ action: "examQuiz", subject: examSubject, level: examLevel, count: need, avoid });
      if (r2 && r2.questions && r2.questions.length) {
        pushExamSeen(examSubject, examLevel, r2.questions);
        setExamData((prev) => {
          if (!prev) return prev;
          return { ...prev, questions: prev.questions.concat(r2.questions), tip: prev.tip || r2.tip };
        });
      }
    } catch (e) {
      // 뒤 문항 실패해도 앞 문항으로는 계속 진행 가능 — 조용히 무시하되 안내
      showToast("뒤 문항을 더 불러오지 못했어요(앞 문항으로 계속 가능)", "error");
    } finally {
      setExamFetchingMore(false);
    }
  }
  function examChoose(qi, oi) {
    if (examSel[qi] != null) return; // 이미 답한 문항은 고정
    setExamSel((prev) => ({ ...prev, [qi]: oi }));
  }
  function examNext() {
    // 목표 총 문항(EXAM_TOTAL) 기준. 마지막이면 결과로.
    if (examIdx < EXAM_TOTAL - 1) setExamIdx(examIdx + 1);
    else setExamStage("result");
  }
  function examScore() {
    if (!examData) return { correct: 0, total: 0 };
    let correct = 0;
    examData.questions.forEach((q, i) => { if (examSel[i] === q.answer) correct++; });
    return { correct, total: examData.questions.length };
  }
  function resetExam() {
    setExamStage("setup"); setExamData(null); setExamIdx(0); setExamSel({});
  }

  async function startQuiz() {
    const nm = quizWineInput.trim();
    if (!nm && !quizImageData) { showToast("와인·위스키 이름이나 라벨 사진을 넣어 주세요", "error"); return; }
    setQuizLoading(true);
    try {
      const r = await api({ action: "vinoQuiz", name: nm || undefined, imageData: quizImageData || undefined, kind: quizKind || undefined, subtype: quizSubtype || undefined });
      if (r.error) throw new Error(r.error);
      if (!r.questions || !r.questions.length) throw new Error("퀴즈를 만들지 못했어요");
      setQuizData(r);
      // 점수 초기화
      const sc = {}; quizPlayers.forEach((p) => (sc[p] = 0));
      setQuizScores(sc);
      setQuizAnswers({});
      setQuizQIndex(0); setQuizSelById({});
      setQuizStage("intro");
    } catch (e) {
      showToast("퀴즈 생성 실패: " + String(e.message || e).slice(0, 60), "error");
    } finally {
      setQuizLoading(false);
    }
  }

  // 현재 문항의 정답 판정
  function quizIsCorrect(q, sel) {
    if (!q) return false;
    if (q.type === "aroma") {
      const ans = Array.isArray(q.answer) ? [...q.answer].sort() : [];
      const cur = [...sel].sort();
      return ans.length === cur.length && ans.every((v, i) => v === cur[i]);
    }
    // level: 단일 값
    return sel.length === 1 && sel[0] === q.answer;
  }

  // 현재 참여자가 답 제출
  function submitQuizAnswer() {
    const q = quizData.questions[quizQIndex];
    // 이 문항에 대해 참여자 전원 채점
    setQuizAnswers((prevA) => {
      const na = { ...prevA };
      quizPlayers.forEach((p) => {
        const sel = quizSelById[p] || [];
        na[p] = { ...(na[p] || {}), [quizQIndex]: sel };
      });
      return na;
    });
    setQuizScores((prevS) => {
      const ns = { ...prevS };
      quizPlayers.forEach((p) => {
        const sel = quizSelById[p] || [];
        if (quizIsCorrect(q, sel)) ns[p] = (ns[p] || 0) + 1;
      });
      return ns;
    });
    const nextQ = quizQIndex + 1;
    if (nextQ < quizData.questions.length) {
      setQuizQIndex(nextQ); setQuizSelById({});
      setTimeout(() => { try { quizRef.current && quizRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 60);
    } else {
      setQuizStage("result");
    }
  }
  // 이 문항에 전원이 답했는지(제출 가능 여부)
  function allAnsweredThisQ() {
    return quizPlayers.every((p) => (quizSelById[p] || []).length > 0);
  }

  function resetQuiz() {
    setQuizStage("setup"); setQuizData(null); setQuizWineInput(""); setQuizKind(""); setQuizSubtype("");
    setQuizImageData(null); setQuizImagePreview(null);
    setQuizQIndex(0); setQuizSelById({}); setQuizScores({}); setQuizAnswers({});
  }

  // 셀러에서 퀴즈 시작
  function quizFromCellar(e) {
    setTab("quiz");
    setQuizWineInput(e.name || "");
    setQuizKind(e.kind || "");
    setQuizSubtype(e.subtype || "");
    setQuizImageData(null); setQuizImagePreview(e.image || null);
    setQuizStage("setup");
    showToast("'" + (e.name || "와인") + "'으로 퀴즈 준비", "done");
  }

  // 퀴즈 라벨 사진 선택(리사이즈)
  function onPickQuizImage(ev) {
    const file = ev.target && ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1600; let w = img.width, h = img.height;
        if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        setQuizImageData(dataUrl.split(",")[1]); setQuizImagePreview(dataUrl);
      };
      img.onerror = () => { setQuizImageData(reader.result.split(",")[1]); setQuizImagePreview(reader.result); };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    if (ev.target) ev.target.value = "";
  }
  const quizCameraRef = useRef(null);
  const quizFileRef = useRef(null);

  // 월드컵 상태
  const [wcCategory, setWcCategory] = useState(null); // champagne|white|red|whisky
  const [wcSource, setWcSource] = useState("mix");     // cellar|outside|mix
  const [wcSize, setWcSize] = useState(8);             // 4|8|16
  const [wcRound, setWcRound] = useState(null);        // 현재 라운드 후보 배열
  const [wcPair, setWcPair] = useState(0);             // 현재 맞대결 인덱스
  const [wcWinners, setWcWinners] = useState([]);      // 이번 라운드 승자들
  const [wcChampion, setWcChampion] = useState(null);  // 우승
  const [wcRunnerUp, setWcRunnerUp] = useState(null);  // 준우승
  const [wcLoading, setWcLoading] = useState(false);
  const fileRef = useRef(null);
  const cameraRef = useRef(null);
  const menuCameraRef = useRef(null);
  const menuFileRef = useRef(null);

  useEffect(() => {
    if (ready) refresh();
  }, [ready]);

  // 피드 탭을 처음 열 때 포스트 로드
  useEffect(() => {
    if (ready && tab === "feed" && posts === null) loadPosts();
  }, [ready, tab]);

  // 위시 항목이 담은 지 오래됐는지(60일+)
  // 술 이름이 셀러/위시에 이미 있는지 → 'cellar' | 'wishlist' | null
  function ownedStatus(name) {
    if (!name) return null;
    const q = ownedNorm(name);
    if (!q) return null;
    const hit = entries.find((e) => {
      const en = ownedKey(e);
      if (!en) return false;
      // 완전일치 또는 한쪽이 다른 쪽을 포함(표기 길이 차이 흡수)
      return en === q || (en.length >= 6 && q.includes(en)) || (q.length >= 6 && en.includes(q));
    });
    if (!hit) return null;
    return hit.status === "wishlist" ? "wishlist" : "cellar";
  }
  // 소유 상태 뱃지 컴포넌트
  function OwnedBadge({ name }) {
    const st = ownedStatus(name);
    if (!st) return null;
    return (
      <span style={{ display: "inline-block", marginLeft: 6, fontSize: 10, fontWeight: 700,
        padding: "2px 7px", borderRadius: 10, verticalAlign: "middle",
        background: st === "cellar" ? "#2A3A2A" : "#3A2F1A",
        color: st === "cellar" ? "#A8D8A8" : C.gold,
        border: `1px solid ${st === "cellar" ? "#3D5A3D" : C.goldDim}` }}>
        {st === "cellar" ? "✓ 셀러에 있음" : "✧ 위시리스트"}
      </span>
    );
  }

  function isOldWish(e) {
    if (!e.date) return false;
    const m = String(e.date).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const days = (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24);
    return days >= 60;
  }

  // 셀러 항목 정보 편집
  const [editEntry, setEditEntry] = useState(null); // 편집 중 항목 id
  const [editVals, setEditVals] = useState({ name: "", kind: "wine", subtype: "", nameKo: "" });
  function startEditEntry(e) {
    setEditEntry(e.id);
    setEditVals({ name: e.name || "", kind: e.kind || "wine", subtype: e.subtype || "", nameKo: e.nameKo || "" });
  }
  async function saveEditEntry(e) {
    const v = editVals;
    if (!v.name.trim()) { showToast("이름을 입력해 주세요", "error"); return; }
    // 화면 즉시 반영
    setEntries((prev) => prev.map((x) => x.id === e.id
      ? { ...x, name: v.name.trim(), kind: v.kind, subtype: v.subtype, nameKo: v.nameKo } : x));
    setEditEntry(null);
    await savingApi({ action: "setMeta", id: e.id, name: v.name.trim(), kind: v.kind, subtype: v.subtype, nameKo: v.nameKo }, "수정됐어요");
  }

  // 토스트: 저장 진행/완료/실패를 화면 하단에 잠깐 표시
  // 셀러 항목을 피드 포스트로 공유
  async function shareToFeed(e) {
    const isMe = true; // 셀러 항목은 내 기록 기준으로 공유
    const wine = {
      name: e.name, nameKo: e.nameKo || "", kind: e.kind, axes: e.axes || null,
      predictedScore: e.predictedScore ?? null,
      myScore: e.myScore ?? null, author: "me",
    };
    const post = {
      id: Date.now(),
      author: "me",
      date: kstNow(),
      image: e.image || "",
      text: e.note || (e.myScore != null ? `${e.name} — ${e.myScore}점` : e.name),
      wine,
    };
    await savingApi({ action: "addPost", post }, "피드에 공유했어요");
    setPosts((prev) => prev ? [post, ...prev] : prev);
  }

  const toastTimerRef = useRef(null);
  function showToast(msg, kind, action) {
    setToast({ msg, kind: kind || "done", action: action || null });
    // 이전 자동닫힘 타이머 취소 — 안 하면 직전 완료 토스트의 타이머가
    // 새로 뜬 로딩 토스트("상세 분석 중…" 등)까지 지워버림
    if (toastTimerRef.current) { clearTimeout(toastTimerRef.current); toastTimerRef.current = null; }
    // 에러는 문구를 읽을 시간이 필요해 조금 더 오래 유지
    if (kind !== "loading") {
      toastTimerRef.current = setTimeout(() => setToast(null), action && action.stay ? 30000 : action ? 6000 : (kind === "error" ? 4000 : 1800));
    }
  }
  // ---------- 백그라운드 작업 추적 ----------
  // 분석·추천·페어링이 도는 동안 다른 탭으로 가도 되게: 하단 탭에 진행(링)·완료(점) 표시,
  // 다른 탭에 있을 때 끝나면 '보기' 토스트, 앱이 뒤에 있으면 폰 알림.
  const [jobs, setJobs] = useState([]);
  const jobsRef = useRef([]);
  const [tabBadge, setTabBadge] = useState({});
  const tabRef = useRef(tab);
  useEffect(() => {
    tabRef.current = tab;
    setTabBadge((b) => (b[tab] ? { ...b, [tab]: false } : b));
  }, [tab]);
  function setJobsBoth(next) { jobsRef.current = next; setJobs(next); }
  // persist: {payload, ctx} — 주면 기기에 기록해 앱이 닫혀도 다음 실행 때 결과를 이어받는다
  function jobStart(kind, label, tabId, persist) {
    const id = newReqId();
    setJobsBoth([...jobsRef.current, { id, kind, label, tab: tabId }]);
    if (VD_SERVER_KEEPS === false && !oldServerWarnedRef.current) {
      oldServerWarnedRef.current = true;
      setTimeout(() => showToast("서버(Code.gs)가 구버전 — 앱을 나갔다 오면 작업이 처음부터 다시 돌 수 있어요", "error"), 50);
    }
    if (persist) {
      const all = readLS(JOBS_LS, []).filter((j) => j.id !== id);
      all.push({ id, kind, label, tab: tabId, at: Date.now(), payload: persist.payload, ctx: persist.ctx || {} });
      writeLS(JOBS_LS, all.slice(-6));
    }
    askNotifyOnce();
    return id;
  }
  // outcome: {ok, msg, scroll(ref)} 또는 null(조용히 종료). 두 번 불려도 한 번만 처리.
  function jobEnd(id, outcome) {
    if (VD_UNLOADING) return; // 닫히는 중 끊긴 요청 — 기기 기록 유지
    const job = jobsRef.current.find((j) => j.id === id);
    if (!job) return;
    setJobsBoth(jobsRef.current.filter((j) => j.id !== id));
    writeLS(JOBS_LS, readLS(JOBS_LS, []).filter((j) => j.id !== id));
    if (!outcome) return;
    if (tabRef.current !== job.tab) {
      if (outcome.ok) setTabBadge((b) => ({ ...b, [job.tab]: true }));
      showToast(outcome.msg, outcome.ok ? "done" : "error", { label: "보기", tab: job.tab, scroll: outcome.scroll });
    }
    notifyIfHidden(outcome.msg, job.tab);
  }
  function gotoJobTab(a) {
    setToast(null);
    if (a.run) { a.run(); return; }
    setTab(a.tab);
    if (a.scroll) setTimeout(() => {
      try { a.scroll.current && a.scroll.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
    }, 150);
  }
  // 알림을 눌러 들어오면 해당 탭으로 / 복귀·온라인 시 저장 대기열 전송
  const flushRef = useRef(null);
  useEffect(() => {
    const onMsg = (ev) => {
      const d = (ev && ev.data) || {};
      if (d.type === "vd-goto" && d.tab) setTab(d.tab);
      if (d.type === "vd-build" && d.build && d.build !== APP_BUILD) onNewBuild(d.build);
    };
    // 새 버전이 뒤에서 다 받아졌다. 막 열었고 아직 아무것도 안 눌렀으면 조용히 바꾸고, 쓰는 중이면 물어본다
    const onNewBuild = (build) => {
      let seen = "";
      try { seen = sessionStorage.getItem("vd:reloaded") || ""; } catch (e) {}
      if (!VD_TOUCHED && !document.hidden && Date.now() - VD_BOOT_AT < 15000 && seen !== build) {
        try { sessionStorage.setItem("vd:reloaded", build); } catch (e) {}
        flushEntriesCache(); location.reload(); return;
      }
      showToast("새 버전이 준비됐어요", "done", { label: "새로 열기", run: () => { flushEntriesCache(); location.reload(); }, stay: true });
    };
    try { navigator.serviceWorker && navigator.serviceWorker.addEventListener("message", onMsg); } catch (e) {}
    try {
      const m = /#tab=(\w+)/.exec(location.hash || "");
      if (m) { setTab(m[1]); history.replaceState(null, "", location.pathname + location.search); }
    } catch (e) {}
    const onBack = () => { if (!document.hidden && flushRef.current) flushRef.current(); };
    window.addEventListener("online", onBack);
    document.addEventListener("visibilitychange", onBack);
    return () => {
      try { navigator.serviceWorker && navigator.serviceWorker.removeEventListener("message", onMsg); } catch (e) {}
      window.removeEventListener("online", onBack);
      document.removeEventListener("visibilitychange", onBack);
    };
  }, []);
  // 이어받기 진행 상황 토스트
  useEffect(() => {
    const h = (ev) => { const d = (ev && ev.detail) || {}; if (d.msg) showToast(d.msg, d.kind || "loading"); };
    window.addEventListener("vd-status", h);
    return () => window.removeEventListener("vd-status", h);
  }, []);
  // 서버가 결과 보관을 지원하는지 확인(구버전이면 앱을 나갔다 오면 처음부터 다시 돌아감)
  const [serverKeeps, setServerKeeps] = useState(null);
  const oldServerWarnedRef = useRef(false);
  useEffect(() => {
    if (!ready) return;
    detectServer().then((v) => setServerKeeps(v)).catch(() => {});
  }, [ready]);
  // 지난 실행에서 끝나지 못한 작업 이어받기
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => { try { resumeJobs(); } catch (e) {} }, 400);
    return () => clearTimeout(t);
  }, [ready]);

  function saveName(name) {
    setUserName(name);
    try { localStorage.setItem(NAME_LS, name); } catch (e) {}
  }

  // 내 표시 이름(빈 값이면 "나")
  const myLabel = curProfile || "나";
  // 한 병 분석 메인 평가자(파생): "다 같이"면 본인, 아니면 첫 선택
  const analyzeMain = analyzeForMulti.includes("common") ? "me" : (analyzeForMulti[0] || "me");
  // "다 같이" 분석 시 상단 점수 = 평가자별 예측 점수의 평균(파생). 없으면 null.
  const isCommonAnalyze = analyzeForMulti.includes("common");
  const commonAvg = (isCommonAnalyze && raterScores && raterScores.length)
    ? Math.round(raterScores.reduce((sum, rs) => {
        var sc = Math.max(0, Math.min(100, Number(rs.score) || 0));
        return sum + sc;
      }, 0) / raterScores.length)
    : null;

  // 프로필 전환: 저장 후 데이터 다시 로드
  function switchProfile(p) {
    if (p === curProfile) { setProfileMenuOpen(false); return; }
    storeProfile(p);          // localStorage 먼저(이름이 취향 리포트의 setProfile과 겹쳐 저장이 안 되던 문제 수정)
    setCurProfileState(p);    // state
    setProfileMenuOpen(false);
    // 전환할 프로필의 캐시가 있으면 즉시 표시(없으면 빈 배열)
    setEntries(readEntriesCache(p) || []);
    setPosts(null); // posts는 null 허용(로딩 표시), 단 피드 렌더에서 가드됨
    setRaters([]);
    refresh(p);                 // 전환할 프로필을 명시적으로 전달
    if (tab === "feed") loadPosts(p);
    showToast(`'${p}' 프로필로 전환`, "done");
  }
  // 새 프로필 추가
  function addProfile() {
    const nm = window.prompt("새 프로필 이름을 입력하세요");
    if (!nm || !nm.trim()) return;
    const name = nm.trim();
    if (profiles.includes(name)) { switchProfile(name); return; }
    const next = [...profiles, name];
    setProfilesState(next);
    saveProfiles(next);
    switchProfile(name);
  }
  // 어떤 키가 '현재 프로필 본인'을 가리키는지 (me / 나 / 현재 프로필명)
  function isSelfKey(k) {
    return k === "me" || k === "나" || k === curProfile;
  }

  // 어디서나 친구 추가: 친구=프로필. 백엔드에 양방향 관계 저장(현재 프로필 ↔ 새 친구).
  function addFriend(onAdded) {
    const nm = window.prompt("추가할 사람 이름을 입력하세요 (친구이자 프로필이 됩니다)");
    if (!nm || !nm.trim()) return;
    const name = nm.trim();
    if (isSelfKey(name)) { showToast("그건 현재 프로필 본인이에요", "error"); return; }
    if (!raters.includes(name)) setRaters((prev) => [...prev, name]);
    if (!profiles.includes(name)) {
      const next = [...profiles, name];
      setProfilesState(next);
      saveProfiles(next);
    }
    // 양방향 친구 관계 저장: 현재 프로필 ↔ name
    api({ action: "addFriendLink", a: curProfile, b: name }).catch(() => {});
    showToast(`'${name}' 추가됨`, "done");
    if (onAdded) onAdded(name);
  }

  // Drive 이미지 표시 실패 시 다른 형식으로 폴백 후 그래도 실패하면 숨김
  // 산지 지도(앱이 SVG로 그림). 샴페인일 때만. 그 술 산지 마을이 검증 좌표에 있으면 별 표시.
  function imgFallback(ev) {
    const el = ev.target;
    const src = el.src || "";
    const m = src.match(/[-\w]{25,}/); // Drive 파일 ID 추출
    const id = m ? m[0] : null;
    if (!id) { el.style.display = "none"; return; }
    if (src.includes("lh3.googleusercontent.com")) {
      el.src = "https://drive.google.com/thumbnail?id=" + id + "&sz=w1000";
    } else if (src.includes("thumbnail")) {
      el.src = "https://drive.google.com/uc?export=view&id=" + id;
    } else {
      el.style.display = "none";
    }
  }

  // 포스트 목록 로드
  async function loadPosts(forProfile) {
    try {
      const r = await api({ action: "listPosts", owner: forProfile || curProfile });
      setPosts(Array.isArray(r.posts) ? r.posts : []);
    } catch (e) { setPosts([]); }
  }

  // 포스트 사진 선택(리사이즈)
  function onPickPostImage(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1600;
        let w = img.width, h = img.height;
        if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        setPostImageData(dataUrl.split(",")[1]);
        setPostImagePreview(dataUrl);
      };
      img.onerror = () => {
        setPostImageData(reader.result.split(",")[1]);
        setPostImagePreview(reader.result);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async function analyzePostWine() {
    if (!postWineName.trim() && !postImageData) {
      showToast("술 이름을 적거나 사진을 올려 주세요", "error"); return;
    }
    setPostWineLoading(true);
    try {
      const payload = { action: "analyze", forWhom: postAuthor };
      if (postWineName.trim()) payload.text = postWineName.trim();
      if (postImageData) payload.imageData = postImageData; // 사진 속 술 자동 인식
      const r = await api(payload);
      if (r.error) throw new Error(r.error);
      if (!r.name) throw new Error("술을 식별하지 못했어요");
      setPostWine(r);
      // 이름칸이 비어 있으면 인식된 이름 채움
      if (!postWineName.trim() && r.name) setPostWineName(r.name);
      // 가격이 비어 오면 별도 추정으로 보완(분석 탭과 동일)
      if (!(r.info && r.info.price)) {
        (async () => {
          try {
            const pr = await api({ action: "estimatePrice", name: r.name, kind: r.kind });
            if (pr && pr.price) {
              setPostWine((prev) => (prev && prev.name === r.name)
                ? { ...prev, info: { ...(prev.info || {}), price: pr.price, priceEst: true } }
                : prev);
            }
          } catch (e3) { /* 보완 실패는 분석에 영향 없음 */ }
        })();
      }
      // 셀러에 같은 술이 있으면 기록 불러오기
      mergeFromCellar(r);
    } catch (e) {
      // 실제 사유를 짧게 노출(진단·안내). 너무 길면 앞부분만.
      const msg = String(e && e.message ? e.message : e).slice(0, 80);
      showToast("분석 실패: " + msg, "error");
    } finally {
      setPostWineLoading(false);
    }
  }

  // 분석된 술이 셀러에 이미 있으면 점수·축을 가져옴
  // 이름으로 셀러/위시리스트에서 같은 술 찾기(정규화 매칭)
  // 셀러/위시의 특정 항목으로 이동: 탭·필터 전환 + 펼치기 + 스크롤
  function gotoCellarItem(item) {
    if (!item) return;
    const kind = item.status === "wishlist" ? "wishlist" : "all";
    const at = cellarList(entriesRef.current || [], kind, "", sortBy).findIndex((x) => x.id === item.id);
    setCellarShown((n) => Math.max(n, at + 8));
    setSearch("");
    setKindFilter(kind);
    setTab("cellar");
    setExpandedIds((prev) => new Set(prev).add(item.id));
    setCellarMatch(null);
    setTimeout(() => {
      try {
        const el = document.getElementById("cellar-item-" + item.id);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (e) {}
    }, 250);
  }

  function findInCellar(name) {
    if (!name) return null;
    const q = normNm(name);
    if (!q || q.length < 2) return null;
    const keys = cellarKeys;
    let hit = entries.find((e) => keys(e).some((k) => k === q));
    if (!hit) hit = entries.find((e) => keys(e).some((k) => k.includes(q) || q.includes(k)));
    return hit || null;
  }

  function mergeFromCellar(wine) {
    if (!wine || !wine.name) return;
    const q = wine.name.toLowerCase().replace(/\s+/g, "");
    const found = entries.find((e) => e.status !== "wishlist" &&
      (e.name || "").toLowerCase().replace(/\s+/g, "") === q);
    if (!found) return;
    const isMe = postAuthor === "me" || postAuthor === "나";
    const existingScore = isMe ? found.myScore : (found.scores ? found.scores[postAuthor] : null);
    if (existingScore != null) setPostWineScore(existingScore);
    // 셀러에 저장된 축이 있으면 그래프도 그걸로
    if (found.axes) setPostWine((prev) => prev ? { ...prev, axes: found.axes, _fromCellar: true } : prev);
    showToast("셀러에 있는 술이라 기록을 불러왔어요", "done");
  }
  function clearPostWine() {
    setPostWine(null); setPostWineName(""); setPostWineScore(null);
  }

  async function submitPost() {
    if (!postText.trim() && !postImageData && !postWine && !postWineName.trim()) {
      showToast("사진·글·술 중 하나는 넣어 주세요", "error"); return;
    }
    setPosting(true);
    try {
      let imageUrl = "";
      if (postImageData) {
        showToast("사진 올리는 중…", "loading");
        const up = await api({ action: "uploadPhoto", imageData: postImageData });
        if (up && up.ok && up.url) imageUrl = up.url;
      }
      const isMe = postAuthor === "me" || postAuthor === "나";
      const typedName = postWineName.trim();
      const entryId = Date.now() + 1;
      // 이름만 적고 분석은 안 한 경우: 셀러에 이미 있으면 그 기록과 연결만, 없으면 새로 기록(v1.69)
      const existing = (!postWine && typedName) ? findInCellar(typedName) : null;
      const linkId = existing && existing.status !== "wishlist" ? existing.id : null;
      const guessKind = guessKindFromName(typedName);
      // 술 정보(그래프용) — entryId로 셀러 기록과 연결
      const wine = postWine ? {
        name: postWine.name, nameKo: postWine.nameKo || "", kind: postWine.kind, axes: postWine.axes || null,
        predictedScore: postWine.predictedScore ?? null,
        myScore: postWineScore ?? null,
        author: postAuthor, entryId,
      } : typedName ? {
        name: typedName, nameKo: "", kind: guessKind, axes: null, predictedScore: null, myScore: null,
        author: postAuthor, entryId: linkId != null ? linkId : entryId,
      } : null;
      const post = {
        id: Date.now(),
        author: isMe ? "me" : postAuthor,
        date: kstNow(),
        image: imageUrl,
        text: postText.trim(),
        wine,
      };
      await savingApi({ action: "addPost", post }, "올렸어요");

      // 술 분석을 붙였으면 그 결과로 셀러에도 기록 — 저장 대기열 경유(전송 실패해도 기기에 남아 다시 보냄)
      if (postWine) {
        const entry = {
          id: entryId,
          date: kstNow(),
          name: postWine.name, nameKo: postWine.nameKo || "", kind: postWine.kind,
          resembles: safeStr(postWine.resembles || ""),
          predictedScore: postWine.predictedScore ?? null,
          reason: postWine.reason || "",
          myScore: isMe ? (postWineScore ?? null) : null,
          scores: (!isMe && postWineScore != null) ? { [postAuthor]: postWineScore } : {},
          image: imageUrl,
          status: "tasted",
          axes: postWine.axes || null,
          subtype: postWine.subtype || "",
          info: postWine.info || null,
          infoUncertain: postWine.infoUncertain || false,
          // v1.42: 피드 경로도 상세(프로파일·당신에게·페어링·서빙 팁)를 함께 저장.
          // analyze가 v1.33부터 상세를 함께 반환하는데 이 경로만 버리고 있었음.
          detail: pickDetail(postWine),
          companions: "", note: postText.trim(),
        };
        queueSave(entry, { doneMsg: "올렸어요 · 셀러에도 기록" });
      } else if (typedName && linkId != null) {
        showToast("올렸어요 · 셀러에 있는 술과 연결했어요", "done");
      } else if (typedName) {
        // 분석 없이 이름만: 셀러에 먼저 기록하고 그래프·정보는 뒤에서 채움
        const entry = {
          id: entryId, date: kstNow(), name: typedName, nameKo: "", kind: guessKind,
          resembles: "", predictedScore: null, reason: "", myScore: null, scores: {},
          image: imageUrl, status: "tasted", axes: null, subtype: "", info: null, infoUncertain: false,
          companions: "", note: postText.trim(), _fromPost: true,
        };
        queueSave(entry, { needDetail: { name: typedName, kind: guessKind }, mode: "post",
          doneMsg: "올렸어요 · 셀러에도 기록 — 그래프·정보는 잠시 후 채워져요" });
      }

      setComposing(false); setPostText(""); setPostImageData(null); setPostImagePreview(null);
      clearPostWine();
      loadPosts(); refresh();
    } catch (e) {
      showToast("올리기 실패", "error");
    } finally {
      setPosting(false);
    }
  }

  // 피드 글과 연결된 셀러 기록(entryId 우선, 없으면 이름으로)
  function postCellarEntry(p) {
    const w = p && p.wine;
    if (!w) return null;
    if (w.entryId != null) {
      const e = entries.find((x) => String(x.id) === String(w.entryId));
      if (e) return e;
    }
    const hit = w.name ? findInCellar(w.name) : null;
    return hit && hit.status !== "wishlist" ? hit : null;
  }
  function addPostToCellar(p, nameIn) {
    const w0 = p.wine || null;
    const name = String((w0 && w0.name) || nameIn || "").trim();
    if (!name) { showToast("술 이름을 적어 주세요", "error"); return; }
    const ex = findInCellar(name);
    let entryId;
    if (ex && ex.status !== "wishlist") {
      entryId = ex.id;
      showToast("셀러에 이미 있는 술이라 연결만 했어요", "done");
    } else {
      entryId = Date.now() + Math.floor(Math.random() * 1000);
      const kind = (w0 && w0.kind) || guessKindFromName(name);
      const byMe = !p.author || p.author === "me" || p.author === "나";
      const sc = w0 && w0.myScore != null ? w0.myScore : null;
      const entry = {
        id: entryId, date: p.date || kstNow(), name, nameKo: (w0 && w0.nameKo) || "", kind,
        resembles: "", predictedScore: w0 && w0.predictedScore != null ? w0.predictedScore : null, reason: "",
        myScore: byMe ? sc : null, scores: (!byMe && sc != null) ? { [p.author]: sc } : {},
        image: p.image || "", status: "tasted", axes: (w0 && w0.axes) || null, subtype: "",
        info: null, infoUncertain: false, companions: "", note: p.text || "",
        _fromPost: !(w0 && w0.axes), // 분석 안 된 이름이면 상세의 정식 이름·종류로 교체
      };
      queueSave(entry, { needDetail: { name, kind }, mode: "post",
        doneMsg: "셀러에 담았어요 — 그래프·정보는 잠시 후 채워져요" });
    }
    const wine = { ...(w0 || { name, nameKo: "", kind: guessKindFromName(name), axes: null,
      predictedScore: null, myScore: null, author: p.author || "me" }), entryId };
    setPosts((prev) => (prev || []).map((x) => (x.id === p.id ? { ...x, wine } : x)));
    setPostAdding(null); setPostAddName("");
    api({ action: "updatePost", post: { id: p.id, wine, owner: curProfile } }).catch(() => {});
  }

  const [pendingPostDelete, setPendingPostDelete] = useState(null);
  function removePost(id) {
    const target = (posts || []).find((p) => p.id === id);
    if (!target) return;
    setPosts((prev) => (prev || []).filter((p) => p.id !== id));
    const timer = setTimeout(() => {
      api({ action: "deletePost", id, owner: curProfile });
      setPendingPostDelete(null);
    }, 5000);
    setPendingPostDelete({ post: target, timer });
  }
  function undoPostDelete() {
    if (!pendingPostDelete) return;
    clearTimeout(pendingPostDelete.timer);
    setPosts((prev) => [pendingPostDelete.post, ...(prev || [])]);
    setPendingPostDelete(null);
  }

  // 편집 시작: 현재 값 채우기
  function startEditPost(p) {
    setEditingPost(p.id);
    setEditText(p.text || "");
    setEditAuthor((p.author === "me" || p.author === "") ? "me" : p.author);
    setEditImageData(undefined);
    setEditImagePreview(p.image || null);
  }
  function cancelEditPost() {
    setEditingPost(null); setEditText(""); setEditImageData(undefined); setEditImagePreview(null);
  }
  function onPickEditImage(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1600;
        let w = img.width, h = img.height;
        if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        setEditImageData(dataUrl.split(",")[1]);
        setEditImagePreview(dataUrl);
      };
      img.onerror = () => {
        setEditImageData(reader.result.split(",")[1]);
        setEditImagePreview(reader.result);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }
  async function saveEditPost(p) {
    setEditSaving(true);
    try {
      const isMe = editAuthor === "me" || editAuthor === "나";
      const patch = { id: p.id, author: isMe ? "me" : editAuthor, text: editText.trim(), owner: curProfile };
      // 사진: undefined=유지(보내지 않음), null=삭제, string=새 업로드
      if (editImageData === null) {
        patch.image = "";
      } else if (typeof editImageData === "string") {
        showToast("사진 올리는 중…", "loading");
        const up = await api({ action: "uploadPhoto", imageData: editImageData });
        if (up && up.ok && up.url) patch.image = up.url;
      }
      await savingApi({ action: "updatePost", post: patch }, "수정됐어요");
      // 화면 즉시 반영
      setPosts((prev) => (prev || []).map((x) => x.id === p.id
        ? { ...x, author: patch.author, text: patch.text,
            image: patch.hasOwnProperty("image") ? patch.image : x.image }
        : x));
      cancelEditPost();
    } catch (e) {
      showToast("수정 실패", "error");
    } finally {
      setEditSaving(false);
    }
  }

  // 친구 이름 변경(전 기록 반영)
  async function renameFriend(from) {
    const to = window.prompt(`'${from}'의 새 이름을 입력하세요`, from);
    if (!to || !to.trim() || to.trim() === from) return;
    showToast("이름 바꾸는 중…", "loading");
    try {
      await api({ action: "renameRater", from, to: to.trim() });
      showToast("이름을 바꿨어요", "done");
      refresh();
      loadPosts();
    } catch (e) {
      showToast("이름 변경 실패", "error");
    }
  }
  // 저장 계열 API를 토스트와 함께 호출
  async function savingApi(payload, doneMsg) {
    showToast("저장 중…", "loading");
    try {
      const r = await api(payload);
      if (r && r.error) throw new Error(r.error);
      showToast(doneMsg || "저장됨", "done");
      return r;
    } catch (e) {
      showToast("저장 실패 — 다시 시도해 주세요", "error");
      throw e;
    }
  }

  // 저장한 항목을 로컬 목록·캐시에 즉시 반영(낙관적 업데이트).
  // 서버 전체 재조회(refresh) 없이 화면을 바로 갱신 → 저장 체감 속도 개선.
  // 같은 id가 있으면 교체, 없으면 앞에 추가.
  function upsertLocal(entry) {
    if (!entry) return;
    setEntries((prev) => {
      const list = prev || [];
      const idx = list.findIndex((x) => x.id === entry.id);
      const next = idx >= 0
        ? list.map((x) => (x.id === entry.id ? { ...x, ...entry } : x))
        : [entry, ...list];
      queueEntriesCache(curProfile, next);
      return next;
    });
  }

  // ---------- 저장 대기열(아웃박스) ----------
  // 저장 버튼을 누르는 즉시 셀러에 반영하고, 상세 보강·사진 업로드·서버 저장은 뒤에서 처리.
  // 중간에 앱이 닫히거나 연결이 끊겨도 기기에 남겨 두었다가 복귀·다음 동기화 때 다시 보낸다.
  const outboxImgRef = useRef({});   // localStorage 용량 초과로 못 담은 사진(메모리 보관)
  const flushingRef = useRef(false);
  const flushAgainRef = useRef(false);
  const [outboxCount, setOutboxCount] = useState(() => readLS(OUTBOX_LS, []).length);
  const [flushing, setFlushing] = useState(false);
  function outboxRead() {
    return readLS(OUTBOX_LS, []).map((it) =>
      it.imageInMem ? { ...it, imageData: outboxImgRef.current[it.id] || "" } : it);
  }
  function outboxWrite(list) {
    if (!writeLS(OUTBOX_LS, list)) {
      const slim = list.map((it) => {
        if (!it.imageData) return it;
        outboxImgRef.current[it.id] = it.imageData;
        return { ...it, imageData: "", imageInMem: true };
      });
      writeLS(OUTBOX_LS, slim);
    }
    setOutboxCount(list.length);
  }
  function outboxHas(id) { return outboxRead().some((it) => String(it.id) === String(id)); }
  function outboxPatch(id, patch) {
    outboxWrite(outboxRead().map((it) => (String(it.id) === String(id) ? { ...it, ...patch } : it)));
  }
  function outboxRemove(id) {
    delete outboxImgRef.current[id];
    outboxWrite(outboxRead().filter((it) => String(it.id) !== String(id)));
  }
  // 대기 중 항목의 값 변경(재고·점수)은 대기열의 entry에 반영 → 저장 때 함께 전송. 대기 중이 아니면 false.
  function outboxPatchEntry(id, patch) {
    if (!outboxHas(id)) return false;
    outboxWrite(outboxRead().map((it) =>
      String(it.id) === String(id) ? { ...it, entry: { ...it.entry, ...patch } } : it));
    return true;
  }
  // 뒤늦게 받은 상세를 저장할 entry에 병합(화면에서 만든 값 우선)
  function mergeDetail(entry, d, mode) {
    if (!d || d.error) return entry;
    const e = { ...entry };
    e.detail = e.detail || pickDetail(d);
    e.axes = e.axes || d.axes || null;
    e.subtype = e.subtype || d.subtype || "";
    e.nameKo = e.nameKo || d.nameKo || "";
    e.info = (d.info || e.info) ? { ...(d.info || {}), ...(e.info || {}) } : null;
    if (d.infoUncertain && !entry.info) e.infoUncertain = true;
    if (mode === "menu") {
      if (d.resembles) e.resembles = safeStr(d.resembles);
      if (d.reason) e.reason = d.reason;
    }
    if (mode === "rec") {
      if (d.profile) e.reason = d.profile;
      if (e.predictedScore == null && d.predictedScore != null) e.predictedScore = d.predictedScore;
    }
    if (mode === "post") {
      if (entry._fromPost) {
        if (d.name) e.name = String(d.name);
        if (d.kind === "wine" || d.kind === "whisky") e.kind = d.kind;
      }
      if (d.profile && !e.reason) e.reason = d.profile;
      if (e.predictedScore == null && d.predictedScore != null) e.predictedScore = d.predictedScore;
    }
    delete e._fromPost;
    return e;
  }
  // opts: {needDetail:{name,kind}, mode, imageData, doneMsg}
  function queueSave(entry, opts) {
    const o = opts || {};
    const item = { id: entry.id, entry, owner: getProfile(), needDetail: o.needDetail || null,
      mode: o.mode || "", imageData: o.imageData || "", at: Date.now(), tries: 0 };
    outboxWrite([...outboxRead().filter((it) => String(it.id) !== String(entry.id)), item]);
    upsertLocal({ ...entry, _pending: true });
    if (o.doneMsg) showToast(o.doneMsg, "done");
    flushOutbox();
  }
  async function flushOutbox() {
    if (flushingRef.current) { flushAgainRef.current = true; return; }
    if (!getApiUrl() || !outboxRead().length) return;
    flushingRef.current = true;
    setFlushing(true);
    let firstFail = 0;
    try {
      for (const it of outboxRead()) {
        try {
          // 1) 상세 보강(없을 때만) 2) 사진 업로드 — 실패해도 저장은 진행
          let d = null, imgUrl = "";
          if (it.needDetail && !(it.entry && it.entry.detail)) {
            const nd = it.needDetail;
            try {
              d = detailCacheRef.current[nd.name] || await api({ action: "detail", name: nd.name, kind: nd.kind });
              if (d && !d.error) detailCacheRef.current[nd.name] = d; else d = null;
            } catch (e) { d = null; }
          }
          if (it.imageData && !(it.entry && it.entry.image)) {
            try {
              const up = await api({ action: "uploadPhoto", imageData: it.imageData });
              if (up && up.ok && up.url) imgUrl = up.url;
            } catch (e) {}
          }
          // 그 사이 사용자가 바꾼 값(재고 등)을 잃지 않게 최신 대기열 항목 기준으로 병합
          const cur = outboxRead().find((x) => String(x.id) === String(it.id));
          if (!cur) continue; // 그 사이 삭제됨
          let entry = cur.entry;
          if (d) entry = mergeDetail(entry, d, cur.mode);
          if (imgUrl) entry = { ...entry, image: imgUrl };
          outboxPatch(cur.id, { entry, needDetail: d ? null : cur.needDetail, imageData: imgUrl ? "" : cur.imageData });
          if (d || imgUrl) upsertLocal({ ...entry, _pending: true });
          const r = await api({ action: "save", entry, owner: cur.owner || undefined, reqId: "save-" + cur.id });
          if (r && r.error) throw new Error(r.error);
          const after = outboxRead().find((x) => String(x.id) === String(cur.id));
          outboxRemove(cur.id);
          if (!after) {
            // 전송 중에 삭제한 경우 → 서버에서도 지움
            api({ action: "delete", id: cur.id }).catch(() => {});
            continue;
          }
          // after.entry = 보낸 entry + 전송 중 사용자가 바꾼 값
          upsertLocal({ ...after.entry, _pending: false });
          const ae = after.entry;
          if ((Number(ae.stock) || 0) !== (Number(entry.stock) || 0))
            api({ action: "setStock", id: cur.id, stock: Number(ae.stock) || 0 }).catch(() => {});
          if (ae.status === "tasted" && entry.status !== "tasted")
            api({ action: "taste", id: cur.id, myScore: ae.myScore, date: ae.date }).catch(() => {});
          else if (ae.myScore !== entry.myScore && ae.myScore != null)
            api({ action: "setScore", id: cur.id, myScore: ae.myScore }).catch(() => {});
        } catch (e) {
          if (!it.tries) firstFail++;
          outboxPatch(it.id, { tries: (it.tries || 0) + 1 });
        }
      }
      if (firstFail) showToast(`저장 ${firstFail}건 전송 대기 — 연결되면 자동으로 다시 보내요`, "error");
    } finally {
      flushingRef.current = false;
      setFlushing(false);
      if (flushAgainRef.current) { flushAgainRef.current = false; setTimeout(() => flushRef.current && flushRef.current(), 0); }
    }
  }
  flushRef.current = flushOutbox;

  // 타임아웃+재시도 fetch. AbortController로 각 시도를 timeoutMs 후 중단하고 재시도.
  // 콜드스타트로 첫 요청이 느려도, 그 요청이 서버를 깨우므로 다음 시도가 빨라진다.
  async function fetchWithRetry(url, opts) {
    const tries = (opts && opts.tries) || 3;
    const base = (opts && opts.timeoutMs) || 30000;
    const onTry = opts && opts.onTry;
    let lastErr = null;
    for (let i = 0; i < tries; i++) {
      // 시도마다 대기를 늘린다(30s → 45s → 60s). 기록이 많거나 콜드스타트면
      // 20초 고정으로는 서버가 응답을 끝내기 전에 끊겨 계속 실패했음.
      const timeoutMs = base + i * 15000;
      if (onTry) { try { onTry(i + 1, tries); } catch (e2) {} }
      const ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
        if (timer) clearTimeout(timer);
        return await parseApiResponse(res); // HTML 오류 페이지도 사람이 읽는 메시지로
      } catch (e) {
        if (timer) clearTimeout(timer);
        lastErr = e;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, 1500));
      }
    }
    throw lastErr || new Error("서버 응답이 없어요");
  }

  async function refresh(forProfile) {
    const prof = forProfile || curProfile;
    setSyncing(true);
    try {
      const url = getApiUrl();
      // entries+people+friends를 한 번의 왕복으로 (백엔드 bootstrap)
      // 콜드스타트(첫 호출 수십초) 대비: 타임아웃 후 재시도. 첫 요청이 서버를 깨우고 재시도가 빠르게 성공.
      const _t0 = (typeof performance !== "undefined" ? performance.now() : Date.now());
      const bootUrl = url + "?action=bootstrap&owner=" + encodeURIComponent(prof);
      const r = await fetchWithRetry(bootUrl, { tries: 3, timeoutMs: 30000,
        onTry: (n, total) => { if (n > 1) setSyncTry(n + "/" + total); } });
      try {
        const _total = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - _t0);
        console.log("[sync] total=" + _total + "ms server=" + (r && r._serverMs != null ? r._serverMs : "?") + "ms entries=" + ((r && r.entries) ? r.entries.length : 0));
      } catch (e) {}
      if (getProfile() !== prof) return; // 받는 사이 프로필을 바꿨으면 버림
      if (r && r.error) throw new Error(r.error);
      const list0 = r.entries || [];
      // 저장 대기열 정리: 서버에 이미 있는 항목은 응답만 못 받은 것 → 완료 처리(중복 저장 방지),
      // 아직 없는 항목은 화면에 '전송 대기'로 계속 보이게 병합
      const ob = outboxRead();
      const serverIds = new Set(list0.map((x) => String(x.id)));
      ob.filter((it) => serverIds.has(String(it.id))).forEach((it) => outboxRemove(it.id));
      const pend = ob.filter((it) => !serverIds.has(String(it.id)) && (!it.owner || it.owner === prof))
        .map((it) => ({ ...it.entry, _pending: true }));
      const list = pend.length ? [...pend, ...list0] : list0;
      setEntries((prev) => keepSame(prev, list));
      queueEntriesCache(prof, list); // 다음 실행 즉시 표시용 캐시 갱신
      // 통합 사람 목록(전체 프로필 후보) — 폴백: 데이터의 scores 키
      let people = (r && r.people && r.people.length) ? r.people : [];
      if (!people.length) {
        const set = {};
        list.forEach((e) => { if (e.scores) Object.keys(e.scores).forEach((n) => (set[n] = true)); });
        people = Object.keys(set);
      }
      // 현재 프로필의 친구(양방향) — 폴백: scores 키
      let myFriends = (r && r.friends && r.friends.length) ? r.friends : [];
      if (!myFriends.length) {
        const s = {};
        list.forEach((e) => { if (e.scores) Object.keys(e.scores).forEach((n) => (s[n] = true)); });
        myFriends = Object.keys(s);
      }
      // 프로필 목록 = 통합 + 로컬 + 현재
      const allProfiles = Array.from(new Set([prof, ...getProfiles(), ...people])).filter(Boolean);
      setProfilesState(allProfiles);
      saveProfiles(allProfiles);
      // 친구 목록 = 현재 프로필의 친구에서 본인 제외
      const selfKeys = ["me", "나", prof].filter(Boolean);
      setRaters(myFriends.filter((p) => !selfKeys.includes(p)));
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      const isAbort = /abort|timeout|시간 초과/i.test(msg);
      setError(isAbort
        ? "동기화 시간이 초과됐어요. 잠시 후 다시 시도해 주세요."
        : "기록을 불러오지 못했어요: " + msg.slice(0, 60));
      // 분석 탭 등 에러 영역이 안 보이는 화면에서도 알 수 있게 토스트로도 알림
      showToast(isAbort ? "동기화 시간 초과 — 다시 시도해 주세요" : "동기화 실패", "error");
    } finally {
      setSyncing(false);
      setSyncTry("");
      // 동기화가 끝나면 남은 저장 대기열 전송(서버 목록과 대조한 뒤라 중복 위험 없음)
      setTimeout(() => flushRef.current && flushRef.current(), 300);
    }
  }

  function saveUrl() {
    if (!urlInput.startsWith("https://")) {
      setError("올바른 Web App URL을 입력하세요.");
      return;
    }
    localStorage.setItem(API_KEY_LS, urlInput.trim());
    setError(null);
    setReady(true);
  }

  function onPickImage(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // 가로 최대 1600px로 축소, JPEG 0.8로 재인코딩(용량↓ → 전송·분석 안정)
        const maxW = 1600;
        let w = img.width, h = img.height;
        if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        setImageData(dataUrl.split(",")[1]);
        setImagePreview(dataUrl);
      };
      img.onerror = () => {
        // 디코딩 실패 시 원본 사용(폴백)
        setImageData(reader.result.split(",")[1]);
        setImagePreview(reader.result);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async function onAnalyze() {
    if (!text && !imageData) {
      setError("사진을 올리거나 술에 대해 설명해 주세요.");
      return;
    }
    if (!imageData && text) {
      const isCommon0 = analyzeForMulti.includes("common");
      const rater0 = isCommon0 ? "common" : (analyzeForMulti[0] || "me");
      const h = findAnaHist(text, rater0);
      if (h && h.result) { restoreAnalysis(h); showToast("지난 분석을 불러왔어요", "done"); return; }
    }
    anaInputRef.current = imageData ? "" : String(text || "");
    setError(null);
    setCandLoading(true);
    setResult(null);
    setResultFromHist(null);
    setCandidates(null);
    const jid = jobStart("cand", "후보 찾는 중", "add");
    let outcome = null;
    try {
      const r = await api({ action: "analyzeCandidates", text, imageData, reqId: jid });
      if (!r || r.error) throw new Error((r && r.error) || "빈 응답");
      const list = (r.candidates || []).filter((c) => c && c.name);
      if (r.truncated && list.length) {
        showToast("후보가 많아 일부만 표시해요", "done");
      }
      if (list.length === 0) {
        setError("후보를 찾지 못했어요. 이름을 더 구체적으로 적어 보세요.");
        outcome = { ok: false, msg: "후보를 찾지 못했어요" };
      } else if (list.length === 1) {
        // 후보가 하나면 바로 상세 분석(분석 작업으로 이어짐)
        jobEnd(jid, null);
        setCandLoading(false);
        await analyzeOne(list[0].name, list[0].kind);
      } else {
        setCandidates(list);
        outcome = { ok: true, msg: `후보 ${list.length}개 — 골라 주세요`, scroll: candRef };
      }
    } catch (e) {
      setError(String(e && e.message ? e.message : "분석에 실패했어요. 다시 시도해 주세요."));
      console.error(e);
      outcome = { ok: false, msg: "분석 실패" };
    } finally {
      setCandLoading(false);
      jobEnd(jid, outcome);
    }
  }

  // 후보 하나를 골라 상세 분석
  function patchCritics(patch) {
    const next = { ...criticsRef.current, ...patch };
    criticsRef.current = next;
    setCritics(next);
    const keep = {};
    Object.keys(next).forEach((k) => {
      const v = next[k];
      if (v && v.scores) { const { refreshing, ...rest } = v; keep[k] = rest; }
    });
    writeLS(CRITIC_LS, keep);
  }
  // items: [{name, kind}] — 아직 모르는 술만 2개씩 묶어 서버에 조회(웹 검색은 느려서 병렬·백그라운드)
  async function fetchCritics(items, onProgress) {
    const need = [];
    (items || []).forEach((it) => {
      const k = it && criticKey(it.name);
      const cur = k && criticsRef.current[k];
      const stale = cur && cur.scores && !cur.imgChecked && !cur.refreshing;
      if (k && (!cur || stale) && !need.some((x) => criticKey(x.name) === k)) need.push(it);
    });
    (items || []).forEach((it) => {
      const cur = it && criticsRef.current[criticKey(it.name)];
      if (cur && cur.imgChecked) persistCritics(it.name, cur);
    });
    if (!need.length) return;
    const loading = {};
    need.forEach((it) => {
      const k = criticKey(it.name), cur = criticsRef.current[k];
      loading[k] = cur && cur.scores ? { ...cur, refreshing: true } : { loading: true };
    });
    patchCritics(loading);
    const chunks = [];
    for (let i = 0; i < need.length; i += 2) chunks.push(need.slice(i, i + 2));
    // 한 번에 3묶음까지만(셀러 일괄 채우기처럼 많을 때 서버·API 한도 보호)
    let nextIdx = 0, doneCnt = 0;
    const runChunk = async (ch) => {
      const patch = {};
      try {
        const r = await api({ action: "criticScores", items: ch.map((x) => ({ name: x.name, kind: x.kind || "" })) });
        if (!r || r.error) throw new Error((r && r.error) || "빈 응답");
        ch.forEach((x) => {
          const got = (r.results || {})[x.name];
          const k = criticKey(x.name), cur = criticsRef.current[k];
          if (!got || got.failed) {
            patch[k] = cur && cur.scores ? { ...cur, refreshing: false } : { error: true };
          } else {
            patch[k] = { scores: got.scores || [], image: got.image || "", imagePage: got.imagePage || "",
              imgChecked: true, at: Date.now() };
          }
        });
      } catch (e) {
        const unsupported = /unknown action/i.test(String(e && e.message));
        ch.forEach((x) => {
          const k = criticKey(x.name), cur = criticsRef.current[k];
          patch[k] = cur && cur.scores ? { ...cur, refreshing: false } : (unsupported ? { unsupported: true } : { error: true });
        });
      }
      patchCritics(patch);
      ch.forEach((x) => { const v = patch[criticKey(x.name)]; if (v && v.imgChecked) persistCritics(x.name, v); });
      doneCnt += ch.length;
      if (onProgress) { try { onProgress(doneCnt, need.length); } catch (e2) {} }
      // 분석 결과에도 붙여 둔다 → 지난 분석 기록·저장 시 함께 남음
      setResult((prev) => {
        if (!prev) return prev;
        const pk = criticKey(prev.name);
        const v = patch[pk] || (criticAliasRef.current[pk] ? patch[criticAliasRef.current[pk]] : undefined);
        if (!v || !v.scores) return prev;
        return { ...prev, critics: v.scores,
          bottle: v.imgChecked ? { image: v.image || "", page: v.imagePage || "" } : prev.bottle };
      });
    };
    const worker = async () => { while (nextIdx < chunks.length) { const ch = chunks[nextIdx++]; await runChunk(ch); } };
    await Promise.all([worker(), worker(), worker()]);
  }
  // 찾은 점수·사진을 같은 이름의 셀러 기록 info에 저장(시트 반영 → 다른 기기에서도 바로 보임, 재조회 없음)
  function persistCritics(name, v) {
    if (!v || !v.scores) return;
    const k = criticKey(name);
    (entriesRef.current || []).forEach((e) => {
      if (criticKey(e.name) !== k) return;
      const inf0 = e.info || {};
      const sameScores = JSON.stringify(inf0.critics || []) === JSON.stringify(v.scores || []);
      const sameImg = ((inf0.bottle && inf0.bottle.image) || "") === (v.image || "");
      if (inf0.criticsChecked && sameScores && sameImg) return;
      const info = { ...inf0, criticsChecked: true };
      if (v.scores.length) info.critics = v.scores; else delete info.critics;
      if (v.image) info.bottle = { image: v.image, page: v.imagePage || "" };
      upsertLocal({ ...e, info });
      if (outboxPatchEntry(e.id, { info })) return; // 아직 전송 대기 중이면 저장 때 함께
      api({ action: "setInfo", id: e.id, info }).catch(() => {});
    });
  }
  // 셀러 카드용: 기록에 저장된 값 우선, 없으면 이번에 조회한 값
  function cellarCritics(e) {
    const inf = e.info || {};
    if (inf.criticsChecked || (inf.critics && inf.critics.length) || inf.bottle) {
      const live = critics[criticKey(e.name)];
      if (live && live.loading) return live;
      return { scores: inf.critics || [], image: inf.bottle && inf.bottle.image, imagePage: inf.bottle && inf.bottle.page };
    }
    return critics[criticKey(e.name)] || null;
  }
  // 셀러 카드·리스트 사진: 내가 찍어 올린 사진 우선, 없거나 안 열리면 웹에서 찾은 병 사진
  function cellarPhoto(e, members) {
    const all = [e].concat(members || []);
    let web = null;
    for (const m of all) { const cc = cellarCritics(m); if (cc && cc.image) { web = cc; break; } }
    const mine = all.find((m) => m.image);
    if (mine) return { ...ownPhoto(mine.image), fallback: web };
    return web;
  }
  function cellarNeedsCritics(e) {
    const inf = e.info || {};
    return !inf.criticsChecked;
  }
  // 셀러 전체 일괄 채우기: 같은 이름은 한 번만 조회, 이미 조회해 둔 건 시트에만 저장
  async function fillCellarCritics() {
    const targets = (entriesRef.current || []).filter(cellarNeedsCritics);
    if (!targets.length) return;
    const byKey = {};
    targets.forEach((e) => { const k = criticKey(e.name); if (k && !byKey[k]) byKey[k] = { name: e.name, kind: e.kind }; });
    const uniq = Object.values(byKey);
    const known = uniq.filter((x) => { const c = criticsRef.current[criticKey(x.name)]; return c && c.imgChecked; });
    known.forEach((x) => persistCritics(x.name, criticsRef.current[criticKey(x.name)]));
    const todo = uniq.filter((x) => !known.includes(x));
    if (!todo.length) { showToast("평론가 점수·사진 채우기 완료", "done"); return; }
    const jid = jobStart("fill", "평론가 점수·사진 채우기", "cellar");
    setCriticFillProg({ done: 0, total: todo.length });
    try {
      await fetchCritics(todo, (d, t) => setCriticFillProg({ done: d, total: t }));
    } finally {
      setCriticFillProg(null);
      const got = todo.filter((x) => { const c = criticsRef.current[criticKey(x.name)]; return c && c.imgChecked; });
      const nScore = got.filter((x) => (criticsRef.current[criticKey(x.name)].scores || []).length).length;
      const nImg = got.filter((x) => criticsRef.current[criticKey(x.name)].image).length;
      const msg = `${got.length}종 확인 · 점수 ${nScore}종 · 사진 ${nImg}종`;
      showToast(msg, "done");
      jobEnd(jid, { ok: true, msg: "평론가 점수·사진 채우기 완료 · " + msg });
    }
  }
  function critEntry(map, name) {
    const k = criticKey(name);
    return map[k] || (criticAliasRef.current[k] ? map[criticAliasRef.current[k]] : undefined);
  }
  function retryCritics(name, kind) {
    const k = criticKey(name), ak = criticAliasRef.current[k];
    const patch = { [k]: undefined };
    if (ak) { patch[ak] = undefined; delete criticAliasRef.current[k]; }
    const next = { ...criticsRef.current, ...patch };
    Object.keys(patch).forEach((x) => delete next[x]);
    criticsRef.current = next; setCritics(next);
    fetchCritics([{ name, kind }]);
  }
  function criticsFor(name, fallback, bottle) {
    const c = critEntry(critics, name);
    if (c && !c.loading) return c;
    if ((fallback && fallback.length) || (bottle && bottle.image))
      return { scores: fallback || [], image: bottle && bottle.image, imagePage: bottle && bottle.page };
    return c || null;
  }
  // 저장할 info에 확인된 평론가 점수 포함
  function infoWithCritics(info, name, fallback) {
    const c = critEntry(criticsRef.current, name);
    const cs = (c && c.scores && c.scores.length) ? c.scores : (fallback && fallback.length ? fallback : null);
    let out = cs ? { ...(info || {}), critics: cs } : info;
    if (c && c.image) out = { ...(out || {}), bottle: { image: c.image, page: c.imagePage || "" } };
    if (c && c.imgChecked) out = { ...(out || {}), criticsChecked: true };
    return out;
  }

  // 기록에서 결과 복원(API 호출 없음)
  function restoreAnalysis(h) {
    anaMetaRef.current = null; // 복원 직후 effect가 at을 갱신하지 않게
    setError(null); setCandidates(null); setResultSaved(null); setStockOnSave(0);
    if (h.rater) setAnalyzeForMulti([h.rater]);
    setRaterScores(h.raterScores || null);
    setResult(h.result);
    setResultFromHist(h.at || null);
    if (h.result && h.result.name) {
      if (!criticsRef.current[criticKey(h.result.name)] && ((h.result.critics && h.result.critics.length) || h.result.bottle)) {
        patchCritics({ [criticKey(h.result.name)]: { scores: h.result.critics || [],
          image: (h.result.bottle && h.result.bottle.image) || "", imagePage: (h.result.bottle && h.result.bottle.page) || "",
          imgChecked: !!h.result.bottle, at: h.at || Date.now() } });
      }
      fetchCritics([{ name: h.result.name, kind: h.result.kind }]);
      if (h.result.profile || h.result.forYou || h.result.pairing || h.result.serving)
        detailCacheRef.current[h.result.name] = detailCacheRef.current[h.result.name] || h.result;
      try { const m = findInCellar(h.result.name); setCellarMatch(m || null); } catch (e) { setCellarMatch(null); }
    }
    setTimeout(() => { try { resultRef.current && resultRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 80);
  }

  async function analyzeOne(name, kind, opts) {
    const force = !!(opts && opts.force);
    {
      const isCommon0 = analyzeForMulti.includes("common");
      const rater0 = isCommon0 ? "common" : (analyzeForMulti[0] || "me");
      const h = force ? null : findAnaHist(name, rater0);
      if (h && h.result) {
        restoreAnalysis(h);
        showToast("지난 분석을 불러왔어요", "done");
        return;
      }
    }
    const isCommon = analyzeForMulti.includes("common");
    const mainRater = isCommon ? "common" : (analyzeForMulti[0] || "me");
    const payload = { action: "analyze", text: name + (kind ? " (" + kind + ")" : ""), forWhom: mainRater };
    const ctx = { name, kind, mainRater, isCommon, multi: analyzeForMulti.slice(), input: anaInputRef.current };
    anaInputRef.current = "";
    const jid = jobStart("analyze", "분석 · " + shortName(name), "add", { payload, ctx });
    beginAnalyzeUI();
    // 평론가 점수·병 사진은 분석과 동시에 찾기 시작 — 분석 결과가 뜰 때쯤 같이 준비되게
    fetchCritics([{ name, kind }]);
    try {
      const r = await api({ ...payload, reqId: jid });
      if (!r || r.error) throw new Error((r && r.error) || "빈 응답");
      await applyAnalyzeResult(r, ctx, jid);
    } catch (e) {
      setError(String(e && e.message ? e.message : "분석에 실패했어요. 다시 시도해 주세요."));
      console.error(e);
      jobEnd(jid, { ok: false, msg: "분석 실패 · " + shortName(name) });
    } finally {
      setAnalyzing(false);
    }
  }
  function beginAnalyzeUI() {
    setResultFromHist(null);
    setError(null);
    setAnalyzing(true);
    setResult(null);
    setResultSaved(null);
    setStockOnSave(0);
    setCellarMatch(null);
    setCandidates(null);
    setRaterScores(null);
  }
  // 분석 응답을 화면에 적용(정상 완료·앱 재실행 후 이어받기 공통)
  async function applyAnalyzeResult(r, ctx, jid) {
    const { name, kind, mainRater, isCommon } = ctx;
    const multi = ctx.multi || [mainRater];
    anaMetaRef.current = { rater: mainRater, asked: name, input: ctx.input || "", kind: r.kind || kind, at: Date.now() };
    setResult(r);
    {
      // 결과 이름이 후보 이름과 다르면, 이미 찾고 있는(찾은) 후보 이름 결과를 그대로 연결 — 중복 검색 없음
      const rk = criticKey(r.name || name), ck = criticKey(name);
      if (rk && ck && rk !== ck && criticsRef.current[ck] && !criticsRef.current[rk]) {
        criticAliasRef.current[rk] = ck;
        const v = criticsRef.current[ck];
        if (v && v.scores) setResult((prev) => (prev && prev.name === r.name ? { ...prev, critics: v.scores,
          bottle: v.imgChecked ? { image: v.image || "", page: v.imagePage || "" } : prev.bottle } : prev));
      } else {
        fetchCritics([{ name: r.name || name, kind: r.kind || kind }]);
      }
    }
    // 분석 완료: 결과 위치로 스크롤 + 완료 알림(다른 탭이면 '보기' 토스트·앱 밖이면 폰 알림)
    showToast("분석 완료", "done");
    jobEnd(jid, { ok: true, msg: "분석 완료 · " + shortName(r.name || name), scroll: resultRef });
    // 가격이 비어 오면 별도 추정으로 보완 — 화면에 가격이 항상 뜨도록
    if (!(r.info && r.info.price)) {
      (async () => {
        try {
          const pr = await api({ action: "estimatePrice", name: r.name || name, kind: r.kind || kind });
          if (pr && pr.price) {
            setResult((prev) => (prev && prev.name === r.name)
              ? { ...prev, info: { ...(prev.info || {}), price: pr.price, priceEst: true } }
              : prev);
          }
        } catch (e3) { /* 보완 실패는 분석 결과에 영향 없음 */ }
      })();
    }
    // 상세(프로파일·당신에게·페어링·서빙)가 안 왔으면 지금 미리 받아둔다.
    if (!(r.profile || r.forYou || r.pairing || r.serving)) {
      (async () => {
        try {
          const d = await api({ action: "detail", name: r.name || name, kind: r.kind || kind });
          if (d && !d.error) {
            detailCacheRef.current[r.name] = d;
            setResult((prev) => (prev && prev.name === r.name)
              ? { ...prev,
                  profile: prev.profile || d.profile, forYou: prev.forYou || d.forYou,
                  pairing: prev.pairing || d.pairing, serving: prev.serving || d.serving,
                  axes: prev.axes || d.axes || null,
                  info: { ...(d.info || {}), ...(prev.info || {}) } }
              : prev);
          }
        } catch (e4) { /* 실패해도 저장 시 재시도됨 */ }
      })();
    }
    setTimeout(() => { try { resultRef.current && resultRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 80);
    // 이미 셀러/위시에 있는 술인지 확인
    try { const m = findInCellar(r.name); setCellarMatch(m || null); } catch (e) { setCellarMatch(null); }
    if (isCommon) {
      // "다 같이": 본인(me) + 친구 전원이 각각 이 술을 몇 점일지 나란히. common(가상 평가자)은 표시하지 않음.
      const everyone = ["me"].concat(raters);
      try {
        const sr = await api({ action: "scoreForRaters",
          name: r.name || name, kind: r.kind || kind, raters: everyone });
        const scores = (sr && sr.scores) ? sr.scores : [];
        setRaterScores(scores);
      } catch (e2) { /* 비교 실패는 메인 결과에 영향 없음 */ }
    } else {
      // 개별 선택: 첫 선택이 메인, 나머지는 비교. 본인 별칭 중복 제외.
      const mainIsSelf = isSelfKey(mainRater);
      const others = multi.filter((x) => {
        if (x === "common") return false;
        if (x === mainRater) return false;
        if (mainIsSelf && isSelfKey(x)) return false;
        return true;
      });
      if (others.length > 0) {
        try {
          const sr = await api({ action: "scoreForRaters",
            name: r.name || name, kind: r.kind || kind, raters: others });
          const otherScores = (sr && sr.scores) ? sr.scores : [];
          // 메인 평가자(위 분석 점수)를 비교 맨 앞에 직접 추가
          const mainEntry = {
            rater: mainRater,
            score: r.predictedScore,
            why: r.resembles || "",
            confidence: r.confidence || "medium",
          };
          setRaterScores([mainEntry, ...otherScores]);
        } catch (e2) { /* 비교 실패는 메인 결과에 영향 없음 */ }
      }
    }
  }

  // 지난 실행에서 끝나지 못한 작업(앱 종료·새로고침) 이어받기.
  // 신버전 서버는 보관해 둔 결과를 바로 돌려주고, 구버전이면 같은 요청을 다시 보낸다(사진 작업 제외).
  function resumeJobs() {
    const now = Date.now();
    const live = readLS(JOBS_LS, []).filter((j) => now - (j.at || 0) < 20 * 60 * 1000);
    writeLS(JOBS_LS, live);
    live.forEach((j) => { if (!jobsRef.current.some((x) => x.id === j.id)) resumeOne(j); });
  }
  async function resumeOne(j) {
    setJobsBoth([...jobsRef.current, { id: j.id, kind: j.kind, label: j.label, tab: j.tab }]);
    const ctx = j.ctx || {};
    if (j.kind === "analyze") { setAnalyzeMode("single"); if (ctx.multi) setAnalyzeForMulti(ctx.multi); beginAnalyzeUI(); }
    if (j.kind === "menu") { setAnalyzeMode("menu"); setMenuLoading(true); }
    if (j.kind === "rec") { setRecFor(ctx.forWhom || "me"); setRecCondition(ctx.cond || ""); setRecLoading(true); }
    if (j.kind === "pair") { setFoodText(ctx.food || ""); setPairOnlyStock(!!ctx.onlyStock); setFoodLoading(true); }
    showToast("이전 작업 이어받는 중 · " + j.label, "loading");
    let r = null;
    try {
      const st = await jobResultOnce(j.id);
      if (st._status === "done") r = st.data;
      else if (st._status === "running") r = await pollJob(j.id);
      else if (j.payload && !(j.payload.imgCount > 0)) {
        const pl = { ...j.payload }; delete pl.imgCount;
        if (VD_SERVER_KEEPS !== true) showToast("앱이 닫혀 결과가 없어 처음부터 다시 요청해요 · " + j.label, "loading");
        r = await api({ ...pl, reqId: j.id });
      }
    } catch (e) { r = null; }
    try {
      if (!r || r.error) throw new Error("끊김");
      showToast("결과를 받아왔어요 · " + j.label, "done"); // 적용 단계의 완료·'보기' 토스트가 있으면 그게 덮음
      if (j.kind === "analyze") await applyAnalyzeResult(r, ctx, j.id);
      else if (j.kind === "menu") applyMenuResult(r, j.id);
      else if (j.kind === "rec") applyRecs(r, ctx, j.id);
      else if (j.kind === "pair") applyPairResult(r, ctx, j.id);
      else jobEnd(j.id, null);
    } catch (e) {
      jobEnd(j.id, null);
      showToast("앱이 닫혀 '" + j.label + "' 작업이 끊겼어요 — 다시 실행해 주세요", "error");
    } finally {
      if (j.kind === "analyze") setAnalyzing(false);
      if (j.kind === "menu") setMenuLoading(false);
      if (j.kind === "rec") setRecLoading(false);
      if (j.kind === "pair") setFoodLoading(false);
    }
  }

  async function runMenuAnalyze() {
    const imgs = menuImages.length ? menuImages : (imageData ? [imageData] : []);
    if (!text && !imgs.length) {
      setError("메뉴판·매대 사진을 올리거나 목록을 적어 주세요.");
      return;
    }
    setError(null);
    setMenuLoading(true);
    setMenuResult(null);
    setMenuDone({});
    const fw = menuFor.includes("common") ? "common"
      : (menuFor.length === 1 ? menuFor[0] : menuFor);
    // 사진은 기기에 남기지 않음(용량) — 이어받기는 서버 보관 결과로만, 텍스트만이면 재전송 가능
    const jid = jobStart("menu", "메뉴판 분석", "add",
      { payload: { action: "analyzeMenu", text, forWhom: fw, imgCount: imgs.length }, ctx: {} });
    try {
      const r = await api({ action: "analyzeMenu", text, images: imgs, forWhom: fw, reqId: jid });
      applyMenuResult(r, jid);
    } catch (e) {
      setError("메뉴판 분석 실패: " + (e.message || "다시 시도해 주세요") + (imageData ? " (사진이 크면 일부만 보이게 잘라 다시 시도)" : ""));
      console.error(e);
      jobEnd(jid, { ok: false, msg: "메뉴판 분석 실패" });
    } finally {
      setMenuLoading(false);
    }
  }
  function applyMenuResult(r, jid) {
    if (!r || r.error) throw new Error((r && r.error) || "빈 응답");
    if (!r.items || r.items.length === 0) {
      setError("사진에서 술을 읽지 못했어요. 더 선명하게 찍거나 리스트를 텍스트로 붙여넣어 보세요.");
      jobEnd(jid, { ok: false, msg: "메뉴판에서 술을 읽지 못했어요" });
      return;
    }
    setMenuResult(r);
    // 메뉴판 분석 완료: 결과 위치로 스크롤 + 완료 알림
    showToast(r.items.length + "종 분석 완료", "done");
    jobEnd(jid, { ok: true, msg: "메뉴판 " + r.items.length + "종 분석 완료", scroll: menuResultRef });
    setTimeout(() => { try { menuResultRef.current && menuResultRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 80);
  }

  // 값 안에 AI가 넣어온 "추정" 표기를 제거(표시 시 UI가 한 번만 붙임).
  // 변형 대응: (추정), (추정치), (추정가), (추정, ~), 끝에 붙은 '추정'/'추정치' 단어 등
  function stripEst(v) {
    return String(v || "")
      .replace(/\(\s*추정[^)]*\)/g, "")
      .replace(/(^|\s)추정[치가]?\s*$/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  function fmtDW(v) { return stripEst(v); }

  // 가격 표시 문자열: 메뉴판 실측(priceEst===false)만 그대로, 나머지는 "(추정)" 부착
  function priceLabel(inf) {
    if (!inf || !inf.price) return null;
    var p = inf.priceEst === false ? String(inf.price).trim() : stripEst(inf.price);
    if (!p) return null;
    return p + (inf.priceEst === false ? "" : " (추정)");
  }

  // v1.76: 찾기는 맨 위 공용 함수(searchMatch)로 — 한글 표기 차이(찰스 하이직/샤를 에드시크)까지 같은 것으로 본다.
  // KO_ALIAS(한글→영문 품종·지역)는 그대로 쓰고, 생산자 표기는 NAME_VARIANTS에서 맞춘다.
  function searchHay(e) { return searchHayOf(e); }
  function matchSearch(e, raw) { return searchMatch(e, raw, KO_ALIAS); }

  // detail 응답에서 저장용 상세 필드 구성(프로파일/당신에게/페어링/서빙 팁)
  function pickDetail(d) {
    if (!d || d.error) return null;
    const t = {};
    ["profile", "forYou", "pairing", "serving"].forEach((k) => { if (d[k]) t[k] = d[k]; });
    return Object.keys(t).length ? t : null;
  }

  // 메뉴판 결과의 한 항목을 위시리스트/셀러로 저장
  function saveMenuItem(item, status) {
    // 상세를 안 열어봤으면 저장은 즉시 하고, 상세는 뒤에서 받아 함께 저장
    const d = menuDetail[item.name] && !menuDetail[item.name].error ? menuDetail[item.name]
      : detailCacheRef.current[item.name] || null;
    const entry = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      date: kstNow(),
      name: item.name, kind: item.kind,
      resembles: safeStr((d && d.resembles) || item.why || ""),
      predictedScore: item.predictedScore ?? null,
      reason: (d && d.reason) || item.why || "",
      myScore: null, image: "",
      status: status || "wishlist",
      axes: (d && d.axes) || null,
      subtype: (d && d.subtype) || item.subtype || "",
      nameKo: (d && d.nameKo) || item.nameKo || "",
      info: (() => {
        const base = (d && d.info) ? { ...d.info } : {};
        if (item.price) { base.price = item.price; base.priceEst = false; }
        return Object.keys(base).length ? base : null;
      })(),
      detail: pickDetail(d),
    };
    queueSave(entry, { needDetail: d ? null : { name: item.name, kind: item.kind }, mode: "menu",
      doneMsg: status === "tasted" ? "셀러에 저장됨" : "위시리스트에 담음" });
    setMenuDone((prev) => ({ ...prev, [item.name]: status || "wishlist" }));
  }

  function saveResult(score, status) {
    const isMe = analyzeMain === "me" || analyzeMain === "나";
    // v1.33: analyze가 상세(profile/forYou/pairing/serving)까지 한 번에 반환 —
    // 이미 있으면 detail을 다시 부르지 않는다. 없으면 저장은 즉시, 상세·사진 업로드는 뒤에서.
    const det = (result.profile || result.forYou || result.pairing || result.serving)
      ? result : (detailCacheRef.current[result.name] || null);
    const entry = {
      id: Date.now(),
      date: kstNow(),
      name: result.name,
      kind: result.kind,
      resembles: safeStr(result.resembles),
      // "다 같이" 분석은 평가자 평균을 예측 점수로 저장(상단 표시와 일치). 아니면 개별 예측치.
      predictedScore: (commonAvg != null ? commonAvg : result.predictedScore),
      reason: result.reason,
      myScore: isMe ? (score ?? null) : null,
      scores: (!isMe && score != null) ? { [analyzeMain]: score } : {},
      image: "",
      status: status || "tasted",
      axes: result.axes || (det && det.axes) || null,
      subtype: result.subtype || "",
      nameKo: result.nameKo || "",
      info: infoWithCritics(result.info || (det && det.info) || null, result.name, result.critics),
      infoUncertain: result.infoUncertain || false,
      detail: pickDetail(det),
      stock: Number(stockOnSave) || 0,
      companions: companions.trim(),
      note: note.trim(),
    };
    queueSave(entry, { needDetail: det ? null : { name: result.name, kind: result.kind }, mode: "result",
      imageData: imageData || "", doneMsg: status === "wishlist" ? "위시리스트에 담음" : "저장됨" });
    // 결과 화면 유지 — 저장 후에도 계속 볼 수 있게. 새 분석 시작 시 리셋됨.
    setResultSaved({ status: entry.status, stock: entry.stock });
  }

  // 추천 술을 셀러/위시리스트로 저장
  function saveFromRec(rec, myScore, status) {
    const found = recDetail[rec.name] && !recDetail[rec.name].error ? recDetail[rec.name]
      : detailCacheRef.current[rec.name] || null;
    const d = found || {};
    const entry = {
      id: Date.now(),
      date: kstNow(),
      name: rec.name,
      kind: rec.kind,
      resembles: safeStr(rec.why || ""),
      predictedScore: rec.predictedScore ?? d.predictedScore ?? null,
      reason: d.profile || rec.why || "",
      myScore: myScore ?? null,
      image: "",
      status: status || "tasted",
      axes: d.axes || null,
      subtype: d.subtype || rec.subtype || "",
      nameKo: rec.nameKo || d.nameKo || "",
      info: infoWithCritics(d.info || null, rec.name),
      infoUncertain: d.infoUncertain || false,
      detail: pickDetail(found),
    };
    queueSave(entry, { needDetail: found ? null : { name: rec.name, kind: rec.kind }, mode: "rec",
      doneMsg: status === "wishlist" ? "위시리스트에 담음" : "셀러에 저장됨" });
    // 이 추천 카드를 '처리됨'으로 표시
    setRecDone((prev) => ({ ...prev, [rec.name]: { status: status || "tasted", score: myScore ?? null } }));
  }

  async function setScore(id, score) {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, myScore: score } : e)));
    if (outboxPatchEntry(id, { myScore: score })) { showToast("점수 저장됨", "done"); return; }
    await savingApi({ action: "setScore", id, myScore: score }, "점수 저장됨");
  }

  // 기존 기록의 특성 막대를 생성(detail 호출 → axes 추출 → 시트 저장)
  // 실물 셀러 재고 입출고: 낙관적 반영 후 백엔드 저장(실패 토스트)
  function adjustStock(e, delta) {
    const next = Math.max(0, (Number(e.stock) || 0) + delta);
    upsertLocal({ ...e, stock: next });
    if (outboxPatchEntry(e.id, { stock: next })) return; // 아직 전송 대기 중이면 저장 때 함께 반영
    api({ action: "setStock", id: e.id, stock: next }).then((r) => {
      if (r && r.error) throw new Error(r.error);
    }).catch(() => showToast("재고 저장 실패 — 네트워크 확인", "error"));
  }

  // 가격 없는 기록을 순차로 추정해 채움 (백엔드 estimatePrice + setInfo)
  async function fillPrices() {
    const targets = entries.filter((e) => !(e.info && e.info.price));
    if (!targets.length) return;
    setPriceFillProg({ done: 0, total: targets.length });
    let done = 0;
    for (const e of targets) {
      try {
        const r = await api({ action: "estimatePrice", name: e.name, kind: e.kind });
        if (r && r.price) {
          const info = { ...(e.info || {}), price: r.price, priceEst: true };
          await api({ action: "setInfo", id: e.id, info });
          upsertLocal({ ...e, info });
        }
      } catch (err) { /* 개별 실패는 건너뜀 */ }
      done += 1;
      setPriceFillProg({ done, total: targets.length });
    }
    setPriceFillProg(null);
    showToast("가격 채우기 완료", "ok");
  }

  async function analyzeAxes(entry) {
    setAxesLoading(entry.id);
    try {
      const d = await api({ action: "detail", name: entry.name, kind: entry.kind });
      const patch = {};
      if (d && d.axes) patch.axes = d.axes;
      // 예측 점수가 비어있으면 함께 채움
      if (d && d.predictedScore != null && entry.predictedScore == null) {
        patch.predictedScore = d.predictedScore;
      }
      if (Object.keys(patch).length) {
        setEntries((prev) => prev.map((x) => (x.id === entry.id ? { ...x, ...patch } : x)));
        if (patch.axes) await api({ action: "setAxes", id: entry.id, axes: patch.axes });
        if (patch.predictedScore != null) await api({ action: "setPredicted", id: entry.id, predictedScore: patch.predictedScore });
      }
    } catch (e) {
      setError("특성 분석에 실패했어요.");
      setTimeout(() => setError(null), 2000);
    } finally {
      setAxesLoading(null);
    }
  }

  // 예측 점수만 도출(점수가 비어있는 기존 셀러 항목 보정)
  async function derivePredicted(entry) {
    setAxesLoading(entry.id);
    try {
      const d = await api({ action: "detail", name: entry.name, kind: entry.kind });
      const patch = {};
      if (d && d.predictedScore != null) patch.predictedScore = d.predictedScore;
      if (d && d.axes && !entry.axes) patch.axes = d.axes;
      if (Object.keys(patch).length) {
        setEntries((prev) => prev.map((x) => (x.id === entry.id ? { ...x, ...patch } : x)));
        if (patch.predictedScore != null) await savingApi({ action: "setPredicted", id: entry.id, predictedScore: patch.predictedScore }, "예측 점수 도출됨");
        if (patch.axes) await api({ action: "setAxes", id: entry.id, axes: patch.axes });
      }
    } catch (e) {
      setError("예측 점수 도출에 실패했어요.");
      setTimeout(() => setError(null), 2000);
    } finally {
      setAxesLoading(null);
    }
  }

  // 셀러 술의 페어링 도출(detail의 pairing). 시트엔 저장 안 하고 화면 상태에만.
  // 셀러 리스트에서 병 선택 → 식사·안주 추천 (한 번 받은 건 캐시)
  async function loadListPairing(en) {
    const cur = listPair[en.id];
    if (cur && cur.data) { // 이미 받아온 건 열고 닫기만
      setListPair((p) => ({ ...p, [en.id]: { ...cur, open: !cur.open } }));
      return;
    }
    setListPair((p) => ({ ...p, [en.id]: { loading: true, open: true } }));
    try {
      const r = await api({ action: "pairingFor", name: en.name, kind: en.kind });
      if (!r || r.error) throw new Error((r && r.error) || "빈 응답");
      setListPair((p) => ({ ...p, [en.id]: { loading: false, open: true, data: r } }));
    } catch (e) {
      setListPair((p) => ({ ...p, [en.id]: { loading: false, open: false } }));
      showToast(String(e && e.message ? e.message : "페어링 도출 실패"), "error");
    }
  }

  async function loadPairing(entry) {
    setPairingLoading(entry.id);
    try {
      const d = await api({ action: "detail", name: entry.name, kind: entry.kind });
      if (d && d.pairing) {
        setEntries((prev) => prev.map((x) => (x.id === entry.id ? { ...x, pairing: d.pairing } : x)));
      } else {
        showToast("페어링을 찾지 못했어요", "error");
      }
    } catch (e) {
      showToast("페어링 도출 실패", "error");
    } finally {
      setPairingLoading(null);
    }
  }

  async function runFoodPairing() {
    if (!foodText.trim()) { showToast("음식을 입력해 주세요", "error"); return; }
    // 소믈리에 모드인데 보유 병이 없으면 호출 전에 안내
    if (pairOnlyStock && !entries.some((en) => (Number(en.stock) || 0) > 0)) {
      showToast("보유 중인 병이 없어요 — 셀러에서 재고를 입고(+)해 주세요", "error");
      return;
    }
    setFoodLoading(true);
    setFoodResult(null);
    const payload = { action: "pairFood", food: foodText.trim(), onlyStock: pairOnlyStock,
      recent: pairOnlyStock ? recentPickRef.current.slice(0, 6) : [] };
    const ctx = { food: foodText.trim(), onlyStock: pairOnlyStock };
    const jid = jobStart("pair", "페어링 · " + shortName(foodText.trim()), "recommend", { payload, ctx });
    try {
      const r = await api({ ...payload, reqId: jid });
      applyPairResult(r, ctx, jid);
    } catch (e) {
      showToast(String(e && e.message ? e.message : "페어링 추천에 실패했어요"), "error");
      jobEnd(jid, { ok: false, msg: "페어링 추천 실패" });
    } finally {
      setFoodLoading(false);
    }
  }
  function applyPairResult(r, ctx, jid) {
    if (!r || r.error) throw new Error((r && r.error) || "빈 응답");
    // 세 필드가 모두 비면 조용히 아무것도 안 뜨던 문제 — 안내를 채워 표시
    const nC = (r.fromCellar || []).length, nS = (r.suggestions || []).length;
    if (!nC && !nS && !r.tip) {
      r.tip = "추천을 만들지 못했어요. 음식 이름을 더 구체적으로 적거나 다시 시도해 주세요.";
    }
    setFoodResult(r);
    setFoodWishDone({});
    // 방금 추천된 병을 기억 — 다음 조회에서 가급적 다른 병이 나오도록
    if (ctx.onlyStock && r.fromCellar && r.fromCellar.length) {
      const picked = r.fromCellar.map((x) => safeStr(x.name)).filter(Boolean);
      recentPickRef.current = picked.concat(
        recentPickRef.current.filter((n) => picked.indexOf(n) < 0)).slice(0, 6);
    }
    jobEnd(jid, { ok: true, msg: "페어링 추천 완료 · " + shortName(ctx.food) });
  }

  async function loadProfile() {
    setProfileLoading(true);
    setProfile(null);
    const jid = jobStart("taste", "취향 분석", "recommend");
    let ok = false;
    try {
      const r = await api({ action: "tasteProfile", rater: recFor === "common" ? "me" : recFor, reqId: jid });
      if (!r || r.error) {
        setProfile({ _failed: true, note: (r && r.error) ? String(r.error) : "분석 응답을 받지 못했어요." });
      } else {
        setProfile(r);
        ok = true;
      }
    } catch (e) {
      setProfile({ _failed: true, note: "분석 호출에 실패했어요. 백엔드 재배포를 확인해 주세요." });
    } finally {
      setProfileLoading(false);
      jobEnd(jid, ok ? { ok: true, msg: "취향 분석 완료" } : { ok: false, msg: "취향 분석 실패" });
    }
  }

  // 서브타입 필터 매칭. (v0.75에서 셀러 칩 UI 제거로 현재 미사용 — 키워드 분류 로직 보존용)
  // subtype이 있으면 정확히, 없으면 이름·설명 키워드로 추정.
  // champagne/red/white만 추정 가능(rose·sweet는 이름만으로 부정확 → subtype 있는 것만).
  function matchesSubFilter(e, sub) {
    if (sub === "all") return true;
    if (sub === "whisky") return e.kind === "whisky";
    // 와인 세분류
    if (e.kind === "whisky") return false;
    if (e.subtype) return e.subtype === sub;     // subtype 있으면 정확 매칭
    if (sub === "rose" || sub === "sweet") return false; // 추정 불가 → 제외
    const t = ((e.name || "") + " " + (e.resembles || "")).toLowerCase();
    if (sub === "champagne") return /샴페인|champagne|크레망|cr[ée]mant|스파클|sparkl|franciacorta|cava|trento|샹파뉴/.test(t);
    if (sub === "red") return /레드|red|루즈|rouge|피노 누아|pinot noir|카베르네|cabernet|메를로|merlot|시라|syrah|네비올로|nebbiolo|산지오베제|sangiovese/.test(t);
    if (sub === "white") return /화이트|white|블랑|blanc|샤르도네|chardonnay|리슬링|riesling|소비뇽|sauvignon|카리칸테|carricante/.test(t) && !/샴페인|champagne|스파클|sparkl/.test(t);
    return false;
  }

  // ── 월드컵 ──
  // 카테고리에 맞는 셀러 술 추출
  function cellarForCategory(cat) {
    return entries.filter((e) => {
      if (e.status === "wishlist") return false;
      if (cat === "whisky") return e.kind === "whisky";
      if (e.kind !== "wine") return false;
      // subtype이 있으면 그걸로 정확히 분류
      if (e.subtype) {
        if (cat === "champagne") return e.subtype === "champagne";
        if (cat === "white") return e.subtype === "white" || e.subtype === "sweet";
        if (cat === "red") return e.subtype === "red";
        return true;
      }
      // subtype 없는 기존 기록: 키워드로 추정(샴페인만 비교적 확실)
      const t = ((e.name || "") + " " + (e.resembles || "")).toLowerCase();
      if (cat === "champagne") return /샴페인|champagne|크레망|cr[ée]mant|스파클|sparkl|franciacorta|cava|trento|샹파뉴/.test(t);
      if (cat === "red") return /레드|red|루즈|rouge|피노 누아|pinot noir|카베르네|cabernet|메를로|merlot|시라|syrah|네비올로|nebbiolo|산지오베제|sangiovese/.test(t);
      if (cat === "white") return /화이트|white|블랑|blanc|샤르도네|chardonnay|리슬링|riesling|소비뇽|sauvignon|카리칸테|carricante/.test(t) && !/샴페인|champagne|스파클|sparkl/.test(t);
      return true;
    });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  async function startWorldcup() {
    if (!wcCategory) return;
    setWcLoading(true);
    setWcChampion(null); setWcRunnerUp(null);
    try {
      let pool = [];
      // 셀러 후보
      if (wcSource === "cellar" || wcSource === "mix") {
        pool = cellarForCategory(wcCategory).map((e) => ({
          name: e.name, kind: e.kind, why: e.resembles || "", fromCellar: true,
        }));
      }
      // 이름 중복 제거 헬퍼
      const dedupe = (arr) => {
        const seen = new Set();
        return arr.filter((p) => { const k = (p.name || "").toLowerCase(); if (!k || seen.has(k)) return false; seen.add(k); return true; });
      };
      pool = dedupe(pool);

      // 셀러밖(AI 생성) — 목표 수를 채울 때까지 최대 2번 시도
      if (wcSource === "outside" || wcSource === "mix") {
        if (wcSource === "outside") pool = []; // 셀러밖만이면 셀러 제외
        let attempts = 0;
        while (pool.length < wcSize && attempts < 2) {
          const need = wcSize - pool.length;
          const exclude = pool.map((p) => p.name);
          // 넉넉히 요청(필요분 + 여유 4), AI가 적게 줄 것 대비
          const gen = await api({ action: "worldcupCandidates", category: wcCategory, count: need + 4, exclude });
          if (Array.isArray(gen) && gen.length) {
            gen.forEach((g) => pool.push({ name: g.name, kind: g.kind, why: g.why || "", fromCellar: false }));
            pool = dedupe(pool);
          } else break;
          attempts++;
        }
      }

      if (pool.length < 2) {
        setError("후보가 부족해요. '셀러밖 포함' 또는 '혼합'을 선택해 보세요.");
        setTimeout(() => setError(null), 2600);
        setWcLoading(false);
        return;
      }
      // 목표 크기로. 부족하면 가능한 2의 거듭제곱으로 축소하고 안내.
      let size = wcSize;
      while (size > pool.length) size = size / 2;
      if (size < 2) size = 2;
      if (size < wcSize) {
        setError(`후보가 ${pool.length}개라 ${size}강으로 진행해요.`);
        setTimeout(() => setError(null), 2800);
      }
      const round = shuffle(pool).slice(0, size);
      setWcRound(round);
      setWcPair(0);
      setWcWinners([]);
    } catch (e) {
      setError("월드컵을 시작하지 못했어요.");
      setTimeout(() => setError(null), 2400);
    } finally {
      setWcLoading(false);
    }
  }

  function pickWinner(winner) {
    // 현재 맞대결의 두 후보
    const a = wcRound[wcPair * 2];
    const b = wcRound[wcPair * 2 + 1];
    const loser = winner === a ? b : a;
    const nextWinners = [...wcWinners, winner];
    const nextPairStart = (wcPair + 1) * 2;
    if (nextPairStart >= wcRound.length) {
      // 라운드 종료
      if (nextWinners.length === 1) {
        // 직전이 결승이었음 → 우승=winner, 준우승=결승 패자
        finishWorldcup(winner, loser);
      } else {
        setWcRound(nextWinners);
        setWcWinners([]);
        setWcPair(0);
      }
    } else {
      setWcWinners(nextWinners);
      setWcPair(wcPair + 1);
    }
  }

  async function finishWorldcup(champion, runnerUp) {
    setWcChampion(champion);
    setWcRunnerUp(runnerUp || null);
    // 우승 술이 셀러에 없으면 위시리스트에 자동 추가(취향 신호)
    if (champion && !champion.fromCellar) {
      const exists = entries.some((e) => (e.name || "").toLowerCase() === champion.name.toLowerCase());
      if (!exists) {
        const entry = {
          id: Date.now(), date: kstNow(),
          name: champion.name, kind: champion.kind, resembles: champion.why || "월드컵 우승",
          predictedScore: null, reason: "월드컵에서 선택한 술", myScore: null,
          image: "", status: "wishlist", axes: null,
          info: champion.info || null,
          infoUncertain: champion.infoUncertain || false,
        };
        await savingApi({ action: "save", entry }, "우승작 위시리스트에 담음");
        upsertLocal(entry);
      }
    }
  }

  function resetWorldcup() {
    setWcRound(null); setWcPair(0); setWcWinners([]);
    setWcChampion(null); setWcRunnerUp(null);
  }


  // 평가자별 점수 설정. rater="me"면 내 점수, 그 외 이름이면 친구 점수.
  async function setRating(id, rater, score) {
    setEntries((prev) => prev.map((e) => {
      if (e.id !== id) return e;
      if (rater === "me" || rater === "나") return { ...e, myScore: score, status: "tasted" };
      const scores = { ...(e.scores || {}), [rater]: score };
      return { ...e, scores, status: "tasted" };
    }));
    await savingApi({ action: "setRating", id, rater, score }, "점수 저장됨");
    if (rater !== "me" && rater !== "나" && !raters.includes(rater)) {
      setRaters((prev) => [...prev, rater]);
    }
  }

  // 위시리스트 항목을 마셔봄 → 평가 + tasted 전환
  async function tasteItem(id, score) {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, myScore: score, status: "tasted" } : e)));
    if (outboxPatchEntry(id, { myScore: score, status: "tasted", date: kstNow() })) { showToast("점수 저장됨", "done"); return; }
    await savingApi({ action: "taste", id, myScore: score, date: kstNow() }, "점수 저장됨");
  }

  const [pendingDelete, setPendingDelete] = useState(null); // {entry, timer}
  // ---------- TOP 100 ----------
  const [top100, setTop100] = useState(() => readLS(T100_LS, null));
  const [t100List, setT100List] = useState(null);   // 선택한 목록 id
  const [t100Q, setT100Q] = useState("");
  const [t100Shown, setT100Shown] = useState(20);
  const [t100Focus, setT100Focus] = useState(null);  // {list, rank} 배지에서 들어왔을 때 강조
  useEffect(() => {
    // 레포에 함께 배포되는 목록 파일. 실패하면 기기에 저장해 둔 지난 목록 사용
    fetch("top100.json", { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && d.lists) { setTop100(d); writeLS(T100_LS, d); } })
      .catch(() => {});
  }, []);
  const t100Idx = useMemo(() => t100BuildIndex(top100), [top100]);
  const t100Cache = useRef({});
  function t100For(name) {
    if (!name || !t100Idx.length) return [];
    const k = String(name);
    if (!t100Cache.current[k]) t100Cache.current[k] = t100MatchName(k, t100Idx);
    return t100Cache.current[k];
  }
  useEffect(() => { t100Cache.current = {}; }, [t100Idx]);
  function openT100(listId, rank) {
    setT100List(listId); setT100Q(""); setT100Shown((n) => Math.max(n, rank + 5));
    setT100Focus({ list: listId, rank });
    setTab("top100");
    setTimeout(() => {
      try { const el = document.getElementById("t100-" + listId + "-" + rank); el && el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
    }, 200);
  }
  function t100Analyze(it) {
    setTab("add"); setAnalyzeMode("single"); setText(it.name);
    setTimeout(() => analyzeOne(it.name, "wine"), 0);
  }
  function t100Wish(list, it) {
    if (findInCellar(it.name)) { showToast("이미 셀러/위시리스트에 있어요", "error"); return; }
    const entry = {
      id: Date.now() + Math.floor(Math.random() * 1000), date: kstNow(),
      name: it.name, kind: "wine", resembles: `${list.short} #${it.rank}`,
      predictedScore: null, reason: "", myScore: null, image: "", status: "wishlist",
      axes: null, subtype: "", nameKo: "", infoUncertain: false,
      info: infoWithCritics(null, it.name),
    };
    queueSave(entry, { needDetail: { name: it.name, kind: "wine" }, mode: "rec", doneMsg: "위시리스트에 담음" });
  }
  // 휴지통: 지운 기록은 서버 trash 시트에 30일 보관 후 영구 삭제(v1.67). null=아직 모름, false=구버전 서버
  const [trash, setTrash] = useState(null);
  const [showTrash, setShowTrash] = useState(false);
  const [trashBusy, setTrashBusy] = useState(null);
  const [trashEmptyArm, setTrashEmptyArm] = useState(false);
  async function loadTrash() {
    try {
      const r = await api({ action: "listTrash" });
      if (r && r.error) { setTrash(/unknown action/i.test(String(r.error)) ? false : (trash || [])); return; }
      setTrash((r && r.items) || []);
    } catch (e) { /* 네트워크 오류는 다음에 다시 */ }
  }
  useEffect(() => { if (ready && tab === "cellar" && trash === null) loadTrash(); }, [ready, tab]);
  async function restoreFromTrash(it) {
    setTrashBusy(it.id);
    try {
      const r = await api({ action: "restoreEntry", id: it.id });
      if (!r || !r.ok) throw new Error((r && r.error) || "복원 실패");
      upsertLocal({ ...(r.entry || it.entry || {}), id: (r.entry && r.entry.id) || (it.entry && it.entry.id) || it.id });
      setTrash((prev) => (prev || []).filter((x) => x.id !== it.id));
      showToast("복원했어요 · " + shortName((it.entry && it.entry.name) || ""), "done");
    } catch (e) {
      showToast(String(e && e.message ? e.message : "복원 실패"), "error");
    } finally { setTrashBusy(null); }
  }
  async function purgeFromTrash(ids, all) {
    setTrashBusy(all ? "__all" : ids[0]);
    try {
      const r = await api({ action: "purgeTrash", ids: ids || [], all: !!all });
      if (!r || !r.ok) throw new Error((r && r.error) || "영구 삭제 실패");
      setTrash((prev) => all ? [] : (prev || []).filter((x) => !ids.includes(x.id)));
      showToast(all ? "휴지통을 비웠어요" : "영구 삭제했어요", "done");
    } catch (e) {
      showToast(String(e && e.message ? e.message : "영구 삭제 실패"), "error");
    } finally { setTrashBusy(null); setTrashEmptyArm(false); }
  }
  function removeEntry(id) {
    const target = entries.find((e) => e.id === id);
    if (!target) return;
    // 화면에서 즉시 숨기고, 되돌리기 토스트 표시. 일정 시간 뒤 서버에서 삭제(=휴지통으로 이동).
    setEntries((prev) => prev.filter((e) => e.id !== id));
    const timer = setTimeout(() => {
      if (outboxHas(id)) outboxRemove(id); // 전송 대기 중이던 항목은 대기열에서 빼기(전송 중이었다면 저장 직후 삭제됨)
      api({ action: "delete", id }).then(() => { if (trash !== false) loadTrash(); }).catch(() => {});
      setPendingDelete(null);
    }, 5000);
    setPendingDelete({ entry: target, timer });
  }
  function undoDelete() {
    if (!pendingDelete) return;
    clearTimeout(pendingDelete.timer);
    setEntries((prev) => [pendingDelete.entry, ...prev]);
    setPendingDelete(null);
  }

  // 백업 내보내기: 현재 기록을 JSON 파일로 다운로드
  function exportData() {
    try {
      const data = { app: "Vino·Diary", version: APP_VERSION, exportedAt: kstNow(), entries };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `vinodiary-backup-${kstDate()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("백업 파일을 내려받았어요", "done");
    } catch (e) {
      showToast("내보내기 실패", "error");
    }
  }

  const importRef = useRef(null);
  async function importData(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const data = JSON.parse(txt);
      const list = Array.isArray(data) ? data : data.entries;
      if (!Array.isArray(list) || !list.length) {
        showToast("가져올 기록이 없어요", "error");
        return;
      }
      // 이미 있는 이름은 건너뛰고 새 기록만 추가
      const have = new Set(entries.map((x) => (x.name || "").toLowerCase()));
      const fresh = list.filter((x) => x && x.name && !have.has(x.name.toLowerCase()));
      if (!fresh.length) {
        showToast("새로 추가할 기록이 없어요", "done");
        return;
      }
      showToast(`${fresh.length}개 가져오는 중…`, "loading");
      for (const it of fresh) {
        const entry = {
          id: Date.now() + Math.floor(Math.random() * 100000),
          date: it.date || kstNow(),
          name: it.name, kind: it.kind || "wine",
          resembles: it.resembles || "",
          predictedScore: it.predictedScore ?? null,
          reason: it.reason || "",
          myScore: it.myScore ?? null,
          image: "",
          status: it.status || "tasted",
          scores: it.scores || {},
          axes: it.axes || null,
          subtype: it.subtype || "",
          info: it.info || null,
          infoUncertain: it.infoUncertain || false,
        };
        await api({ action: "save", entry });
      }
      showToast(`${fresh.length}개 가져왔어요`, "done");
      refresh();
    } catch (err) {
      showToast("가져오기 실패 — 파일을 확인하세요", "error");
    } finally {
      if (importRef.current) importRef.current.value = "";
    }
  }

  async function loadRecs() {
    setRecLoading(true); setRecs(null); setProfile(null); setRecDone({});
    const cond = recCondition.trim();
    const payload = { action: "recommend", forWhom: recFor, condition: cond || undefined };
    const ctx = { forWhom: recFor, cond };
    const jid = jobStart("rec", "추천", "recommend", { payload, ctx });
    try {
      const r = await api({ ...payload, reqId: jid });
      applyRecs(r, ctx, jid);
    } catch (e) {
      setRecs([]);
      jobEnd(jid, { ok: false, msg: "추천을 받지 못했어요" });
    } finally {
      setRecLoading(false);
    }
  }
  function applyRecs(r, ctx, jid) {
    const list = Array.isArray(r) ? r : [];
    setRecs(list);
    fetchCritics(list.map((x) => ({ name: x.name, kind: x.kind })));
    // 지난 추천으로 남겨 나중에 다시 볼 수 있게(저장하지 않고 넘긴 술도 찾기 위함)
    if (list.length) {
      setRecHist(pushRecHist({
        at: kstNow(), forWhom: ctx.forWhom, condition: ctx.cond || "",
        items: list.map((x) => ({ name: x.name, nameKo: x.nameKo || "", kind: x.kind,
          why: safeStr(x.why || ""), predictedScore: x.predictedScore ?? null })),
      }));
    }
    jobEnd(jid, list.length ? { ok: true, msg: "추천 " + list.length + "개 도착" } : { ok: false, msg: "추천을 받지 못했어요" });
  }

  const [recMoreLoading, setRecMoreLoading] = useState(false);
  async function loadMoreRecs() {
    if (!recs || !recs.length) return;
    setRecMoreLoading(true);
    try {
      const exclude = recs.map((r) => r.name);
      const r = await api({ action: "recommend", forWhom: recFor, exclude, condition: recCondition.trim() || undefined });
      if (Array.isArray(r) && r.length) {
        // 중복 이름 제거하며 이어붙이기
        const have = new Set(recs.map((x) => x.name));
        const fresh = r.filter((x) => !have.has(x.name));
        setRecs((prev) => [...prev, ...fresh]);
        fetchCritics(fresh.map((x) => ({ name: x.name, kind: x.kind })));
      }
    } catch (e) {
      setError("더 불러오지 못했어요.");
      setTimeout(() => setError(null), 2000);
    } finally {
      setRecMoreLoading(false);
    }
  }

  const [merging, setMerging] = useState(false);
  async function mergeAll() {
    setMerging(true);
    try {
      const r = await api({ action: "mergeAll" });
      await refresh();
      if (r && typeof r.removed === "number") {
        // 간단 피드백
        setError(r.removed > 0 ? `중복 ${r.removed}건을 합쳤어요.` : "합칠 중복이 없어요.");
        setTimeout(() => setError(null), 2500);
      }
    } catch (e) {
      setError("합치기에 실패했어요.");
    } finally {
      setMerging(false);
    }
  }

  async function loadMenuDetail(item) {
    const name = item.name;
    if (menuDetail[name]) {
      setMenuDetail((p) => ({ ...p, [name]: { ...p[name], _open: !p[name]._open } }));
      return;
    }
    setMenuDetailLoading(name);
    try {
      const r = await api({ action: "detail", name, kind: item.kind });
      setMenuDetail((p) => ({ ...p, [name]: { ...r, _open: true } }));
    } catch (e) {
      setMenuDetail((p) => ({ ...p, [name]: { error: true, _open: true } }));
    } finally {
      setMenuDetailLoading(null);
    }
  }

  async function loadRecDetail(name, kind) {
    if (recDetail[name]) {
      setRecDetail((p) => ({ ...p, [name]: { ...p[name], _open: !p[name]._open } }));
      return;
    }
    setRecDetailLoading(name);
    try {
      const r = await api({ action: "detail", name, kind });
      setRecDetail((p) => ({ ...p, [name]: { ...r, _open: true } }));
    } catch (e) {
      setRecDetail((p) => ({ ...p, [name]: { error: true, _open: true } }));
    } finally {
      setRecDetailLoading(null);
    }
  }

  // ---------- 설정 화면 ----------
  if (!ready) {
    return (
      <div style={{ minHeight: "100vh", background: C.bg, color: C.text,
        fontFamily: "system-ui, sans-serif", display: "flex", alignItems: "center",
        justifyContent: "center", padding: 24 }}>
        <div style={{ maxWidth: 420, width: "100%" }}>
          <div style={{ fontSize: 11, letterSpacing: 4, color: C.goldDim, fontWeight: 600 }}>
            TASTE JOURNAL
          </div>
          <h1 style={{ fontFamily: "Georgia, serif", fontWeight: 500, fontSize: 30,
            margin: "4px 0 18px" }}>
            Vino<span style={{ color: C.gold }}>·</span>Diary
            <span style={{ fontSize: 12, color: C.goldDim, fontFamily: "system-ui, sans-serif",
              marginLeft: 8, letterSpacing: 0, verticalAlign: "middle" }}>{APP_VERSION}</span>
          </h1>
          <p style={{ color: C.sub, fontSize: 14, lineHeight: 1.6, marginBottom: 14 }}>
            처음이시군요. Apps Script로 배포한 <b style={{ color: C.text }}>Web App URL</b>을
            입력하면 기록이 Google Sheet에 저장돼 기기 간 동기화됩니다.
          </p>
          <input value={urlInput} onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://script.google.com/macros/s/…/exec"
            style={{ width: "100%", boxSizing: "border-box", background: C.panel,
              border: `1px solid ${C.line}`, borderRadius: 10, color: C.text, padding: 12,
              fontSize: 13, marginBottom: 12 }} />
          <button onClick={saveUrl} style={{ width: "100%", padding: 14, background: C.gold,
            color: "#1B160C", border: "none", borderRadius: 10, fontWeight: 700, fontSize: 15,
            cursor: "pointer" }}>
            연결하기
          </button>
          {error && <div style={{ color: "#D98", marginTop: 10, fontSize: 13 }}>{error}</div>}
        </div>
      </div>
    );
  }

  // ---------- 메인 ----------
  return (
    <div style={{ minHeight: "100vh", background: C.bg, color: C.text,
      fontFamily: "system-ui, sans-serif", paddingBottom: 80 }}>
      <header style={{ padding: "22px 20px 14px", borderBottom: `1px solid ${C.line}`,
        display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <div style={{ fontSize: 11, letterSpacing: 4, color: C.goldDim, fontWeight: 600 }}>
            TASTE JOURNAL
          </div>
          <h1 style={{ margin: "4px 0 0", fontFamily: "Georgia, serif", fontWeight: 500,
            fontSize: 28, letterSpacing: 1 }}>
            Vino<span style={{ color: C.gold }}>·</span>Diary
            <span style={{ fontSize: 11, color: C.goldDim, fontFamily: "system-ui, sans-serif",
              marginLeft: 8, letterSpacing: 0, verticalAlign: "middle" }}>{APP_VERSION}</span>
          </h1>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
          <button onClick={() => refresh()} style={{ background: "none", border: `1px solid ${C.line}`,
            color: syncing ? C.gold : C.sub, borderRadius: 8, padding: "6px 10px", fontSize: 12,
            cursor: "pointer" }}>
            {syncing ? ("동기화…" + (syncTry ? " " + syncTry : "")) : "↻ 새로고침"}
          </button>
          <div style={{ position: "relative" }}>
            <button onClick={() => setProfileMenuOpen((v) => !v)}
              style={{ background: C.panel2, border: `1px solid ${C.gold}`,
                color: C.gold, borderRadius: 14, padding: "5px 12px", fontSize: 12,
                cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ opacity: 0.7 }}>프로필</span> {curProfile} ▾
            </button>
            {profileMenuOpen && (
              <div style={{ position: "absolute", right: 0, top: "110%", zIndex: 50,
                background: C.panel, border: `1px solid ${C.line}`, borderRadius: 10,
                padding: 6, minWidth: 140, boxShadow: "0 8px 24px rgba(0,0,0,0.4)" }}>
                {profiles.map((p) => (
                  <button key={p} onClick={() => switchProfile(p)}
                    style={{ display: "block", width: "100%", textAlign: "left",
                      background: p === curProfile ? C.panel2 : "transparent",
                      border: "none", color: p === curProfile ? C.gold : C.text,
                      borderRadius: 6, padding: "8px 10px", fontSize: 13, cursor: "pointer" }}>
                    {p === curProfile ? "✓ " : ""}{p}
                  </button>
                ))}
                <div style={{ borderTop: `1px solid ${C.line}`, margin: "4px 0" }} />
                <button onClick={addProfile}
                  style={{ display: "block", width: "100%", textAlign: "left",
                    background: "transparent", border: "none", color: C.goldDim,
                    borderRadius: 6, padding: "8px 10px", fontSize: 13, cursor: "pointer" }}>
                  + 새 프로필
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main style={{ padding: "18px 16px", maxWidth: 560, margin: "0 auto" }}>
        {tab === "feed" && (
          <section>
            {/* 헤더: 이름 + 태그라인 */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span style={{ fontSize: 26, fontFamily: "Georgia, serif", color: C.text }}>
                  {myLabel}
                </span>
                <span style={{ fontSize: 13, color: C.goldDim, fontFamily: "Georgia, serif",
                  fontStyle: "italic" }}>the pour</span>
              </div>
              <div style={{ fontSize: 11, color: C.sub, letterSpacing: 1, marginTop: 2 }}>
                술과 함께한 순간들
              </div>
            </div>

            {/* 작성자 필터 */}
            {raters.length > 0 && (
              <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
                {[["all", "전체"], ["me", myLabel]].concat(raters.map((n) => [n, n])).map(([k, label]) => {
                  const sel = feedAuthor === k;
                  return (
                    <button key={k} onClick={() => { setFeedAuthor(k); setFeedLimit(5); }}
                      style={{ padding: "5px 12px", fontSize: 12, borderRadius: 14,
                        background: sel ? C.gold : C.panel, color: sel ? "#1B160C" : C.sub,
                        border: `1px solid ${sel ? C.gold : C.line}`, cursor: "pointer",
                        fontWeight: sel ? 700 : 400 }}>{label}</button>
                  );
                })}
              </div>
            )}

            {/* 새 글 작성 토글 */}
            {!composing && (
              <button onClick={() => setComposing(true)}
                style={{ width: "100%", padding: 14, background: C.panel,
                  border: `1px dashed ${C.goldDim}`, borderRadius: 14, color: C.gold,
                  fontSize: 14, cursor: "pointer", marginBottom: 16 }}>
                ✎ 새 기록 남기기
              </button>
            )}

            {/* 작성 폼 */}
            {composing && (
              <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 14,
                padding: 14, marginBottom: 16 }}>
                <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
                  {[["me", myLabel]].concat(raters.map((n) => [n, n])).map(([k, label]) => {
                    const sel = postAuthor === k;
                    return (
                      <button key={k} onClick={() => setPostAuthor(k)}
                        style={{ padding: "5px 12px", fontSize: 12, borderRadius: 14,
                          background: sel ? C.gold : C.panel2, color: sel ? "#1B160C" : C.sub,
                          border: `1px solid ${sel ? C.gold : C.line}`, cursor: "pointer" }}>{label}</button>
                    );
                  })}
                  <button onClick={() => addFriend((nm) => setPostAuthor(nm))}
                    style={{ padding: "5px 12px", fontSize: 12, borderRadius: 14,
                      background: "transparent", color: C.goldDim, border: `1px dashed ${C.goldDim}`,
                      cursor: "pointer" }}>+ 친구</button>
                </div>
                {postImagePreview ? (
                  <div style={{ position: "relative", marginBottom: 10, textAlign: "center" }}>
                    <img src={postImagePreview} alt="" style={{ maxHeight: 260, borderRadius: 10,
                      border: `1px solid ${C.line}` }} />
                    <button onClick={() => { setPostImageData(null); setPostImagePreview(null); }}
                      style={{ position: "absolute", top: 8, right: 8, width: 28, height: 28,
                        borderRadius: "50%", background: "rgba(0,0,0,0.6)", color: "#fff",
                        border: "none", fontSize: 16, cursor: "pointer" }}>×</button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                    <button onClick={() => postCameraRef.current?.click()}
                      style={{ flex: 1, padding: "16px 0", background: C.panel2,
                        border: `1px dashed ${C.line}`, borderRadius: 10, cursor: "pointer", color: C.sub }}>
                      <div style={{ fontSize: 22 }}>📷</div>
                      <div style={{ fontSize: 12, marginTop: 2 }}>사진</div>
                    </button>
                    <button onClick={() => postFileRef.current?.click()}
                      style={{ flex: 1, padding: "16px 0", background: C.panel2,
                        border: `1px dashed ${C.line}`, borderRadius: 10, cursor: "pointer", color: C.sub }}>
                      <div style={{ fontSize: 22 }}>🖼️</div>
                      <div style={{ fontSize: 12, marginTop: 2 }}>갤러리</div>
                    </button>
                  </div>
                )}
                <input ref={postCameraRef} type="file" accept="image/*" capture="environment"
                  onChange={onPickPostImage} style={{ display: "none" }} />
                <input ref={postFileRef} type="file" accept="image/*"
                  onChange={onPickPostImage} style={{ display: "none" }} />
                <textarea value={postText} onChange={(e) => setPostText(e.target.value)}
                  placeholder="어떤 술을, 누구와, 어떤 순간에? 자유롭게 적어 보세요."
                  rows={3} style={{ width: "100%", boxSizing: "border-box", background: C.panel2,
                    border: `1px solid ${C.line}`, borderRadius: 10, color: C.text, padding: 12,
                    fontSize: 14, resize: "vertical", marginBottom: 10 }} />

                {/* 술 분석 연동 */}
                {!postWine ? (
                  <div style={{ marginBottom: 10 }}>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input value={postWineName} onChange={(e) => setPostWineName(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && analyzePostWine()}
                        placeholder={postImageData ? "🍷 술 이름(비워두면 사진으로 인식)" : "🍷 마신 술 이름 (선택)"}
                        style={{ flex: 1, background: C.panel2, border: `1px solid ${C.line}`,
                          borderRadius: 8, color: C.text, padding: "9px 12px", fontSize: 13 }} />
                      <button onClick={analyzePostWine} disabled={postWineLoading}
                        style={{ padding: "0 14px", background: postImageData ? C.gold : "transparent",
                          color: postImageData ? "#1B160C" : C.gold,
                          border: `1px solid ${C.goldDim}`, borderRadius: 8, fontSize: 12,
                          fontWeight: postImageData ? 700 : 400,
                          cursor: "pointer", whiteSpace: "nowrap" }}>
                        {postWineLoading ? "…" : postImageData ? "사진 분석" : "분석"}
                      </button>
                    </div>
                    <div style={{ fontSize: 11, color: C.sub, marginTop: 5, lineHeight: 1.5 }}>
                      {postWineName.trim()
                        ? "이름만 적어도 셀러에 기록돼요(그래프·정보는 뒤에서 채움). '분석'을 누르면 지금 보고 점수도 줄 수 있어요."
                        : postImageData
                          ? "'사진 분석'을 누르면 사진 속 술을 인식해 셀러에도 기록해요. 이름도 없이 올리면 셀러엔 안 들어가요."
                          : "술 이름을 적으면 셀러에도 기록돼요."}
                    </div>
                  </div>
                ) : (
                  <div style={{ background: C.panel2, border: `1px solid ${C.goldDim}`,
                    borderRadius: 10, padding: 12, marginBottom: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ width: 7, height: 7, borderRadius: "50%",
                          background: postWine.kind === "whisky" ? C.whisky : C.wine }} />
                        <span style={{ fontFamily: "Georgia, serif", fontSize: 15 }}>{postWine.name}</span>
                      </div>
                      <button onClick={clearPostWine}
                        style={{ background: "none", border: "none", color: C.sub, fontSize: 16,
                          cursor: "pointer" }}>×</button>
                    </div>
                    {postWine.axes && <AxisBars axes={postWine.axes} />}
                    {postWine._fromCellar && (
                      <div style={{ fontSize: 11, color: C.gold, marginTop: 6 }}>
                        ✓ 셀러에 있던 술 — 기존 점수·특성을 불러왔어요
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: C.sub, marginTop: 8, marginBottom: 6 }}>
                      올리면 셀러에도 기록돼요 · 점수는 선택 (예측 {postWine.predictedScore ?? "—"})
                    </div>
                    {postWineScore != null ? (
                      <div style={{ fontSize: 13, color: C.gold }}>내 점수: {postWineScore}
                        <button onClick={() => setPostWineScore(null)}
                          style={{ marginLeft: 8, background: "none", border: "none",
                            color: C.sub, fontSize: 12, cursor: "pointer" }}>지우기</button>
                      </div>
                    ) : (
                      <ScoreInput onSubmit={(s) => setPostWineScore(s)} />
                    )}
                  </div>
                )}

                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => { setComposing(false); setPostText(""); setPostImageData(null); setPostImagePreview(null); clearPostWine(); }}
                    style={{ flex: 1, padding: 11, background: "transparent", color: C.sub,
                      border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 13, cursor: "pointer" }}>
                    취소
                  </button>
                  <button onClick={submitPost} disabled={posting}
                    style={{ flex: 2, padding: 11, background: C.gold, color: "#1B160C", border: "none",
                      borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer",
                      opacity: posting ? 0.6 : 1 }}>
                    {posting ? "올리는 중…" : "올리기"}
                  </button>
                </div>
              </div>
            )}

            {/* 포스트 목록 */}
            {posts === null ? (
              <div style={{ textAlign: "center", color: C.sub, padding: "40px 0" }}>불러오는 중…</div>
            ) : (() => {
              const filtered = posts.filter((p) => feedAuthor === "all" ? true
                : feedAuthor === "me" ? (p.author === "me" || p.author === "" )
                : p.author === feedAuthor);
              if (filtered.length === 0) {
                return (
                  <div style={{ textAlign: "center", color: C.sub, padding: "50px 20px" }}>
                    <div style={{ fontSize: 40, marginBottom: 12 }}>📖</div>
                    <div style={{ fontSize: 14, color: C.text, marginBottom: 6 }}>아직 기록이 없어요</div>
                    <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                      사진과 글로 술과 함께한 순간을 남겨 보세요.
                    </div>
                  </div>
                );
              }
              const sorted = [...filtered].sort((a, b) => Number(b.id) - Number(a.id));
              const shown = sorted.slice(0, feedLimit);
              return (
                <React.Fragment>
                  {shown.map((p) => {
                // 작성자 표시: owner(피드 주인)가 있으면 그 이름, 없으면(옛 글) 기존 방식
                const postOwner = p.owner || curProfile;
                const isMine = postOwner === curProfile;
                const who = (p.author && p.author !== "me" && p.author !== "나")
                  ? p.author
                  : (isMine ? myLabel : postOwner);
                const isEditing = editingPost === p.id;
                if (isEditing) {
                  return (
                    <div key={p.id} style={{ background: C.panel, border: `1px solid ${C.goldDim}`,
                      borderRadius: 16, padding: 16, marginBottom: 14 }}>
                      <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 8 }}>
                        기록 수정
                      </div>
                      {/* 작성자 */}
                      <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
                        {[["me", myLabel]].concat(raters.map((n) => [n, n])).map(([k, label]) => {
                          const sel = editAuthor === k;
                          return (
                            <button key={k} onClick={() => setEditAuthor(k)}
                              style={{ padding: "5px 12px", fontSize: 12, borderRadius: 14,
                                background: sel ? C.gold : C.panel2, color: sel ? "#1B160C" : C.sub,
                                border: `1px solid ${sel ? C.gold : C.line}`, cursor: "pointer" }}>{label}</button>
                          );
                        })}
                        <button onClick={() => addFriend((nm) => setEditAuthor(nm))}
                          style={{ padding: "5px 12px", fontSize: 12, borderRadius: 14,
                            background: "transparent", color: C.goldDim, border: `1px dashed ${C.goldDim}`,
                            cursor: "pointer" }}>+ 친구</button>
                      </div>
                      {/* 사진 */}
                      {editImagePreview ? (
                        <div style={{ position: "relative", marginBottom: 10, textAlign: "center" }}>
                          <img src={editImagePreview} alt="" style={{ maxHeight: 240, borderRadius: 10,
                            border: `1px solid ${C.line}` }} onError={imgFallback} />
                          <button onClick={() => { setEditImageData(null); setEditImagePreview(null); }}
                            style={{ position: "absolute", top: 8, right: 8, width: 28, height: 28,
                              borderRadius: "50%", background: "rgba(0,0,0,0.6)", color: "#fff",
                              border: "none", fontSize: 16, cursor: "pointer" }}>×</button>
                        </div>
                      ) : (
                        <button onClick={() => editFileRef.current?.click()}
                          style={{ width: "100%", padding: "12px 0", background: C.panel2,
                            border: `1px dashed ${C.line}`, borderRadius: 10, cursor: "pointer",
                            color: C.sub, marginBottom: 10, fontSize: 13 }}>
                          🖼️ 사진 추가
                        </button>
                      )}
                      <input ref={editFileRef} type="file" accept="image/*"
                        onChange={onPickEditImage} style={{ display: "none" }} />
                      <textarea value={editText} onChange={(e) => setEditText(e.target.value)}
                        rows={3} style={{ width: "100%", boxSizing: "border-box", background: C.panel2,
                          border: `1px solid ${C.line}`, borderRadius: 10, color: C.text, padding: 12,
                          fontSize: 14, resize: "vertical", marginBottom: 10 }} />
                      {p.wine && (
                        <div style={{ fontSize: 11, color: C.sub, marginBottom: 10 }}>
                          연동된 술({p.wine.name})의 점수·그래프는 셀러에서 수정하세요.
                        </div>
                      )}
                      <div style={{ display: "flex", gap: 8 }}>
                        <button onClick={cancelEditPost}
                          style={{ flex: 1, padding: 11, background: "transparent", color: C.sub,
                            border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 13, cursor: "pointer" }}>취소</button>
                        <button onClick={() => saveEditPost(p)} disabled={editSaving}
                          style={{ flex: 2, padding: 11, background: C.gold, color: "#1B160C", border: "none",
                            borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer",
                            opacity: editSaving ? 0.6 : 1 }}>
                          {editSaving ? "저장 중…" : "저장"}
                        </button>
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={p.id} style={{ background: C.panel, border: `1px solid ${C.line}`,
                    borderRadius: 16, overflow: "hidden", marginBottom: 14 }}>
                    {p.image ? (
                      <img src={p.image} alt="" style={{ width: "100%", maxHeight: 360,
                        objectFit: "cover", display: "block" }}
                        onError={imgFallback} />
                    ) : null}
                    <div style={{ padding: 16 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <div style={{ width: 30, height: 30, borderRadius: "50%", background: C.panel2,
                            display: "flex", alignItems: "center", justifyContent: "center",
                            color: C.gold, fontSize: 14, fontWeight: 700, fontFamily: "Georgia, serif" }}>
                            {(who || "?").slice(0, 1)}
                          </div>
                          <div>
                            <div style={{ fontSize: 14, color: C.text, fontWeight: 600 }}>{who}</div>
                            <div style={{ fontSize: 10, color: C.sub }}>{p.date}</div>
                          </div>
                        </div>
                        {isMine && (
                          <div style={{ display: "flex", gap: 4 }}>
                            <button onClick={() => startEditPost(p)} title="수정"
                              style={{ background: "none", border: "none", color: C.sub, fontSize: 14,
                                cursor: "pointer", padding: "2px 6px" }}>✎</button>
                            <button onClick={() => { if (window.confirm("이 기록을 삭제할까요?")) removePost(p.id); }}
                              title="삭제"
                              style={{ background: "none", border: "none", color: C.sub, fontSize: 15,
                                cursor: "pointer", padding: "2px 6px" }}>🗑</button>
                          </div>
                        )}
                      </div>
                      {p.text && (
                        <div style={{ fontSize: 14, color: C.text, lineHeight: 1.6, marginTop: 10,
                          whiteSpace: "pre-wrap" }}>{p.text}</div>
                      )}
                      {p.wine && (
                        <div style={{ marginTop: 12, background: C.panel2, borderRadius: 10,
                          padding: 12, border: `1px solid ${C.line}` }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span style={{ width: 7, height: 7, borderRadius: "50%",
                                background: p.wine.kind === "whisky" ? C.whisky : C.wine }} />
                              <span style={{ fontFamily: "Georgia, serif", fontSize: 14 }}>{p.wine.name}{p.wine.nameKo && p.wine.nameKo !== p.wine.name ? " · " + p.wine.nameKo : ""}</span>
                            </div>
                            {(p.wine.myScore != null) && (
                              <span style={{ fontSize: 12, color: C.gold, fontWeight: 700 }}>{p.wine.myScore}점</span>
                            )}
                          </div>
                          {p.wine.axes && <AxisBars axes={p.wine.axes} />}
                        </div>
                      )}
                      {isMine && (() => {
                        const ce = postCellarEntry(p);
                        if (ce) return (
                          <button onClick={() => gotoCellarItem(ce)}
                            style={{ marginTop: 10, background: "none", border: "none", padding: 0,
                              color: "#A8D8A8", fontSize: 12, cursor: "pointer" }}>
                            ✓ 셀러에 있음{ce._pending ? " (저장 중)" : ""} ›
                          </button>
                        );
                        if (postAdding === p.id) return (
                          <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                            <input value={postAddName} autoFocus onChange={(ev) => setPostAddName(ev.target.value)}
                              onKeyDown={(ev) => ev.key === "Enter" && addPostToCellar(p, postAddName)}
                              placeholder="마신 술 이름"
                              style={{ flex: 1, minWidth: 0, background: C.panel2, border: `1px solid ${C.line}`,
                                borderRadius: 8, color: C.text, padding: "8px 10px", fontSize: 13 }} />
                            <button onClick={() => addPostToCellar(p, postAddName)}
                              style={{ padding: "0 12px", background: C.gold, color: "#1B160C", border: "none",
                                borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>담기</button>
                            <button onClick={() => { setPostAdding(null); setPostAddName(""); }}
                              style={{ padding: "0 10px", background: "transparent", color: C.sub,
                                border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 12, cursor: "pointer" }}>취소</button>
                          </div>
                        );
                        return (
                          <button onClick={() => (p.wine && p.wine.name) ? addPostToCellar(p) : (setPostAdding(p.id), setPostAddName(""))}
                            style={{ marginTop: 10, padding: "6px 12px", background: "transparent", color: C.gold,
                              border: `1px solid ${C.goldDim}`, borderRadius: 14, fontSize: 12, cursor: "pointer" }}>
                            ＋ 셀러에 담기
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                );
              })}
                  {sorted.length > feedLimit && (
                    <button onClick={() => setFeedLimit((n) => n + 5)}
                      style={{ width: "100%", padding: 12, background: C.panel, color: C.gold,
                        border: `1px solid ${C.line}`, borderRadius: 10, fontSize: 13,
                        cursor: "pointer", marginBottom: 14 }}>
                      더 보기 ({sorted.length - feedLimit}개 남음)
                    </button>
                  )}
                </React.Fragment>
              );
            })()}
          </section>
        )}

        {tab === "add" && (
          <section>
            <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
              {[["single", "한 병"], ["menu", "메뉴판"]].map(([k, label]) => {
                const sel = analyzeMode === k;
                return (
                  <button key={k} onClick={() => setAnalyzeMode(k)}
                    style={{ flex: 1, padding: "9px 0", fontSize: 13,
                      background: sel ? C.gold : C.panel, color: sel ? "#1B160C" : C.sub,
                      border: `1px solid ${sel ? C.gold : C.line}`, borderRadius: 10,
                      cursor: "pointer", fontWeight: sel ? 700 : 400 }}>{label}</button>
                );
              })}
            </div>
            {analyzeMode === "single" && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 6 }}>
                  누구 취향으로 분석할까요? <span style={{ color: C.sub }}>(여러 명 선택 가능)</span>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button onClick={() => toggleAnalyzeFor("common")}
                    style={{ padding: "6px 14px", fontSize: 13, borderRadius: 16,
                      background: analyzeForMulti.includes("common") ? C.gold : C.panel,
                      color: analyzeForMulti.includes("common") ? "#1B160C" : C.sub,
                      border: `1px solid ${analyzeForMulti.includes("common") ? C.gold : C.line}`,
                      cursor: "pointer", fontWeight: analyzeForMulti.includes("common") ? 700 : 400 }}>다 같이</button>
                  {[["me", myLabel]].concat(raters.map((n) => [n, n])).map(([k, label]) => {
                    const sel = analyzeForMulti.includes(k);
                    return (
                      <button key={k} onClick={() => toggleAnalyzeFor(k)}
                        style={{ padding: "6px 14px", fontSize: 13, borderRadius: 16,
                          background: sel ? C.gold : C.panel, color: sel ? "#1B160C" : C.sub,
                          border: `1px solid ${sel ? C.gold : C.line}`, cursor: "pointer",
                          fontWeight: sel ? 700 : 400 }}>
                        {sel && !analyzeForMulti.includes("common") ? "✓ " : ""}{label}
                      </button>
                    );
                  })}
                  <button onClick={() => addFriend((nm) => toggleAnalyzeFor(nm))}
                    style={{ padding: "6px 14px", fontSize: 13, borderRadius: 16,
                      background: "transparent", color: C.goldDim, border: `1px dashed ${C.goldDim}`,
                      cursor: "pointer" }}>+ 친구</button>
                </div>
              </div>
            )}            {analyzeMode === "menu" && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 6 }}>
                  누구 취향으로 골라줄까요? <span style={{ color: C.sub }}>(여러 명 선택 가능)</span>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button onClick={() => toggleMenuFor("common")}
                    style={{ padding: "6px 14px", fontSize: 13, borderRadius: 16,
                      background: menuFor.includes("common") ? C.gold : C.panel,
                      color: menuFor.includes("common") ? "#1B160C" : C.sub,
                      border: `1px solid ${menuFor.includes("common") ? C.gold : C.line}`,
                      cursor: "pointer", fontWeight: menuFor.includes("common") ? 700 : 400 }}>다 같이</button>
                  {[["me", myLabel]].concat(raters.map((n) => [n, n])).map(([k, label]) => {
                    const sel = menuFor.includes(k);
                    return (
                      <button key={k} onClick={() => toggleMenuFor(k)}
                        style={{ padding: "6px 14px", fontSize: 13, borderRadius: 16,
                          background: sel ? C.gold : C.panel, color: sel ? "#1B160C" : C.sub,
                          border: `1px solid ${sel ? C.gold : C.line}`, cursor: "pointer",
                          fontWeight: sel ? 700 : 400 }}>
                        {sel && !menuFor.includes("common") ? "✓ " : ""}{label}
                      </button>
                    );
                  })}
                  <button onClick={() => addFriend((nm) => toggleMenuFor(nm))}
                    style={{ padding: "6px 14px", fontSize: 13, borderRadius: 16,
                      background: "transparent", color: C.goldDim, border: `1px dashed ${C.goldDim}`,
                      cursor: "pointer" }}>+ 친구</button>
                </div>
              </div>
            )}
            {analyzeMode === "menu" ? (
              <div style={{ marginBottom: 14 }}>
                {menuPreviews.length > 0 && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                    {menuPreviews.map((src, i) => (
                      <div key={i} style={{ position: "relative" }}>
                        <img src={src} alt="" style={{ width: 88, height: 88, objectFit: "cover",
                          borderRadius: 10, border: `1px solid ${C.line}` }} />
                        <button onClick={() => removeMenuImage(i)}
                          style={{ position: "absolute", top: -6, right: -6, width: 22, height: 22,
                            borderRadius: "50%", background: "rgba(0,0,0,0.75)", color: "#fff",
                            border: "none", fontSize: 13, cursor: "pointer", lineHeight: 1 }}>×</button>
                      </div>
                    ))}
                  </div>
                )}
                {menuImages.length < MENU_IMG_MAX ? (
                  <div style={{ display: "flex", gap: 10 }}>
                    <button onClick={() => menuCameraRef.current?.click()}
                      style={{ flex: 1, padding: "18px 0", background: C.panel,
                        border: `1px dashed ${C.line}`, borderRadius: 14, cursor: "pointer", color: C.sub }}>
                      <div style={{ fontSize: 24, marginBottom: 4 }}>📷</div>
                      <div style={{ fontSize: 12 }}>사진 찍기</div>
                    </button>
                    <button onClick={() => menuFileRef.current?.click()}
                      style={{ flex: 1, padding: "18px 0", background: C.panel,
                        border: `1px dashed ${C.line}`, borderRadius: 14, cursor: "pointer", color: C.sub }}>
                      <div style={{ fontSize: 24, marginBottom: 4 }}>🖼️</div>
                      <div style={{ fontSize: 12 }}>갤러리 (여러 장)</div>
                    </button>
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: C.sub, textAlign: "center", padding: "8px 0" }}>
                    최대 {MENU_IMG_MAX}장까지 올릴 수 있어요
                  </div>
                )}
                {menuImages.length > 0 && (
                  <div style={{ fontSize: 11, color: C.goldDim, marginTop: 6 }}>
                    {menuImages.length}장 선택됨 · 함께 분석해 목록을 합쳐드려요
                  </div>
                )}
              </div>
            ) : (
              imagePreview ? (
                <div style={{ position: "relative", marginBottom: 14, textAlign: "center" }}>
                  <img src={imagePreview} alt="" style={{ maxHeight: 260, borderRadius: 12,
                    border: `1px solid ${C.line}` }} />
                  <button onClick={() => { setImageData(null); setImagePreview(null); }}
                    style={{ position: "absolute", top: 8, right: 8, width: 28, height: 28,
                      borderRadius: "50%", background: "rgba(0,0,0,0.6)", color: "#fff",
                      border: "none", fontSize: 16, cursor: "pointer" }}>×</button>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
                  <button onClick={() => cameraRef.current?.click()}
                    style={{ flex: 1, padding: "22px 0", background: C.panel,
                      border: `1px dashed ${C.line}`, borderRadius: 14, cursor: "pointer", color: C.sub }}>
                    <div style={{ fontSize: 26, marginBottom: 4 }}>📷</div>
                    <div style={{ fontSize: 13 }}>사진 찍기</div>
                  </button>
                  <button onClick={() => fileRef.current?.click()}
                    style={{ flex: 1, padding: "22px 0", background: C.panel,
                      border: `1px dashed ${C.line}`, borderRadius: 14, cursor: "pointer", color: C.sub }}>
                    <div style={{ fontSize: 26, marginBottom: 4 }}>🖼️</div>
                    <div style={{ fontSize: 13 }}>갤러리에서 고르기</div>
                  </button>
                </div>
              )
            )}
            <input ref={cameraRef} type="file" accept="image/*" capture="environment"
              onChange={onPickImage} style={{ display: "none" }} />
            <input ref={fileRef} type="file" accept="image/*"
              onChange={onPickImage} style={{ display: "none" }} />
            <input ref={menuCameraRef} type="file" accept="image/*" capture="environment"
              onChange={onPickMenuImages} style={{ display: "none" }} />
            <input ref={menuFileRef} type="file" accept="image/*" multiple
              onChange={onPickMenuImages} style={{ display: "none" }} />

            <textarea value={text} onChange={(e) => setText(e.target.value)}
              placeholder={analyzeMode === "menu"
                ? "또는 와인 리스트를 붙여넣어도 돼요. 한 줄에 하나씩."
                : "또는 술에 대해 이야기해 주세요. 예: 에트나의 카리칸테 화이트, 짠 미네랄에 산도 높음"}
              rows={3} style={{ width: "100%", boxSizing: "border-box", background: C.panel,
                border: `1px solid ${C.line}`, borderRadius: 12, color: C.text, padding: 12,
                fontSize: 14, resize: "vertical", marginBottom: 12 }} />

            {analyzeMode === "single" && text.trim() && (() => {
              const pre = findInCellar(text.trim());
              if (!pre) return null;
              return (
                <div onClick={() => gotoCellarItem(pre)}
                  style={{ marginBottom: 12, padding: "10px 12px", borderRadius: 10, cursor: "pointer",
                    background: C.panel2, border: `1px solid ${C.gold}` }}>
                  <div style={{ fontSize: 12, color: C.gold, fontWeight: 700 }}>
                    {pre.status === "wishlist" ? "위시리스트에 있어요" : "셀러에 있어요"}
                    {pre.myScore != null ? ` · ${pre.myScore}점` : ""} — 분석 없이 보기 →
                  </div>
                  <div style={{ fontSize: 12, color: C.sub, marginTop: 2 }}>{pre.name}</div>
                </div>
              );
            })()}

            {analyzeMode === "menu" ? (
              <button onClick={runMenuAnalyze} disabled={menuLoading}
                style={{ width: "100%", padding: 14, background: C.gold, color: "#1B160C",
                  border: "none", borderRadius: 12, fontSize: 15, fontWeight: 700,
                  cursor: "pointer", opacity: menuLoading ? 0.6 : 1 }}>
                {menuLoading ? "읽는 중…" :
                  (menuFor.length === 1 && (menuFor[0] === "me" || menuFor[0] === "나")
                    ? "메뉴판에서 내 취향 찾기"
                    : `메뉴판에서 ${menuForLabel()} 취향 찾기`)}
              </button>
            ) : (
            <button onClick={onAnalyze} disabled={analyzing || candLoading}
              style={{ width: "100%", padding: 14, background: C.gold, color: "#1B160C",
                border: "none", borderRadius: 12, fontSize: 15, fontWeight: 700,
                cursor: "pointer", opacity: (analyzing || candLoading) ? 0.6 : 1 }}>
              {candLoading ? "분석 중…" : analyzing ? "분석 중…" :
                ((analyzeMain === "me" || analyzeMain === "나") ? "내 취향으로 분석하기" : `${analyzeMain} 취향으로 분석하기`)}
            </button>
            )}
            {analyzeMode === "single" && anaHist.length > 0 && (
              <button onClick={() => { setAnaHistQ(""); setShowAnaHist(true); }}
                style={{ width: "100%", padding: "10px", marginTop: 8, background: "transparent",
                  color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13,
                  cursor: "pointer" }}>
                ↺ 지난 분석 보기 ({anaHist.length})
              </button>
            )}

            {error && <div style={{ color: "#D98", marginTop: 12, fontSize: 13 }}>{error}</div>}

            {/* 단일 분석: 후보 목록(여럿일 때) */}
            {analyzeMode === "single" && candidates && (
              <div ref={candRef} style={{ marginTop: 18 }}>
                <div style={{ fontSize: 12, color: C.goldDim, marginBottom: 10, letterSpacing: 1 }}>
                  어떤 술인가요? 골라 주세요
                </div>
                {candidates.map((c, i) => (
                  <button key={i} onClick={() => analyzeOne(c.name, c.kind)}
                    style={{ width: "100%", textAlign: "left", marginBottom: 8, padding: 14,
                      background: C.panel, border: `1px solid ${C.line}`, borderRadius: 12,
                      cursor: "pointer", color: C.text }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ width: 7, height: 7, borderRadius: "50%",
                        background: c.kind === "whisky" ? C.whisky : C.wine }} />
                      <span style={{ fontFamily: "Georgia, serif", fontSize: 16 }}>{c.name}</span>
                      <OwnedBadge name={c.name} />
                    </div>
                    {c.nameKo && c.nameKo !== c.name && (
                      <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>{c.nameKo}</div>
                    )}
                    {c.hint && <div style={{ fontSize: 12, color: C.sub, marginTop: 3 }}>{c.hint}</div>}
                  </button>
                ))}
                <button onClick={() => setCandidates(null)}
                  style={{ width: "100%", marginTop: 4, padding: 10, background: "transparent",
                    color: C.sub, border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 12,
                    cursor: "pointer" }}>다시 검색</button>
              </div>
            )}

            {/* 메뉴판 결과 */}
            {analyzeMode === "menu" && menuResult && menuResult.items && (
              <div ref={menuResultRef} style={{ marginTop: 18 }}>
                {menuResult.note && (
                  <div style={{ fontSize: 12, color: C.sub, marginBottom: 12, lineHeight: 1.5,
                    fontStyle: "italic" }}>{menuResult.note}</div>
                )}
                <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 10, letterSpacing: 1 }}>
                  {menuForLabel()} 취향 기준 · 예측 점수순
                </div>
                {menuResult.items.map((it, i) => {
                  const top3 = i < 3;
                  return (
                    <div key={i} style={{ background: C.panel,
                      border: `1px solid ${top3 ? C.gold : C.line}`, borderRadius: 14,
                      padding: 14, marginBottom: 10 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div style={{ width: 34, height: 34, borderRadius: "50%", flexShrink: 0,
                          display: "flex", alignItems: "center", justifyContent: "center",
                          background: top3 ? C.gold : C.panel2, color: top3 ? "#1B160C" : C.sub,
                          fontWeight: 700, fontSize: 14 }}>
                          {top3 ? "★" : i + 1}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ width: 7, height: 7, borderRadius: "50%",
                              background: it.kind === "whisky" ? C.whisky : C.wine }} />
                            <span style={{ fontSize: 10, color: C.sub, letterSpacing: 1 }}>
                              예측 {it.predictedScore}
                            </span>
                          </div>
                          <div style={{ fontFamily: "Georgia, serif", fontSize: 16, margin: "2px 0" }}>
                            {it.name}
                            <OwnedBadge name={it.name} />
                          </div>
                          {it.nameKo && it.nameKo !== it.name && (
                            <div style={{ fontSize: 11, color: C.sub, marginTop: -1, marginBottom: 2 }}>{it.nameKo}</div>
                          )}
                          <T100Badges matches={t100For(it.name)} onOpen={openT100} />
                          <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.4 }}>{it.why}</div>
                          {it.where && (
                            <div style={{ fontSize: 11, color: C.goldDim, marginTop: 3,
                              display: "flex", alignItems: "center", gap: 3 }}>
                              <span>📍</span>{it.where}
                            </div>
                          )}
                          {it.price && (
                            <div style={{ fontSize: 11, color: C.goldDim, marginTop: 2 }}>
                              가격 {it.price}
                            </div>
                          )}
                          {/* 자세히 토글 */}
                          <button onClick={() => loadMenuDetail(it)}
                            style={{ marginTop: 6, padding: 0, background: "none", border: "none",
                              color: C.goldDim, fontSize: 11, cursor: "pointer" }}>
                            {menuDetailLoading === it.name ? "불러오는 중…"
                              : (menuDetail[it.name] && menuDetail[it.name]._open) ? "접기 ▲" : "자세히 ▼"}
                          </button>
                        </div>
                      </div>

                      {/* 상세 펼침 영역 */}
                      {menuDetail[it.name] && menuDetail[it.name]._open && !menuDetail[it.name].error && (() => {
                        const d = menuDetail[it.name];
                        return (
                          <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.line}`,
                            fontSize: 13, lineHeight: 1.6 }}>
                            {d.profile && (<div style={{ marginBottom: 8 }}>
                              <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>프로파일</span>
                              <div style={{ color: C.text, marginTop: 2 }}>{d.profile}</div></div>)}
                            {d.forYou && (<div style={{ marginBottom: 8 }}>
                              <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>당신에게</span>
                              <div style={{ color: C.text, marginTop: 2 }}>{d.forYou}</div></div>)}
                            {d.pairing && (<div style={{ marginBottom: 8 }}>
                              <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>페어링</span>
                              <div style={{ color: C.text, marginTop: 2 }}>{d.pairing}</div></div>)}
                            {d.serving && (<div style={{ marginBottom: 8 }}>
                              <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>서빙 팁</span>
                              <div style={{ color: C.text, marginTop: 2 }}>{d.serving}</div></div>)}
                            {d.info && (d.info.servingTemp || d.info.drinkWindow || d.info.price) && (
                              <div style={{ marginBottom: 8, padding: "8px 10px", borderRadius: 8,
                                background: C.panel2, border: `1px solid ${C.line}` }}>
                                {d.info.servingTemp && (
                                  <div style={{ fontSize: 12, color: C.text }}>
                                    <span style={{ color: C.goldDim, marginRight: 6 }}>서빙 온도</span>{d.info.servingTemp}
                                  </div>
                                )}
                                {d.info.drinkWindow && (
                                  <div style={{ fontSize: 12, color: C.text, marginTop: 2 }}>
                                    <span style={{ color: C.goldDim, marginRight: 6 }}>시음 적기</span>{fmtDW(d.info.drinkWindow)}
                                    <span style={{ color: C.sub, fontSize: 11 }}> (추정)</span>
                                  </div>
                                )}
                                {d.info.price && (
                                  <div style={{ fontSize: 12, color: C.text, marginTop: 2 }}>
                                    <span style={{ color: C.goldDim, marginRight: 6 }}>가격</span>{priceLabel(d.info)}
                                  </div>
                                )}
                              </div>
                            )}
                            {d.axes && (
                              <div style={{ marginBottom: 8 }}>
                                <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>특성</span>
                                <AxisBars axes={d.axes} />
                              </div>
                            )}
                            {d.est && <div style={{ color: C.goldDim, fontSize: 12 }}>{d.est}</div>}
                          </div>
                        );
                      })()}
                      {menuDetail[it.name] && menuDetail[it.name]._open && menuDetail[it.name].error && (
                        <div style={{ marginTop: 10, fontSize: 12, color: C.sub }}>
                          상세를 불러오지 못했어요. 다시 시도해 주세요.
                        </div>
                      )}
                      {menuDone[it.name] ? (
                        <div style={{ marginTop: 10, padding: "8px 12px", background: C.panel2,
                          borderRadius: 8, fontSize: 12, color: C.gold, display: "flex",
                          alignItems: "center", justifyContent: "space-between" }}>
                          <span>✓ {menuDone[it.name] === "tasted" ? "셀러에 저장됨" : "위시리스트에 담음"}</span>
                          <button onClick={() => setMenuDone((prev) => { const n = { ...prev }; delete n[it.name]; return n; })}
                            style={{ background: "none", border: "none", color: C.sub, fontSize: 11,
                              cursor: "pointer", textDecoration: "underline" }}>다시</button>
                        </div>
                      ) : (
                        <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                          <button onClick={() => saveMenuItem(it, "wishlist")}
                            style={{ flex: 1, padding: "8px", background: "transparent", color: C.gold,
                              border: `1px solid ${C.goldDim}`, borderRadius: 8, fontSize: 12,
                              cursor: "pointer" }}>✧ 위시리스트</button>
                          <button onClick={() => saveMenuItem(it, "tasted")}
                            style={{ flex: 1, padding: "8px", background: "transparent", color: C.sub,
                              border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 12,
                              cursor: "pointer" }}>셀러에 저장</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {result && analyzeMode === "single" && (
              <div ref={resultRef} style={{ marginTop: 18, background: C.panel, border: `1px solid ${C.line}`,
                borderRadius: 16, padding: 18 }}>
                {resultFromHist && (
                  <div style={{ marginBottom: 12, display: "flex", alignItems: "center", gap: 8,
                    fontSize: 12, color: C.sub }}>
                    <span style={{ flex: 1 }}>↺ 지난 분석 · {new Date(resultFromHist).toLocaleDateString("ko-KR")}</span>
                    <button onClick={() => analyzeOne(result.name, result.kind, { force: true })} disabled={analyzing}
                      style={{ padding: "5px 10px", fontSize: 12, background: "transparent", color: C.gold,
                        border: `1px solid ${C.goldDim}`, borderRadius: 8, cursor: "pointer" }}>
                      {analyzing ? "분석 중…" : "새로 분석"}
                    </button>
                  </div>
                )}
                {cellarMatch && (
                  <div style={{ marginBottom: 14, padding: "10px 12px", borderRadius: 12,
                    background: C.panel2, border: `1px solid ${C.gold}` }}>
                    <div style={{ fontSize: 13, color: C.gold, fontWeight: 700 }}>
                      {cellarMatch.status === "wishlist" ? "이미 위시리스트에 있어요" : "이미 셀러에 있어요"}
                      {cellarMatch.myScore != null ? ` · ${cellarMatch.myScore}점` : ""}
                    </div>
                    <div style={{ fontSize: 12, color: C.sub, marginTop: 2 }}>{cellarMatch.name}</div>
                    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                      <button onClick={() => gotoCellarItem(cellarMatch)}
                        style={{ flex: 1, padding: "8px 10px", fontSize: 12, borderRadius: 8,
                          background: C.gold, color: "#1a1410", border: "none", fontWeight: 700,
                          cursor: "pointer" }}>기존 기록 보기</button>
                      <button onClick={() => setCellarMatch(null)}
                        style={{ flex: 1, padding: "8px 10px", fontSize: 12, borderRadius: 8,
                          background: "transparent", color: C.sub, border: `1px solid ${C.line}`,
                          cursor: "pointer" }}>새로 분석한 결과 보기</button>
                    </div>
                  </div>
                )}
                <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
                  <ScoreRing value={commonAvg != null ? commonAvg : result.predictedScore} predicted={true} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1 }}>
                      {result.kind === "whisky" ? "WHISKY" : "WINE"} · {commonAvg != null ? "평균 예측 선호도" : "예측 선호도"}
                    </div>
                    <div style={{ fontFamily: "Georgia, serif", fontSize: 19, marginTop: 2 }}>
                      {result.name}
                      <OwnedBadge name={result.name} />
                    </div>
                    {result.nameKo && result.nameKo !== result.name && (
                      <div style={{ fontSize: 12, color: C.sub, marginTop: 1 }}>{result.nameKo}</div>
                    )}
                    <CriticBadges c={criticsFor(result.name, result.critics, result.bottle)} onRetry={() => retryCritics(result.name, result.kind)} />
                    <T100Badges matches={t100For(result.name)} onOpen={openT100} />
                  </div>
                </div>
                <BottleThumb c={criticsFor(result.name, result.critics, result.bottle)} h={240} wide />
                <div style={{ marginTop: 14, fontSize: 13, color: C.sub, lineHeight: 1.5 }}>
                  <b style={{ color: C.gold }}>닮은 것</b> · {safeStr(result.resembles)}
                </div>
                {result.info && (() => {
                  const inf = result.info;
                  const isWhisky = result.kind === "whisky";
                  const rows = isWhisky
                    ? [["캐스크", inf.cask], ["지역", inf.caskRegion], ["서빙", inf.servingTemp], ["가격", priceLabel(inf)]]
                    : [["품종", inf.grapes], ["지역", inf.region], ["서빙 온도", inf.servingTemp], ["가격", priceLabel(inf)]];
                  const shown = rows.filter((r) => r[1] && String(r[1]).trim());
                  const dw = inf.drinkWindow && fmtDW(inf.drinkWindow);
                  if (!shown.length && !dw) return null;
                  return (
                    <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 10,
                      background: C.panel2, border: `1px solid ${C.line}` }}>
                      {shown.map(([k, v]) => (
                        <div key={k} style={{ fontSize: 12, color: C.text, marginBottom: 3 }}>
                          <span style={{ color: C.goldDim, marginRight: 6 }}>{k}</span>{v}
                        </div>
                      ))}
                      {dw && (
                        <div style={{ fontSize: 12, color: C.text, marginBottom: 3 }}>
                          <span style={{ color: C.goldDim, marginRight: 6 }}>시음 적기</span>{dw}
                          <span style={{ color: C.sub, fontSize: 11 }}> (추정)</span>
                        </div>
                      )}
                      {result.infoUncertain && (
                        <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>※ 일부 추정 정보예요</div>
                      )}
                    </div>
                  );
                })()}
                {/* 지도는 info 유무와 무관하게 이름·지역으로 판정(판정 실패 시 스스로 안 나옴) */}
                <RegionMap info={result.info} name={result.name} />
                <div style={{ marginTop: 8, fontSize: 13, color: C.text, lineHeight: 1.6 }}>
                  {result.reason}
                </div>
                <div style={{ marginTop: 6, fontSize: 11, color: C.sub }}>
                  신뢰도: {result.confidence} · {commonAvg != null ? `${raterScores.length}명 평균` : ((analyzeMain === "me" || analyzeMain === "나") ? "내" : analyzeMain + "의")} 예측 점수(추정)
                </div>
                {(result.scoreCorrupted || (commonAvg == null && result.predictedScore == null)) && (
                  <div style={{ marginTop: 8, padding: "8px 12px", fontSize: 12, color: "#D9B", 
                    background: "rgba(180,120,120,0.12)", borderRadius: 8, border: "1px solid rgba(180,120,120,0.3)" }}>
                    예측 점수를 신뢰할 수 있는 범위(0~100)로 얻지 못했어요. "다시 검색"으로 재분석해 주세요.
                  </div>
                )}
                {raterScores && raterScores.length > 0 && (
                  <div style={{ marginTop: 14, padding: 12, background: C.panel2,
                    borderRadius: 10, border: `1px solid ${C.line}` }}>
                    <div style={{ fontSize: 11, color: C.gold, letterSpacing: 1, marginBottom: 10 }}>
                      평가자별 예측 비교
                    </div>
                    {raterScores.slice().sort((a, b) => (b.score || 0) - (a.score || 0)).map((rs) => {
                      const label = isSelfKey(rs.rater) ? myLabel : (rs.rater === "common" ? "다 같이" : rs.rater);
                      const pct = Math.max(0, Math.min(100, rs.score || 0));
                      return (
                        <div key={rs.rater} style={{ marginBottom: 10 }}>
                          <div style={{ display: "flex", justifyContent: "space-between",
                            alignItems: "baseline", marginBottom: 3 }}>
                            <span style={{ fontSize: 13, color: C.text, fontWeight: 600 }}>{label}</span>
                            <span style={{ fontSize: 14, color: C.gold, fontFamily: "Georgia, serif" }}>
                              {rs.score}{rs.confidence === "low" && (
                                <span style={{ fontSize: 10, color: C.sub }}> ?</span>
                              )}
                            </span>
                          </div>
                          <div style={{ height: 6, background: C.line, borderRadius: 3, overflow: "hidden" }}>
                            <div style={{ width: pct + "%", height: "100%", background: C.gold }} />
                          </div>
                          {rs.why && (
                            <div style={{ fontSize: 11, color: C.sub, marginTop: 3, lineHeight: 1.4 }}>{rs.why}</div>
                          )}
                        </div>
                      );
                    })}
                    <div style={{ fontSize: 10, color: C.sub, marginTop: 2 }}>
                      ? = 평가 기록이 적어 신뢰도 낮음
                    </div>
                  </div>
                )}
                {/* 상세(프로파일·당신에게·페어링·서빙) — analyze 응답에 함께 온다 */}
                {(result.profile || result.forYou || result.pairing || result.serving) && (
                  <div style={{ marginTop: 14 }}>
                    {result.profile && (
                      <div style={{ marginBottom: 10 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>프로파일</span>
                        <div style={{ color: C.text, marginTop: 3, fontSize: 13, lineHeight: 1.7 }}>
                          {safeStr(result.profile)}
                        </div>
                      </div>
                    )}
                    {result.forYou && (
                      <div style={{ marginBottom: 10 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>당신에게</span>
                        <div style={{ color: C.text, marginTop: 3, fontSize: 13, lineHeight: 1.7 }}>
                          {safeStr(result.forYou)}
                        </div>
                      </div>
                    )}
                    {result.pairing && (
                      <div style={{ marginBottom: 10 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>🍽 페어링</span>
                        <div style={{ color: C.text, marginTop: 3, fontSize: 13, lineHeight: 1.6 }}>
                          {safeStr(result.pairing)}
                        </div>
                      </div>
                    )}
                    {result.serving && (
                      <div style={{ marginBottom: 4 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>서빙 팁</span>
                        <div style={{ color: C.text, marginTop: 3, fontSize: 13, lineHeight: 1.6 }}>
                          {safeStr(result.serving)}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {result.axes && (
                  <div style={{ marginTop: 12 }}>
                    <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>특성</span>
                    <AxisBars axes={result.axes} />
                  </div>
                )}
                <div style={{ marginTop: 16, borderTop: `1px solid ${C.line}`, paddingTop: 14 }}>
                  {/* 함께한 사람 · 메모 */}
                  <input value={companions} onChange={(e) => setCompanions(e.target.value)}
                    placeholder="누구와 함께? (예: 유진, 동생)"
                    style={{ width: "100%", boxSizing: "border-box", background: C.panel2,
                      border: `1px solid ${C.line}`, borderRadius: 8, color: C.text,
                      padding: "9px 12px", fontSize: 13, marginBottom: 8 }} />
                  <textarea value={note} onChange={(e) => setNote(e.target.value)}
                    placeholder="어떻게 마셨는지, 어떤 느낌이었는지 메모"
                    rows={2} style={{ width: "100%", boxSizing: "border-box", background: C.panel2,
                      border: `1px solid ${C.line}`, borderRadius: 8, color: C.text,
                      padding: "9px 12px", fontSize: 13, marginBottom: 12, resize: "vertical" }} />
                  {resultSaved ? (
                    <div>
                      <div style={{ padding: "12px 14px", background: C.panel2,
                        border: `1px solid ${C.goldDim}`, borderRadius: 10, marginBottom: 10,
                        fontSize: 13, color: C.gold }}>
                        ✓ {resultSaved.status === "wishlist" ? "위시리스트에 담김" : "셀러에 저장됨"}
                        {(Number(resultSaved.stock) || 0) > 0 ? ` · 🍾 ${resultSaved.stock}병 입고됨` : ""}
                        <div style={{ color: C.sub, fontSize: 11, marginTop: 3 }}>
                          결과는 계속 볼 수 있어요. 수정은 셀러 탭에서.
                        </div>
                      </div>
                      <button onClick={() => { setResult(null); setResultSaved(null); setText("");
                        setImageData(null); setImagePreview(null); setCompanions(""); setNote(""); setStockOnSave(0); }}
                        style={{ width: "100%", padding: 11, background: "transparent",
                          color: C.sub, border: `1px solid ${C.line}`, borderRadius: 8,
                          fontSize: 13, cursor: "pointer" }}>
                        새 분석 시작
                      </button>
                    </div>
                  ) : (
                  <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10,
                    background: C.panel2, border: `1px solid ${C.line}`, borderRadius: 10, padding: "8px 12px" }}>
                    <span style={{ color: (Number(stockOnSave) || 0) > 0 ? C.gold : C.goldDim,
                      fontSize: 11, letterSpacing: 1, flex: 1 }}>🍾 실물 셀러 입고</span>
                    <button onClick={() => setStockOnSave((n) => Math.max(0, (Number(n) || 0) - 1))}
                      disabled={!(Number(stockOnSave) || 0)}
                      style={{ width: 30, height: 30, borderRadius: 8, border: `1px solid ${C.line}`,
                        background: "transparent", color: C.text, fontSize: 16, cursor: "pointer",
                        opacity: (Number(stockOnSave) || 0) ? 1 : 0.35 }}>−</button>
                    <span style={{ color: C.text, fontSize: 14, fontWeight: 700, minWidth: 34, textAlign: "center" }}>
                      {Number(stockOnSave) || 0}병
                    </span>
                    <button onClick={() => setStockOnSave((n) => (Number(n) || 0) + 1)}
                      style={{ width: 30, height: 30, borderRadius: 8, border: `1px solid ${C.goldDim}`,
                        background: "transparent", color: C.gold, fontSize: 16, cursor: "pointer" }}>+</button>
                  </div>
                  <div style={{ fontSize: 12, color: C.sub, marginBottom: 8 }}>
                    이미 마셔봤다면 점수를 입력하세요
                  </div>
                  <ScoreInput onSubmit={(s) => saveResult(s)} />
                  <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                    <button onClick={() => saveResult(null)}
                      style={{ flex: 1, padding: 11, background: "transparent",
                        color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 8,
                        fontSize: 13, cursor: "pointer" }}>
                      예측치로 저장
                    </button>
                    <button onClick={() => saveResult(null, "wishlist")}
                      style={{ flex: 1, padding: 11, background: "transparent",
                        color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 8,
                        fontSize: 13, cursor: "pointer" }}>
                      ✧ 위시리스트로
                    </button>
                  </div>
                  </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {tab === "cellar" && (
          <section>
            {entries.length === 0 && syncing && (
              <div style={{ textAlign: "center", color: C.sub, padding: "60px 20px", fontSize: 14 }}>기록을 불러오는 중이에요…</div>
            )}
            {entries.length === 0 && !syncing && (
              <div style={{ textAlign: "center", color: C.sub, padding: "50px 20px" }}>
                <div style={{ fontSize: 40, marginBottom: 12 }}>🍷</div>
                <div style={{ fontSize: 15, color: C.text, marginBottom: 6 }}>아직 기록이 없어요</div>
                <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 20 }}>
                  마셔봤거나 궁금한 술을 분석해<br />나만의 취향 다이어리를 시작해 보세요.
                </div>
                <button onClick={() => setTab("add")}
                  style={{ padding: "12px 24px", background: C.gold, color: "#1B160C", border: "none",
                    borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
                  첫 술 분석하기
                </button>
              </div>
            )}
            {(() => {
              return hasDup ? (
                <button onClick={mergeAll} disabled={merging}
                  style={{ width: "100%", padding: "11px", marginBottom: 12, background: "transparent",
                    color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13,
                    cursor: "pointer", opacity: merging ? 0.6 : 1 }}>
                  {merging ? "합치는 중…" : "⊟ 같은 술 중복 합치기"}
                </button>
              ) : null;
            })()}
            {entries.some((e) => (Number(e.stock) || 0) > 0) && (
              <button onClick={() => setShowCellarList(true)}
                style={{ width: "100%", padding: "11px", marginBottom: 12, background: "transparent",
                  color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13,
                  cursor: "pointer" }}>
                📜 내 셀러 리스트 (보유 {entries.filter((e) => (Number(e.stock) || 0) > 0).length}종)
              </button>
            )}
            {(() => {
              const missing = entries.filter((e) => !(e.info && e.info.price)).length;
              if (!missing) return null;
              const prog = priceFillProg;
              return (
                <button onClick={fillPrices} disabled={!!prog}
                  style={{ width: "100%", padding: "11px", marginBottom: 12, background: "transparent",
                    color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13,
                    cursor: "pointer", opacity: prog ? 0.6 : 1 }}>
                  {prog ? `가격 추정 중… ${prog.done}/${prog.total}` : `₩ 가격 채우기 (${missing}건, 추정가)`}
                </button>
              );
            })()}
            {serverKeeps !== false && (() => {
              const names = new Set(entries.filter(cellarNeedsCritics).map((e) => criticKey(e.name)).filter(Boolean));
              if (!names.size) return null;
              const prog = criticFillProg;
              return (
                <button onClick={fillCellarCritics} disabled={!!prog}
                  style={{ width: "100%", padding: "11px", marginBottom: 12, background: "transparent",
                    color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13,
                    cursor: "pointer", opacity: prog ? 0.6 : 1 }}>
                  {prog ? `평론가 점수·사진 찾는 중… ${prog.done}/${prog.total}` : `★ 평론가 점수·병 사진 채우기 (${names.size}종)`}
                </button>
              );
            })()}
            {error && tab === "cellar" && (
              <div style={{ color: C.gold, fontSize: 13, marginBottom: 10, textAlign: "center" }}>
                {error}
              </div>
            )}
            {entries.length > 0 && (
              <div style={{ position: "relative", marginBottom: 10 }}>
                <input value={search} onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") setSearchHist(pushSearchHist(search)); }}
                  onBlur={() => setSearchHist(pushSearchHist(search))}
                  placeholder="술 이름 검색 (한글·영문·부분)"
                  style={{ width: "100%", boxSizing: "border-box", background: C.panel,
                    border: `1px solid ${C.line}`, borderRadius: 10, color: C.text,
                    padding: "10px 34px 10px 12px", fontSize: 14 }} />
                {search && (
                  <button onClick={() => setSearch("")}
                    style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
                      background: "none", border: "none", color: C.sub, fontSize: 18, cursor: "pointer" }}>×</button>
                )}
              </div>
            )}
            {/* 최근 검색어 — 탭하면 바로 재검색 */}
            {entries.length > 0 && !search.trim() && searchHist.length > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
                <span style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1 }}>최근 검색</span>
                {searchHist.map((q) => (
                  <button key={q} onClick={() => setSearch(q)}
                    style={{ padding: "4px 10px", borderRadius: 12, border: `1px solid ${C.line}`,
                      background: "transparent", color: C.sub, fontSize: 12, cursor: "pointer" }}>
                    {q}
                  </button>
                ))}
                <button onClick={() => {
                    try { localStorage.removeItem(SEARCH_HIST_KEY); } catch (e) {}
                    setSearchHist([]);
                  }}
                  style={{ padding: "4px 8px", background: "none", border: "none",
                    color: C.sub, fontSize: 11, cursor: "pointer" }}>지우기</button>
              </div>
            )}
            {entries.length > 0 && (
              <div style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "center" }}>
                <span style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1 }}>정렬</span>
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}
                  style={{ flex: 1, background: C.panel, color: C.text, border: `1px solid ${C.line}`,
                    borderRadius: 8, padding: "8px 10px", fontSize: 13, cursor: "pointer" }}>
                  <option value="recent">{kindFilter === "wishlist" ? "최근 담은순" : "최신순"}</option>
                  <option value="oldest">{kindFilter === "wishlist" ? "오래 담은순" : "오래된순"}</option>
                  {kindFilter !== "wishlist" && <option value="scoreHigh">내 점수 높은순</option>}
                  {kindFilter !== "wishlist" && <option value="scoreLow">내 점수 낮은순</option>}
                  <option value="predHigh">예측 점수 높은순</option>
                  {kindFilter !== "wishlist" && raters.map((n) => (
                    <option key={n} value={`friend:${n}`}>{n} 점수 높은순</option>
                  ))}
                </select>
              </div>
            )}
            {entries.length > 0 && (
              <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
                {[["all", "전체"], ["wine", "와인"], ["whisky", "위스키"], ["stock", "보유 중"], ["wishlist", "위시리스트"]].map(([k, label]) => {
                  const isWish = k === "wishlist" || k === "stock";
                  const count = k === "wishlist" ? entries.filter((e) => e.status === "wishlist").length
                    : k === "stock" ? entries.filter((e) => (Number(e.stock) || 0) > 0).length : 0;
                  // '보유 중'은 위시 상태여도 재고가 있으면 포함 — 재고 관리 기준을 셀러 리스트와 일치시킴
                  return (
                  <button key={k} onClick={() => {
                    setKindFilter(k);
                    if (k === "wishlist" && (sortBy === "scoreHigh" || sortBy === "scoreLow" || sortBy.startsWith("friend:"))) {
                      setSortBy("recent");
                    }
                  }}
                    style={{ flex: isWish ? "1 0 48%" : 1, padding: "8px 0", fontSize: 13,
                      background: kindFilter === k ? C.gold : C.panel,
                      color: kindFilter === k ? "#1B160C" : C.sub,
                      border: `1px solid ${kindFilter === k ? C.gold : C.line}`,
                      borderRadius: 8, cursor: "pointer", fontWeight: kindFilter === k ? 700 : 400 }}>
                    {label}{isWish && count > 0 ? ` (${count})` : ""}
                  </button>
                  );
                })}
              </div>
            )}
            {cellarItems.slice(0, cellarShown)
              .map((e) => {
              const open = expandedIds.has(e.id);
              const isWish = e.status === "wishlist";
              return (
              <div key={e.id} id={"cellar-item-" + e.id} style={{ background: C.panel, border: `1px solid ${open ? C.goldDim : C.line}`,
                borderRadius: 14, padding: 14, marginBottom: 10 }}>
                <div style={{ display: "flex", gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0, cursor: "pointer" }}
                    onClick={() => toggleExpand(e.id)}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ width: 7, height: 7, borderRadius: "50%",
                        background: e.kind === "whisky" ? C.whisky : C.wine }} />
                      <span style={{ fontSize: 10, color: C.sub, letterSpacing: 1 }}>
                        {e.kind === "whisky" ? "WHISKY" : "WINE"}{isWish ? " · 위시리스트" : ""}{(Number(e.stock) || 0) > 0 ? ` · 🍾 보유 ${e.stock}병` : ""}{e.image ? " · 📷" : ""} · {e.date}{e._pending ? " · ⟳ 전송 대기" : ""}
                        {isWish && isOldWish(e) && (
                          <span style={{ color: C.goldDim, marginLeft: 4 }}>· ⏳ 오래됨</span>
                        )}
                      </span>
                    </div>
                    {/* 접힌 상태: 영문·한글 이름만(줄바꿈해 끝까지). 맛 요약은 펼쳤을 때만 */}
                    <div style={{ fontFamily: "Georgia, serif", fontSize: 16, margin: "3px 0", lineHeight: 1.3,
                      wordBreak: "keep-all", overflowWrap: "anywhere" }}>
                      {e.name}
                    </div>
                    {e.nameKo && e.nameKo !== e.name && (
                      <div style={{ fontSize: 13, color: C.sub, marginTop: 0, marginBottom: 2, lineHeight: 1.35,
                        wordBreak: "keep-all", overflowWrap: "anywhere" }}>
                        {e.nameKo}
                      </div>
                    )}
                    {open && (
                      <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.4, marginTop: 4 }}>{safeStr(e.resembles)}</div>
                    )}
                    <CriticBadges c={cellarCritics(e)} quiet />
                    <T100Badges matches={t100For(e.name)} onOpen={openT100} />
                    {/* 내 점수(없으면 예측) — 전문가 평점 바로 아래 */}
                    {(e.myScore != null || e.predictedScore != null) && (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                        <ScoreRing value={e.myScore ?? e.predictedScore} size={50} predicted={e.myScore == null} />
                        <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.5,
                          color: e.myScore != null ? C.gold : C.sub }}>
                          {e.myScore != null ? "내 점수" : "예측 점수"}
                        </span>
                      </div>
                    )}
                  </div>
                  {/* 오른쪽 열: 위에 ×, 그 아래 병 사진 */}
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0, gap: 2 }}>
                    <button onClick={() => removeEntry(e.id)}
                      style={{ background: "none", border: "none", color: C.line, fontSize: 18,
                        cursor: "pointer", padding: "0 2px", lineHeight: 1 }}>×</button>
                    <BottleThumb c={cellarPhoto(e)} h={150} w={104} />
                  </div>
                </div>

                {/* 펼침 상세 */}
                {open && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.line}`,
                    fontSize: 13, lineHeight: 1.6 }}>
                    {e.image && (
                      <img src={e.image} alt="" style={{ width: "100%", maxHeight: 280,
                        objectFit: "cover", borderRadius: 10, marginBottom: 10, display: "block" }}
                        onError={imgFallback} />
                    )}
                    {e.info && (() => {
                      const inf = e.info;
                      const isWhisky = e.kind === "whisky";
                      const rows = isWhisky
                        ? [["캐스크", inf.cask], ["지역", inf.caskRegion], ["서빙", inf.servingTemp], ["가격", priceLabel(inf)]]
                        : [["품종", inf.grapes], ["지역", inf.region], ["서빙 온도", inf.servingTemp], ["가격", priceLabel(inf)]];
                      const shown = rows.filter((r) => r[1] && String(r[1]).trim());
                      const dw = inf.drinkWindow && fmtDW(inf.drinkWindow);
                      if (!shown.length && !dw) return null;
                      return (
                        <div style={{ marginBottom: 10, padding: "10px 12px", borderRadius: 10,
                          background: C.panel2, border: `1px solid ${C.line}` }}>
                          {shown.map(([k, v]) => (
                            <div key={k} style={{ fontSize: 12, color: C.text, marginBottom: 3 }}>
                              <span style={{ color: C.goldDim, marginRight: 6 }}>{k}</span>{v}
                            </div>
                          ))}
                          {dw && (
                            <div style={{ fontSize: 12, color: C.text, marginBottom: 3 }}>
                              <span style={{ color: C.goldDim, marginRight: 6 }}>시음 적기</span>{dw}
                              <span style={{ color: C.sub, fontSize: 11 }}> (추정)</span>
                            </div>
                          )}
                          {e.infoUncertain && (
                            <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>※ 일부 추정 정보예요</div>
                          )}
                        </div>
                      );
                    })()}
                    {/* 지도는 info 유무와 무관하게 이름·지역으로 판정(판정 실패 시 스스로 안 나옴) */}
                    <RegionMap info={e.info} name={e.name} />
                    {/* 실물 셀러 재고 입출고 */}
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10,
                      background: C.panel2, border: `1px solid ${C.line}`, borderRadius: 10, padding: "8px 12px" }}>
                      <span style={{ color: C.goldDim, fontSize: 11, letterSpacing: 1, flex: 1 }}>🍾 실물 셀러 재고</span>
                      <button onClick={() => adjustStock(e, -1)} disabled={!(Number(e.stock) || 0)}
                        style={{ width: 30, height: 30, borderRadius: 8, border: `1px solid ${C.line}`,
                          background: "transparent", color: C.text, fontSize: 16, cursor: "pointer",
                          opacity: (Number(e.stock) || 0) ? 1 : 0.35 }}>−</button>
                      <span style={{ color: C.text, fontSize: 14, fontWeight: 700, minWidth: 34, textAlign: "center" }}>
                        {Number(e.stock) || 0}병
                      </span>
                      <button onClick={() => adjustStock(e, 1)}
                        style={{ width: 30, height: 30, borderRadius: 8, border: `1px solid ${C.goldDim}`,
                          background: "transparent", color: C.gold, fontSize: 16, cursor: "pointer" }}>+</button>
                    </div>
                    {e.reason && (
                      <div style={{ marginBottom: 8 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>분석 근거</span>
                        <div style={{ color: C.text, marginTop: 2 }}>{e.reason}</div>
                      </div>
                    )}
                    {/* 저장된 상세(자세히) — 메뉴판/분석/추천에서 함께 저장된 내용 */}
                    {e.detail && e.detail.profile && (
                      <div style={{ marginBottom: 8 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>프로파일</span>
                        <div style={{ color: C.text, marginTop: 2, fontSize: 13, lineHeight: 1.6 }}>{e.detail.profile}</div>
                      </div>
                    )}
                    {e.detail && e.detail.forYou && (
                      <div style={{ marginBottom: 8 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>당신에게</span>
                        <div style={{ color: C.text, marginTop: 2, fontSize: 13, lineHeight: 1.6 }}>{e.detail.forYou}</div>
                      </div>
                    )}
                    {e.detail && e.detail.serving && (
                      <div style={{ marginBottom: 8 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>서빙 팁</span>
                        <div style={{ color: C.text, marginTop: 2, fontSize: 13, lineHeight: 1.6 }}>{e.detail.serving}</div>
                      </div>
                    )}
                    {/* 특성 막대 */}
                    {e.axes ? (
                      <div style={{ marginBottom: 10 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>특성</span>
                        <AxisBars axes={e.axes} />
                      </div>
                    ) : (
                      <button onClick={() => analyzeAxes(e)} disabled={axesLoading === e.id}
                        style={{ marginBottom: 10, padding: "6px 12px", fontSize: 12,
                          background: "transparent", color: C.gold, border: `1px solid ${C.goldDim}`,
                          borderRadius: 8, cursor: "pointer" }}>
                        {axesLoading === e.id ? "분석 중…" : "특성 막대 분석하기"}
                      </button>
                    )}
                    {/* 페어링 (개별 조회값 우선, 없으면 저장된 상세의 페어링) */}
                    {(e.pairing || (e.detail && e.detail.pairing)) ? (
                      <div style={{ marginBottom: 10 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>🍽 페어링</span>
                        <div style={{ color: C.text, marginTop: 2, fontSize: 13, lineHeight: 1.5 }}>{e.pairing || e.detail.pairing}</div>
                      </div>
                    ) : (
                      <button onClick={() => loadPairing(e)} disabled={pairingLoading === e.id}
                        style={{ marginBottom: 10, marginLeft: 6, padding: "6px 12px", fontSize: 12,
                          background: "transparent", color: C.gold, border: `1px solid ${C.goldDim}`,
                          borderRadius: 8, cursor: "pointer" }}>
                        {pairingLoading === e.id ? "찾는 중…" : "🍽 페어링 보기"}
                      </button>
                    )}
                    {/* 피드에 공유 (위시리스트 제외) */}
                    {!isWish && (
                      <button onClick={() => shareToFeed(e)}
                        style={{ marginBottom: 10, marginLeft: 6, padding: "6px 12px", fontSize: 12,
                          background: "transparent", color: C.gold, border: `1px solid ${C.goldDim}`,
                          borderRadius: 8, cursor: "pointer" }}>
                        ❖ 피드에 공유
                      </button>
                    )}
                    {/* 퀴즈로 (와인·위스키 모두) — 퀴즈 탭을 숨긴 동안은 숨김 */}
                    {SHOW_QUIZ && (
                      <button onClick={() => quizFromCellar(e)}
                        style={{ marginBottom: 10, marginLeft: 6, padding: "6px 12px", fontSize: 12,
                          background: "transparent", color: C.gold, border: `1px solid ${C.goldDim}`,
                          borderRadius: 8, cursor: "pointer" }}>
                        ◈ 퀴즈
                      </button>
                    )}
                    <button onClick={() => editEntry === e.id ? setEditEntry(null) : startEditEntry(e)}
                      style={{ marginBottom: 10, marginLeft: 6, padding: "6px 12px", fontSize: 12,
                        background: "transparent", color: C.sub, border: `1px solid ${C.line}`,
                        borderRadius: 8, cursor: "pointer" }}>
                      ✎ 정보 수정
                    </button>
                    {/* 정보 편집 폼 */}
                    {editEntry === e.id && (
                      <div style={{ background: C.panel2, border: `1px solid ${C.goldDim}`,
                        borderRadius: 10, padding: 12, marginBottom: 10 }}>
                        <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 6 }}>이름</div>
                        <input value={editVals.name} onChange={(ev) => setEditVals((p) => ({ ...p, name: ev.target.value }))}
                          style={{ width: "100%", boxSizing: "border-box", background: C.panel,
                            border: `1px solid ${C.line}`, borderRadius: 8, color: C.text,
                            padding: "8px 10px", fontSize: 14, marginBottom: 10 }} />
                        <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 6 }}>한글 표기 (선택)</div>
                        <input value={editVals.nameKo} onChange={(ev) => setEditVals((p) => ({ ...p, nameKo: ev.target.value }))}
                          placeholder="예: 라르망디에-베르니에"
                          style={{ width: "100%", boxSizing: "border-box", background: C.panel,
                            border: `1px solid ${C.line}`, borderRadius: 8, color: C.text,
                            padding: "8px 10px", fontSize: 14, marginBottom: 10 }} />
                        <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 6 }}>종류</div>
                        <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
                          {[["wine", "와인"], ["whisky", "위스키"]].map(([k, label]) => {
                            const sel = editVals.kind === k;
                            return (
                              <button key={k} onClick={() => setEditVals((p) => ({ ...p, kind: k, subtype: k === "whisky" ? "whisky" : (p.subtype === "whisky" ? "" : p.subtype) }))}
                                style={{ flex: 1, padding: "7px 0", fontSize: 13, borderRadius: 8,
                                  background: sel ? C.gold : C.panel, color: sel ? "#1B160C" : C.sub,
                                  border: `1px solid ${sel ? C.gold : C.line}`, cursor: "pointer" }}>{label}</button>
                            );
                          })}
                        </div>
                        {editVals.kind === "wine" && (
                          <React.Fragment>
                            <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 6 }}>세부 종류</div>
                            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 10 }}>
                              {[["", "미지정"], ["champagne", "샴페인"], ["white", "화이트"], ["red", "레드"],
                                ["rose", "로제"], ["sweet", "스위트"]].map(([k, label]) => {
                                const sel = editVals.subtype === k;
                                return (
                                  <button key={k || "none"} onClick={() => setEditVals((p) => ({ ...p, subtype: k }))}
                                    style={{ padding: "5px 10px", fontSize: 12, borderRadius: 12,
                                      background: sel ? C.goldDim : C.panel, color: sel ? "#fff" : C.sub,
                                      border: `1px solid ${sel ? C.goldDim : C.line}`, cursor: "pointer" }}>{label}</button>
                                );
                              })}
                            </div>
                          </React.Fragment>
                        )}
                        <div style={{ display: "flex", gap: 8 }}>
                          <button onClick={() => setEditEntry(null)}
                            style={{ flex: 1, padding: 9, background: "transparent", color: C.sub,
                              border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 13, cursor: "pointer" }}>취소</button>
                          <button onClick={() => saveEditEntry(e)}
                            style={{ flex: 2, padding: 9, background: C.gold, color: "#1B160C", border: "none",
                              borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>저장</button>
                        </div>
                      </div>
                    )}
                    {/* 평가자별 점수 */}
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10, alignItems: "center" }}>
                      {e.predictedScore != null ? (
                        <span style={{ fontSize: 12, color: C.sub }}>예측 {e.predictedScore}</span>
                      ) : (
                        <button onClick={() => derivePredicted(e)} disabled={axesLoading === e.id}
                          style={{ fontSize: 11, padding: "3px 10px", borderRadius: 10,
                            background: "transparent", color: C.gold, border: `1px solid ${C.goldDim}`,
                            cursor: "pointer" }}>
                          {axesLoading === e.id ? "도출 중…" : "예측 점수 도출"}
                        </button>
                      )}
                      {e.myScore != null && (
                        <span style={{ fontSize: 12, padding: "2px 8px", borderRadius: 10,
                          background: C.panel2, color: C.gold }}>{myLabel} {e.myScore}</span>
                      )}
                      {e.scores && Object.keys(e.scores).map((n) => (
                        <span key={n} style={{ fontSize: 12, padding: "2px 8px", borderRadius: 10,
                          background: C.panel2, color: C.text }}>{n} {e.scores[n]}</span>
                      ))}
                    </div>

                    {/* 평가자 선택 + 점수 입력 */}
                    <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 10 }}>
                      <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 6 }}>평가 추가/수정</div>
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 8 }}>
                        {["나"].concat(raters).map((name) => {
                          const sel = (ratingFor[e.id] || "나") === name;
                          return (
                            <button key={name} onClick={() => setRatingFor((p) => ({ ...p, [e.id]: name }))}
                              style={{ padding: "4px 10px", fontSize: 12, borderRadius: 14,
                                background: sel ? C.gold : C.panel2, color: sel ? "#1B160C" : C.sub,
                                border: `1px solid ${sel ? C.gold : C.line}`, cursor: "pointer" }}>
                              {name === "나" ? myLabel : name}
                            </button>
                          );
                        })}
                        <button onClick={() => addFriend((nm) => setRatingFor((p) => ({ ...p, [e.id]: nm })))}
                          style={{ padding: "4px 10px", fontSize: 12, borderRadius: 14,
                          background: "transparent", color: C.gold, border: `1px dashed ${C.goldDim}`,
                          cursor: "pointer" }}>+ 친구</button>
                      </div>
                      <ScoreInput onSubmit={(s) => {
                        const who = ratingFor[e.id] || "나";
                        setRating(e.id, who === "나" ? "me" : who, s);
                      }} />
                      <button onClick={() => {
                        const who = ratingFor[e.id] || "나";
                        const raterKey = who === "나" ? "me" : who;
                        // 화면 즉시 반영
                        setEntries((prev) => prev.map((x) => {
                          if (x.id !== e.id) return x;
                          if (raterKey === "me") return { ...x, myScore: null };
                          const sc = { ...(x.scores || {}) }; delete sc[who];
                          return { ...x, scores: sc };
                        }));
                        savingApi({ action: "unrate", id: e.id, rater: raterKey }, "평가 취소됨");
                      }}
                        style={{ width: "100%", marginTop: 8, padding: "9px", background: "transparent",
                          color: C.sub, border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 12,
                          cursor: "pointer" }}>
                        {(ratingFor[e.id] || "나")} 평가 취소(안 마셔봄)
                      </button>
                      {/* 전체를 위시리스트로 되돌리기 */}
                      <button onClick={() => {
                        setEntries((prev) => prev.map((x) => x.id === e.id
                          ? { ...x, myScore: null, scores: {}, status: "wishlist" } : x));
                        savingApi({ action: "unrate", id: e.id, rater: "all" }, "위시리스트로 되돌림");
                      }}
                        style={{ width: "100%", marginTop: 6, padding: "8px", background: "transparent",
                          color: C.goldDim, border: "none", fontSize: 11, cursor: "pointer" }}>
                        ✧ 전체 위시리스트로 되돌리기
                      </button>
                    </div>
                  </div>
                )}

                {/* 위시리스트: 펼치지 않아도 빠른 평가(나 기준) */}
                {isWish && !open && (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 6 }}>마셔봤다면 평가하기 (카드를 펼치면 친구도 평가 가능)</div>
                    <ScoreInput onSubmit={(s) => tasteItem(e.id, s)} />
                  </div>
                )}
              </div>
              );
            })}
            {cellarItems.length > cellarShown && <MoreOnScroll onMore={() => setCellarShown((n) => n + CELLAR_STEP)} />}
            {entries.length > 0 && searchLate.trim() && cellarItems.length === 0 && (
                <div style={{ textAlign: "center", color: C.sub, padding: "30px 20px", fontSize: 13 }}>
                  "{search}"에 해당하는 술이 없어요.
                </div>
              )}
            {Array.isArray(trash) && trash.length > 0 && (
              <button onClick={() => { setTrashEmptyArm(false); setShowTrash(true); }}
                style={{ width: "100%", padding: "11px", marginTop: 14, background: "transparent",
                  color: C.sub, border: `1px dashed ${C.line}`, borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
                🗑 휴지통 ({trash.length}) · 지운 기록 30일 보관
              </button>
            )}
            {/* 이름 설정 */}
            <div style={{ marginTop: 24, paddingTop: 16, borderTop: `1px solid ${C.line}` }}>
              <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 8 }}>
                이름 설정
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <span style={{ fontSize: 12, color: C.sub, width: 40 }}>나</span>
                <div style={{ flex: 1, background: C.panel2, border: `1px solid ${C.line}`,
                  borderRadius: 8, color: C.gold, padding: "8px 10px", fontSize: 13 }}>
                  {myLabel} <span style={{ color: C.sub, fontSize: 11 }}>(현재 프로필 · 헤더에서 전환)</span>
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {raters.map((n) => (
                  <button key={n} onClick={() => renameFriend(n)}
                    style={{ padding: "6px 12px", fontSize: 12, borderRadius: 14,
                      background: C.panel2, color: C.text, border: `1px solid ${C.line}`,
                      cursor: "pointer" }}>
                    {n} <span style={{ color: C.goldDim }}>✎</span>
                  </button>
                ))}
                <button onClick={() => addFriend()}
                  style={{ padding: "6px 12px", fontSize: 12, borderRadius: 14,
                    background: "transparent", color: C.goldDim, border: `1px dashed ${C.goldDim}`,
                    cursor: "pointer" }}>+ 친구 추가</button>
              </div>
              <div style={{ fontSize: 11, color: C.sub, marginTop: 6 }}>
                {raters.length > 0 ? "친구 이름을 누르면 바꿀 수 있어요(이전 기록도 함께 변경)."
                  : "친구를 추가하면 함께 마신 술을 각자 점수로 기록할 수 있어요."}
              </div>
            </div>
            {/* 데이터 관리 */}
            {entries.length > 0 && (
              <div style={{ marginTop: 24, paddingTop: 16, borderTop: `1px solid ${C.line}` }}>
                <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 8 }}>
                  데이터 백업
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={exportData}
                    style={{ flex: 1, padding: "10px", background: "transparent", color: C.sub,
                      border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 12, cursor: "pointer" }}>
                    ↓ 내보내기(JSON)
                  </button>
                  <button onClick={() => importRef.current?.click()}
                    style={{ flex: 1, padding: "10px", background: "transparent", color: C.sub,
                      border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 12, cursor: "pointer" }}>
                    ↑ 가져오기
                  </button>
                  <input ref={importRef} type="file" accept="application/json,.json"
                    onChange={importData} style={{ display: "none" }} />
                </div>
                <div style={{ fontSize: 11, color: C.sub, marginTop: 8, lineHeight: 1.5 }}>
                  내보내기로 기록을 파일로 저장해 두면 안전해요. 가져오기는 중복(같은 이름)을 빼고 추가합니다.
                </div>
              </div>
            )}
          </section>
        )}

        {tab === "recommend" && (
          <section>
            {/* 음식 → 술 페어링 */}
            <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 14,
              padding: 14, marginBottom: 18 }}>
              <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 8 }}>
                🍽 오늘 뭐 먹어요? 어울리는 술을 찾아드려요
              </div>
              {entries.some((en) => (Number(en.stock) || 0) > 0) && (
                <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8,
                  fontSize: 12, color: pairOnlyStock ? C.gold : C.sub, cursor: "pointer" }}>
                  <input type="checkbox" checked={pairOnlyStock}
                    onChange={(ev) => setPairOnlyStock(ev.target.checked)}
                    style={{ accentColor: C.gold }} />
                  🍾 보유 병에서만 골라줘 (내 셀러 소믈리에)
                </label>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <input value={foodText} onChange={(e) => setFoodText(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && runFoodPairing()}
                  placeholder="예: 양고기 스테이크, 굴, 떡볶이"
                  style={{ flex: 1, background: C.panel2, border: `1px solid ${C.line}`,
                    borderRadius: 8, color: C.text, padding: "10px 12px", fontSize: 14 }} />
                <button onClick={runFoodPairing} disabled={foodLoading}
                  style={{ padding: "0 16px", background: C.gold, color: "#1B160C", border: "none",
                    borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer",
                    opacity: foodLoading ? 0.6 : 1, whiteSpace: "nowrap" }}>
                  {foodLoading ? "…" : "찾기"}
                </button>
              </div>
              {foodResult && (
                <div style={{ marginTop: 12, fontSize: 13, lineHeight: 1.6 }}>
                  {foodResult.fromCellar && foodResult.fromCellar.length > 0 && (
                    <div style={{ marginBottom: 10 }}>
                      <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>내 셀러에서</span>
                      {foodResult.fromCellar.map((p, i) => {
                        const mEn = entries.find((en) => (en.name || "").trim().toLowerCase() === (p.name || "").trim().toLowerCase());
                        const st = mEn ? (Number(mEn.stock) || 0) : 0;
                        return (
                        <div key={i} style={{ marginTop: 4 }}>
                          {p.score != null && (
                            <span style={{ color: C.gold, fontWeight: 700, marginRight: 6,
                              fontFamily: "Georgia, serif" }}>{p.score}</span>
                          )}
                          <span style={{ color: C.text, fontWeight: 600 }}>{p.name}</span>
                          {st > 0 && <span style={{ color: C.goldDim, fontSize: 11 }}> · 🍾 {st}병</span>}
                          <span style={{ color: C.sub }}> — {p.why}</span>
                          {p.serving && (
                            <div style={{ color: C.goldDim, fontSize: 11, marginTop: 1, marginLeft: 2 }}>
                              ↳ {p.serving}
                            </div>
                          )}
                        </div>
                        );
                      })}
                    </div>
                  )}
                  {foodResult.suggestions && foodResult.suggestions.length > 0 && (
                    <div style={{ marginBottom: foodResult.tip ? 10 : 0 }}>
                      <span style={{ color: C.goldDim, fontSize: 11, letterSpacing: 1 }}>이런 술도</span>
                      {foodResult.suggestions.map((p, i) => (
                        <div key={i} style={{ marginTop: 6, display: "flex", alignItems: "flex-start", gap: 6 }}>
                          <div style={{ flex: 1 }}>
                            <span style={{ width: 7, height: 7, borderRadius: "50%", display: "inline-block",
                              marginRight: 6, background: p.kind === "whisky" ? C.whisky : C.wine }} />
                            {p.predictedScore != null && (
                              <span style={{ color: C.goldDim, fontWeight: 700, marginRight: 6,
                                fontFamily: "Georgia, serif" }}>~{p.predictedScore}</span>
                            )}
                            <span style={{ color: C.text, fontWeight: 600 }}>{p.name}</span>
                            <span style={{ color: C.sub }}> — {p.why}</span>
                          </div>
                          {foodWishDone[p.name] ? (
                            <span style={{ color: C.goldDim, fontSize: 11, whiteSpace: "nowrap",
                              padding: "3px 8px" }}>✧ 담음</span>
                          ) : (
                            <button onClick={() => addPairingToWish(p)}
                              style={{ background: "transparent", color: C.goldDim, whiteSpace: "nowrap",
                                border: `1px solid ${C.line}`, borderRadius: 12, fontSize: 11,
                                padding: "3px 8px", cursor: "pointer" }}>+ 위시</button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {foodResult.tip && (
                    <div style={{ color: C.sub, fontSize: 12, fontStyle: "italic",
                      paddingTop: 8, borderTop: `1px solid ${C.line}` }}>{foodResult.tip}</div>
                  )}
                </div>
              )}
            </div>

            <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 8, letterSpacing: 1 }}>
              누구의 취향으로 추천받을까요?
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
              {[["me", "나"], ["common", "다 같이"]].concat(raters.map((n) => [n, n])).map(([k, label]) => {
                const sel = recFor === k;
                return (
                  <button key={k} onClick={() => setRecFor(k)}
                    style={{ padding: "7px 14px", fontSize: 13, borderRadius: 16,
                      background: sel ? C.gold : C.panel, color: sel ? "#1B160C" : C.sub,
                      border: `1px solid ${sel ? C.gold : C.line}`, cursor: "pointer",
                      fontWeight: sel ? 700 : 400 }}>
                    {label}
                  </button>
                );
              })}
              <button onClick={() => addFriend((nm) => setRecFor(nm))}
                style={{ padding: "7px 14px", fontSize: 13, borderRadius: 16,
                  background: "transparent", color: C.goldDim, border: `1px dashed ${C.goldDim}`,
                  cursor: "pointer" }}>+ 친구</button>
            </div>
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 6 }}>
                조건이 있으면 적어 주세요 <span style={{ color: C.sub }}>(선택)</span>
              </div>
              <input value={recCondition} onChange={(e) => setRecCondition(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && loadRecs()}
                placeholder="예: 이탈리아 레드 와인 / 피트 강한 위스키"
                style={{ width: "100%", padding: "10px 12px", background: C.panel2,
                  border: `1px solid ${C.line}`, borderRadius: 10, color: C.text, fontSize: 14,
                  boxSizing: "border-box" }} />
              {recCondition.trim() && (
                <button onClick={() => setRecCondition("")}
                  style={{ marginTop: 6, background: "none", border: "none", color: C.sub,
                    fontSize: 12, cursor: "pointer", padding: 0 }}>× 조건 지우기</button>
              )}
            </div>
            <button onClick={loadRecs} disabled={recLoading}
              style={{ width: "100%", padding: 14, background: C.gold, color: "#1B160C",
                border: "none", borderRadius: 12, fontSize: 15, fontWeight: 700,
                cursor: "pointer", opacity: recLoading ? 0.6 : 1, marginBottom: 16 }}>
              {recLoading ? "고르는 중…" :
                recCondition.trim()
                  ? (recFor === "common" ? "다 같이 즐길 술 · 조건 추천" :
                     recFor === "me" ? "내 취향 · 조건에 맞게 추천" :
                     `${recFor} 취향 · 조건에 맞게 추천`)
                  : recFor === "common" ? "다 같이 즐길 술 추천받기" :
                    recFor === "me" ? "내 취향과 비슷한 술 추천받기" :
                    `${recFor} 취향으로 추천받기`}
            </button>

            {/* 지난 추천 다시 보기 */}
            {recHist.length > 0 && (
              <button onClick={() => setShowRecHist(true)}
                style={{ width: "100%", padding: "10px", marginBottom: 10, background: "transparent",
                  color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13,
                  cursor: "pointer" }}>
                ↺ 지난 추천 보기 ({recHist.length}회)
              </button>
            )}

            {/* 취향 일관/비일관 분석 */}
            <div style={{ marginBottom: 16 }}>
              <button onClick={loadProfile} disabled={profileLoading}
                style={{ width: "100%", padding: "10px", background: C.panel,
                  color: C.gold, border: `1px solid ${C.line}`, borderRadius: 10, fontSize: 13,
                  cursor: "pointer", opacity: profileLoading ? 0.6 : 1 }}>
                {profileLoading ? "분석 중…" :
                  `${recFor === "common" || recFor === "me" ? "내" : recFor + "의"} 취향 리포트 보기`}
              </button>
              {profile && profile._failed && (
                <div style={{ marginTop: 8, fontSize: 12, color: "#D98", textAlign: "center", lineHeight: 1.5 }}>
                  {profile.note}
                </div>
              )}
              {profile && !profile._failed && profile.enough === false && (
                <div style={{ marginTop: 8, fontSize: 12, color: C.sub, textAlign: "center" }}>
                  {profile.note}
                </div>
              )}
              {profile && !profile._failed && profile.enough !== false && !profile.summary && !profile.consistent && (
                <div style={{ marginTop: 8, fontSize: 12, color: C.sub, textAlign: "center", lineHeight: 1.5 }}>
                  분석 결과를 해석하지 못했어요. 잠시 후 다시 시도해 주세요.
                </div>
              )}
              {profile && !profile._failed && profile.enough && (
                <div style={{ marginTop: 10, background: C.panel, border: `1px solid ${C.line}`,
                  borderRadius: 12, padding: 14, fontSize: 13, lineHeight: 1.6 }}>
                  {profile.summary && (
                    <div style={{ color: C.text, marginBottom: 10, fontStyle: "italic" }}>{profile.summary}</div>
                  )}
                  {profile.consistent && profile.consistent.length > 0 && (
                    <div style={{ marginBottom: 8 }}>
                      <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>일관된 취향</span>
                      {profile.consistent.map((c, i) => (
                        <div key={i} style={{ color: C.text, marginTop: 3 }}>· {c}</div>
                      ))}
                    </div>
                  )}
                  {profile.inconsistent && profile.inconsistent.length > 0 && (
                    <div>
                      <span style={{ color: C.goldDim, fontSize: 11, letterSpacing: 1 }}>아직 들쭉날쭉한 부분</span>
                      {profile.inconsistent.map((c, i) => (
                        <div key={i} style={{ color: C.sub, marginTop: 3 }}>· {c}</div>
                      ))}
                    </div>
                  )}
                  {/* 무엇을 중요하게 보는지: 중요도 막대 */}
                  {(profile.importanceWine || profile.importanceWhisky) && (
                    <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.line}` }}>
                      <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>무엇을 중요하게 보는지</span>
                      {profile.importanceWine && Object.keys(profile.importanceWine).length > 0 && (
                        <div style={{ marginTop: 8 }}>
                          <div style={{ fontSize: 11, color: C.wine, marginBottom: 4 }}>● 와인</div>
                          <AxisBars axes={profile.importanceWine} />
                        </div>
                      )}
                      {profile.importanceWhisky && Object.keys(profile.importanceWhisky).length > 0 && (
                        <div style={{ marginTop: 10 }}>
                          <div style={{ fontSize: 11, color: C.whisky, marginBottom: 4 }}>● 위스키</div>
                          <AxisBars axes={profile.importanceWhisky} />
                        </div>
                      )}
                      {profile.importanceNote && (
                        <div style={{ fontSize: 12, color: C.sub, marginTop: 8, lineHeight: 1.5 }}>
                          {profile.importanceNote}
                        </div>
                      )}
                    </div>
                  )}
                  {/* 데이터 통계 (프론트 계산) */}
                  {(() => {
                    try {
                    const who = recFor === "common" || recFor === "me" ? "me" : recFor;
                    const isMe = who === "me";
                    const scoreOf = (e) => isMe ? e.myScore : (e.scores ? e.scores[who] : null);
                    const rated = entries.filter((e) => e.status !== "wishlist" && scoreOf(e) != null);
                    if (rated.length < 3) return null;
                    const scores = rated.map(scoreOf);
                    const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
                    const max = Math.max(...scores);
                    const min = Math.min(...scores);
                    const top = rated.filter((e) => scoreOf(e) === max).slice(0, 3);
                    const wineN = rated.filter((e) => e.kind === "wine").length;
                    const whiskyN = rated.filter((e) => e.kind === "whisky").length;
                    // subtype 분포(와인)
                    const subCount = {};
                    rated.filter((e) => e.kind === "wine" && e.subtype).forEach((e) => {
                      subCount[e.subtype] = (subCount[e.subtype] || 0) + 1;
                    });
                    const subLabel = { champagne: "샴페인", white: "화이트", red: "레드", rose: "로제", sweet: "스위트" };
                    return (
                      <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.line}` }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>숫자로 보는 취향</span>
                        <div style={{ display: "flex", gap: 8, marginTop: 8, marginBottom: 10 }}>
                          {[["평가", rated.length], ["평균", avg], ["최고", max], ["최저", min]].map(([l, v], i) => (
                            <div key={i} style={{ flex: 1, background: C.panel2, borderRadius: 8,
                              padding: "8px 4px", textAlign: "center" }}>
                              <div style={{ fontSize: 16, fontWeight: 700, color: C.gold,
                                fontFamily: "Georgia, serif" }}>{v}</div>
                              <div style={{ fontSize: 10, color: C.sub, marginTop: 2 }}>{l}</div>
                            </div>
                          ))}
                        </div>
                        <div style={{ fontSize: 12, color: C.text, marginBottom: 6 }}>
                          <span style={{ color: C.sub }}>가장 좋아한 술: </span>
                          {top.map((e) => e.name).join(", ")} ({max}점)
                        </div>
                        <div style={{ fontSize: 12, color: C.sub }}>
                          와인 {wineN} · 위스키 {whiskyN}
                          {Object.keys(subCount).length > 0 && " — " +
                            Object.keys(subCount).map((k) => `${subLabel[k] || k} ${subCount[k]}`).join(", ")}
                        </div>
                      </div>
                    );
                    } catch (err) { return null; }
                  })()}
                </div>
              )}
            </div>

            {error && tab === "recommend" && (
              <div style={{ color: C.gold, fontSize: 13, marginBottom: 10, textAlign: "center" }}>
                {error}
              </div>
            )}
            {recs && recs.length === 0 && (
              <div style={{ color: C.sub, textAlign: "center" }}>추천을 불러오지 못했어요.</div>
            )}
            {recs && recs.map((r, i) => {
              const d = recDetail[r.name];
              const loading = recDetailLoading === r.name;
              const open = d && d._open;
              return (
              <div key={i} style={{ background: C.panel,
                border: `1px solid ${open ? C.goldDim : C.line}`,
                borderRadius: 14, padding: 16, marginBottom: 10 }}>
                <div onClick={() => loadRecDetail(r.name, r.kind)} style={{ cursor: "pointer" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ width: 7, height: 7, borderRadius: "50%",
                        background: r.kind === "whisky" ? C.whisky : C.wine }} />
                      <span style={{ fontSize: 10, color: C.sub, letterSpacing: 1 }}>
                        {r.kind === "whisky" ? "WHISKY" : "WINE"}
                      </span>
                    </div>
                    <span style={{ fontSize: 11, color: C.goldDim }}>
                      {loading ? "불러오는 중…" : open ? "접기 ▲" : "자세히 ▼"}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "4px 0" }}>
                    {(r.predictedScore != null) && (
                      <div style={{ flexShrink: 0, width: 38, height: 38, borderRadius: "50%",
                        border: `2px solid ${C.gold}`, display: "flex", alignItems: "center",
                        justifyContent: "center", fontSize: 13, fontWeight: 700, color: C.gold }}>
                        {r.predictedScore}
                      </div>
                    )}
                    <div style={{ fontFamily: "Georgia, serif", fontSize: 17 }}>
                      {r.name}
                      {recDone[r.name] && (
                        <span style={{ marginLeft: 8, fontSize: 12, color: C.gold,
                          fontFamily: "system-ui" }}>
                          ✓ {recDone[r.name].status === "wishlist" ? "위시" : "평가됨"}
                        </span>
                      )}
                    </div>
                    {r.nameKo && r.nameKo !== r.name && (
                      <div style={{ fontSize: 12, color: C.sub, marginTop: 1 }}>{r.nameKo}</div>
                    )}
                    <div style={{ marginLeft: "auto" }}><BottleThumb c={criticsFor(r.name)} h={110} /></div>
                  </div>
                  <div style={{ fontSize: 13, color: C.text, lineHeight: 1.5 }}>{r.why}</div>
                  <CriticBadges c={criticsFor(r.name)} onRetry={() => retryCritics(r.name, r.kind)} />
                  <T100Badges matches={t100For(r.name)} onOpen={openT100} />
                  {r.predictedScore != null && (
                    <div style={{ fontSize: 11, color: C.sub, marginTop: 3 }}>예측 점수는 추정값입니다</div>
                  )}
                  <div style={{ fontSize: 12, color: C.goldDim, marginTop: 6 }}>{r.est}</div>
                  {/* 빠른 담기: 자세히 펼치지 않아도 위시리스트로 */}
                  {!recDone[r.name] && (
                    <button onClick={(ev) => { ev.stopPropagation(); saveFromRec(r, null, "wishlist"); }}
                      style={{ marginTop: 10, padding: "8px 14px", background: "transparent",
                        color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 8,
                        fontSize: 12, cursor: "pointer" }}>
                      ✧ 위시리스트에 담기
                    </button>
                  )}
                  {recDone[r.name] && (
                    <div style={{ marginTop: 10, fontSize: 12, color: C.gold }}>
                      ✓ {recDone[r.name].status === "wishlist" ? "위시리스트에 담음"
                        : `평가 완료 (${recDone[r.name].score != null ? recDone[r.name].score + "점" : "예측치"})`}
                    </div>
                  )}
                </div>

                {open && d && !d.error && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.line}`,
                    fontSize: 13, lineHeight: 1.6 }}>
                    {d.profile && (<div style={{ marginBottom: 8 }}>
                      <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>프로파일</span>
                      <div style={{ color: C.text, marginTop: 2 }}>{d.profile}</div></div>)}
                    {d.forYou && (<div style={{ marginBottom: 8 }}>
                      <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>당신에게</span>
                      <div style={{ color: C.text, marginTop: 2 }}>{d.forYou}</div></div>)}
                    {d.pairing && (<div style={{ marginBottom: 8 }}>
                      <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>페어링</span>
                      <div style={{ color: C.text, marginTop: 2 }}>{d.pairing}</div></div>)}
                    {d.serving && (<div style={{ marginBottom: 8 }}>
                      <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>서빙 팁</span>
                      <div style={{ color: C.text, marginTop: 2 }}>{d.serving}</div></div>)}
                    {d.axes && (
                      <div style={{ marginBottom: 8 }}>
                        <span style={{ color: C.gold, fontSize: 11, letterSpacing: 1 }}>특성</span>
                        <AxisBars axes={d.axes} />
                      </div>
                    )}
                    {d.est && <div style={{ color: C.goldDim, fontSize: 12 }}>{d.est}</div>}

                    {/* 액션: 먹어봤으면 평가 / 안 먹어봤으면 위시리스트 */}
                    <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${C.line}` }}>
                      {recDone[r.name] ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 10,
                          background: C.panel2, borderRadius: 10, padding: "12px 14px" }}>
                          <span style={{ fontSize: 20, color: C.gold }}>✓</span>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 13, color: C.text, fontWeight: 600 }}>
                              {recDone[r.name].status === "wishlist" ? "위시리스트에 담았어요"
                                : `평가 완료 — ${recDone[r.name].score != null ? recDone[r.name].score + "점" : "예측치로 저장"}`}
                            </div>
                            <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>
                              {recDone[r.name].status === "wishlist" ? "위시리스트 탭에서 볼 수 있어요" : "셀러에 저장됐어요"}
                            </div>
                          </div>
                          <button onClick={() => setRecDone((prev) => { const n = { ...prev }; delete n[r.name]; return n; })}
                            style={{ background: "none", border: "none", color: C.sub, fontSize: 11,
                              cursor: "pointer", textDecoration: "underline" }}>
                            다시
                          </button>
                        </div>
                      ) : (
                        <React.Fragment>
                          <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 7 }}>
                            마셔봤다면 평가, 아니면 위시리스트에 담기
                          </div>
                          <div style={{ marginBottom: 8 }}>
                            <ScoreInput onSubmit={(s) => saveFromRec(r, s, "tasted")} />
                          </div>
                          <button onClick={() => saveFromRec(r, null, "wishlist")}
                            style={{ width: "100%", padding: "10px", background: "transparent",
                              color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 8,
                              fontSize: 13, cursor: "pointer" }}>
                            ✧ 위시리스트에 추가
                          </button>
                        </React.Fragment>
                      )}
                    </div>
                  </div>
                )}
                {open && d && d.error && (
                  <div style={{ marginTop: 10, fontSize: 12, color: "#D98" }}>
                    상세를 불러오지 못했어요. 다시 탭해 주세요.
                  </div>
                )}
              </div>
              );
            })}
            {recs && recs.length > 0 && (
              <button onClick={loadMoreRecs} disabled={recMoreLoading}
                style={{ width: "100%", padding: "12px", marginTop: 4, marginBottom: 20,
                  background: "transparent", color: C.gold, border: `1px dashed ${C.goldDim}`,
                  borderRadius: 10, fontSize: 13, cursor: "pointer", opacity: recMoreLoading ? 0.6 : 1 }}>
                {recMoreLoading ? "더 고르는 중…" : "↓ 더 추천받기"}
              </button>
            )}
          </section>
        )}

        {tab === "top100" && (() => {
          const lists = (top100 && top100.lists) || [];
          const mineOn = t100List === "mine";
          const wishOn = t100List === "wish";
          const curList = (mineOn || wishOn) ? null : (lists.find((l) => l.id === t100List) || lists[0] || null);
          const chipStyle = (sel) => ({ padding: "7px 12px", borderRadius: 16, fontSize: 12, cursor: "pointer",
            background: sel ? C.gold : C.panel, color: sel ? "#1B160C" : C.sub,
            border: `1px solid ${sel ? C.gold : C.line}`, fontWeight: sel ? 700 : 400 });
          const head = (
            <div style={{ fontFamily: "Georgia, serif", fontSize: 20, color: C.gold, letterSpacing: 3, marginBottom: 12 }}>TOP 100</div>
          );
          const chipRow = (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
              <button onClick={() => { setT100List("mine"); setT100Shown(20); setT100Q(""); setT100Focus(null); }}
                style={mineOn ? chipStyle(true) : { ...chipStyle(false), color: C.gold, border: `1px solid ${C.goldDim}` }}>나의 TOP</button>
              <button onClick={() => { setT100List("wish"); setT100Shown(20); setT100Q(""); setT100Focus(null); }}
                style={wishOn ? chipStyle(true) : { ...chipStyle(false), color: C.gold, border: `1px solid ${C.goldDim}` }}>나의 위시 TOP</button>
              {lists.map((l) => {
                const sel = !!curList && l.id === curList.id;
                return (
                  <button key={l.id} onClick={() => { setT100List(l.id); setT100Shown(20); setT100Q(""); setT100Focus(null); }}
                    style={chipStyle(sel)}>{l.short}</button>
                );
              })}
            </div>
          );
          if (mineOn || wishOn) {
            const wishTop = wishOn ? myWishTopList(entries) : null;
            const all = wishOn ? wishTop.items : myTopList(entries);
            const topTitle = wishOn ? "나의 위시 TOP" : "나의 TOP";
            const q = t100Q.trim();
            const items = all.filter((x) => !q || matchSearch(x.e, q));
            const shown = items.slice(0, t100Shown);
            return (
              <section>
                {head}
                {chipRow}
                <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 14px", marginBottom: 12 }}>
                  <div style={{ fontSize: 14, color: C.text, fontFamily: "Georgia, serif" }}>{topTitle}{all.length > 0 ? ` · ${all.length}종` : ""}</div>
                  <div style={{ fontSize: 11, color: C.sub, marginTop: 3, lineHeight: 1.5 }}>
                    {wishOn
                      ? "위시리스트에 담은 와인을 예측 점수 높은 순으로 보여줘요. 점수가 같으면 같은 순위로 두고 최근에 담은 것을 먼저 보여줘요."
                      : "내가 점수를 준 와인을 점수 높은 순으로 보여줘요. 점수가 같으면 같은 순위로 두고 최근 기록을 먼저 보여줘요."}
                    {wishOn && wishTop.unscored > 0 ? ` 예측 점수가 아직 없는 ${wishTop.unscored}종은 빠져 있어요.` : ""}
                  </div>
                </div>
                {all.length > 12 && (
                  <input value={t100Q} onChange={(e) => { setT100Q(e.target.value); setT100Shown(20); }}
                    placeholder="찾기 (예: 샴페인, 부르고뉴, 바롤로)"
                    style={{ width: "100%", boxSizing: "border-box", background: C.panel, border: `1px solid ${C.line}`,
                      borderRadius: 10, color: C.text, padding: "10px 12px", fontSize: 14, marginBottom: 10 }} />
                )}
                {all.length === 0 && (
                  <div style={{ textAlign: "center", color: C.sub, padding: "30px 10px", fontSize: 13, lineHeight: 1.6 }}>
                    {wishOn
                      ? <>위시리스트에 예측 점수가 있는 와인이 아직 없어요.<br />분석한 술을 위시리스트에 담으면 여기에 순위가 생겨요.</>
                      : <>아직 점수를 준 와인이 없어요.<br />셀러에서 점수를 주면 여기에 순위가 생겨요.</>}</div>
                )}
                {shown.map(({ e, rank }) => (
                  <div key={e.id} style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 14,
                    padding: 14, marginBottom: 10, display: "flex", gap: 12 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                        <span style={{ fontFamily: "Georgia, serif", fontSize: 22, color: C.gold, fontWeight: 700 }}>{rank}</span>
                        <span style={{ fontSize: 12, color: C.gold, fontWeight: 700 }}>{wishOn ? `예측 ${e.predictedScore}점` : `내 점수 ${e.myScore}점`}</span>
                      </div>
                      <div style={{ fontFamily: "Georgia, serif", fontSize: 15, color: C.text, lineHeight: 1.3, marginTop: 2,
                        wordBreak: "keep-all", overflowWrap: "anywhere" }}>{e.name}</div>
                      {e.nameKo && e.nameKo !== e.name && (
                        <div style={{ fontSize: 12, color: C.sub, marginTop: 1, lineHeight: 1.35,
                          wordBreak: "keep-all", overflowWrap: "anywhere" }}>{e.nameKo}</div>
                      )}
                      <div style={{ fontSize: 11, color: C.sub, marginTop: 3 }}>
                        {[MYTOP_SUB[e.subtype], e.date, (wishOn && (Number(e.stock) || 0) > 0) ? `보유 ${Number(e.stock)}병` : null].filter(Boolean).join(" · ")}
                      </div>
                      <CriticBadges c={cellarCritics(e)} quiet />
                      <T100Badges matches={t100For(e.name)} onOpen={openT100} />
                      <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                        <button onClick={() => gotoCellarItem(e)}
                          style={{ padding: "5px 12px", fontSize: 12, borderRadius: 8, background: "transparent",
                            color: C.gold, border: `1px solid ${C.goldDim}`, cursor: "pointer" }}>셀러에서 보기</button>
                      </div>
                    </div>
                    <BottleThumb c={cellarPhoto(e)} h={110} w={80} />
                  </div>
                ))}
                {items.length > shown.length && (
                  <button onClick={() => setT100Shown((n) => n + 20)}
                    style={{ width: "100%", padding: 11, background: "transparent", color: C.gold,
                      border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13, cursor: "pointer", marginBottom: 10 }}>
                    더 보기 ({shown.length}/{items.length})
                  </button>
                )}
                {q && items.length === 0 && all.length > 0 && (
                  <div style={{ textAlign: "center", color: C.sub, padding: "20px", fontSize: 13 }}>"{q}"에 해당하는 와인이 없어요.</div>
                )}
              </section>
            );
          }
          if (!lists.length) return (
            <section>{head}{chipRow}<div style={{ textAlign: "center", color: C.sub, padding: "40px 10px", fontSize: 13 }}>
              목록을 불러오는 중이거나 아직 없어요.</div></section>
          );
          const list = curList;
          const q = t100Q.trim();
          const items = (list.items || []).filter((it) => !q ||
            matchSearch(t100SearchObj(it), q));
          const shown = items.slice(0, t100Shown);
          return (
            <section>
              {head}
              {chipRow}
              <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 14px", marginBottom: 12 }}>
                <div style={{ fontSize: 14, color: C.text, fontFamily: "Georgia, serif" }}>{list.title}</div>
                <div style={{ fontSize: 11, color: C.sub, marginTop: 3, lineHeight: 1.5 }}>
                  {list.date} 발표 · {list.note}{" "}
                  <a href={list.url} target="_blank" rel="noopener noreferrer" style={{ color: C.goldDim }}>원문 ↗</a>
                </div>
                {(top100.upcoming || []).length > 0 && (
                  <div style={{ fontSize: 11, color: C.goldDim, marginTop: 6, lineHeight: 1.5 }}>
                    {top100.upcoming.map((u, i) => <div key={i}>· {u.title}: {u.note}</div>)}
                  </div>
                )}
              </div>
              {(list.items || []).length > 12 && (
                <input value={t100Q} onChange={(e) => { setT100Q(e.target.value); setT100Shown(20); }}
                  placeholder="찾기 (예: 바롤로, 샤르도네, 보르도)"
                  style={{ width: "100%", boxSizing: "border-box", background: C.panel, border: `1px solid ${C.line}`,
                    borderRadius: 10, color: C.text, padding: "10px 12px", fontSize: 14, marginBottom: 10 }} />
              )}
              <T100Photos items={shown} fetchCritics={fetchCritics} />
              {shown.map((it) => {
                const focus = t100Focus && t100Focus.list === list.id && t100Focus.rank === it.rank;
                const owned = findInCellar(it.name);
                return (
                  <div key={it.rank} id={"t100-" + list.id + "-" + it.rank}
                    style={{ background: C.panel, border: `1px solid ${focus ? C.gold : C.line}`, borderRadius: 14,
                      padding: 14, marginBottom: 10, display: "flex", gap: 12 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                        <span style={{ fontFamily: "Georgia, serif", fontSize: 22, color: C.gold, fontWeight: 700 }}>{it.rank}</span>
                        {it.score != null && <span style={{ fontSize: 12, color: C.gold, fontWeight: 700 }}>{it.score}점</span>}
                        {it.price && <span style={{ fontSize: 11, color: C.sub }}>{it.price} (미국 출시가)</span>}
                      </div>
                      <div style={{ fontFamily: "Georgia, serif", fontSize: 15, color: C.text, lineHeight: 1.3, marginTop: 2 }}>
                        {it.producer ? (<><b>{it.producer}</b> {it.wine}</>) : it.name}
                      </div>
                      <div style={{ fontSize: 11, color: C.sub, marginTop: 3 }}>
                        {[it.color, it.country, it.region].filter(Boolean).join(" · ")}
                        {owned && <span style={{ color: C.gold }}> · {owned.status === "wishlist" ? "위시에 있음" : "셀러에 있음"}</span>}
                      </div>
                      <CriticBadges c={criticsFor(it.name)} quiet />
                      <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                        <button onClick={() => t100Analyze(it)}
                          style={{ padding: "5px 12px", fontSize: 12, borderRadius: 8, background: "transparent",
                            color: C.gold, border: `1px solid ${C.goldDim}`, cursor: "pointer" }}>✦ 내 취향 분석</button>
                        {!owned && (
                          <button onClick={() => t100Wish(list, it)}
                            style={{ padding: "5px 12px", fontSize: 12, borderRadius: 8, background: "transparent",
                              color: C.sub, border: `1px solid ${C.line}`, cursor: "pointer" }}>+ 위시</button>
                        )}
                      </div>
                    </div>
                    <BottleThumb c={criticsFor(it.name)} h={110} w={80} />
                  </div>
                );
              })}
              {items.length > shown.length && (
                <button onClick={() => setT100Shown((n) => n + 20)}
                  style={{ width: "100%", padding: 11, background: "transparent", color: C.gold,
                    border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13, cursor: "pointer", marginBottom: 10 }}>
                  더 보기 ({shown.length}/{items.length})
                </button>
              )}
              {q && items.length === 0 && (
                <div style={{ textAlign: "center", color: C.sub, padding: "20px", fontSize: 13 }}>"{q}"에 해당하는 와인이 없어요.</div>
              )}
            </section>
          );
        })()}
        {tab === "quiz" && (
          <section>
            {/* 반응형: 넓은 화면(태블릿 가로)에서 2단 */}
            <style>{`
              @media (min-width: 820px) {
                .quiz-2col { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; align-items: start; }
                .quiz-wide { max-width: 1100px; margin: 0 auto; }
              }
            `}</style>
            <div className="quiz-wide">

            {/* 모드 전환: 시음 퀴즈 / WSET 모의고사 */}
            <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
              {[["taste", "시음 퀴즈"], ["exam", "WSET 모의고사"]].map(([m, label]) => (
                <button key={m} onClick={() => setQuizMode(m)}
                  style={{ flex: 1, padding: "10px 0", fontSize: 13, borderRadius: 10, cursor: "pointer",
                    background: quizMode === m ? C.gold : "transparent",
                    color: quizMode === m ? "#1a1410" : C.sub,
                    border: `1px solid ${quizMode === m ? C.gold : C.line}`, fontWeight: quizMode === m ? 700 : 400 }}>
                  {label}
                </button>
              ))}
            </div>

            {/* ===== WSET 모의고사 모드 ===== */}
            {quizMode === "exam" && (
              <div>
                {/* 셋업 */}
                {examStage === "setup" && (
                  <div>
                    <div style={{ fontFamily: "Georgia, serif", fontSize: 22, color: C.gold, marginBottom: 4 }}>WSET 모의고사</div>
                    <div style={{ fontSize: 13, color: C.sub, marginBottom: 18 }}>과목과 레벨을 고르면 10문항이 출제돼요. (WSET 커리큘럼 범위에 맞춘 연습문제)</div>

                    <div style={{ fontSize: 12, color: C.goldDim, marginBottom: 8 }}>과목</div>
                    <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
                      {[["wine", "와인 Wines"], ["spirits", "증류주 Spirits"]].map(([s, label]) => (
                        <button key={s} onClick={() => setExamSubject(s)}
                          style={{ flex: 1, padding: "12px 0", fontSize: 13, borderRadius: 10, cursor: "pointer",
                            background: examSubject === s ? C.panel2 : "transparent",
                            color: examSubject === s ? C.gold : C.sub,
                            border: `1px solid ${examSubject === s ? C.gold : C.line}` }}>
                          {label}
                        </button>
                      ))}
                    </div>

                    <div style={{ fontSize: 12, color: C.goldDim, marginBottom: 8 }}>레벨</div>
                    <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                      {[1, 2, 3].map((lv) => (
                        <button key={lv} onClick={() => setExamLevel(lv)}
                          style={{ flex: 1, padding: "12px 0", fontSize: 14, borderRadius: 10, cursor: "pointer",
                            background: examLevel === lv ? C.panel2 : "transparent",
                            color: examLevel === lv ? C.gold : C.sub, fontWeight: examLevel === lv ? 700 : 400,
                            border: `1px solid ${examLevel === lv ? C.gold : C.line}` }}>
                          Level {lv}
                        </button>
                      ))}
                    </div>
                    <div style={{ fontSize: 11, color: C.sub, marginBottom: 20 }}>
                      {examLevel === 1 ? "기초 — 품종·스타일·서빙·기본 페어링" :
                       examLevel === 2 ? "중급 — 산지·양조 영향·라벨·제조 원리" :
                       "고급 — 떼루아·기후·세부 산지·양조 상세"}
                    </div>

                    <button onClick={startExam} disabled={examLoading}
                      style={{ width: "100%", padding: "14px 0", fontSize: 15, borderRadius: 12,
                        background: C.gold, color: "#1a1410", border: "none", fontWeight: 700, cursor: "pointer" }}>
                      {examLoading ? "출제 중…" : "모의고사 시작"}
                    </button>
                  </div>
                )}

                {/* 로딩 */}
                {examStage === "loading" && (
                  <div style={{ textAlign: "center", padding: "60px 0", color: C.sub }}>
                    <div style={{ fontSize: 14 }}>문제를 출제하고 있어요…</div>
                  </div>
                )}

                {/* 풀이 */}
                {examStage === "taking" && examData && (() => {
                  const q = examData.questions[examIdx];
                  const total = EXAM_TOTAL; // 목표 총 문항(뒤 문항은 백그라운드로 채워짐)
                  const loaded = examData.questions.length;
                  // 현재 문항이 아직 백그라운드 로딩 중이면 대기 화면
                  if (!q) {
                    return (
                      <div style={{ textAlign: "center", padding: "50px 0" }}>
                        <div style={{ display: "inline-block", width: 22, height: 22, border: `2px solid ${C.line}`,
                          borderTopColor: C.gold, borderRadius: "50%", animation: "vd-spin .8s linear infinite" }} />
                        <div style={{ fontSize: 13, color: C.sub, marginTop: 14 }}>
                          다음 문제를 불러오는 중… ({loaded}/{total} 준비됨)
                        </div>
                      </div>
                    );
                  }
                  const chosen = examSel[examIdx];
                  const answered = chosen != null;
                  return (
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                        <span style={{ fontSize: 12, color: C.goldDim }}>
                          {examSubject === "spirits" ? "Spirits" : "Wines"} · Level {examLevel}
                        </span>
                        <span style={{ fontSize: 12, color: C.sub }}>{examIdx + 1} / {total}{examFetchingMore && loaded < total ? " · 뒤 문항 준비 중" : ""}</span>
                      </div>
                      <div style={{ height: 4, background: C.line, borderRadius: 2, marginBottom: 20 }}>
                        <div style={{ height: "100%", width: ((examIdx + 1) / total * 100) + "%",
                          background: C.gold, borderRadius: 2, transition: "width .3s" }} />
                      </div>

                      <div style={{ fontSize: 16, color: C.text, marginBottom: 18, lineHeight: 1.5, fontWeight: 500 }}>
                        {examIdx + 1}. {q.q}
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        {q.options.map((opt, oi) => {
                          let bg = "transparent", bd = C.line, col = C.text;
                          if (answered) {
                            if (oi === q.answer) { bg = "rgba(120,160,110,0.15)"; bd = "#7CA06E"; col = "#7CA06E"; }
                            else if (oi === chosen) { bg = "rgba(180,90,90,0.12)"; bd = "#B45A5A"; col = "#B45A5A"; }
                          }
                          return (
                            <button key={oi} onClick={() => examChoose(examIdx, oi)} disabled={answered}
                              style={{ textAlign: "left", padding: "13px 16px", fontSize: 14, borderRadius: 10,
                                background: bg, color: col, border: `1px solid ${bd}`,
                                cursor: answered ? "default" : "pointer", lineHeight: 1.4 }}>
                              {String.fromCharCode(97 + oi)}) {opt}
                            </button>
                          );
                        })}
                      </div>

                      {answered && (
                        <div style={{ marginTop: 16, padding: "12px 14px", borderRadius: 10,
                          background: C.panel2, border: `1px solid ${C.line}` }}>
                          <div style={{ fontSize: 12, color: chosen === q.answer ? "#7CA06E" : "#B45A5A", fontWeight: 700, marginBottom: 4 }}>
                            {chosen === q.answer ? "정답" : "오답"}
                          </div>
                          {q.explain && <div style={{ fontSize: 13, color: C.text, lineHeight: 1.5 }}>{q.explain}</div>}
                        </div>
                      )}

                      {answered && (
                        <button onClick={examNext}
                          style={{ width: "100%", marginTop: 16, padding: "13px 0", fontSize: 14, borderRadius: 12,
                            background: C.gold, color: "#1a1410", border: "none", fontWeight: 700, cursor: "pointer" }}>
                          {examIdx < total - 1 ? "다음 문제" : "결과 보기"}
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* 결과 */}
                {examStage === "result" && examData && (() => {
                  const { correct, total } = examScore();
                  const pct = Math.round(correct / total * 100);
                  const pass = pct >= 70; // WSET 통과선 참고(70%)
                  return (
                    <div>
                      <div style={{ textAlign: "center", padding: "20px 0 24px" }}>
                        <div style={{ fontSize: 13, color: C.sub, marginBottom: 6 }}>
                          {examSubject === "spirits" ? "Spirits" : "Wines"} · Level {examLevel}
                        </div>
                        <div style={{ fontFamily: "Georgia, serif", fontSize: 44, color: pass ? "#7CA06E" : C.gold, fontWeight: 700 }}>
                          {correct} / {total}
                        </div>
                        <div style={{ fontSize: 14, color: C.sub, marginTop: 4 }}>
                          {pct}% · {pass ? "합격선(70%) 통과" : "합격선(70%) 미달"}
                        </div>
                      </div>

                      {examData.tip && (
                        <div style={{ padding: "12px 14px", borderRadius: 10, background: C.panel2,
                          border: `1px solid ${C.line}`, marginBottom: 18, fontSize: 13, color: C.text, lineHeight: 1.5 }}>
                          {examData.tip}
                        </div>
                      )}

                      {/* 오답 리뷰 */}
                      <div style={{ fontSize: 12, color: C.goldDim, marginBottom: 10 }}>문항 리뷰</div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 20 }}>
                        {examData.questions.map((q, i) => {
                          const ok = examSel[i] === q.answer;
                          return (
                            <div key={i} style={{ padding: "12px 14px", borderRadius: 10,
                              background: C.panel, border: `1px solid ${ok ? C.line : "#B45A5A"}` }}>
                              <div style={{ fontSize: 13, color: C.text, marginBottom: 6, lineHeight: 1.4 }}>
                                <span style={{ color: ok ? "#7CA06E" : "#B45A5A", fontWeight: 700 }}>{ok ? "○" : "✕"}</span> {i + 1}. {q.q}
                              </div>
                              <div style={{ fontSize: 12, color: "#7CA06E", marginBottom: 2 }}>
                                정답: {String.fromCharCode(97 + q.answer)}) {q.options[q.answer]}
                              </div>
                              {!ok && examSel[i] != null && (
                                <div style={{ fontSize: 12, color: "#B45A5A", marginBottom: 2 }}>
                                  내 답: {String.fromCharCode(97 + examSel[i])}) {q.options[examSel[i]]}
                                </div>
                              )}
                              {q.explain && <div style={{ fontSize: 12, color: C.sub, marginTop: 4, lineHeight: 1.5 }}>{q.explain}</div>}
                            </div>
                          );
                        })}
                      </div>

                      <div style={{ display: "flex", gap: 8 }}>
                        <button onClick={startExam}
                          style={{ flex: 1, padding: "13px 0", fontSize: 14, borderRadius: 12,
                            background: C.gold, color: "#1a1410", border: "none", fontWeight: 700, cursor: "pointer" }}>
                          같은 레벨 새 문제
                        </button>
                        <button onClick={resetExam}
                          style={{ flex: 1, padding: "13px 0", fontSize: 14, borderRadius: 12,
                            background: "transparent", color: C.sub, border: `1px solid ${C.line}`, cursor: "pointer" }}>
                          레벨 바꾸기
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* ===== 시음 퀴즈 모드 (기존) ===== */}
            {quizMode === "taste" && (<>

            {quizStage === "setup" && (
              <div>
                <div style={{ fontFamily: "Georgia, serif", fontSize: 22, color: C.gold, marginBottom: 4 }}>Vino Quiz</div>
                <div style={{ fontSize: 13, color: C.sub, marginBottom: 16 }}>오늘 마실 와인으로 향·맛을 맞혀 보세요.</div>

                {quizImagePreview ? (
                  <div style={{ position: "relative", marginBottom: 12, textAlign: "center" }}>
                    <img src={quizImagePreview} alt="" style={{ maxHeight: 240, borderRadius: 12, border: `1px solid ${C.line}` }} onError={imgFallback} />
                    <button onClick={() => { setQuizImageData(null); setQuizImagePreview(null); }}
                      style={{ position: "absolute", top: 8, right: 8, width: 28, height: 28, borderRadius: "50%",
                        background: "rgba(0,0,0,0.6)", color: "#fff", border: "none", fontSize: 16, cursor: "pointer" }}>×</button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
                    <button onClick={() => quizCameraRef.current?.click()}
                      style={{ flex: 1, padding: "18px 0", background: C.panel, border: `1px dashed ${C.line}`, borderRadius: 14, cursor: "pointer", color: C.sub }}>
                      <div style={{ fontSize: 24, marginBottom: 4 }}>📷</div><div style={{ fontSize: 12 }}>라벨 찍기</div>
                    </button>
                    <button onClick={() => quizFileRef.current?.click()}
                      style={{ flex: 1, padding: "18px 0", background: C.panel, border: `1px dashed ${C.line}`, borderRadius: 14, cursor: "pointer", color: C.sub }}>
                      <div style={{ fontSize: 24, marginBottom: 4 }}>🖼️</div><div style={{ fontSize: 12 }}>갤러리</div>
                    </button>
                  </div>
                )}
                <input ref={quizCameraRef} type="file" accept="image/*" capture="environment" onChange={onPickQuizImage} style={{ display: "none" }} />
                <input ref={quizFileRef} type="file" accept="image/*" onChange={onPickQuizImage} style={{ display: "none" }} />

                <input value={quizWineInput} onChange={(e) => { setQuizWineInput(e.target.value); setQuizKind(""); setQuizSubtype(""); }}
                  placeholder="또는 와인·위스키 이름 입력 (예: Barolo, Macallan)"
                  style={{ width: "100%", boxSizing: "border-box", padding: "12px 14px", background: C.panel,
                    border: `1px solid ${C.line}`, borderRadius: 12, color: C.text, fontSize: 14, marginBottom: 16 }} />

                <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 6 }}>참여자 (각자 점수 매김)</div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 20 }}>
                  {[["me", myLabel]].concat(raters.map((n) => [n, n])).map(([k, label]) => {
                    const sel = quizPlayers.includes(k);
                    return (
                      <button key={k} onClick={() => toggleQuizPlayer(k)}
                        style={{ padding: "6px 14px", fontSize: 13, borderRadius: 16, cursor: "pointer",
                          background: sel ? C.gold : C.panel, color: sel ? "#1B160C" : C.sub,
                          border: `1px solid ${sel ? C.gold : C.line}`, fontWeight: sel ? 700 : 400 }}>
                        {sel ? "✓ " : ""}{label}
                      </button>
                    );
                  })}
                  <button onClick={() => addFriend((nm) => toggleQuizPlayer(nm))}
                    style={{ padding: "6px 14px", fontSize: 13, borderRadius: 16, background: "transparent",
                      color: C.goldDim, border: `1px dashed ${C.goldDim}`, cursor: "pointer" }}>+ 친구</button>
                </div>

                <button onClick={startQuiz} disabled={quizLoading}
                  style={{ width: "100%", padding: 14, background: C.gold, color: "#1B160C", border: "none",
                    borderRadius: 12, fontSize: 15, fontWeight: 700, cursor: "pointer", opacity: quizLoading ? 0.6 : 1 }}>
                  {quizLoading ? "와인 공부 중…" : "퀴즈 시작"}
                </button>
              </div>
            )}

            {/* 2) 인트로: 와인 소개 */}
            {quizStage === "intro" && quizData && (
              <div className="quiz-2col">
                <div>
                  {/* 위키미디어 대표 이미지(있으면). 없으면 산지·품종 그래픽으로 대체 */}
                  {quizData.wikiImage && quizData.wikiImage.image ? (
                    <div style={{ marginBottom: 12 }}>
                      <img src={quizData.wikiImage.image} alt="" style={{ width: "100%", maxHeight: 320,
                        objectFit: "contain", background: C.panel, borderRadius: 12, border: `1px solid ${C.line}` }}
                        onError={imgFallback} />
                      <div style={{ fontSize: 10, color: C.sub, marginTop: 4, lineHeight: 1.4 }}>
                        대표 이미지 · {quizData.wikiImage.source}
                        {quizData.wikiImage.license ? " · " + quizData.wikiImage.license : ""}
                        {quizData.wikiImage.artist ? " · " + quizData.wikiImage.artist : ""}
                        <br />※ 이름 기준 검색 결과로, 해당 생산자·빈티지의 실제 병과 다를 수 있어요.
                      </div>
                    </div>
                  ) : quizImagePreview ? (
                    <img src={quizImagePreview} alt="" style={{ width: "100%", maxHeight: 320, objectFit: "cover",
                      borderRadius: 12, border: `1px solid ${C.line}`, marginBottom: 12 }} onError={imgFallback} />
                  ) : null}
                  {/* 산지 지도(SVG): 샴페인이면 표시, 산지 마을 검증되면 별 */}
                  <RegionMap info={{ region: quizData.region }} name={quizData.wineName || quizData.nameKo} />
                  {/* 산지·품종 시각화 */}
                  <WineVisual data={quizData} />
                </div>
                <div>
                  <div style={{ fontFamily: "Georgia, serif", fontSize: 24, color: C.gold }}>{quizData.wineName}</div>
                  {quizData.nameKo && <div style={{ fontSize: 14, color: C.sub, marginBottom: 8 }}>{quizData.nameKo}</div>}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0 14px" }}>
                    {quizData.region && <span style={{ fontSize: 12, color: C.text, background: C.panel2, padding: "4px 10px", borderRadius: 10 }}>📍 {quizData.region}</span>}
                    {quizData.grapes && <span style={{ fontSize: 12, color: C.text, background: C.panel2, padding: "4px 10px", borderRadius: 10 }}>🍇 {quizData.grapes}</span>}
                  </div>
                  <div style={{ fontSize: 14, color: C.text, lineHeight: 1.7 }}>{quizData.intro}</div>
                  {quizData.estimated && <div style={{ fontSize: 11, color: C.sub, marginTop: 8 }}>※ 일부 내용은 일반적 특성에 근거한 추정입니다</div>}
                  <button onClick={() => { setQuizStage("playing"); setQuizQIndex(0); setQuizSelById({}); }}
                    style={{ marginTop: 20, width: "100%", padding: 14, background: C.gold, color: "#1B160C",
                      border: "none", borderRadius: 12, fontSize: 15, fontWeight: 700, cursor: "pointer" }}>
                    퀴즈 풀기 ({quizData.questions.length}문제)
                  </button>
                </div>
              </div>
            )}

            {/* 3) 플레이 — 한 문항에 참여자 전원이 각자 답(위에서부터 순서대로) */}
            {quizStage === "playing" && quizData && (() => {
              const q = quizData.questions[quizQIndex];
              const isAroma = q.type === "aroma";
              const levelLabels = ["매우 낮음", "낮음", "보통", "높음", "매우 높음"];
              const ready = allAnsweredThisQ();
              const isLast = quizQIndex + 1 >= quizData.questions.length;
              return (
                <div ref={quizRef}>
                  <div style={{ marginBottom: 6 }}>
                    <span style={{ fontSize: 12, color: C.goldDim }}>문제 {quizQIndex + 1} / {quizData.questions.length}</span>
                  </div>
                  <div style={{ height: 4, background: C.panel2, borderRadius: 2, marginBottom: 16, overflow: "hidden" }}>
                    <div style={{ height: "100%", width: `${((quizQIndex) / quizData.questions.length) * 100}%`, background: C.gold }} />
                  </div>

                  <div style={{ fontSize: 18, color: C.text, fontWeight: 600, marginBottom: 4 }}>{q.q}</div>
                  {!isAroma && q.axis && <div style={{ fontSize: 12, color: C.sub, marginBottom: 6 }}>{q.axis}</div>}

                  {/* 참여자별 답 영역: 위에서부터 순서대로 */}
                  {quizPlayers.map((p) => {
                    const sel = quizSelById[p] || [];
                    return (
                      <div key={p} style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${C.line}` }}>
                        <div style={{ fontSize: 14, color: C.gold, fontWeight: 700, marginBottom: 8 }}>
                          {quizPlayerLabel(p)}
                          {sel.length > 0 && <span style={{ color: C.goldDim, fontSize: 11, fontWeight: 400 }}> · 선택함</span>}
                        </div>
                        {isAroma ? (
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            {q.options.map((opt, i) => {
                              const on = sel.includes(i);
                              return (
                                <button key={i} onClick={() => toggleQuizSel(p, q, i)}
                                  style={{ padding: "9px 15px", fontSize: 14, borderRadius: 20, cursor: "pointer",
                                    background: on ? C.gold : C.panel, color: on ? "#1B160C" : C.text,
                                    border: `1px solid ${on ? C.gold : C.line}`, fontWeight: on ? 700 : 400 }}>
                                  {opt}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: 6 }}>
                            {[1, 2, 3, 4, 5].map((lv) => {
                              const on = sel[0] === lv;
                              return (
                                <button key={lv} onClick={() => toggleQuizSel(p, q, lv)}
                                  style={{ flex: 1, padding: "12px 0", fontSize: 13, borderRadius: 12, cursor: "pointer",
                                    background: on ? C.gold : C.panel, color: on ? "#1B160C" : C.sub,
                                    border: `1px solid ${on ? C.gold : C.line}`, fontWeight: on ? 700 : 400 }}>
                                  <div style={{ fontSize: 16 }}>{lv}</div>
                                  <div style={{ fontSize: 10, marginTop: 2 }}>{levelLabels[lv - 1]}</div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <button onClick={submitQuizAnswer} disabled={!ready}
                    style={{ marginTop: 24, width: "100%", padding: 14, background: ready ? C.gold : C.panel2,
                      color: ready ? "#1B160C" : C.sub, border: "none", borderRadius: 12, fontSize: 15,
                      fontWeight: 700, cursor: ready ? "pointer" : "default" }}>
                    {ready ? (isLast ? "결과 보기" : "다음 문제") : "모든 참여자가 답해 주세요"}
                  </button>
                </div>
              );
            })()}

            {/* 4) 결과 + 마무리 설명 */}
            {quizStage === "result" && quizData && (
              <div className="quiz-2col">
                <div>
                  <div style={{ fontFamily: "Georgia, serif", fontSize: 20, color: C.gold, marginBottom: 12 }}>결과</div>
                  {[...quizPlayers].sort((a, b) => (quizScores[b] || 0) - (quizScores[a] || 0)).map((p, i) => (
                    <div key={p} style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
                      padding: "12px 14px", marginBottom: 8, borderRadius: 12,
                      background: i === 0 ? C.panel2 : C.panel, border: `1px solid ${i === 0 ? C.gold : C.line}` }}>
                      <span style={{ color: C.text, fontWeight: i === 0 ? 700 : 400 }}>
                        {i === 0 ? "🏆 " : `${i + 1}. `}{quizPlayerLabel(p)}
                      </span>
                      <span style={{ color: C.gold, fontFamily: "Georgia, serif", fontWeight: 700 }}>
                        {quizScores[p] || 0} / {quizData.questions.length}
                      </span>
                    </div>
                  ))}
                  {/* 문항별 정답 복습 */}
                  <div style={{ marginTop: 16 }}>
                    <div style={{ fontSize: 11, color: C.goldDim, letterSpacing: 1, marginBottom: 8 }}>정답 & 해설</div>
                    {quizData.questions.map((q, qi) => {
                      const ansText = q.type === "aroma"
                        ? (q.answer || []).map((idx) => q.options[idx]).join(", ")
                        : ["매우 낮음", "낮음", "보통", "높음", "매우 높음"][q.answer - 1];
                      return (
                        <div key={qi} style={{ marginBottom: 12, fontSize: 13 }}>
                          <div style={{ color: C.text }}>{qi + 1}. {q.type === "aroma" ? "향" : q.axis} — <span style={{ color: C.gold }}>{ansText}</span></div>
                          {q.explain && <div style={{ color: C.sub, fontSize: 12, marginTop: 2 }}>{q.explain}</div>}
                          {/* 참여자별 정오 */}
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5 }}>
                            {quizPlayers.map((p) => {
                              const sel = (quizAnswers[p] || {})[qi] || [];
                              const ok = quizIsCorrect(q, sel);
                              return (
                                <span key={p} style={{ fontSize: 11, padding: "2px 8px", borderRadius: 10,
                                  background: ok ? "rgba(120,160,90,0.18)" : "rgba(150,60,60,0.15)",
                                  color: ok ? "#6f9350" : "#b06a6a", border: `1px solid ${ok ? "#6f9350" : "#b06a6a"}44` }}>
                                  {ok ? "○" : "✗"} {quizPlayerLabel(p)}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <div style={{ fontFamily: "Georgia, serif", fontSize: 20, color: C.gold, marginBottom: 12 }}>이 와인 이해하기</div>
                  <div style={{ fontSize: 14, color: C.text, lineHeight: 1.8 }}>{quizData.summary}</div>
                  {quizData.servingTip && (
                    <div style={{ marginTop: 12, padding: "10px 14px", background: C.panel2, borderRadius: 10 }}>
                      <span style={{ color: C.goldDim, fontSize: 12 }}>🌡️ 서빙 </span>
                      <span style={{ color: C.text, fontSize: 13 }}>{quizData.servingTip}</span>
                    </div>
                  )}
                  {quizData.pairing && (
                    <div style={{ marginTop: 8, padding: "10px 14px", background: C.panel2, borderRadius: 10 }}>
                      <span style={{ color: C.goldDim, fontSize: 12 }}>🍽️ 페어링 </span>
                      <span style={{ color: C.text, fontSize: 13 }}>{quizData.pairing}</span>
                    </div>
                  )}
                  {quizData.estimated && <div style={{ fontSize: 11, color: C.sub, marginTop: 10 }}>※ 일부 내용은 일반적 특성에 근거한 추정입니다</div>}
                  <button onClick={resetQuiz}
                    style={{ marginTop: 20, width: "100%", padding: 14, background: "transparent", color: C.gold,
                      border: `1px solid ${C.gold}`, borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
                    새 퀴즈
                  </button>
                </div>
              </div>
            )}

            </>)}

            </div>
          </section>
        )}
      </main>

      {/* 저장 상태 토스트 */}
      {pendingPostDelete && (
        <div style={{ position: "fixed", left: "50%", bottom: 78, transform: "translateX(-50%)",
          zIndex: 51, background: C.panel2, color: C.text, border: `1px solid ${C.line}`,
          borderRadius: 20, padding: "9px 12px 9px 18px", fontSize: 13, display: "flex",
          alignItems: "center", gap: 12, boxShadow: "0 4px 20px rgba(0,0,0,0.4)", whiteSpace: "nowrap" }}>
          <span>기록 삭제됨</span>
          <button onClick={undoPostDelete}
            style={{ background: "none", border: "none", color: C.gold, fontWeight: 700,
              fontSize: 13, cursor: "pointer", padding: "2px 6px" }}>되돌리기</button>
        </div>
      )}
      {pendingDelete && (
        <div style={{ position: "fixed", left: "50%", bottom: 78, transform: "translateX(-50%)",
          zIndex: 51, background: C.panel2, color: C.text, border: `1px solid ${C.line}`,
          borderRadius: 20, padding: "9px 12px 9px 18px", fontSize: 13, display: "flex",
          alignItems: "center", gap: 12, boxShadow: "0 4px 20px rgba(0,0,0,0.4)", whiteSpace: "nowrap" }}>
          <span>{trash === false ? "삭제됨" : "삭제됨 · 휴지통에 30일 보관"}</span>
          <button onClick={undoDelete}
            style={{ background: "none", border: "none", color: C.gold, fontWeight: 700,
              fontSize: 13, cursor: "pointer", padding: "2px 6px" }}>되돌리기</button>
        </div>
      )}
      {/* 휴지통 */}
      {showTrash && (
        <div onClick={() => setShowTrash(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(10,8,4,0.92)", zIndex: 90,
            overflowY: "auto", padding: "30px 22px 60px" }}>
          <ModalClose onClose={() => setShowTrash(false)} />
          <div onClick={(ev) => ev.stopPropagation()}
            style={{ maxWidth: 420, margin: "0 auto", background: C.panel,
              border: `1px solid ${C.goldDim}`, borderRadius: 16, padding: "24px 20px" }}>
            <div style={{ textAlign: "center", marginBottom: 16 }}>
              <div style={{ fontFamily: "Georgia, serif", fontSize: 18, color: C.gold, letterSpacing: 3 }}>휴지통</div>
              <div style={{ fontSize: 11, color: C.sub, marginTop: 4 }}>지운 기록은 30일 뒤 자동으로 영구 삭제돼요</div>
            </div>
            {(!trash || !trash.length) && (
              <div style={{ fontSize: 13, color: C.sub, textAlign: "center", padding: "16px 0" }}>비어 있어요</div>
            )}
            {(trash || []).map((it) => {
              const en = it.entry || {};
              const days = Math.floor((Date.now() - (it.deletedAt || 0)) / 86400000);
              const left = Math.max(0, 30 - days);
              const busy = trashBusy === it.id || trashBusy === "__all";
              return (
                <div key={it.id} style={{ padding: "12px 0", borderBottom: `1px solid ${C.line}` }}>
                  <div style={{ fontFamily: "Georgia, serif", fontSize: 15, color: C.text, lineHeight: 1.3 }}>{en.name || "(이름 없음)"}</div>
                  {en.nameKo && en.nameKo !== en.name && (
                    <div style={{ fontSize: 12, color: C.sub, marginTop: 1 }}>{en.nameKo}</div>
                  )}
                  <div style={{ fontSize: 11, color: C.goldDim, marginTop: 3 }}>
                    {en.myScore != null ? `내 점수 ${en.myScore} · ` : ""}
                    {days === 0 ? "오늘 삭제" : `${days}일 전 삭제`} · {left}일 뒤 영구 삭제
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button onClick={() => restoreFromTrash(it)} disabled={busy}
                      style={{ flex: 1, padding: "8px", borderRadius: 8, border: `1px solid ${C.gold}`,
                        background: "transparent", color: C.gold, fontSize: 13, cursor: "pointer", opacity: busy ? 0.5 : 1 }}>
                      {trashBusy === it.id ? "처리 중…" : "↩ 복원"}
                    </button>
                    <button onClick={() => purgeFromTrash([it.id], false)} disabled={busy}
                      style={{ padding: "8px 12px", borderRadius: 8, border: `1px solid ${C.line}`,
                        background: "transparent", color: C.sub, fontSize: 12, cursor: "pointer", opacity: busy ? 0.5 : 1 }}>
                      영구 삭제
                    </button>
                  </div>
                </div>
              );
            })}
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              {trash && trash.length > 0 && (
                <button onClick={() => { if (trashEmptyArm) purgeFromTrash([], true); else setTrashEmptyArm(true); }}
                  disabled={trashBusy === "__all"}
                  style={{ flex: 1, padding: "11px", background: "transparent",
                    color: trashEmptyArm ? "#F4B8C0" : C.sub, border: `1px solid ${trashEmptyArm ? "#7C2A3A" : C.line}`,
                    borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
                  {trashEmptyArm ? "한 번 더 누르면 모두 영구 삭제" : "휴지통 비우기"}
                </button>
              )}
              <button onClick={() => setShowTrash(false)}
                style={{ flex: 1, padding: "11px", background: "transparent",
                  color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
      {/* 지난 분석 기록 */}
      {showAnaHist && (() => {
        // 셀러 검색과 같은 규칙: 영문·한글명·품종·지역·캐스크·닮은 것 + 입력했던 원문, 한글 품종/스타일 별칭 확장
        const q = String(anaHistQ || "").trim();
        const list = anaHist.filter((h) => {
          if (!q) return true;
          const r = h.result || {};
          const e = { name: h.name || r.name, nameKo: h.nameKo || r.nameKo, resembles: r.resembles,
            subtype: [h.kind === "whisky" ? "whisky 위스키" : "wine 와인", h.rater === "me" ? "나" : h.rater === "common" ? "다같이" : h.rater].join(" "),
            info: r.info || {}, note: (h.keys || []).join(" ") };
          return matchSearch(e, q) || (h.keys || []).some((k) => k.includes(anaNorm(q)));
        });
        const raterLabel = (r) => r === "me" ? "나" : r === "common" ? "다 같이" : r;
        return (
          <div onClick={() => setShowAnaHist(false)}
            style={{ position: "fixed", inset: 0, background: "rgba(10,8,4,0.92)", zIndex: 90,
              overflowY: "auto", padding: "30px 22px 60px" }}>
            <ModalClose onClose={() => setShowAnaHist(false)} />
            <div onClick={(ev) => ev.stopPropagation()}
              style={{ maxWidth: 420, margin: "0 auto", background: C.panel,
                border: `1px solid ${C.goldDim}`, borderRadius: 16, padding: "24px 20px" }}>
              <div style={{ textAlign: "center", marginBottom: 14 }}>
                <div style={{ fontFamily: "Georgia, serif", fontSize: 18, color: C.gold, letterSpacing: 3 }}>
                  지난 분석
                </div>
                <div style={{ fontSize: 11, color: C.sub, marginTop: 4 }}>
                  최근 {anaHist.length}건 · 이 기기에만 저장 · 누르면 다시 분석하지 않고 바로 열려요
                </div>
              </div>
              <div style={{ position: "relative", marginBottom: 6 }}>
                <input value={anaHistQ} onChange={(e) => setAnaHistQ(e.target.value)}
                  placeholder="이름·한글명·품종·지역으로 찾기 (예: 브루넬로, 샤르도네, 아일라)"
                  style={{ width: "100%", boxSizing: "border-box", padding: "10px 34px 10px 12px",
                    background: C.bg, color: C.text, border: `1px solid ${anaHistQ ? C.goldDim : C.line}`,
                    borderRadius: 10, fontSize: 13 }} />
                {anaHistQ && (
                  <button onClick={() => setAnaHistQ("")} aria-label="검색어 지우기"
                    style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)",
                      background: "none", border: "none", color: C.sub, fontSize: 16, cursor: "pointer", padding: 4 }}>×</button>
                )}
              </div>
              <div style={{ fontSize: 11, color: C.sub, marginBottom: 8, textAlign: "right" }}>
                {anaHistQ ? `${list.length} / ${anaHist.length}건` : `${anaHist.length}건`}
              </div>
              {list.length === 0 && (
                <div style={{ fontSize: 13, color: C.sub, textAlign: "center", padding: "12px 0" }}>찾는 기록이 없어요</div>
              )}
              {list.map((h, hi) => (
                <button key={hi} onClick={() => { setShowAnaHist(false); setTab("add"); setAnalyzeMode("single"); restoreAnalysis(h); }}
                  style={{ width: "100%", textAlign: "left", display: "flex", gap: 10, alignItems: "center",
                    padding: "10px 4px", background: "none", border: "none",
                    borderBottom: hi < list.length - 1 ? `1px solid ${C.line}` : "none", cursor: "pointer" }}>
                  <span style={{ width: 34, textAlign: "center", color: C.gold, fontWeight: 700,
                    fontFamily: "Georgia, serif", fontSize: 16 }}>{h.score != null ? h.score : "–"}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 13, color: C.text, lineHeight: 1.35 }}>{h.name}</span>
                    {h.nameKo && h.nameKo !== h.name && (
                      <span style={{ display: "block", fontSize: 11, color: C.sub, marginTop: 1 }}>{h.nameKo}</span>
                    )}
                    <span style={{ display: "block", fontSize: 10, color: C.goldDim, marginTop: 2 }}>
                      {h.kind === "whisky" ? "WHISKY" : "WINE"}
                      {h.result && h.result.info && (h.result.info.region || h.result.info.caskRegion)
                        ? ` · ${safeStr(h.result.info.region || h.result.info.caskRegion).split(",")[0]}` : ""}
                      {` · ${raterLabel(h.rater)} 기준 · ${h.at ? new Date(h.at).toLocaleDateString("ko-KR") : ""}`}
                    </span>
                  </span>
                </button>
              ))}
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button onClick={() => {
                    try { localStorage.removeItem(ANA_HIST_KEY); } catch (e) {}
                    setAnaHist([]); setShowAnaHist(false);
                  }}
                  style={{ flex: 1, padding: "11px", background: "transparent",
                    color: C.sub, border: `1px solid ${C.line}`, borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
                  기록 지우기
                </button>
                <button onClick={() => setShowAnaHist(false)}
                  style={{ flex: 1, padding: "11px", background: "transparent",
                    color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
                  닫기
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {/* 지난 추천 기록 */}
      {showRecHist && (
        <div onClick={() => setShowRecHist(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(10,8,4,0.92)", zIndex: 90,
            overflowY: "auto", padding: "30px 22px 60px" }}>
          <ModalClose onClose={() => setShowRecHist(false)} />
          <div onClick={(ev) => ev.stopPropagation()}
            style={{ maxWidth: 420, margin: "0 auto", background: C.panel,
              border: `1px solid ${C.goldDim}`, borderRadius: 16, padding: "24px 20px" }}>
            <div style={{ textAlign: "center", marginBottom: 18 }}>
              <div style={{ fontFamily: "Georgia, serif", fontSize: 18, color: C.gold, letterSpacing: 3 }}>
                지난 추천
              </div>
              <div style={{ fontSize: 11, color: C.sub, marginTop: 4 }}>
                최근 {recHist.length}회 · 이 기기에만 저장돼요
              </div>
            </div>
            {recHist.map((h, hi) => (
              <div key={hi} style={{ marginBottom: 16, paddingBottom: 14,
                borderBottom: hi < recHist.length - 1 ? `1px solid ${C.line}` : "none" }}>
                <div style={{ fontSize: 11, color: C.goldDim, marginBottom: 6 }}>
                  {h.at}
                  {h.forWhom && h.forWhom !== "me" ? " · " + (h.forWhom === "common" ? "다 같이" : h.forWhom) : ""}
                  {h.condition ? " · 조건: " + h.condition : ""}
                </div>
                {(h.items || []).map((it, ii) => (
                  <div key={ii} style={{ marginBottom: 6 }}>
                    <div style={{ fontSize: 13, color: C.text }}>
                      {it.predictedScore != null && (
                        <span style={{ color: C.gold, fontWeight: 700, marginRight: 6,
                          fontFamily: "Georgia, serif" }}>{it.predictedScore}</span>
                      )}
                      {it.name}
                      {it.nameKo && it.nameKo !== it.name && (
                        <span style={{ color: C.sub, fontSize: 11, marginLeft: 5 }}>{it.nameKo}</span>
                      )}
                    </div>
                    {it.why && (
                      <div style={{ fontSize: 11, color: C.sub, marginTop: 1, lineHeight: 1.5 }}>{it.why}</div>
                    )}
                  </div>
                ))}
              </div>
            ))}
            <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
              <button onClick={() => {
                  try { localStorage.removeItem(REC_HIST_KEY); } catch (e) {}
                  setRecHist([]); setShowRecHist(false);
                }}
                style={{ flex: 1, padding: "11px", background: "transparent",
                  color: C.sub, border: `1px solid ${C.line}`, borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
                기록 지우기
              </button>
              <button onClick={() => setShowRecHist(false)}
                style={{ flex: 1, padding: "11px", background: "transparent",
                  color: C.gold, border: `1px solid ${C.goldDim}`, borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 내 셀러 리스트 — 보유 병을 메뉴판 스타일로 */}
      {showCellarList && (() => {
        // 같은 술이 여러 기록으로 나뉘어 있어도 리스트에선 한 줄로 합산 표시
        const heldRaw = entries.filter((en) => (Number(en.stock) || 0) > 0);
        const groupMap = {};
        heldRaw.forEach((en) => {
          const key = safeStr(en.name).trim().toLowerCase().replace(/\s+/g, "");
          if (!groupMap[key]) groupMap[key] = { ...en, stock: 0, _members: [] };
          groupMap[key].stock += (Number(en.stock) || 0);
          groupMap[key]._members.push(en);
          // 가격 정보가 있는 기록을 대표로
          if (!groupMap[key].info || !groupMap[key].info.price) {
            if (en.info && en.info.price) groupMap[key].info = en.info;
          }
          // 점수도 승계 — 내 점수가 있는 기록을 우선, 없으면 예측 점수라도
          if (groupMap[key].myScore == null && en.myScore != null) groupMap[key].myScore = en.myScore;
          if (groupMap[key].predictedScore == null && en.predictedScore != null) {
            groupMap[key].predictedScore = en.predictedScore;
          }
        });
        const held = Object.keys(groupMap).map((k) => groupMap[k]);
        const wines = held.filter((en) => en.kind !== "whisky");
        // 사진이 하나라도 있으면 사진 칸을 모든 줄에 확보해 이름 줄을 가지런히
        const photoOf = (en) => [en].concat(en._members || []).find((m) => m.info && m.info.bottle && m.info.bottle.image) || en;
        const anyPhoto = held.some((en) => !!(cellarPhoto(en, en._members) || {}).image);
        const whiskies = held.filter((en) => en.kind === "whisky");
        const line = (en) => {
          const lp = listPair[en.id] || {};
          const d = lp.data;
          // 같은 술 여러 기록 중 사진·점수가 있는 기록을 대표로
          const photoSrc = photoOf(en);
          const critSrc = [en].concat(en._members || []).find((m) => m.info && m.info.critics && m.info.critics.length) || photoSrc;
          return (
          <div key={en.id} style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              {/* 왼쪽: 이름·한글명·평론가 점수·마심/입고 */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div onClick={() => loadListPairing(en)} style={{ cursor: "pointer" }}>
                  <div style={{ fontFamily: "Georgia, serif", fontSize: 15,
                    color: lp.open ? C.gold : C.text }}>
                    {en.name}
                    <span style={{ color: C.goldDim, fontSize: 12, marginLeft: 6 }}>×{en.stock}</span>
                    {(() => {
                      // 내 점수가 있으면 그것을, 없으면 예측 점수를 '추정'으로 표시
                      const mine = en.myScore != null ? en.myScore : null;
                      const pred = (mine == null && en.predictedScore != null) ? en.predictedScore : null;
                      if (mine == null && pred == null) return null;
                      return (
                        <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700,
                          color: mine != null ? C.gold : C.sub, fontFamily: "Georgia, serif" }}>
                          {mine != null ? mine : pred}
                          <span style={{ fontSize: 9, fontWeight: 400, marginLeft: 2, color: C.sub }}>
                            {mine != null ? "" : "추정"}
                          </span>
                        </span>
                      );
                    })()}
                  </div>
                  {en.nameKo && en.nameKo !== en.name && (
                    <div style={{ fontSize: 11, color: C.sub }}>{en.nameKo}</div>
                  )}
                </div>
                <CriticBadges c={cellarCritics(critSrc)} quiet />
                {/* 출고(마심)·입고 — 리스트에서 바로 조정. 0병이 되면 목록에서 빠짐 */}
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
                  <button onClick={(ev) => { ev.stopPropagation();
                    const ms = en._members || [en];
                    const target = ms.filter((m) => (Number(m.stock) || 0) > 0)[0];
                    if (target) adjustStock(target, -1); }}
                    style={{ padding: "3px 10px", borderRadius: 7, border: `1px solid ${C.line}`,
                      background: "transparent", color: C.sub, fontSize: 11, cursor: "pointer" }}>
                    − 마심
                  </button>
                  <button onClick={(ev) => { ev.stopPropagation();
                    const ms = en._members || [en];
                    adjustStock(ms[0], 1); }}
                    style={{ padding: "3px 10px", borderRadius: 7, border: `1px solid ${C.line}`,
                      background: "transparent", color: C.sub, fontSize: 11, cursor: "pointer" }}>
                    + 입고
                  </button>
                </div>
              </div>
              {/* 오른쪽: 가격·페어링 아이콘, 그 아래 병 사진 */}
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6,
                flexShrink: 0, minWidth: anyPhoto ? 64 : 0 }}>
                <div onClick={() => loadListPairing(en)}
                  style={{ display: "flex", alignItems: "baseline", gap: 6, cursor: "pointer" }}>
                  {priceLabel(en.info) && (
                    <span style={{ color: C.goldDim, fontSize: 12, whiteSpace: "nowrap" }}>{priceLabel(en.info)}</span>
                  )}
                  <span style={{ color: C.goldDim, fontSize: 11 }}>
                    {lp.loading ? "…" : lp.open ? "▴" : "🍽"}
                  </span>
                </div>
                <BottleThumb c={cellarPhoto(en, en._members)} h={90} w={64} />
              </div>
            </div>
            {lp.loading && (
              <div style={{ fontSize: 11, color: C.sub, padding: "6px 0 2px" }}>어울리는 음식 찾는 중…</div>
            )}
            {lp.open && d && (
              <div style={{ marginTop: 8, padding: "10px 12px", background: C.panel2,
                border: `1px solid ${C.line}`, borderRadius: 10 }}>
                {(d.meals || []).length > 0 && (
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ color: C.gold, fontSize: 10, letterSpacing: 2, marginBottom: 4 }}>식사</div>
                    {d.meals.map((m, i) => (
                      <div key={i} style={{ fontSize: 12, color: C.text, marginBottom: 3, lineHeight: 1.5 }}>
                        · {safeStr(m.food)}
                        {m.why && <span style={{ color: C.sub }}> — {safeStr(m.why)}</span>}
                      </div>
                    ))}
                  </div>
                )}
                {(d.snacks || []).length > 0 && (
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ color: C.gold, fontSize: 10, letterSpacing: 2, marginBottom: 4 }}>안주</div>
                    {d.snacks.map((m, i) => (
                      <div key={i} style={{ fontSize: 12, color: C.text, marginBottom: 3, lineHeight: 1.5 }}>
                        · {safeStr(m.food)}
                        {m.why && <span style={{ color: C.sub }}> — {safeStr(m.why)}</span>}
                      </div>
                    ))}
                  </div>
                )}
                {d.serving && (
                  <div style={{ fontSize: 11, color: C.goldDim, marginTop: 6 }}>🌡 {safeStr(d.serving)}</div>
                )}
                {d.avoid && (
                  <div style={{ fontSize: 11, color: C.sub, marginTop: 3 }}>⚠ 피할 조합: {safeStr(d.avoid)}</div>
                )}
              </div>
            )}
          </div>
          );
        };
        const sec = (title, list) => list.length ? (
          <div style={{ marginBottom: 18 }}>
            <div style={{ color: C.gold, fontSize: 12, letterSpacing: 3, marginBottom: 10,
              borderBottom: `1px solid ${C.goldDim}`, paddingBottom: 6 }}>{title}</div>
            {list.slice().sort((a, b) => (a.subtype || "").localeCompare(b.subtype || "") ||
              (a.name || "").localeCompare(b.name || "")).map(line)}
          </div>
        ) : null;
        return (
          <div onClick={() => setShowCellarList(false)}
            style={{ position: "fixed", inset: 0, background: "rgba(10,8,4,0.92)", zIndex: 90,
              overflowY: "auto", padding: "30px 22px 60px" }}>
            <ModalClose onClose={() => setShowCellarList(false)} />
            <div onClick={(ev) => ev.stopPropagation()}
              style={{ maxWidth: 420, margin: "0 auto", background: C.panel,
                border: `1px solid ${C.goldDim}`, borderRadius: 16, padding: "26px 22px" }}>
              <div style={{ textAlign: "center", marginBottom: 20 }}>
                <div style={{ fontFamily: "Georgia, serif", fontSize: 19, color: C.gold, letterSpacing: 4 }}>
                  CELLAR LIST
                </div>
                <div style={{ fontSize: 11, color: C.sub, marginTop: 4 }}>
                  {myLabel} · {held.length}종 {held.reduce((t, en) => t + (Number(en.stock) || 0), 0)}병
                  <div style={{ marginTop: 3 }}>술을 누르면 어울리는 식사·안주를 추천해요</div>
                </div>
              </div>
              {sec("WINE", wines)}
              {sec("WHISKY", whiskies)}
              <button onClick={() => setShowCellarList(false)}
                style={{ width: "100%", padding: "11px", marginTop: 6, background: "transparent",
                  color: C.sub, border: `1px solid ${C.line}`, borderRadius: 10, fontSize: 13, cursor: "pointer" }}>
                닫기
              </button>
            </div>
          </div>
        );
      })()}
      {toast && !pendingDelete && (
        <div style={{ position: "fixed", left: "50%", bottom: 78, transform: "translateX(-50%)",
          zIndex: 50, background: toast.kind === "error" ? "#5A2530" : C.panel2,
          color: toast.kind === "error" ? "#F4B8C0" : (toast.kind === "done" ? C.gold : C.text),
          border: `1px solid ${toast.kind === "error" ? "#7C2A3A" : C.line}`,
          borderRadius: 20, padding: "9px 18px", fontSize: 13, display: "flex", alignItems: "center",
          gap: 8, boxShadow: "0 4px 20px rgba(0,0,0,0.4)", whiteSpace: "nowrap" }}>
          {toast.kind === "loading" && (
            <span style={{ width: 12, height: 12, border: `2px solid ${C.goldDim}`,
              borderTopColor: C.gold, borderRadius: "50%", display: "inline-block",
              animation: "vd-spin 0.7s linear infinite" }} />
          )}
          {toast.kind === "done" && <span>✓</span>}
          {toast.msg}
          {toast.action && (
            <button onClick={() => gotoJobTab(toast.action)}
              style={{ marginLeft: 2, padding: "3px 11px", background: C.gold, color: "#1B160C", border: "none",
                borderRadius: 12, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>{toast.action.label}</button>
          )}
        </div>
      )}
      <style>{`@keyframes vd-spin { to { transform: rotate(360deg); } }`}</style>

      <nav style={{ position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 40, background: C.panel,
        borderTop: `1px solid ${C.line}`, display: "flex", maxWidth: 560, margin: "0 auto" }}>
        {[["feed", "피드", "❖"], ["add", "분석", "✦"], ["cellar", "셀러", "▤"], ["recommend", "추천", "✧"],
          SHOW_QUIZ ? ["quiz", "퀴즈", "◈"] : ["top100", "TOP 100", "♛"]].map(
          ([id, label, icon]) => (
            <button key={id} onClick={() => setTab(id)}
              style={{ flex: 1, padding: "14px 0", background: "none", border: "none",
                color: tab === id ? C.gold : C.sub, fontSize: 12, cursor: "pointer",
                display: "flex", flexDirection: "column", gap: 4, alignItems: "center" }}>
              <span style={{ fontSize: 16, position: "relative" }}>
                {icon}
                {(jobs.some((j) => j.tab === id) || (id === "cellar" && flushing)) ? (
                  <span title="진행 중" style={{ position: "absolute", top: -3, right: -11, width: 7, height: 7,
                    border: `2px solid ${C.goldDim}`, borderTopColor: C.gold, borderRadius: "50%",
                    animation: "vd-spin 0.7s linear infinite" }} />
                ) : (tabBadge[id] && tab !== id) ? (
                  <span title="새 결과" style={{ position: "absolute", top: -1, right: -8, width: 7, height: 7,
                    background: C.gold, borderRadius: "50%" }} />
                ) : (id === "cellar" && outboxCount > 0) ? (
                  <span title="전송 대기" style={{ position: "absolute", top: -1, right: -8, width: 6, height: 6,
                    border: `1.5px solid ${C.gold}`, borderRadius: "50%" }} />
                ) : null}
              </span>
              {label}
            </button>
          )
        )}
      </nav>
    </div>
  );
}


ReactDOM.createRoot(document.getElementById("root")).render(<App />);
window.__vdMounted = true;

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    if (window.caches) caches.delete("vinodiary-v2").catch(() => {}); // v1.76까지 쓰던 옛 저장분
    navigator.serviceWorker.register("sw.js").then((reg) => {
      // 앱을 켜 둔 채 다시 돌아올 때도 새 배포본이 있는지 확인(30분에 한 번까지)
      let last = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (document.hidden || Date.now() - last < 30 * 60 * 1000) return;
        last = Date.now();
        reg.update().catch(() => {});
      });
    }).catch(() => {});
  });
}
// 첫 찾기가 느리지 않게, 앱이 한가할 때 찾기용 표를 미리 만들어 둔다
(window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => {
  try { srchNvIndex(); srchKaIndex(KO_ALIAS); } catch (e) {}
}, { timeout: 4000 });

