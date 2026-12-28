import { WINE_REGIONS } from "./regions.js";

// ============================================================
// VINO·DIARY — 와인·위스키 취향 다이어리
// v0.2  (GitHub Pages + Google Sheets via Apps Script)
//
// 데이터/AI는 모두 Apps Script Web App 경유.
// 앱 첫 실행 시 API URL을 입력받아 localStorage에 저장(설정만 로컬).
// 시음 기록 자체는 Google Sheet에 저장 → 기기 간 동기화됨.
// ============================================================

export const API_KEY_LS = "vinodiary:apiUrl";
export const NAME_LS = "vinodiary:userName";

// 한국시간(KST, UTC+9) 기준 "YYYY-MM-DD HH:mm"
// 기기(올리는 지역)의 로컬 시간 기준. "YYYY-MM-DD HH:mm"
export function pad2(n) { return String(n).padStart(2, "0"); }
export function kstNow() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
         `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
// 로컬 날짜만 "YYYY-MM-DD"
export function kstDate() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
// 기록(객체)마다 한 번만 계산해 두는 값. 기록이 바뀌면 새 객체가 되므로 저절로 다시 계산된다.
export function memoE(fn) {
  const m = new WeakMap();
  return (e) => {
    if (!e || typeof e !== "object") return fn(e);
    let v = m.get(e);
    if (v === undefined) { v = fn(e); m.set(e, v); }
    return v;
  };
}
// ---------- API 레이어 ----------
export function getApiUrl() {
  return localStorage.getItem(API_KEY_LS) || "";
}
export const PROFILE_LS = "vinodiary:profile";
 // 현재 선택된 프로필명
export const PROFILES_LS = "vinodiary:profiles";
 // 프로필 목록 JSON
export const ENTRIES_CACHE_PREFIX = "vinodiary:cache:entries:";
 // 프로필별 entries 캐시
// 깨진 java Object 문자열 방어(표시용). 복구 전 데이터가 화면에 노출되지 않도록.
export function safeStr(v) {
  if (v == null) return "";
  // AI가 문자열 대신 배열·객체로 반환하는 경우 이름만 뽑아 문자열화
  if (Array.isArray(v)) return v.map(safeStr).filter(Boolean).join(", ");
  if (typeof v === "object") return safeStr(v.name || v.title || v.text || "");
  const s = String(v);
  return /\[L?java\.lang\.Object;@|\[Ljava|\[object Object\]/.test(s) ? "" : s;
}
// 최근 검색어(셀러) — 기기별 로컬 저장
export const SEARCH_HIST_KEY = "vinodiary:searchHist";
export const SEARCH_HIST_MAX = 8;
export function readSearchHist() {
  try {
    const a = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}
export function pushSearchHist(q) {
  const t = String(q || "").trim();
  if (t.length < 2) return readSearchHist(); // 한 글자는 저장하지 않음
  const prev = readSearchHist().filter((x) => x !== t);
  const next = [t, ...prev].slice(0, SEARCH_HIST_MAX);
  try { localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(next)); } catch (e) {}
  return next;
}
// 지난 추천 결과 — 기기별 로컬 저장
export const REC_HIST_KEY = "vinodiary:recHist";
export const REC_HIST_MAX = 10;
export function readRecHist() {
  try {
    const a = JSON.parse(localStorage.getItem(REC_HIST_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}
export function pushRecHist(rec) {
  if (!rec || !rec.items || !rec.items.length) return readRecHist();
  const next = [rec, ...readRecHist()].slice(0, REC_HIST_MAX);
  try { localStorage.setItem(REC_HIST_KEY, JSON.stringify(next)); } catch (e) {}
  return next;
}
// 지난 분석 결과 — 기기별 로컬 저장. 같은 술·같은 평가자면 API 재호출 없이 불러온다.
export const ANA_HIST_KEY = "vinodiary:anaHist";
export const ANA_HIST_MAX = 40;
export function anaNorm(x) { return String(x || "").toLowerCase().replace(/[\s'’"`.,·\-()]/g, ""); }
export function readAnaHist() {
  try {
    const a = JSON.parse(localStorage.getItem(ANA_HIST_KEY) || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}
export function findAnaHist(name, rater) {
  const k = anaNorm(name);
  if (!k) return null;
  return readAnaHist().find((h) => h.rater === rater &&
    (h.keys || []).some((x) => x === k)) || null;
}
export function pushAnaHist(entry) {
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
export const CRITIC_LS = "vinodiary:critics";
export const CRITIC_TTL = 30 * 24 * 3600 * 1000;
export const CRITIC_NAMES = {
  RP: "Robert Parker Wine Advocate", JS: "James Suckling", WS: "Wine Spectator", V: "Vinous",
  JD: "Jeb Dunnuck", D: "Decanter", WE: "Wine Enthusiast", JR: "Jancis Robinson(20점 만점)",
  WhA: "Whisky Advocate", JM: "Jim Murray Whisky Bible",
};
export const _criticKeys = new Map();
export function criticKey(n) {
  const s = String(n || "");
  let k = _criticKeys.get(s);
  if (k === undefined) { k = s.toLowerCase().replace(/[^a-z0-9가-힣]/g, ""); _criticKeys.set(s, k); }
  return k;
}
export function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return String(u || "").slice(0, 40); } }
// ---------- TOP 100 (v1.68) ----------
// 평론지 연간 Top 100 목록(top100.json, 레포에 함께 배포). 분석·메뉴판·추천·셀러에서 목록에 든 술이면 배지 표시.
export const SHOW_QUIZ = false;
 // 퀴즈 탭은 숨김(코드는 유지 — true로 바꾸면 다시 보임)
export const T100_LS = "vinodiary:top100";
export const T100_GENERIC = new Set(("champagne brut extra nature wine vino vin rouge rosso tinto red doc docg aoc aop igt " +
  "chateau domaine tenuta bodega bodegas cantina cantine weingut famille familia famiglia maison vina vinedos winery " +
  "grand gran cru classe premier 1er the and de du des la le les di del della dei d l y e et il lo da do of").split(" "));
export function t100Toks(name) {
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
export const t100SearchObj = memoE((it) => ({ name: it.name, nameKo: "",
  info: { region: [it.country, it.region].join(" ") }, subtype: it.color || "" }));
export function t100BuildIndex(data) {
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
export function t100MatchName(name, idx) {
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
export const NAME_VARIANTS = [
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
  ["tignanello", "티냐넬로", "티그나넬로"],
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
export const KO_FOLD_L = [0, 15, 2, 3, 16, 5, 6, 7, 17, 9, 9, 11, 12, 14, 14, 15, 16, 17, 18];
   // ㄲ→ㅋ ㄸ→ㅌ ㅃ→ㅍ ㅆ→ㅅ ㅉ→ㅊ
export const KO_FOLD_V = [0, 5, 2, 7, 4, 5, 6, 7, 8, 9, 11, 11, 12, 13, 14, 11, 16, 17, 18, 19, 20];
  // ㅐ→ㅔ ㅒ→ㅖ ㅙ·ㅞ→ㅚ
export const KO_FOLD_JV = [0, 1, 0, 3, 4, 5, 4, 5, 8, 9, 10, 11, 8, 13, 14, 15, 16, 13, 18, 19, 20];
 // ㅈ·ㅊ 뒤 ㅑ→ㅏ ㅕ→ㅓ ㅖ→ㅔ ㅛ→ㅗ ㅠ→ㅜ
export function srchFold(s) {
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
export function srchSqz(s) { return String(s || "").replace(/[\s\-‐‑–—·・'’`.,&()]+/g, ""); }
export const srchKey = (s) => srchSqz(srchFold(s));
export let SRCH_NV = null, SRCH_KA = null, SRCH_Q = { raw: null, terms: [] };
export function srchNvIndex() {
  if (SRCH_NV) return SRCH_NV;
  SRCH_NV = new Map();
  for (const g of NAME_VARIANTS) {
    const alts = Array.from(new Set(g.map(srchKey))).filter(Boolean);
    for (const a of alts) SRCH_NV.set(a, Array.from(new Set((SRCH_NV.get(a) || []).concat(alts))));
  }
  return SRCH_NV;
}
export function srchKaIndex(koAlias) {
  if (SRCH_KA) return SRCH_KA;
  SRCH_KA = new Map();
  Object.keys(koAlias || {}).forEach((k) => SRCH_KA.set(srchKey(k), (koAlias[k] || []).map(srchKey).filter(Boolean)));
  return SRCH_KA;
}
// 검색어 → 조건 목록. 조건마다 "이 중 하나라도 들어 있으면" 통과, 조건끼리는 모두 맞아야(AND).
export function searchTerms(raw, koAlias) {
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
// 이름에 "Champagne"이 없는 샴페인(Agrapart, Krug, Dom Pérignon…)도 "샴페인"으로 찾히게, 생산자 이름으로 알아본다(v2.8).
// 낱말 통째로만 본다. 같은 집이 다른 나라에서 만드는 스파클링(Roederer Estate, Mumm Napa 등)은 뺀다.
const CHAMP_BY = new RegExp("(^| )(" + ["agrapart", "alfred gratien", "andre clouet", "andre jacquart", "armand de brignac", "ayala", "benoit lahaye", "bereche",
  "besserat de bellefon", "billecart salmon", "bollinger", "bruno paillard", "canard duchene", "cattier", "cedric bouchard", "charles heidsieck", "chartogne taillet",
  "david leclapart", "leclapart", "de sousa", "de venoge", "delamotte", "deutz", "dhondt grellet", "diebolt vallois", "dom perignon", "drappier", "duval leroy",
  "egly ouriet", "emmanuel brochet", "eric rodez", "franck pascal", "gaston chiquet", "gatinois", "georges laval", "gosset", "guy charlemagne", "guy larmandier",
  "heidsieck", "henri giraud", "henriot", "hure freres", "jacques lassaigne", "jacques selosse", "selosse", "jacquesson", "jerome prevost", "krug", "lallier", "lanson",
  "larmandier bernier", "laurent perrier", "leclerc briant", "lenoble", "louis roederer", "mailly grand cru", "marc hebrart", "marguet", "marie courtin", "moet",
  "mousse fils", "mumm", "nicolas feuillatte", "nicolas maillart", "paul bara", "perrier jouet", "philipponnat", "pierre gerbais", "pierre gimonnet", "pierre moncuit",
  "pierre paillard", "pierre peters", "piper heidsieck", "ployez jacquemart", "pol roger", "pommery", "roses de jeanne", "ruinart", "savart", "suenen", "taittinger",
  "tarlant", "telmont", "thienot", "ulysse collin", "veuve clicquot", "veuve fourny", "vilmart", "vouette et sorbee"].join("|") + ")( |$)");
const NOT_CHAMP = /(^| )(napa|california|estate|anderson|carneros|oregon|australia|argentina|brasil|china|india|cava|prosecco|cremant|cask|whisky|whiskey|cognac)( |$)/;
export function champagneBy(name) {
  const n = safeStr(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
  return CHAMP_BY.test(n) && !NOT_CHAMP.test(n);
}
// 찾는 대상: 영문명·한글명·타입·품종·지역·닮은 것·메모 — 접고 띄어쓰기 없앤 한 줄
export const searchHayOf = memoE((e) => {
  const inf = (e && e.info) || {};
  return srchKey([e && e.name, e && e.nameKo, e && e.subtype, e && e.resembles,
    inf.grapes, inf.region, inf.cask, inf.caskRegion, e && e.note, champagneBy(e && e.name) ? "champagne" : ""].map((x) => safeStr(x)).filter(Boolean).join(" "));
});
export function searchMatch(e, raw, koAlias) {
  const terms = searchTerms(raw, koAlias);
  if (!terms.length) return true;
  const hay = searchHayOf(e);
  const has = (alts) => alts.some((a) => a && hay.includes(a));
  return terms.every((t) => Array.isArray(t) ? has(t) : (has(t.or) || t.and.every(has)));
}
// 한글 검색어 → 영문 별칭. 품종·지역·스타일이 영문으로 저장돼 있어 한글로는 안 잡히던 문제 대응.
// 주의: 부분 문자열이 아니라 '검색어 토큰 정확 일치'일 때만 확장한다
// (과거 substring 충돌 사례: "salon"이 Menetou-Salon을, "roa"가 Laphroaig를 잡던 버그).
export const KO_ALIAS = {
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
export function normNm(s) {
  let t = (s || "").toLowerCase().replace(/[\s\u00b7.,'"()\-]/g, "");
  // 한국어 음차 변형 통일(샤또->샤토 등 된소리/흔한 변형)
  NORM_REP.forEach((p) => { t = t.split(p[0]).join(p[1]); });
  return t;
}
export const NORM_REP = [
  ["샤또", "샤토"], ["까베", "카베"], ["꺼", "꿤"], ["뚜", "트"], ["빠", "파"], ["욜", "와"], ["컴", "콤"],
  ["쇼비뇑", "소비뇑"], ["부르고난", "버건디"],
  ["쇼비뇽", "소비뇽"], ["부르고뉴", "버건디"],
];
// ── 비춰 보기: 라벨에서 읽은 이름이 내 기록의 그 술인지 ──
// 등급·산지처럼 흔한 낱말은 빼고 비교한다. 단, 술을 가르는 낱말(리제르바·블랑·숫자 등)은 양쪽이 똑같아야 같은 술.
const LOOK_PLAIN = new Set(("de di da do du des del della delle dei la le les il lo l d et and the of a e y by brand fils pere freres co cie sas winery wines wine estate cellars vineyards " +
  "champagne brut chateau ch domaine dom maison tenuta castello azienda agricola cantina cantine casa weingut bodega bodegas vineyard " +
  "aoc aop doc docg igt igp do doca vdp appellation controlee ac nv toscana tuscany bolgheri italy italia france spain scotch whisky whiskey single malt year years old yo aged ml cl vol abv").split(" "));
const LOOK_KEY = new Set(("riserva reserve reserva gran grande selezione grand premier cru villages blanc blancs noir noirs rose rouge white red extra nature zero dosage dose non sec demi " +
  "vieilles vignes cuvee collection edition magnum late release p2 cask strength batch sherry bourbon port px oloroso peated classico superiore cl vin").split(" "));
const LOOK_SAME = { "1er": "premier", gc: "grand", second: "2", "2nd": "2", nuova: "nuova" };
function lookParts(name) {
  const t = String(name == null ? "" : name).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe").replace(/['’`´]/g, " ");
  const p = { year: "", key: new Set(), own: new Set() };
  t.split(/[^a-z0-9\uac00-\ud7a3]+/).filter(Boolean).forEach((w0) => {
    let w = LOOK_SAME[w0] || w0;
    if (/^(19|20)\d\d$/.test(w)) { p.year = w; return; }
    w = w.replace(/^(\d+)(eme|e|th|yo|y)$/, "$1");
    if (LOOK_PLAIN.has(w)) return;
    (LOOK_KEY.has(w) || /^\d+$/.test(w) ? p.key : p.own).add(w);
  });
  return p;
}
const lookPartsOf = memoE((e) => lookParts(e.name));
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
// 돌려주는 값: { e, exact } — exact는 빈티지까지 같음(둘 다 없으면 같은 것으로), false면 같은 와인의 다른 빈티지
export function matchOwn(entries, name) {
  const q = normNm(name), p = lookParts(name);
  let same = null, other = null;
  for (const e of entries) {
    if (q && q === normNm(e.name)) { if (e.myScore != null) return { e, exact: true }; same = same || e; continue; }
    const b = lookPartsOf(e);
    if (!p.own.size || !sameSet(p.own, b.own) || !sameSet(p.key, b.key)) continue;
    if (p.year === b.year) { if (!same || (same.myScore == null && e.myScore != null)) same = e; continue; }
    if (!other || (other.myScore == null && e.myScore != null)) other = e;
  }
  return same ? { e: same, exact: true } : other ? { e: other, exact: false } : null;
}
export const yearOf = (name) => lookParts(name).year;
export const cellarKeys = memoE((e) => [normNm(e.name), normNm(e.nameKo)].filter(Boolean));
export const ownedKey = memoE((e) => ownedNorm(e.name));
export function ownedNorm(s) { return String(s || "").toLowerCase().replace(/[\s·,'"\-()]/g, ""); }
// ── 셀러 목록 고르기·줄 세우기 ──
export function cellarList(entries, kind, q, sortBy) {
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
// 기록 한 줄이 깨져도(빈 줄, 숫자로 바뀐 이름, 글자가 든 점수) 셀러 전체가 안 열리는 일이 없게 형식만 맞춘다.
// 멀쩡한 기록은 같은 객체를 그대로 돌려준다.
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const asText = (v) => (v == null || typeof v === "object" ? "" : String(v));
const asNum = (v) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const TEXT_KEYS = ["name", "nameKo", "date", "kind", "subtype", "resembles", "reason", "status", "note", "image", "companions"];
const INFO_TEXT = ["region", "grapes", "price", "servingTemp", "drinkWindow", "cask", "caskRegion", "country"];
function cleanEntry(e) {
  if (!isObj(e) || e.id == null || e.id === "") return null;
  const fix = {};
  TEXT_KEYS.forEach((k) => { if (e[k] != null && typeof e[k] !== "string") fix[k] = asText(e[k]); });
  if (!asText(fix.name != null ? fix.name : e.name).trim()) fix.name = "(이름 없음)";
  ["myScore", "predictedScore"].forEach((k) => { if (e[k] != null && !Number.isFinite(e[k])) fix[k] = asNum(e[k]); });
  if (e.stock != null && !Number.isFinite(e.stock)) fix.stock = asNum(e.stock) || 0;
  if (e.scores != null && (!isObj(e.scores) || Object.values(e.scores).some((v) => !Number.isFinite(v)))) {
    fix.scores = {};
    if (isObj(e.scores)) Object.keys(e.scores).forEach((k) => { const n = asNum(e.scores[k]); if (n != null) fix.scores[k] = n; });
  }
  if (e.axes != null && (!isObj(e.axes) || Object.values(e.axes).some((v) => !Number.isFinite(v)))) {
    fix.axes = {};
    if (isObj(e.axes)) Object.keys(e.axes).forEach((k) => { const n = asNum(e.axes[k]); if (n != null) fix.axes[k] = n; });
  }
  if (e.detail != null && !isObj(e.detail)) fix.detail = null;
  if (e.pairing != null && typeof e.pairing !== "object") fix.pairing = null;
  if (e.info != null && !isObj(e.info)) fix.info = {};
  else if (e.info) {
    const i = e.info, g = {};
    INFO_TEXT.forEach((k) => { if (i[k] != null && typeof i[k] !== "string") g[k] = asText(i[k]); });
    if (i.critics != null && (!Array.isArray(i.critics) || i.critics.some((c) => !isObj(c) || !c.critic))) {
      g.critics = Array.isArray(i.critics) ? i.critics.filter((c) => isObj(c) && c.critic) : [];
    }
    if (i.bottle != null && (!isObj(i.bottle) || (i.bottle.image != null && typeof i.bottle.image !== "string"))) g.bottle = null;
    if (Object.keys(g).length) fix.info = { ...i, ...g };
  }
  return Object.keys(fix).length ? { ...e, ...fix } : e;
}
export function cleanEntries(list) { return (Array.isArray(list) ? list : []).map(cleanEntry).filter(Boolean); }
export function keepSame(prev, list) {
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
// ── 나의 TOP: 위스키(증류주) 가려내기 ──
// 종류 칸(kind)이 "whisky"가 아닌데도 위스키인 기록이 있다: 칸이 빈 기록, 영문 이름을 못 알아봐 "wine"으로 저장된 기록.
// 그래서 종류 칸만 믿지 않고 이름·정보까지 본다. 순서:
// ① 저장된 종류가 위스키 ② 이름이 확실한 위스키(증류소·브랜드·"위스키" 글자)
// ③ 품종 정보가 없는데 캐스크 정보가 있거나 이름이 글렌…으로 시작 ④ 위스키 맛 축으로 분석된 기록
// ⑤ 여기까지 안 걸린, 와인으로 저장·분석된 기록은 와인 ⑥ 종류 칸이 비고 단서도 없으면 넓은 단어·숙성 연수로 짐작.
// 한글 낱말은 다른 이름 속에 묻혀 있을 수 있어 조심해서 넣는다(예: '그라파'는 '아그라파르'에, '산토리'는 '산토리니'에 들어 있음).
export const MYTOP_SPIRIT_RE = new RegExp([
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
export const MYTOP_SPIRIT_LOOSE_RE = /\bmalt\b|몰트|suntory|산토리(?!니)|distiller|증류|\barran\b|\boban\b|\bstagg\b/i;
export const MYTOP_AGE_RE = /\b\d{1,2}\s*(?:years?\s*old|yo|y\.o\.?)(?![a-z])/i;
 // 한글 'N년'은 빈티지(18년 = 2018)로도 쓰여 넣지 않는다
export const MYTOP_FORTIFIED_RE = /tawny|토니|colheita|madeira|마데이라|marsala|vin\s*santo|sherry(?!\s*(?:cask|butt|oak))|셰리(?!\s*캐스크)|\bport\b(?!\s*(?:cask|finish|wood|pipe))|포트(?!\s*(?:캐스크|피니시))/i;
export const MYTOP_WHISKY_AX = ["peat", "sherry", "spice", "oiliness"];
export const MYTOP_WINE_AX = ["mineral", "acidity", "salinity", "texture", "fruit"];
export const mytopSquash = (s) => String(s || "").toLowerCase().replace(/[\s'’`\-·.]+/g, "");
// 지도에 쓰는 증류소 이름 목록을 그대로 쓴다. 와인 이름과 겹칠 수 있는 짧은 이름·사람 이름은 뺀다.
export let _mytopDistilleries = null;
export function mytopDistilleries() {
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
export const _isWhisky = memoE((e) => {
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
export function isWhiskyEntry(e) { return _isWhisky(e); }
// ── 나의 TOP: 내가 준 점수로 줄 세운 내 와인 ──
// 종류(샴페인·화이트·레드)로 나누지 않는다: 옛 기록에는 종류가 비어 있는 것이 많아
// 이름으로 짐작하면 블랑 드 블랑 샴페인이 화이트로 가는 식으로 틀린다(v1.71에서 확인).
// 저장된 종류가 있을 때만 카드에 꼬리표로 보여준다.
export const MYTOP_SUB = { champagne: "샴페인", white: "화이트", red: "레드", rose: "로제", sweet: "스위트" };
// 점수 높은 순, 같은 점수는 같은 순위(1·1·3…)로 두고 최근 기록을 먼저.
// "위스키가 아니면 와인"으로 본다. kind === "wine"으로 거르면 종류 칸이 빈 와인이 빠지고(v1.72),
// kind !== "whisky"로만 거르면 종류 칸이 틀린 위스키가 들어온다(v1.73). 그래서 isWhiskyEntry로 판정.
export function myTopList(entries) {
  const arr = (entries || []).filter((e) => e && !isWhiskyEntry(e) && e.status !== "wishlist" && e.myScore != null && e.myScore !== "")
    .sort((a, b) => Number(b.myScore) - Number(a.myScore) || Number(b.id) - Number(a.id));
  return rankByScore(arr);
}
// 이미 점수순인 목록에 순위를 붙인다(같은 점수는 같은 순위)
function rankByScore(arr) {
  let rank = 0, prev = null;
  return arr.map((e, i) => {
    if (Number(e.myScore) !== prev) { rank = i + 1; prev = Number(e.myScore); }
    return { e, rank };
  });
}
// ── 나의 TOP 월별: 점수를 준 달로 묶어 최근 달부터 ──
// 달은 기록의 날짜로 정한다(처음 내 점수를 줄 때 그날로 바뀐다. _at은 서버에서 다시 받기 전까지 쓰는 값).
// bulk: 앱을 시작한 달. 첫 이틀에 예전 술을 몰아 적은 것이 절반을 넘으면 '6월까지'로 보여 준다.
export function myTopByMonth(entries) {
  const by = {};
  myTopList(entries).forEach(({ e }) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(e._at || e.date || ""));
    if (!m) return;
    const k = m[1] + "-" + m[2];
    (by[k] = by[k] || []).push({ e, day: Number(m[3]) });
  });
  const keys = Object.keys(by).sort().reverse();
  return keys.map((k, i) => {
    const l = by[k], first = Math.min(...l.map((x) => x.day)), early = l.filter((x) => x.day <= first + 1).length;
    return { key: k, year: Number(k.slice(0, 4)), month: Number(k.slice(5)), items: rankByScore(l.map((x) => x.e)),
      bulk: i === keys.length - 1 && early >= 10 && early * 2 > l.length };
  });
}
// ── 나의 위시 TOP: 위시리스트에 담은 와인을 예측 점수로 줄 세운 것 ──
// 셀러의 "위시리스트 + 예측 점수 높은순"과 같은 기준. 위스키는 나의 TOP과 같은 판정으로 뺀다.
// 예측 점수가 아직 없는 위시는 순위를 매길 수 없어 빼고, 몇 종인지만 알려준다(unscored).
export function myWishTopList(entries) {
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
// 병 사진: 판매점·생산자 페이지의 대표 사진. 누르면 크게 보기(출처 페이지 링크 포함). 못 불러오면 조용히 숨김.
// wide: 카드 폭 전체를 쓰는 큰 사진(분석 결과). 아니면 오른쪽 썸네일. 가로로 긴 사진(SNS용 대표 이미지)은
// 병이 가운데 작게 들어 있는 경우가 많아 꽉 채워(양옆 여백 잘라) 병이 크게 보이게 한다. 전체는 크게 보기에서.
// 내가 찍은 사진(구글 드라이브) → 썸네일용 작은 주소 + 실패 시 대체 주소들
export function ownPhoto(url) {
  if (!url) return null;
  const m = String(url).match(/[-\w]{25,}/);
  const id = m ? m[0] : null;
  const small = /lh3\.googleusercontent\.com\/d\//.test(url) ? String(url).replace(/=w\d+$/, "=w500") : url;
  const alts = id ? ["https://drive.google.com/thumbnail?id=" + id + "&sz=w500",
    "https://drive.google.com/uc?export=view&id=" + id] : [];
  return { image: small, alts, full: url, imagePage: "", own: true };
}
export function entriesCacheKey(prof) { return ENTRIES_CACHE_PREFIX + (prof || ""); }
export function readEntriesCache(prof) {
  try {
    const raw = localStorage.getItem(entriesCacheKey(prof));
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? cleanEntries(arr) : null;
  } catch (e) { return null; }
}
export function writeEntriesCache(prof, list) {
  // 용량 초과 등 실패는 조용히 무시(캐시는 부가기능, 없어도 동작)
  try { localStorage.setItem(entriesCacheKey(prof), JSON.stringify(list || [])); }
  catch (e) {}
}
// 저장할 때마다 전체 목록을 쓰면 화면이 끊긴다 → 잠깐 모았다가 한 번에, 앱이 뒤로 가면 바로 쓴다
export let _cacheJob = null;
export function flushEntriesCache() {
  if (!_cacheJob) return;
  const j = _cacheJob; _cacheJob = null;
  clearTimeout(j.t);
  writeEntriesCache(j.prof, j.list);
}
export function queueEntriesCache(prof, list) {
  if (_cacheJob && _cacheJob.prof !== prof) flushEntriesCache();
  if (_cacheJob) clearTimeout(_cacheJob.t);
  _cacheJob = { prof, list, t: setTimeout(flushEntriesCache, 700) };
}
document.addEventListener("visibilitychange", () => { if (document.hidden) flushEntriesCache(); });
// '닫히는 중' 표시는 pagehide 리스너 가운데 가장 먼저 켜져야 한다 — 뒤에 있으면 그 사이 끊긴 요청이 '실패'로 처리돼 이어받기 기록이 지워진다
export let VD_UNLOADING = false;
window.addEventListener("pagehide", () => { VD_UNLOADING = true; });
window.addEventListener("pageshow", () => { VD_UNLOADING = false; });
window.addEventListener("pagehide", flushEntriesCache);
export const DEFAULT_PROFILE = "호빈";
export function getProfile() {
  try { return localStorage.getItem(PROFILE_LS) || DEFAULT_PROFILE; }
  catch (e) { return DEFAULT_PROFILE; }
}
export function storeProfile(v) {
  try { localStorage.setItem(PROFILE_LS, v); } catch (e) {}
}
export function getProfiles() {
  try {
    const raw = localStorage.getItem(PROFILES_LS);
    const arr = raw ? JSON.parse(raw) : null;
    if (Array.isArray(arr) && arr.length) return arr;
  } catch (e) {}
  return [DEFAULT_PROFILE];
}
export function saveProfiles(arr) {
  try { localStorage.setItem(PROFILES_LS, JSON.stringify(arr)); } catch (e) {}
}
export async function apiSend(payload) {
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
export function waitVisible() {
  return new Promise((resolve) => {
    if (!document.hidden) return resolve();
    const h = () => {
      if (!document.hidden) { document.removeEventListener("visibilitychange", h); resolve(); }
    };
    document.addEventListener("visibilitychange", h);
  });
}
export async function jobResultOnce(reqId) {
  try {
    const r = await apiSend({ action: "jobResult", reqId });
    if (r && r._status) return r;
  } catch (e) {}
  return { _status: "none" }; // 구버전 서버(unknown action) 또는 네트워크 오류
}
export async function pollJob(reqId, maxMs) {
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
export function vdStatus(msg, kind) {
  try { window.dispatchEvent(new CustomEvent("vd-status", { detail: { msg, kind: kind || "loading" } })); } catch (e) {}
}
// 서버가 결과 보관(jobResult)을 지원하는지: true(v1.50+) / false(구버전) / null(모름)
export let VD_SERVER_KEEPS = null;
export async function detectServer() {
  try {
    const r = await apiSend({ action: "jobResult", reqId: "probe" });
    VD_SERVER_KEEPS = !!(r && r._status);
  } catch (e) { /* 네트워크 오류면 판단 보류 */ }
  return VD_SERVER_KEEPS;
}
// 2026-12-22 이전 Code.gs는 analyze 지시문이 중간에서 끊겨 답 형식(JSON)이 AI에게 전달되지 않는다.
// 그런 서버면 앱이 답 형식을 요청 글에 붙여 보낸다. 고친 서버는 bootstrap에 _rev를 싣고, 그때부터는 붙이지 않는다.
export const SERVER = { rev: 0 };
const ANALYZE_FORMAT = "\n\n[답 형식] 반드시 아래 JSON 하나만 출력하세요. 인사·설명·되묻기·마크다운 금지. 모르는 칸은 빈 문자열. 사람이 읽는 글은 한국어.\n" +
  '{"name":"술 이름(원어)","nameKo":"한글 표기(필수)","kind":"wine"|"whisky","subtype":"champagne|white|red|rose|sweet|whisky",' +
  '"resembles":"좋아하는 맛 방향 중 무엇을 닮았는지 한 줄","predictedScore":0-100 정수,"reason":"맛·향·질감 근거 2-3문장(점수 숫자 언급 금지)",' +
  '"axes":{"위에서 정한 키":0-5 정수},' +
  '"info":{"grapes":"와인이면 포도 품종과 비율","region":"와인이면 지역/아펠라시옹","village":"단일 마을/증류소가 아주 확실할 때만 영문명, 블렌드거나 불확실하면 빈 문자열",' +
  '"cask":"위스키면 캐스크 타입","caskRegion":"위스키면 지역","price":"국내 시중가 추정(원화 범위, 예: 12~15만원)","servingTemp":"권장 서빙 온도","drinkWindow":"시음 적기(추정)"},' +
  '"profile":"향·맛·질감 3-4문장","forYou":"이 사람의 평가 기록에 비춰 어떨지 2-3문장. 어긋나면 솔직히","pairing":"어울리는 음식 2-3가지 한 줄","serving":"서빙 팁 한 줄",' +
  '"infoUncertain":true|false(info에 추정이 섞였으면 true),"confidence":"low"|"medium"|"high"}';
const AI_ACTIONS = { analyze: 1, analyzeCandidates: 1, analyzeMenu: 1, recommend: 1, pairFood: 1, tasteProfile: 1, detail: 1, scoreForRaters: 1, estimatePrice: 1, pairingFor: 1, look: 1, lookRate: 1 };
const BAD_ANSWER = /no json|parse failed|^(Error: )?empty$/i; // AI가 정해진 형식 대신 말로 답했을 때 서버가 주는 오류
export async function api(payload) {
  const p = payload && payload.action === "analyze" && SERVER.rev < 20261222
    ? { ...payload, text: (payload.text || "이 사진 속 술") + ANALYZE_FORMAT } : payload;
  let r = await apiKeep(p);
  if (p && AI_ACTIONS[p.action] && r && r.error && BAD_ANSWER.test(String(r.error))) {
    console.warn("AI 답 형식 오류 — 한 번 더 물어봄", r.error);
    r = await apiKeep(p);
    if (r && r.error && BAD_ANSWER.test(String(r.error))) r = { ...r, error: "AI가 답을 제대로 만들지 못했어요. 다시 시도해 주세요." };
  }
  return r;
}
async function apiKeep(payload) {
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
export const JOBS_LS = "vinodiary:jobs";
        // 진행 중 작업 — 앱이 닫혀도 다음 실행 때 이어받기
export const OUTBOX_LS = "vinodiary:outbox";
    // 서버 전송 대기 중인 저장
export const NOTIF_ASKED_LS = "vinodiary:notifAsked";
// 페이지가 닫히는 중(새로고침·종료)에는 끊긴 요청을 '실패'로 처리하지 않는다 — 기록을 남겨 다음 실행 때 이어받기
export const VD_BOOT_AT = Date.now();
export let VD_TOUCHED = false;
 // 앱을 연 뒤 화면을 한 번이라도 눌렀는지
["pointerdown", "keydown"].forEach((t) => window.addEventListener(t, () => { VD_TOUCHED = true; }, { once: true, capture: true }));
export function newReqId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
export function readLS(key, def) {
  try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? def : v; }
  catch (e) { return def; }
}
export function writeLS(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; }
}
export const VD_WHISKY_RE = /whisk|scotch|bourbon|single\s*malt|위스키|버번|싱글\s*몰트|글렌|맥캘란|스프링뱅크|야마자키|히비키|하쿠슈|라프로익|아드벡|탈리스커|발베니|글렌알라키/i;
// 영문 이름(GlenAllachie 등)은 위 목록에 없어 "wine"으로 저장되곤 했다. 나의 TOP과 같은 판정을 함께 쓴다(v1.74).
export function guessKindFromName(n) { const t = String(n || ""); return (VD_WHISKY_RE.test(t) || isWhiskyEntry({ name: t })) ? "whisky" : "wine"; }
export function shortName(n) { const t = String(n || "").trim(); return t.length > 22 ? t.slice(0, 21) + "…" : t; }
// 오래 걸리는 작업을 처음 시작할 때 한 번만 알림 권한을 묻는다(거절해도 다시 묻지 않음)
export function askNotifyOnce() {
  try {
    if (!("Notification" in window) || Notification.permission !== "default") return;
    if (localStorage.getItem(NOTIF_ASKED_LS)) return;
    localStorage.setItem(NOTIF_ASKED_LS, "1");
    const pr = Notification.requestPermission();
    if (pr && pr.catch) pr.catch(() => {});
  } catch (e) {}
}
// 앱이 뒤에 있을 때 작업이 끝나면 폰 알림(누르면 해당 탭으로)
export function notifyIfHidden(body, tab) {
  try {
    if (!document.hidden) return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    if (!navigator.serviceWorker) return;
    navigator.serviceWorker.ready.then((reg) => reg.showNotification("Vino·Diary", {
      body, tag: "vd-" + (tab || "job"), icon: "assets/icon-w192.png", badge: "assets/icon-badge.png", data: { tab },
    })).catch(() => {});
  } catch (e) {}
}
// Apps Script가 JSON 대신 HTML 오류 페이지를 반환하는 경우가 있다
// (실행 시간 초과, 권한 문제 등). 원문 대신 원인 안내를 던진다.
export async function parseApiResponse(res) {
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
export async function apiList() {
  const url = getApiUrl();
  const res = await fetch(url + "?action=list&owner=" + encodeURIComponent(getProfile()));
  return parseApiResponse(res);
}
export const CELLAR_STEP = 14;

// ---------- 표시용 글자 다듬기 ----------
// 값 안에 AI가 넣어온 "추정" 표기를 제거(표시 시 UI가 한 번만 붙임).
// 변형 대응: (추정), (추정치), (추정가), (추정, ~), 끝에 붙은 '추정'/'추정치' 단어 등
export function stripEst(v) {
  return String(v || "")
    .replace(/\(\s*추정[^)]*\)/g, "")
    .replace(/(^|\s)추정[치가]?\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
export function fmtDW(v) { return stripEst(v); }

// 가격 표시 문자열: 메뉴판 실측(priceEst===false)만 그대로, 나머지는 "(추정)" 부착
export function priceLabel(inf) {
  if (!inf || !inf.price) return null;
  var p = inf.priceEst === false ? String(inf.price).trim() : stripEst(inf.price);
  if (!p) return null;
  return p + (inf.priceEst === false ? "" : " (추정)");
}
