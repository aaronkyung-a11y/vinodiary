import { APP_VERSION, APP_BUILD } from "./version.js";
import { API_KEY_LS, NAME_LS, kstNow, kstDate, getApiUrl, safeStr, SEARCH_HIST_KEY, readSearchHist, pushSearchHist, REC_HIST_KEY, readRecHist, pushRecHist, ANA_HIST_KEY, anaNorm, readAnaHist, findAnaHist, pushAnaHist, CRITIC_LS, CRITIC_TTL, criticKey, SHOW_QUIZ, T100_LS, t100SearchObj, t100BuildIndex, t100MatchName, srchNvIndex, srchKaIndex, searchHayOf, searchMatch, KO_ALIAS, normNm, cellarKeys, ownedKey, ownedNorm, cellarList, keepSame, cleanEntries, MYTOP_SUB, myTopList, myWishTopList, readEntriesCache, flushEntriesCache, queueEntriesCache, getProfile, storeProfile, getProfiles, saveProfiles, SERVER, jobResultOnce, pollJob, VD_SERVER_KEEPS, detectServer, api, JOBS_LS, OUTBOX_LS, VD_BOOT_AT, VD_TOUCHED, VD_UNLOADING, newReqId, readLS, writeLS, guessKindFromName, shortName, askNotifyOnce, notifyIfHidden, parseApiResponse, CELLAR_STEP } from "./lib.js";
import { RegionMap } from "./map.jsx";
import { C, Icon, Spin, Chip, KindDot, kindName, Search, Toggle, People, Note, Details, InfoTable, Waiting, MoreOnScroll, Sheet, ask, AskHost, Guard,
  ScoreInput, ScoreNum, ScoreRing, AxisBars, CriticBadges, T100Photos, T100Badges, BottleThumb, WineVisual } from "./ui.jsx";
import { CellarCard, CellarList, Stock, criticsOf, photoOf } from "./cellar.jsx";
import { useBackClose } from "./back.js";
import { MyMonths } from "./top.jsx";
import { Look, lookCount } from "./look.jsx";

const { useState, useEffect, useRef, useMemo } = React;

const CELLAR_VIEW_LS = "vinodiary:cellarSmall";
const NO_MATCH = [];

function App() {
  const [ready, setReady] = useState(!!getApiUrl());
  const [urlInput, setUrlInput] = useState(getApiUrl());
  const [tab, setTabRaw] = useState("add");
  const tabNow = useRef("add"), tabAt = useRef({});
  // 탭을 옮길 때 보던 자리를 적어 두고, 돌아오면 그 자리부터. 같은 탭을 다시 누르면 맨 위로
  function setTab(id) {
    if (id === tabNow.current) return;
    tabAt.current[tabNow.current] = window.scrollY;
    tabNow.current = id;
    setTabRaw(id);
  }
  function goTab(id) {
    if (id === tabNow.current) window.scrollTo({ top: 0, behavior: "smooth" }); else setTab(id);
  }
  React.useLayoutEffect(() => { window.scrollTo(0, tabAt.current[tab] || 0); }, [tab]);
  useBackClose(tab !== "add", () => setTab("add"), false);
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
  const [lookOpen, setLookOpen] = useState(false); // 비춰 보기(카메라)
  const [failedOne, setFailedOne] = useState(null); // 분석에 실패한 술 {name, kind} — 사진부터 다시 하지 않게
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
  const [cellarSm, setCellarSm] = useState(() => !!readLS(CELLAR_VIEW_LS, false)); // 촘촘히 보기
  const toolsRef = useRef(null);
  const act = useRef({}); // 셀러 카드가 부르는 동작 — 객체는 그대로 두고 안의 함수만 매번 새것으로
  const cellarCount = useMemo(() => {
    const n = { all: 0, wine: 0, whisky: 0, stock: 0, wishlist: 0 };
    entries.forEach((e) => {
      if ((Number(e.stock) || 0) > 0) n.stock++;
      if (e.status === "wishlist") { n.wishlist++; return; }
      n.all++;
      if (e.kind === "wine") n.wine++; else if (e.kind === "whisky") n.whisky++;
    });
    return n;
  }, [entries]);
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
  const [showSettings, setShowSettings] = useState(false); // 프로필·설정 창
  const [showManage, setShowManage] = useState(false);     // 셀러 관리 창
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
  function ownedTag(name) {
    const st = ownedStatus(name);
    return st && <span className="tag" style={{ marginTop: 8, color: "var(--ok)" }}><Icon n="check" s={14} w={2.2} />{st === "cellar" ? "셀러에 있음" : "위시에 있음"}</span>;
  }

  // 셀러 항목 정보 편집
  const [editEntry, setEditEntry] = useState(null); // 편집 중 항목 id
  const [editVals, setEditVals] = useState({ name: "", kind: "wine", subtype: "", nameKo: "", companions: "", note: "" });
  function startEditEntry(e) {
    setEditEntry(e.id);
    setEditVals({ name: e.name || "", kind: e.kind || "wine", subtype: e.subtype || "", nameKo: e.nameKo || "",
      companions: safeStr(e.companions), note: safeStr(e.note) });
  }
  async function saveEditEntry(e) {
    const v = editVals;
    if (!v.name.trim()) { showToast("이름을 입력해 주세요", "error"); return; }
    const patch = { name: v.name.trim(), kind: v.kind, subtype: v.subtype, nameKo: v.nameKo, companions: v.companions.trim(), note: v.note.trim() };
    setEditEntry(null);
    upsertLocal({ id: e.id, ...patch }); // 화면 먼저
    if (outboxPatchEntry(e.id, patch)) { showToast("고쳤어요", "done"); return; } // 아직 보내는 중이면 저장 때 함께
    await savingApi({ action: "setMeta", id: e.id, ...patch }, "고쳤어요");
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
      if (m) { if (["feed", "add", "cellar", "recommend", "top100"].includes(m[1])) setTab(m[1]); history.replaceState(null, "", location.pathname + location.search); }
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
    if (p === curProfile) { setShowSettings(false); return; }
    storeProfile(p);          // localStorage 먼저
    setCurProfileState(p);    // state
    setShowSettings(false);
    // 전환할 프로필의 캐시가 있으면 즉시 표시(없으면 빈 배열)
    setEntries(readEntriesCache(p) || []);
    setPosts(null); // posts는 null 허용(로딩 표시), 단 피드 렌더에서 가드됨
    setRaters([]);
    refresh(p);                 // 전환할 프로필을 명시적으로 전달
    if (tab === "feed") loadPosts(p);
    showToast(`'${p}' 프로필로 전환`, "done");
  }
  // 새 프로필 추가
  async function addProfile() {
    const name = await ask({ title: "새 프로필", text: "프로필마다 셀러와 취향이 따로 쌓여요.", input: true, placeholder: "이름", ok: "만들기" });
    if (!name) return;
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
  async function addFriend(onAdded) {
    const name = await ask({ title: "친구 추가", text: "같이 마신 술에 점수를 남기고, 그 사람 취향으로도 볼 수 있어요.", input: true, placeholder: "이름", ok: "추가" });
    if (!name) return;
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
        else throw new Error("photo");
      }
      const isMe = postAuthor === "me" || postAuthor === "나";
      const typedName = postWineName.trim();
      const entryId = Date.now() + 1;
      // 이름만 적고 분석은 안 한 경우: 셀러에 이미 있으면 그 기록과 연결만, 없으면 새로 기록(v1.69)
      const existing = (!postWine && typedName) ? findInCellar(typedName) : null;
      const linkId = existing && existing.status !== "wishlist" ? existing.id : null;
      const guessKind = guessKindFromName(typedName);
      // 비춰 보기에서 온 술: 점수를 줬을 때만 셀러에 기록한다(매장에서 본 병이 마신 술이 되지 않게)
      const look = !!(postWine && postWine._look), given = postWineScore != null;
      const own = look && postWine._own != null ? (entriesRef.current || []).find((e) => e.id === postWine._own) || null : null;
      const lookId = own && (own.status !== "wishlist" || given) ? own.id : !own && given ? entryId : null;
      // 술 정보(그래프용) — entryId로 셀러 기록과 연결
      const wine = postWine ? {
        name: postWine.name, nameKo: postWine.nameKo || "", kind: postWine.kind, axes: postWine.axes || null,
        predictedScore: postWine.predictedScore ?? null,
        myScore: postWineScore ?? null,
        author: postAuthor, entryId: look ? lookId : entryId,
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
      if (own) {
        if (given && postWineScore !== ownScore(own, postAuthor)) await setRating(own.id, postAuthor, postWineScore);
        showToast("올렸어요", "done");
      } else if (look && !given) {
        showToast("올렸어요 · 셀러에는 기록하지 않았어요", "done");
      } else if (postWine) {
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
        if (look) queueSave(entry, { needDetail: { name: entry.name, kind: entry.kind }, mode: "post", doneMsg: "올렸어요 · 셀러에도 기록 — 그래프·정보는 잠시 후 채워져요" });
        else queueSave(entry, { doneMsg: "올렸어요 · 셀러에도 기록" });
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
      showToast(e && e.message === "photo" ? "사진을 못 올렸어요. 다시 눌러 주세요" : "올리기 실패", "error");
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
    const to = await ask({ title: "이름 바꾸기", text: "지난 기록의 이름도 함께 바뀌어요.", input: true, value: from, ok: "바꾸기" });
    if (!to || to === from) return;
    showToast("이름 바꾸는 중…", "loading");
    try {
      await api({ action: "renameRater", from, to });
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
      SERVER.rev = Number(r && r._rev) || 0;
      const list0 = cleanEntries(r && r.entries);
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
    setError(null); setFailedOne(null);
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
  const cellarCritics = (e) => criticsOf(e, critics[criticKey(e.name)]);
  const cellarPhoto = (e, members) => photoOf([e].concat(members || []), critics);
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
      setFailedOne({ name, kind });
      console.error(e);
      jobEnd(jid, { ok: false, msg: "분석 실패 · " + shortName(name) });
    } finally {
      setAnalyzing(false);
    }
  }
  function beginAnalyzeUI() {
    setFailedOne(null);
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

  // 비춰 보기에서 위시에 담기: 이름·예상 점수·가격(추정)만 먼저 저장하고 상세는 뒤에서 받아 채운다
  function wishFromLook(it) {
    queueSave({
      id: Date.now() + Math.floor(Math.random() * 1000), date: kstNow(), name: it.name, nameKo: it.nameKo || "", kind: it.kind || "wine",
      resembles: "", reason: it.why || "", predictedScore: it.pred ?? null, myScore: null, image: "", status: "wishlist",
      axes: null, subtype: "", info: it.price ? { price: it.price, priceEst: true } : null, detail: null,
    }, { needDetail: { name: it.name, kind: it.kind || "wine" }, mode: "menu", doneMsg: "위시리스트에 담음" });
  }
  // 비춰 보기에서 피드에 올리기: 찍은 사진과 술 이름을 채운 채 글쓰기를 연다
  const ownScore = (e, who) => (!e ? null : who === "me" || who === "나" ? e.myScore ?? null : (e.scores || {})[who] ?? null);
  function postFromLook(it) {
    setLookOpen(false); setTab("feed"); setComposing(true); setPostAuthor("me");
    setPostImageData(it.photo ? it.photo.split(",")[1] : null); setPostImagePreview(it.photo || null);
    const w = it.own || it;
    setPostWineName(w.name); setPostWineScore(ownScore(it.own, "me"));
    setPostWine({ name: w.name, nameKo: w.nameKo || "", kind: w.kind || "wine", axes: (it.own && it.own.axes) || null, predictedScore: it.pred ?? null,
      reason: it.why || "", info: it.price ? { price: it.price, priceEst: true } : null, _look: true, _own: it.own ? it.own.id : null });
    if (!it.photo) showToast("찍은 사진이 남아 있지 않아요", "error");
    setTimeout(() => { const el = document.getElementById("compose"); if (el) scrollTo(0, el.getBoundingClientRect().top + scrollY - 70); }, 80);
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
    // 셀러에 넣어 둔 병에 처음 내 점수를 주는 것 = 마신 날. 날짜도 그날로 저장한다(월별 TOP이 산 달이 아니라 마신 달에 놓이게)
    if (rater === "me" || rater === "나") {
      const cur = (entriesRef.current || []).find((e) => e.id === id);
      if (cur && cur.myScore == null && !cur._synthFrom) return tasteItem(id, score);
    }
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
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, myScore: score, status: "tasted", _at: kstNow() } : e)));
    if (outboxPatchEntry(id, { myScore: score, status: "tasted", date: kstNow() })) { showToast("점수 저장됨", "done"); return; }
    await savingApi({ action: "taste", id, myScore: score, date: kstNow() }, "점수 저장됨");
  }

  const [pendingDelete, setPendingDelete] = useState(null); // {entry, timer}
  // ---------- TOP 100 ----------
  const [top100, setTop100] = useState(() => readLS(T100_LS, null));
  const [t100List, setT100List] = useState(null);   // 선택한 목록 id
  const [t100Q, setT100Q] = useState("");
  const t100Late = React.useDeferredValue(t100Q);
  const [t100Shown, setT100Shown] = useState(20);
  const [topView, setTopView] = useState("all"); // 나의 TOP: "all"(전체) | "month"(월별)
  const [topMonth, setTopMonth] = useState(null); // 월별에서 들어가 있는 달("2026-09")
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
    if (!name || !t100Idx.length) return NO_MATCH;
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
      const fresh = list.filter((x) => x && x.name && !have.has(String(x.name).toLowerCase()));
      if (!fresh.length) {
        showToast("새로 추가할 기록이 없어요", "done");
        return;
      }
      showToast(`${fresh.length}개 가져오는 중…`, "loading");
      for (const it of fresh) {
        const entry = {
          id: Date.now() + Math.floor(Math.random() * 100000),
          date: it.date || kstNow(),
          name: String(it.name), kind: it.kind || "wine",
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

  // ---------- 피드 글 ----------
  function renderPost(p) {
    // 작성자 표시: owner(피드 주인)가 있으면 그 이름, 없으면(옛 글) 기존 방식
    const postOwner = p.owner || curProfile;
    const isMine = postOwner === curProfile;
    const who = (p.author && p.author !== "me" && p.author !== "나") ? p.author : (isMine ? myLabel : postOwner);
    if (editingPost === p.id) return (
      <div key={p.id} className="panel" style={{ marginBottom: 16 }}>
        <div className="h2" style={{ marginBottom: 12 }}>기록 고치기</div>
        <People items={people} isOn={(k) => editAuthor === k} onPick={setEditAuthor} onAdd={() => addFriend((nm) => setEditAuthor(nm))} />
        <div style={{ margin: "12px 0" }}>
          {editImagePreview
            ? <Preview src={editImagePreview} onError={imgFallback} onRemove={() => { setEditImageData(null); setEditImagePreview(null); }} />
            : <button className="btn w" onClick={() => editFileRef.current?.click()}><Icon n="image" />사진 넣기</button>}
        </div>
        <input ref={editFileRef} type="file" accept="image/*" onChange={onPickEditImage} hidden />
        <textarea className="in" value={editText} onChange={(e) => setEditText(e.target.value)} rows={3} aria-label="글" />
        {p.wine && <div className="tiny" style={{ marginTop: 8 }}>연결된 술({p.wine.name})의 점수와 특성은 셀러에서 고쳐요.</div>}
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn q" onClick={cancelEditPost}>취소</button>
          <button className="btn p g" onClick={() => saveEditPost(p)} disabled={editSaving}>{editSaving ? "저장 중…" : "저장"}</button>
        </div>
      </div>
    );
    const ce = isMine ? postCellarEntry(p) : null;
    return (
      <article key={p.id} className="post">
        {p.image ? <img src={p.image} alt="" loading="lazy" decoding="async" onError={imgFallback} /> : null}
        <div>
          <div className="row">
            <span className="ava">{(who || "?").slice(0, 1)}</span>
            <div className="g" style={{ lineHeight: 1.35 }}><div style={{ fontWeight: 600 }}>{who}</div><div className="tiny">{p.date}</div></div>
            {isMine && <>
              <button className="ib" aria-label="고치기" onClick={() => startEditPost(p)}><Icon n="edit" s={20} /></button>
              <button className="ib" aria-label="지우기" style={{ marginRight: -10, marginLeft: -6 }}
                onClick={async () => { if (await ask({ title: "이 기록을 지울까요?", text: "피드에서만 지워지고 셀러 기록은 남아요.", ok: "지우기", danger: true })) removePost(p.id); }}><Icon n="trash" s={20} /></button>
            </>}
          </div>
          {p.text && <div className="tx">{p.text}</div>}
          {p.wine && (
            <div className="panel in2" style={{ marginTop: 14 }}>
              <div className="row" style={{ alignItems: "flex-start" }}>
                <div className="g"><div className="name">{p.wine.name}</div>
                  {p.wine.nameKo && p.wine.nameKo !== p.wine.name && <div className="ko">{p.wine.nameKo}</div>}</div>
                {p.wine.myScore != null && <span className="num" style={{ fontSize: 28 }}>{p.wine.myScore}</span>}
              </div>
              {p.wine.axes && <AxisBars axes={p.wine.axes} />}
            </div>
          )}
          {isMine && (ce
            ? <button className="btn q s" style={{ marginTop: 10, marginLeft: -14 }} onClick={() => gotoCellarItem(ce)}>셀러에서 보기{ce._pending ? " (보내는 중)" : ""}<Icon n="right" s={16} /></button>
            : postAdding === p.id ? (
              <div style={{ marginTop: 12 }}>
                <input className="in" value={postAddName} autoFocus onChange={(ev) => setPostAddName(ev.target.value)} aria-label="마신 술 이름"
                  onKeyDown={(ev) => ev.key === "Enter" && addPostToCellar(p, postAddName)} placeholder="마신 술 이름" />
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn q s" onClick={() => { setPostAdding(null); setPostAddName(""); }}>취소</button>
                  <button className="btn p s g" onClick={() => addPostToCellar(p, postAddName)}>셀러에 담기</button>
                </div>
              </div>
            ) : (
              <button className="btn s" style={{ marginTop: 12 }}
                onClick={() => (p.wine && p.wine.name) ? addPostToCellar(p) : (setPostAdding(p.id), setPostAddName(""))}><Icon n="plus" s={18} />셀러에 담기</button>
            ))}
        </div>
      </article>
    );
  }

  // ---------- 점수 지우기·위시로 되돌리기 ----------
  function unrate(e, who) {
    setEntries((prev) => prev.map((x) => {
      if (x.id !== e.id) return x;
      if (who === "나") return { ...x, myScore: null };
      const sc = { ...(x.scores || {}) }; delete sc[who];
      return { ...x, scores: sc };
    }));
    savingApi({ action: "unrate", id: e.id, rater: who === "나" ? "me" : who }, "점수를 지웠어요").catch(() => {});
  }
  async function backToWish(e) {
    const n = (e.myScore != null ? 1 : 0) + Object.keys(e.scores || {}).length;
    if (n && !(await ask({ title: "위시리스트로 되돌릴까요?", text: `준 점수 ${n}개가 모두 지워져요.`, ok: "되돌리기", danger: true }))) return;
    setEntries((prev) => prev.map((x) => (x.id === e.id ? { ...x, myScore: null, scores: {}, status: "wishlist" } : x)));
    savingApi({ action: "unrate", id: e.id, rater: "all" }, "위시리스트로 되돌렸어요").catch(() => {});
  }
  Object.assign(act.current, {
    toggle: toggleExpand, remove: removeEntry, stock: adjustStock, axes: analyzeAxes, predict: derivePredicted, pairing: loadPairing,
    share: (e) => shareToFeed(e).catch(() => {}), quiz: quizFromCellar, imgFallback, openT100,
    rate: (id, who, s) => setRating(id, who, s).catch(() => {}), taste: (id, s) => tasteItem(id, s).catch(() => {}),
    unrate, toWish: backToWish, friend: addFriend, setWho: (id, n) => setRatingFor((p) => ({ ...p, [id]: n })),
    editStart: startEditEntry, editCancel: () => setEditEntry(null), editSet: (v) => setEditVals((p) => ({ ...p, ...v })),
    editSave: (e) => saveEditEntry(e).catch(() => {}),
  });

  // ---------- 처음 연결 화면 ----------
  if (!ready) {
    return (
      <main style={{ minHeight: "100dvh", display: "flex", flexDirection: "column", justifyContent: "center", maxWidth: 440 }}>
        <h1 className="brand" style={{ flex: "none", fontSize: 38 }}><span>Vino<i>·</i>Diary</span><small>{APP_VERSION}</small></h1>
        <p className="sub" style={{ margin: "14px 0 20px", fontSize: 15 }}>
          Apps Script로 배포한 웹 앱 주소를 넣으면 시작할 수 있어요. 기록은 구글 시트에 저장돼 다른 기기에서도 보여요.
        </p>
        <input className="in" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} inputMode="url" autoCapitalize="off"
          aria-label="웹 앱 주소" placeholder="https://script.google.com/macros/s/…/exec" />
        <button className="btn p w" style={{ marginTop: 12 }} onClick={saveUrl}>연결하기</button>
        {error && <div className="err">{error}</div>}
      </main>
    );
  }

  // ---------- 화면 ----------
  const people = [["me", myLabel]].concat(raters.map((n) => [n, n]));
  const clearResult = () => { setResult(null); setResultSaved(null); setText(""); setImageData(null); setImagePreview(null);
    setCompanions(""); setNote(""); setStockOnSave(0); window.scrollTo(0, 0); };
  const stockKinds = entries.filter((e) => (Number(e.stock) || 0) > 0).length;
  const running = (id) => jobs.some((j) => j.tab === id) || (id === "cellar" && flushing);

  return (
    <div className="app">
      <header className="bar">
        <h1 className="brand"><span>Vino<i>·</i>Diary</span><small>{APP_VERSION}</small></h1>
        {syncTry && <span className="tiny">다시 시도 {syncTry}</span>}
        <button className="ib" aria-label={syncing ? "동기화 중" : "새로고침"} disabled={syncing} onClick={() => refresh()}>
          {syncing ? <Spin /> : <Icon n="refresh" />}</button>
        <button className="ib" aria-label={"프로필·설정, 지금 " + myLabel} onClick={() => setShowSettings(true)}>
          <span className="ava">{myLabel.slice(0, 1)}</span></button>
      </header>

      <main>
        {tab === "feed" && (
          <section>
            <div className="row" style={{ marginBottom: 16 }}>
              <div className="g">
                <div className="name l" style={{ fontSize: 27 }}>{myLabel} <span style={{ fontSize: 17, color: "var(--faint)" }}>the pour</span></div>
                <div className="sub">술과 함께한 순간들</div>
              </div>
              {!composing && <button className="btn p s" onClick={() => setComposing(true)}><Icon n="edit" s={18} />새 기록</button>}
            </div>

            {composing && (
              <div className="panel" id="compose" style={{ marginBottom: 18 }}>
                <People items={people} isOn={(k) => postAuthor === k} onPick={(k) => { setPostAuthor(k); if (postWine && postWine._look) setPostWineScore(ownScore(entries.find((e) => e.id === postWine._own), k)); }} onAdd={() => addFriend((nm) => setPostAuthor(nm))} />
                <div style={{ margin: "12px 0" }}>
                  {postImagePreview
                    ? <Preview src={postImagePreview} onRemove={() => { setPostImageData(null); setPostImagePreview(null); }} />
                    : <PhotoPick onCamera={() => postCameraRef.current?.click()} onGallery={() => postFileRef.current?.click()} />}
                </div>
                <input ref={postCameraRef} type="file" accept="image/*" capture="environment" onChange={onPickPostImage} hidden />
                <input ref={postFileRef} type="file" accept="image/*" onChange={onPickPostImage} hidden />
                <textarea className="in" value={postText} onChange={(e) => setPostText(e.target.value)} rows={3} aria-label="글"
                  placeholder="어떤 술을, 누구와, 어떤 순간에?" />
                {!postWine ? (
                  <div style={{ marginTop: 10 }}>
                    <div className="row">
                      <input className="in g" value={postWineName} onChange={(e) => setPostWineName(e.target.value)} aria-label="마신 술 이름"
                        onKeyDown={(e) => e.key === "Enter" && analyzePostWine()}
                        placeholder={postImageData ? "술 이름 (비우면 사진으로 인식)" : "마신 술 이름 (선택)"} />
                      <button className="btn" onClick={analyzePostWine} disabled={postWineLoading}>
                        {postWineLoading ? <Spin /> : postImageData ? "사진 분석" : "분석"}</button>
                    </div>
                    <div className="tiny" style={{ marginTop: 6 }}>
                      {postWineName.trim()
                        ? "이름만 적어도 셀러에 기록돼요. 분석을 누르면 지금 보고 점수도 줄 수 있어요."
                        : postImageData
                          ? "사진 분석을 누르면 사진 속 술을 알아보고 셀러에도 기록해요."
                          : "술 이름을 적으면 셀러에도 기록돼요."}
                    </div>
                  </div>
                ) : (
                  <div className="panel in2" style={{ marginTop: 10 }}>
                    <div className="row" style={{ alignItems: "flex-start" }}>
                      <div className="g"><div className="name">{postWine.name}</div>
                        <div className="tiny">{postWine._look ? (postWine._own != null ? "내 기록에 있는 술이라 그 기록과 이어져요" : postWineScore != null ? "올리면 셀러에도 마신 술로 기록돼요" : "피드에만 올라가요. 점수를 주면 셀러에도 기록돼요")
                          : postWine._fromCellar ? "셀러에 있던 술이라 점수와 특성을 불러왔어요" : "올리면 셀러에도 기록돼요"}
                          {postWine.predictedScore != null && !postWine._look ? `, 예측 ${postWine.predictedScore}점` : ""}</div></div>
                      <button className="ib" aria-label="술 빼기" onClick={clearPostWine} style={{ margin: "-10px -10px 0 0" }}><Icon n="x" s={18} /></button>
                    </div>
                    {postWine.axes && !postWine._look && <AxisBars axes={postWine.axes} />}
                    <div style={{ marginTop: 12 }}>
                      {postWineScore != null
                        ? <div className="row"><ScoreNum mine={postWineScore} /><button className="lnk" onClick={() => setPostWineScore(null)}>지우기</button></div>
                        : postWine._look && !postWine._ask ? <button className="btn s" onClick={() => setPostWine({ ...postWine, _ask: true })}><Icon n="glass" s={18} />마셨어요, 점수 주기</button>
                        : <ScoreInput initial={postWine.predictedScore} ok="넣기" onSubmit={(s) => setPostWineScore(s)} />}
                    </div>
                  </div>
                )}
                <div className="row" style={{ marginTop: 14 }}>
                  <button className="btn q" onClick={() => { setComposing(false); setPostText(""); setPostImageData(null); setPostImagePreview(null); clearPostWine(); }}>취소</button>
                  <button className="btn p g" onClick={submitPost} disabled={posting}>{posting ? "올리는 중…" : "올리기"}</button>
                </div>
              </div>
            )}

            {raters.length > 0 && (
              <div style={{ marginBottom: 14 }}>
                <People items={[["all", "전체"]].concat(people)} isOn={(k) => feedAuthor === k} onPick={(k) => { setFeedAuthor(k); setFeedLimit(5); }} />
              </div>
            )}

            {posts === null ? (
              <div role="status" aria-label="불러오는 중">
                {[0, 1].map((i) => <div key={i} className="post"><div className="sk" style={{ height: 210, borderRadius: 0, padding: 0 }} />
                  <div><div className="sk" style={{ height: 16, width: "40%" }} /><div className="sk" style={{ height: 14, marginTop: 12 }} /></div></div>)}
              </div>
            ) : (() => {
              const filtered = posts.filter((p) => feedAuthor === "all" ? true
                : feedAuthor === "me" ? (p.author === "me" || p.author === "")
                : p.author === feedAuthor);
              if (!filtered.length) return (
                <div className="empty"><b>아직 기록이 없어요</b>사진과 글로 술과 함께한 순간을 남겨 보세요.
                  {!composing && <div><button className="btn p" onClick={() => setComposing(true)}>새 기록 남기기</button></div>}</div>
              );
              const sorted = [...filtered].sort((a, b) => Number(b.id) - Number(a.id));
              return (
                <>
                  {sorted.slice(0, feedLimit).map(renderPost)}
                  {sorted.length > feedLimit && <MoreOnScroll key={feedLimit} onMore={() => setFeedLimit((n) => n + 5)} />}
                </>
              );
            })()}
          </section>
        )}

        {tab === "add" && (
          <section>
            <div className="seg" style={{ marginBottom: 20 }}>
              {[["single", "한 병"], ["menu", "메뉴판"]].map(([k, label]) => (
                <button key={k} aria-pressed={analyzeMode === k} onClick={() => { setAnalyzeMode(k); setError(null); }}>{label}</button>
              ))}
            </div>
            <button type="button" className="panel in2 row lookgo" onClick={() => setLookOpen(true)}>
              <span className="ic"><Icon n="camera" s={24} /></span>
              <span className="g"><b>비춰 보기</b><span className="tiny">병을 비추면 이름, 가격, 내 예상 평점이 나와요{lookCount() ? `. 본 병 ${lookCount()}종` : ""}</span></span>
              <Icon n="right" s={18} />
            </button>
            <div className="lab" style={{ marginTop: 20 }}>{analyzeMode === "single" ? "누구 취향으로 볼까요?" : "누구 취향으로 골라 드릴까요?"} <span style={{ color: "var(--faint)" }}>여러 명도 돼요</span></div>
            <People items={[["common", "다 같이"]].concat(people)}
              isOn={(k) => (analyzeMode === "single" ? analyzeForMulti : menuFor).includes(k)}
              onPick={analyzeMode === "single" ? toggleAnalyzeFor : toggleMenuFor}
              onAdd={() => addFriend((nm) => (analyzeMode === "single" ? toggleAnalyzeFor : toggleMenuFor)(nm))} />

            <div style={{ marginTop: 20 }}>
              {analyzeMode === "menu" ? (
                <>
                  {menuPreviews.length > 0 && (
                    <div className="row wrap" style={{ marginBottom: 10 }}>
                      {menuPreviews.map((src, i) => <Preview key={i} src={src} size={92} onRemove={() => removeMenuImage(i)} />)}
                    </div>
                  )}
                  {menuImages.length < MENU_IMG_MAX
                    ? <PhotoPick onCamera={() => menuCameraRef.current?.click()} onGallery={() => menuFileRef.current?.click()} />
                    : null}
                  {menuImages.length > 0 && <div className="tiny" style={{ marginTop: 8 }}>{menuImages.length}장을 함께 읽어 한 목록으로 합쳐요 (최대 {MENU_IMG_MAX}장)</div>}
                </>
              ) : imagePreview
                ? <Preview src={imagePreview} onRemove={() => { setImageData(null); setImagePreview(null); }} />
                : <PhotoPick onCamera={() => cameraRef.current?.click()} onGallery={() => fileRef.current?.click()} />}
            </div>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={onPickImage} hidden />
            <input ref={fileRef} type="file" accept="image/*" onChange={onPickImage} hidden />
            <input ref={menuCameraRef} type="file" accept="image/*" capture="environment" onChange={onPickMenuImages} hidden />
            <input ref={menuFileRef} type="file" accept="image/*" multiple onChange={onPickMenuImages} hidden />

            <textarea className="in" style={{ marginTop: 10 }} value={text} onChange={(e) => setText(e.target.value)} rows={analyzeMode === "menu" ? 4 : 2}
              aria-label={analyzeMode === "menu" ? "와인 리스트" : "술 이름이나 설명"}
              placeholder={analyzeMode === "menu" ? "와인 리스트를 붙여 넣어도 돼요. 한 줄에 하나씩." : "이름이나 느낌을 적어도 돼요. 예: 에트나 화이트, 짠 미네랄에 산도 높은"} />

            {analyzeMode === "single" && text.trim() && !result && (() => {
              const pre = findInCellar(text.trim());
              return pre && (
                <button className="panel in2 row" style={{ width: "100%", textAlign: "left", marginTop: 10 }} onClick={() => gotoCellarItem(pre)}>
                  <span className="g"><span className="tiny" style={{ display: "block" }}>{pre.status === "wishlist" ? "위시리스트에 있어요" : "셀러에 있어요"}</span>
                    <span className="name" style={{ fontSize: 16.5 }}>{pre.name}</span></span>
                  {pre.myScore != null && <span className="num" style={{ fontSize: 25 }}>{pre.myScore}</span>}
                  <Icon n="right" s={18} />
                </button>
              );
            })()}

            {analyzeMode === "menu" ? (
              <button className="btn p w" style={{ marginTop: 14, minHeight: 54, fontSize: 16 }} onClick={runMenuAnalyze} disabled={menuLoading}>
                {menuLoading ? "읽는 중…" : (menuFor.length === 1 && (menuFor[0] === "me" || menuFor[0] === "나")
                  ? "내 취향인 술 찾기" : `${menuForLabel()} 취향인 술 찾기`)}</button>
            ) : (
              <button className="btn p w" style={{ marginTop: 14, minHeight: 54, fontSize: 16 }} onClick={onAnalyze} disabled={analyzing || candLoading}>
                {analyzing || candLoading ? "분석 중…" : isCommonAnalyze ? "다 같이 취향으로 분석"
                  : (analyzeMain === "me" || analyzeMain === "나") ? "내 취향으로 분석" : `${analyzeMain} 취향으로 분석`}</button>
            )}
            {error && <div className="err" role="alert">{error}
              {analyzeMode === "single" && failedOne && !analyzing && !candLoading &&
                <button className="btn s w" style={{ marginTop: 10, whiteSpace: "normal", padding: "10px 14px" }}
                  onClick={() => analyzeOne(failedOne.name, failedOne.kind)}><Icon n="refresh" s={18} />{failedOne.name} 다시 분석</button>}</div>}

            {analyzeMode === "single" && candLoading && <Waiting t="어떤 술인지 찾고 있어요" />}
            {analyzeMode === "single" && analyzing && !candLoading && <Waiting t="취향과 맞춰 보고 있어요" />}
            {analyzeMode === "menu" && menuLoading && <Waiting t="메뉴판을 읽고 있어요" />}

            {analyzeMode === "single" && !result && !candidates && !analyzing && !candLoading && anaHist.length > 0 && (
              <div className="sec">
                <div className="row"><h2 className="h2 g">지난 분석</h2>
                  {anaHist.length > 3 && <button className="lnk" onClick={() => { setAnaHistQ(""); setShowAnaHist(true); }}>전체 {anaHist.length}건</button>}</div>
                <div style={{ marginTop: 2 }}>{anaHist.slice(0, 3).map((h, i) => <HistRow key={i} h={h} onClick={() => restoreAnalysis(h)} />)}</div>
              </div>
            )}

            {/* 후보가 여럿일 때 */}
            {analyzeMode === "single" && candidates && (
              <div ref={candRef} className="sec">
                <h2 className="h2">어떤 술인가요?</h2>
                {candidates.map((c, i) => (
                  <button key={i} className="lr" onClick={() => analyzeOne(c.name, c.kind)}>
                    <span className="g"><span className="name" style={{ display: "block" }}><KindDot kind={c.kind} /> {c.name}</span>
                      {c.nameKo && c.nameKo !== c.name && <span className="ko" style={{ display: "block" }}>{c.nameKo}</span>}
                      {c.hint && <span className="tiny" style={{ display: "block", marginTop: 2 }}>{c.hint}</span>}
                      {ownedTag(c.name)}</span>
                    <Icon n="right" s={18} />
                  </button>
                ))}
                <button className="btn w" style={{ marginTop: 10 }} onClick={() => setCandidates(null)}>찾는 술이 없어요, 다시 적기</button>
              </div>
            )}

            {/* 메뉴판 결과 */}
            {analyzeMode === "menu" && menuResult && menuResult.items && (
              <div ref={menuResultRef} className="sec">
                <h2 className="h2" style={{ marginBottom: 2 }}>{menuForLabel()} 취향 순</h2>
                <div className="tiny">점수는 예측한 값이에요. {menuResult.note}</div>
                {menuResult.items.map((it, i) => {
                  const d = menuDetail[it.name], open = d && d._open;
                  return (
                    <article key={i} className={"li" + (open ? " open" : "")} style={{ marginTop: i || open ? undefined : 12 }}>
                      <div className="li-h" style={{ alignItems: "flex-start" }}>
                        <div className="g" style={{ flex: 1, minWidth: 0 }}>
                          <div className="name" style={{ fontWeight: i < 3 ? 600 : 500 }}>{it.name}</div>
                          {it.nameKo && it.nameKo !== it.name && <div className="ko">{it.nameKo}</div>}
                          <div className="meta" style={{ marginTop: 3 }}><KindDot kind={it.kind} />
                            {it.price && <span style={{ color: "var(--text)" }}>{it.price}</span>}{it.where && <span>{it.where}</span>}</div>
                          {ownedTag(it.name)}
                          <div className="sub" style={{ marginTop: 6 }}>{it.why}</div>
                          <T100Badges matches={t100For(it.name)} onOpen={openT100} />
                        </div>
                        <div style={{ textAlign: "right" }}><div className="num est">{it.predictedScore}</div><div className="tiny">예측</div></div>
                      </div>
                      {open && !d.error && <>
                        <Details d={d} />
                        <InfoTable inf={d.info} kind={it.kind} only={["서빙", "서빙 온도", "시음 적기", "가격"]} />
                        {d.axes && <div className="nt"><h3>특성</h3><AxisBars axes={d.axes} /></div>}
                        {d.est && <div className="tiny" style={{ marginTop: 10 }}>{d.est}</div>}
                      </>}
                      {open && d.error && <div className="err">상세를 불러오지 못했어요. 접었다가 다시 펼쳐 주세요.</div>}
                      <div className="row wrap" style={{ marginTop: 12 }}>
                        {menuDone[it.name] ? (
                          <span className="done g"><Icon n="check" s={18} />{menuDone[it.name] === "tasted" ? "셀러에 저장됨" : "위시리스트에 담음"}
                            <button className="lnk" onClick={() => setMenuDone((prev) => { const n = { ...prev }; delete n[it.name]; return n; })}>한 번 더</button></span>
                        ) : (<>
                          <button className="btn s" onClick={() => saveMenuItem(it, "wishlist")}><Icon n="wish" s={18} />위시</button>
                          <button className="btn s" onClick={() => saveMenuItem(it, "tasted")}><Icon n="cellar" s={18} />셀러에 저장</button>
                        </>)}
                        <button className="btn q s" aria-expanded={!!open} onClick={() => loadMenuDetail(it)}>
                          {menuDetailLoading === it.name ? <Spin s={16} /> : <Icon n={open ? "up" : "down"} s={16} />}{open ? "접기" : "자세히"}</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* 한 병 결과 */}
            {result && analyzeMode === "single" && (
              <div ref={resultRef} className="panel" style={{ marginTop: 22, padding: "18px 16px 20px" }}>
                {resultFromHist && (
                  <div className="row" style={{ marginBottom: 14 }}>
                    <span className="tiny g">{new Date(resultFromHist).toLocaleDateString("ko-KR")}에 분석한 결과예요</span>
                    <button className="btn s" onClick={() => analyzeOne(result.name, result.kind, { force: true })} disabled={analyzing}>새로 분석</button>
                  </div>
                )}
                {cellarMatch && (
                  <div className="panel in2" style={{ marginBottom: 16 }}>
                    <div style={{ fontWeight: 600 }}>{cellarMatch.status === "wishlist" ? "이미 위시리스트에 있어요" : "이미 셀러에 있어요"}
                      {cellarMatch.myScore != null ? <span style={{ color: "var(--gold)" }}> {cellarMatch.myScore}점</span> : ""}</div>
                    <div className="tiny">{cellarMatch.name}</div>
                    <div className="row" style={{ marginTop: 10 }}>
                      <button className="btn s g" onClick={() => gotoCellarItem(cellarMatch)}>기존 기록 보기</button>
                      <button className="btn q s" onClick={() => setCellarMatch(null)}>닫기</button>
                    </div>
                  </div>
                )}
                <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
                  <div className="g" style={{ flex: 1, minWidth: 0 }}>
                    <div className="name l">{result.name}</div>
                    {result.nameKo && result.nameKo !== result.name && <div className="ko" style={{ fontSize: 15 }}>{result.nameKo}</div>}
                    {ownedTag(result.name)}
                  </div>
                  <div style={{ textAlign: "center", flex: "none" }}>
                    <ScoreRing value={commonAvg != null ? commonAvg : result.predictedScore} predicted={true} />
                    <div className="tiny" style={{ marginTop: 2 }}>{commonAvg != null ? "평균 예측" : "예측"}</div>
                  </div>
                </div>
                <div className="gap8" style={{ marginTop: 10 }}>
                  <CriticBadges c={criticsFor(result.name, result.critics, result.bottle)} onRetry={() => retryCritics(result.name, result.kind)} />
                  <T100Badges matches={t100For(result.name)} onOpen={openT100} />
                </div>
                <BottleThumb c={criticsFor(result.name, result.critics, result.bottle)} h={240} wide />
                {(result.scoreCorrupted || (commonAvg == null && result.predictedScore == null)) && (
                  <div className="err">예측 점수를 제대로 받지 못했어요. 다시 분석해 주세요.</div>
                )}
                <div style={{ marginTop: 16, fontSize: 16, lineHeight: 1.7 }}>{result.reason}</div>
                <div className="tiny" style={{ marginTop: 6 }}>신뢰도 {({ high: "높음", medium: "보통", low: "낮음" })[result.confidence] || result.confidence || "보통"}, {commonAvg != null
                  ? `${raterScores.length}명의 예측 평균이에요` : `${(analyzeMain === "me" || analyzeMain === "나") ? "내" : analyzeMain + "의"} 기록으로 예측한 점수예요`}</div>
                <Note t="닮은 것">{safeStr(result.resembles)}</Note>
                {raterScores && raterScores.length > 0 && (
                  <div className="nt"><h3>사람별 예측</h3>
                    {raterScores.slice().sort((a, b) => (b.score || 0) - (a.score || 0)).map((rs) => (
                      <div key={rs.rater} style={{ marginTop: 8 }}>
                        <div className="row"><span className="g">{isSelfKey(rs.rater) ? myLabel : (rs.rater === "common" ? "다 같이" : rs.rater)}
                          {rs.confidence === "low" && <span className="tiny"> 기록이 적어 덜 정확해요</span>}</span>
                          <span className="num est" style={{ fontSize: 21 }}>{rs.score}</span></div>
                        <div className="meter"><i style={{ width: Math.max(0, Math.min(100, rs.score || 0)) + "%" }} /></div>
                        {rs.why && <div className="tiny" style={{ marginTop: 3 }}>{rs.why}</div>}
                      </div>
                    ))}
                  </div>
                )}
                <Details d={result} />
                {result.axes && <div className="nt"><h3>특성</h3><AxisBars axes={result.axes} /></div>}
                <InfoTable inf={result.info} kind={result.kind} uncertain={result.infoUncertain} />
                <RegionMap info={result.info} name={result.name} />

                <div className="sec" style={{ borderTop: "1px solid var(--line)", paddingTop: 20, marginTop: 24 }}>
                  {resultSaved ? (
                    <>
                      <div className="done" style={{ fontSize: 16 }}><Icon n="check" />{resultSaved.status === "wishlist" ? "위시리스트에 담았어요" : "셀러에 저장했어요"}
                        {(Number(resultSaved.stock) || 0) > 0 ? ` (${resultSaved.stock}병 입고)` : ""}</div>
                      <button className="btn w" style={{ marginTop: 8 }} onClick={clearResult}>새 술 분석하기</button>
                    </>
                  ) : (
                    <>
                      <h2 className="h2" style={{ marginBottom: 12 }}>기록 남기기</h2>
                      <input className="in" value={companions} onChange={(e) => setCompanions(e.target.value)} aria-label="함께한 사람" placeholder="누구와 함께?" />
                      <textarea className="in" style={{ marginTop: 8, minHeight: 72 }} value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="메모" placeholder="어떤 느낌이었는지 메모" />
                      <Stock n={Number(stockOnSave) || 0} label="셀러에 넣을 병" onChange={(d) => setStockOnSave((n) => Math.max(0, (Number(n) || 0) + d))} />
                      <div className="lab" style={{ marginTop: 18, marginBottom: 2 }}>마셔봤다면 점수를 주세요</div>
                      <ScoreInput initial={result.predictedScore} ok="셀러에 저장" onSubmit={(s) => saveResult(s)} />
                      <div className="row" style={{ marginTop: 8 }}>
                        <button className="btn g" onClick={() => saveResult(null, "wishlist")}><Icon n="wish" s={20} />위시리스트</button>
                        <button className="btn g" onClick={() => saveResult(null)}>점수 없이 저장</button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {tab === "cellar" && (
          <section>
            {entries.length === 0 && (syncing ? (
              <div role="status" aria-label="기록을 불러오는 중">{[0, 1, 2, 3].map((i) => (
                <div key={i} className="li"><div className="li-h"><div className="li-m"><div className="sk" style={{ height: 13, width: "35%" }} />
                  <div className="sk" style={{ height: 19, width: "88%", marginTop: 10 }} /><div className="sk" style={{ height: 14, width: "60%", marginTop: 8 }} /></div>
                  <div className="sk" style={{ width: 104, height: 150 }} /></div></div>))}</div>
            ) : (
              <div className="empty"><b>아직 기록이 없어요</b>마셔봤거나 궁금한 술을 분석해 저장하면 여기에 모여요.
                <div><button className="btn p" onClick={() => goTab("add")}>첫 술 분석하기</button></div></div>
            ))}
            {entries.length > 0 && <>
              <div className="row">
                <button className="btn f s g" onClick={() => setShowCellarList(true)} disabled={!stockKinds}><Icon n="list" s={19} />셀러 리스트{stockKinds ? ` ${stockKinds}종` : ""}</button>
                <button className="btn f s" onClick={() => setShowManage(true)}><Icon n="tune" s={19} />관리</button>
              </div>
              {(priceFillProg || criticFillProg) && (
                <div className="panel" role="status" style={{ marginTop: 10, padding: "12px 14px" }}>
                  {[[priceFillProg, "가격을 추정하고 있어요"], [criticFillProg, "평론가 점수와 병 사진을 찾고 있어요"]].map(([g, t]) => g && (
                    <div key={t} style={{ fontSize: 14 }}><div className="row"><Spin s={16} /><span className="g">{t}</span><span className="sub">{g.done}/{g.total}</span></div>
                      <div className="meter" style={{ marginTop: 8 }}><i style={{ width: (g.total ? g.done / g.total * 100 : 0) + "%", background: "var(--chalk)" }} /></div></div>
                  ))}
                </div>
              )}
              {error && <div className="err">{error}</div>}
              <div ref={toolsRef} />
              <div className="tools">
                <div className="row" style={{ gap: 2 }}>
                  <div className="g"><Search value={search} onChange={(v) => { setSearch(v); setCellarShown(CELLAR_STEP); }} label="셀러에서 찾기" placeholder="이름, 품종, 지역으로 찾기"
                    onDone={() => setSearchHist(pushSearchHist(search))} /></div>
                  <button className="ib" style={{ marginRight: -8 }} aria-label={cellarSm ? "사진 크게 보기" : "촘촘히 보기"}
                    onClick={() => { writeLS(CELLAR_VIEW_LS, !cellarSm); setCellarSm(!cellarSm); setCellarShown(cellarSm ? CELLAR_STEP : CELLAR_STEP * 2); }}><Icon n={cellarSm ? "cards" : "rows"} /></button>
                </div>
                <div className="chips sc fit" style={{ marginTop: 8 }}>
                  {[["all", "전체"], ["wine", "와인"], ["whisky", "위스키"], ["stock", "보유"], ["wishlist", "위시"]].map(([k, label]) => (
                    <Chip key={k} on={kindFilter === k} onClick={() => {
                      setKindFilter(k); setCellarShown(CELLAR_STEP);
                      if (k === "wishlist" && (sortBy === "scoreHigh" || sortBy === "scoreLow" || sortBy.startsWith("friend:"))) setSortBy("recent");
                      if (toolsRef.current) { const y = toolsRef.current.getBoundingClientRect().top + window.scrollY; if (window.scrollY > y) window.scrollTo(0, y); }
                    }}>{label}<small>{cellarCount[k]}</small></Chip>
                  ))}
                </div>
              </div>
              {!search.trim() && searchHist.length > 0 && (
                <div className="chips sc" style={{ alignItems: "center" }}>
                  <span className="tiny" style={{ flex: "none" }}>최근 찾은 말</span>
                  {searchHist.map((q) => <button key={q} className="lnk" style={{ flex: "none", padding: "8px 3px" }} onClick={() => { setSearch(q); setCellarShown(CELLAR_STEP); }}>{q}</button>)}
                  <button className="ib" style={{ width: 34, height: 34 }} aria-label="최근 찾은 말 지우기" onClick={() => { try { localStorage.removeItem(SEARCH_HIST_KEY); } catch (e) {} setSearchHist([]); }}><Icon n="x" s={15} /></button>
                </div>
              )}
              <div className="cnt"><span>{cellarItems.length}종</span>
                <label className="sel"><select value={sortBy} aria-label="정렬" onChange={(e) => setSortBy(e.target.value)}>
                  <option value="recent">{kindFilter === "wishlist" ? "최근 담은 순" : "최신순"}</option>
                  <option value="oldest">{kindFilter === "wishlist" ? "오래 담은 순" : "오래된 순"}</option>
                  {kindFilter !== "wishlist" && <option value="scoreHigh">내 점수 높은 순</option>}
                  {kindFilter !== "wishlist" && <option value="scoreLow">내 점수 낮은 순</option>}
                  <option value="predHigh">예측 점수 높은 순</option>
                  {kindFilter !== "wishlist" && raters.map((n) => <option key={n} value={`friend:${n}`}>{n} 점수 높은 순</option>)}
                </select><Icon n="down" s={16} /></label></div>
              {cellarItems.slice(0, cellarShown).map((e) => (
                <CellarCard key={e.id} e={e} open={expandedIds.has(e.id)} sm={cellarSm} live={critics[criticKey(e.name)]} t100={t100For(e.name)}
                  raters={raters} myLabel={myLabel} busy={axesLoading === e.id} pairBusy={pairingLoading === e.id}
                  edit={editEntry === e.id ? editVals : null} who={ratingFor[e.id] || "나"} act={act.current} />
              ))}
              {cellarItems.length > cellarShown && <MoreOnScroll onMore={() => setCellarShown((n) => n + CELLAR_STEP)} />}
              {cellarItems.length === 0 && (
                <div className="empty">{searchLate.trim() ? <><b>"{searchLate.trim()}" 기록이 없어요</b>다른 표기로 찾거나 새로 분석해 보세요.
                  <div><button className="btn" onClick={() => { const q = search.trim(); setSearch(""); setAnalyzeMode("single"); setResult(null); setText(q); goTab("add"); }}>이 이름으로 분석하기</button></div></>
                  : kindFilter === "stock" ? <><b>보유한 병이 없어요</b>기록을 펼쳐 병 수를 넣으면 여기에 모여요.</>
                  : kindFilter === "wishlist" ? <><b>위시리스트가 비어 있어요</b>분석이나 추천에서 마음에 드는 술을 담아 보세요.</>
                  : <><b>해당하는 기록이 없어요</b>다른 종류를 골라 보세요.</>}</div>
              )}
            </>}
          </section>
        )}

        {tab === "recommend" && (
          <section>
            <h2 className="h2">오늘 뭐 먹어요?</h2>
            <p className="sub" style={{ margin: "2px 0 12px" }}>음식을 적으면 어울리는 술을 찾아 드려요.</p>
            <div className="row">
              <input className="in g" value={foodText} onChange={(e) => setFoodText(e.target.value)} aria-label="음식" enterKeyHint="search"
                onKeyDown={(e) => { if (e.key === "Enter") { e.currentTarget.blur(); runFoodPairing(); } }} placeholder="예: 굴, 양고기, 떡볶이" />
              <button className="btn p" onClick={runFoodPairing} disabled={foodLoading}>{foodLoading ? <Spin /> : "찾기"}</button>
            </div>
            {stockKinds > 0 && <div style={{ marginTop: 6 }}><Toggle on={pairOnlyStock} onChange={setPairOnlyStock}>내가 가진 병에서만 고르기</Toggle></div>}
            {foodLoading && <Waiting t="어울리는 술을 고르고 있어요" />}
            {foodResult && (
              <div className="panel" style={{ marginTop: 12 }}>
                {foodResult.fromCellar && foodResult.fromCellar.length > 0 && (<>
                  <h3 className="h2" style={{ fontSize: 16 }}>내 셀러에서</h3>
                  {foodResult.fromCellar.map((p, i) => {
                    const mEn = entries.find((en) => (en.name || "").trim().toLowerCase() === (p.name || "").trim().toLowerCase());
                    const st = mEn ? (Number(mEn.stock) || 0) : 0;
                    return (
                      <button key={i} className="lr" onClick={() => mEn && gotoCellarItem(mEn)}>
                        {p.score != null && <span className="num">{p.score}</span>}
                        <span className="g"><span className="name" style={{ display: "block" }}>{p.name}</span>
                          <span className="sub" style={{ display: "block" }}>{p.why}</span>
                          <span className="tiny" style={{ display: "block" }}>{[st > 0 && `${st}병 보유`, p.serving].filter(Boolean).join(", ")}</span></span>
                        {mEn && <Icon n="right" s={18} />}
                      </button>
                    );
                  })}</>)}
                {foodResult.suggestions && foodResult.suggestions.length > 0 && (<>
                  <h3 className="h2" style={{ fontSize: 16, marginTop: foodResult.fromCellar && foodResult.fromCellar.length ? 16 : 0 }}>이런 술도</h3>
                  {foodResult.suggestions.map((p, i) => (
                    <div key={i} className="lr">
                      {p.predictedScore != null && <span className="num est">{p.predictedScore}</span>}
                      <span className="g"><span className="name" style={{ display: "block" }}>{p.name}</span><span className="sub" style={{ display: "block" }}>{p.why}</span></span>
                      {foodWishDone[p.name] ? <span className="done"><Icon n="check" s={18} /></span>
                        : <button className="ib" aria-label={p.name + " 위시리스트에 담기"} onClick={() => addPairingToWish(p)}><Icon n="wish" /></button>}
                    </div>
                  ))}</>)}
                {foodResult.tip && <div className="tiny" style={{ marginTop: 10 }}>{foodResult.tip}</div>}
              </div>
            )}

            <div className="sec">
              <h2 className="h2">취향으로 추천받기</h2>
              <People items={[["me", "나"], ["common", "다 같이"]].concat(raters.map((n) => [n, n]))} isOn={(k) => recFor === k}
                onPick={setRecFor} onAdd={() => addFriend((nm) => setRecFor(nm))} />
              <input className="in" style={{ marginTop: 12 }} value={recCondition} onChange={(e) => setRecCondition(e.target.value)} aria-label="추천 조건"
                onKeyDown={(e) => { if (e.key === "Enter") { e.currentTarget.blur(); loadRecs(); } }} placeholder="조건 (선택) 예: 피트 강한 위스키" />
              <button className="btn p w" style={{ marginTop: 10, minHeight: 54, fontSize: 16 }} onClick={loadRecs} disabled={recLoading}>
                {recLoading ? "고르는 중…" : recFor === "common" ? "다 같이 즐길 술 추천" : recFor === "me" ? "내 취향으로 추천" : `${recFor} 취향으로 추천`}</button>
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn g s" onClick={loadProfile} disabled={profileLoading}>
                  {profileLoading ? <Spin s={16} /> : null}{recFor === "common" || recFor === "me" ? "내" : recFor + "의"} 취향 리포트</button>
                {recHist.length > 0 && <button className="btn g s" onClick={() => setShowRecHist(true)}><Icon n="clock" s={18} />지난 추천 {recHist.length}회</button>}
              </div>
            </div>
            {error && <div className="err">{error}</div>}
            {profileLoading && <Waiting t="기록을 읽고 취향을 정리하고 있어요" />}
            {recLoading && <Waiting t="취향에 맞는 술을 고르고 있어요" />}

            {profile && (profile._failed || profile.enough === false) && <div className="panel sub" style={{ marginTop: 12 }}>{profile.note}</div>}
            {profile && !profile._failed && profile.enough !== false && !profile.summary && !profile.consistent && (
              <div className="panel sub" style={{ marginTop: 12 }}>분석 결과를 읽지 못했어요. 잠시 뒤 다시 해 보세요.</div>
            )}
            {profile && !profile._failed && profile.enough && (
              <div className="panel" style={{ marginTop: 14 }}>
                {profile.summary && <div className="name" style={{ fontSize: 19, lineHeight: 1.5 }}>{profile.summary}</div>}
                {profile.consistent && profile.consistent.length > 0 && <Note t="일관된 취향">{profile.consistent.map((c, i) => <div key={i}>{c}</div>)}</Note>}
                {profile.inconsistent && profile.inconsistent.length > 0 && <Note t="아직 들쭉날쭉한 부분">{profile.inconsistent.map((c, i) => <div key={i}>{c}</div>)}</Note>}
                {[["importanceWine", "와인에서 중요하게 보는 것", "wine"], ["importanceWhisky", "위스키에서 중요하게 보는 것", "whisky"]].map(([k, t, kd]) => (
                  profile[k] && Object.keys(profile[k]).length > 0 && <div key={k} className="nt"><h3><KindDot kind={kd} /> {t}</h3><AxisBars axes={profile[k]} /></div>
                ))}
                {profile.importanceNote && <div className="tiny" style={{ marginTop: 10 }}>{profile.importanceNote}</div>}
                {(() => {
                  const who = recFor === "common" || recFor === "me" ? "me" : recFor;
                  const scoreOf = (e) => who === "me" ? e.myScore : (e.scores ? e.scores[who] : null);
                  const rated = entries.filter((e) => e.status !== "wishlist" && scoreOf(e) != null);
                  if (rated.length < 3) return null;
                  const scores = rated.map((e) => Number(scoreOf(e)));
                  const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length), max = Math.max(...scores), min = Math.min(...scores);
                  const top = rated.filter((e) => Number(scoreOf(e)) === max).slice(0, 3);
                  const wineN = rated.filter((e) => e.kind === "wine").length, whiskyN = rated.filter((e) => e.kind === "whisky").length;
                  const sub = {};
                  rated.forEach((e) => { if (e.kind === "wine" && e.subtype) sub[e.subtype] = (sub[e.subtype] || 0) + 1; });
                  return (
                    <div className="nt"><h3>숫자로 보면</h3>
                      <div>{rated.length}종에 점수를 줬고 평균 {avg}점, 가장 높게 {max}점, 가장 낮게 {min}점이에요. 와인 {wineN}종, 위스키 {whiskyN}종
                        {Object.keys(sub).length > 0 && ` (${Object.keys(sub).map((k) => `${MYTOP_SUB[k] || k} ${sub[k]}`).join(", ")})`}이고, 가장 좋아한 술은 {top.map((e) => e.name).join(", ")}이에요.</div></div>
                  );
                })()}
              </div>
            )}

            {recs && recs.length === 0 && <div className="empty"><b>추천을 불러오지 못했어요</b>잠시 뒤 다시 눌러 주세요.</div>}
            {recs && recs.length > 0 && <div style={{ marginTop: 18 }}>
              {recs.map((r, i) => {
                const d = recDetail[r.name], open = d && d._open, dn = recDone[r.name], c = criticsFor(r.name);
                return (
                  <article key={i} className={"li" + (open ? " open" : "")}>
                    <div className="li-h">
                      <div className="li-m" onClick={() => loadRecDetail(r.name, r.kind)}>
                        <div className="meta"><KindDot kind={r.kind} /><span>{kindName(r.kind)}</span>{r.est && <span>{r.est}</span>}</div>
                        <div className="name">{r.name}</div>
                        {r.nameKo && r.nameKo !== r.name && <div className="ko">{r.nameKo}</div>}
                        <div className="sub" style={{ marginTop: 6 }}>{r.why}</div>
                        <CriticBadges c={c} onRetry={() => retryCritics(r.name, r.kind)} />
                        <T100Badges matches={t100For(r.name)} onOpen={openT100} />
                        <ScoreNum pred={r.predictedScore} />
                      </div>
                      <BottleThumb c={c} h={130} w={92} />
                    </div>
                    {open && !d.error && <>
                      <Details d={d} />
                      {d.axes && <div className="nt"><h3>특성</h3><AxisBars axes={d.axes} /></div>}
                      {!dn && <div className="nt" style={{ marginTop: 22 }}><h3>마셔봤다면</h3><ScoreInput initial={r.predictedScore} ok="셀러에 저장" onSubmit={(s) => saveFromRec(r, s, "tasted")} /></div>}
                    </>}
                    {open && d.error && <div className="err">상세를 불러오지 못했어요. 접었다가 다시 펼쳐 주세요.</div>}
                    <div className="row wrap" style={{ marginTop: 12 }}>
                      {dn ? <span className="done g"><Icon n="check" s={18} />{dn.status === "wishlist" ? "위시리스트에 담았어요" : dn.score != null ? `${dn.score}점으로 저장했어요` : "셀러에 저장했어요"}
                        <button className="lnk" onClick={() => setRecDone((prev) => { const n = { ...prev }; delete n[r.name]; return n; })}>한 번 더</button></span>
                        : <button className="btn s" onClick={() => saveFromRec(r, null, "wishlist")}><Icon n="wish" s={18} />위시</button>}
                      <button className="btn q s" onClick={() => loadRecDetail(r.name, r.kind)}>{recDetailLoading === r.name ? <Spin s={16} /> : <Icon n={open ? "up" : "down"} s={16} />}{open ? "접기" : "자세히"}</button>
                    </div>
                  </article>
                );
              })}
              <button className="btn w" style={{ marginTop: 10 }} onClick={loadMoreRecs} disabled={recMoreLoading}>{recMoreLoading ? <><Spin s={18} />더 고르는 중</> : "더 추천받기"}</button>
            </div>}
          </section>
        )}

        {tab === "top100" && (() => {
          const lists = (top100 && top100.lists) || [];
          const own = t100List === "mine" || t100List === "wish", wishOn = t100List === "wish";
          const list = own ? null : (lists.find((l) => l.id === t100List) || lists[0] || null);
          const pick = (id) => { setT100List(id); setT100Shown(20); setT100Q(""); setT100Focus(null); setTopMonth(null); };
          const byMonth = t100List === "mine" && topView === "month";
          // 내 순위 한 줄 — 전체 보기와 월별이 같이 쓴다
          const ownRow = ({ e, rank }) => (
            <article key={e.id} className="li">
              <div className="li-h">
                <div className="rk">{rank}</div>
                <div className="li-m" onClick={() => gotoCellarItem(e)}>
                  <div className="name" style={{ marginTop: 0 }} role="button" tabIndex={0} onKeyDown={(ev) => { if (ev.key === "Enter") gotoCellarItem(e); }}>{e.name}</div>
                  {e.nameKo && e.nameKo !== e.name && <div className="ko">{e.nameKo}</div>}
                  <div className="meta" style={{ marginTop: 3 }}>{MYTOP_SUB[e.subtype] && <span>{MYTOP_SUB[e.subtype]}</span>}<span>{String(e._at || e.date || "").slice(0, 10)}</span>
                    {(Number(e.stock) || 0) > 0 && <span className="st">보유 {Number(e.stock)}병</span>}</div>
                  <CriticBadges c={cellarCritics(e)} quiet />
                  <T100Badges matches={t100For(e.name)} onOpen={openT100} />
                  <ScoreNum mine={wishOn ? null : e.myScore} pred={e.predictedScore} />
                </div>
                <BottleThumb c={cellarPhoto(e)} h={124} w={86} />
              </div>
            </article>
          );
          const q = t100Late.trim();
          const wishTop = wishOn ? myWishTopList(entries) : null;
          const all = own ? (wishOn ? wishTop.items : myTopList(entries)) : ((list && list.items) || []);
          const items = !q ? all : all.filter((x) => matchSearch(own ? x.e : t100SearchObj(x), q));
          const shown = items.slice(0, t100Shown);
          return (
            <section>
              <div className="chips sc" style={{ marginBottom: 18 }}>
                <Chip on={t100List === "mine"} onClick={() => pick("mine")}>나의 TOP</Chip>
                <Chip on={wishOn} onClick={() => pick("wish")}>나의 위시 TOP</Chip>
                {lists.map((l) => <Chip key={l.id} on={!!list && l.id === list.id} onClick={() => pick(l.id)}>{l.short}</Chip>)}
              </div>
              <h2 className="h2" style={{ fontSize: 21 }}>{own ? (wishOn ? "나의 위시 TOP" : "나의 TOP") : list ? <span className="name" style={{ fontSize: 23 }}>{list.title}</span> : "TOP 100"}</h2>
              <div className="tiny" style={{ margin: "4px 0 14px" }}>
                {wishOn ? <>위시리스트에 담은 와인을 예측 점수가 높은 순으로 보여줘요.{wishTop.unscored > 0 ? ` 예측 점수가 아직 없는 ${wishTop.unscored}종은 빠져 있어요.` : ""}</>
                  : own ? (byMonth ? "점수를 준 달로 묶어서 보여줘요. 같은 점수는 같은 순위예요." : "내가 점수를 준 와인을 높은 순으로 보여줘요. 같은 점수는 같은 순위예요.")
                  : list ? <>{list.date} 발표. {list.note} <a href={list.url} target="_blank" rel="noopener noreferrer">원문 보기</a>
                    {(top100.upcoming || []).map((u, i) => <div key={i} style={{ marginTop: 4, color: "var(--faint)" }}>{u.title}: {u.note}</div>)}</>
                  : "목록을 불러오는 중이거나 아직 없어요."}
              </div>
              {t100List === "mine" && all.length > 0 && (
                <div className="seg" style={{ marginBottom: 12 }}>
                  {[["all", "전체"], ["month", "월별"]].map(([v, l]) => <button key={v} type="button" aria-pressed={topView === v}
                    onClick={() => { setTopView(v); setTopMonth(null); setT100Q(""); }}>{l}</button>)}
                </div>
              )}
              {byMonth && <MyMonths entries={entries} sel={topMonth} onSel={setTopMonth} row={ownRow} photo={cellarPhoto} onOpen={gotoCellarItem} />}
              {!byMonth && all.length > 12 && <Search value={t100Q} onChange={(v) => { setT100Q(v); setT100Shown(20); }} label="목록에서 찾기" placeholder="이름, 품종, 지역으로 찾기" />}
              {own && all.length === 0 && (
                <div className="empty">{wishOn ? <><b>아직 순위가 없어요</b>분석한 술을 위시리스트에 담으면 예측 점수로 순위가 생겨요.</>
                  : <><b>아직 점수를 준 와인이 없어요</b>셀러에서 점수를 주면 여기에 순위가 생겨요.</>}</div>
              )}
              {!own && <T100Photos items={shown} fetchCritics={fetchCritics} />}
              {!byMonth && <div style={{ marginTop: 10 }}>
                {own ? shown.map(ownRow) : shown.map((it) => {
                  const focus = t100Focus && t100Focus.list === list.id && t100Focus.rank === it.rank;
                  const owned = findInCellar(it.name), c = criticsFor(it.name);
                  return (
                    <article key={it.rank} id={"t100-" + list.id + "-" + it.rank} className={"li" + (focus ? " open" : "")}>
                      <div className="li-h">
                        <div className="rk">{it.rank}</div>
                        <div className="li-m" style={{ cursor: "default" }}>
                          <div className="name" style={{ marginTop: 0 }}>{it.producer ? <><span style={{ fontWeight: 600 }}>{it.producer}</span> {it.wine}</> : it.name}</div>
                          <div className="meta" style={{ marginTop: 3 }}>{it.score != null && <span style={{ color: "var(--text)" }}>{list.pub} {it.score}점</span>}
                            {[it.color in T100_COLOR ? T100_COLOR[it.color] : it.color, it.country, it.region].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
                            {it.price && <span>{it.price} (미국 출시가)</span>}</div>
                          <CriticBadges c={c} quiet />
                          <div className="row wrap" style={{ marginTop: 10 }}>
                            <button className="btn s" onClick={() => t100Analyze(it)}><Icon n="glass" s={18} />분석</button>
                            {owned ? <button className="btn q s" onClick={() => gotoCellarItem(owned)}>{owned.status === "wishlist" ? "위시에 있음" : "셀러에 있음"}<Icon n="right" s={15} /></button>
                              : <button className="btn s" onClick={() => t100Wish(list, it)}><Icon n="wish" s={18} />위시</button>}
                          </div>
                        </div>
                        <BottleThumb c={c} h={124} w={86} />
                      </div>
                    </article>
                  );
                })}
              </div>}
              {!byMonth && items.length > shown.length && (own ? <MoreOnScroll key={t100Shown} onMore={() => setT100Shown((n) => n + 20)} />
                : <button className="btn w" style={{ marginTop: 6 }} onClick={() => setT100Shown((n) => n + 20)}>더 보기 ({shown.length}/{items.length})</button>)}
              {q && items.length === 0 && all.length > 0 && <div className="empty"><b>"{q}" 와인이 없어요</b>다른 말로 찾아 보세요.</div>}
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
                    <div style={{ fontFamily: C.serif, fontSize: 22, color: C.gold, marginBottom: 4 }}>WSET 모의고사</div>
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
                        <div style={{ fontFamily: C.serif, fontSize: 44, color: pass ? "#7CA06E" : C.gold, fontWeight: 700 }}>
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
                <div style={{ fontFamily: C.serif, fontSize: 22, color: C.gold, marginBottom: 4 }}>Vino Quiz</div>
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
                  <div style={{ fontFamily: C.serif, fontSize: 24, color: C.gold }}>{quizData.wineName}</div>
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
                  <div style={{ fontFamily: C.serif, fontSize: 20, color: C.gold, marginBottom: 12 }}>결과</div>
                  {[...quizPlayers].sort((a, b) => (quizScores[b] || 0) - (quizScores[a] || 0)).map((p, i) => (
                    <div key={p} style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
                      padding: "12px 14px", marginBottom: 8, borderRadius: 12,
                      background: i === 0 ? C.panel2 : C.panel, border: `1px solid ${i === 0 ? C.gold : C.line}` }}>
                      <span style={{ color: C.text, fontWeight: i === 0 ? 700 : 400 }}>
                        {i === 0 ? "🏆 " : `${i + 1}. `}{quizPlayerLabel(p)}
                      </span>
                      <span style={{ color: C.gold, fontFamily: C.serif, fontWeight: 700 }}>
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
                  <div style={{ fontFamily: C.serif, fontSize: 20, color: C.gold, marginBottom: 12 }}>이 와인 이해하기</div>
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

      {/* ---------- 창 ---------- */}
      {showSettings && (
        <Sheet title="프로필·설정" onClose={() => setShowSettings(false)}>
          <div className="lab">지금 쓰는 프로필</div>
          <div className="chips">
            {profiles.map((p) => <Chip key={p} on={p === curProfile} onClick={() => switchProfile(p)}>{p}</Chip>)}
            <button className="chip add" onClick={addProfile}><Icon n="plus" s={15} />새 프로필</button>
          </div>
          <div className="lab" style={{ marginTop: 26 }}>함께 마시는 사람</div>
          <div className="chips">
            {raters.map((n) => <button key={n} className="chip" onClick={() => renameFriend(n)}>{n}<Icon n="edit" s={15} /></button>)}
            <button className="chip add" onClick={() => addFriend()}><Icon n="plus" s={15} />친구</button>
          </div>
          <div className="tiny" style={{ marginTop: 8 }}>{raters.length > 0 ? "이름을 누르면 바꿀 수 있어요. 지난 기록의 이름도 함께 바뀌어요." : "친구를 추가하면 같이 마신 술에 각자 점수를 남길 수 있어요."}</div>
          <div className="menu" style={{ marginTop: 22, borderTop: "1px solid var(--line)" }}>
            <button className="m" onClick={exportData} disabled={!entries.length}><Icon n="save" /><span>기록 내보내기<small>모든 기록을 파일로 저장해요</small></span></button>
            <button className="m" onClick={() => importRef.current?.click()}><Icon n="share" /><span>기록 가져오기<small>같은 이름은 빼고 새 기록만 더해요</small></span></button>
          </div>
          <input ref={importRef} type="file" accept="application/json,.json" onChange={importData} hidden />
          <div className="tiny" style={{ marginTop: 18, color: "var(--faint)" }}>Vino·Diary {APP_VERSION}{outboxCount > 0 ? `, 보낼 기록 ${outboxCount}건` : ""}</div>
        </Sheet>
      )}

      {showManage && (() => {
        const noPrice = entries.filter((e) => !(e.info && e.info.price)).length;
        const noCritic = new Set(entries.filter(cellarNeedsCritics).map((e) => criticKey(e.name)).filter(Boolean)).size;
        const bin = Array.isArray(trash) ? trash.length : 0;
        const close = () => setShowManage(false);
        return (
          <Sheet title="셀러 관리" onClose={close}>
            <div className="menu">
              <button className="m" disabled={!hasDup || merging} onClick={() => { close(); mergeAll(); }}><Icon n="merge" />
                <span>같은 술 합치기<small>{hasDup ? "이름이 같은 기록을 하나로 묶고 점수는 평균으로 남겨요" : "이름이 같은 기록이 없어요"}</small></span></button>
              <button className="m" disabled={!noPrice || !!priceFillProg} onClick={() => { close(); fillPrices(); }}><Icon n="won" />
                <span>가격 채우기<small>{noPrice ? "가격이 빈 기록에 추정 가격을 넣어요" : "모든 기록에 가격이 있어요"}</small></span>{noPrice > 0 && <em>{noPrice}건</em>}</button>
              {serverKeeps !== false && <button className="m" disabled={!noCritic || !!criticFillProg} onClick={() => { close(); fillCellarCritics(); }}><Icon n="star" />
                <span>평론가 점수·병 사진 채우기<small>{noCritic ? "웹에서 찾아 넣어요. 시간이 걸려요" : "모든 기록을 확인했어요"}</small></span>{noCritic > 0 && <em>{noCritic}종</em>}</button>}
              {trash !== false && <button className="m" onClick={() => { close(); setTrashEmptyArm(false); setShowTrash(true); }}><Icon n="trash" />
                <span>휴지통<small>지운 기록을 30일 동안 보관해요</small></span>{bin > 0 && <em>{bin}건</em>}</button>}
            </div>
          </Sheet>
        );
      })()}

      {showTrash && (
        <Sheet title="휴지통" sub="지운 기록은 30일 뒤 저절로 완전히 지워져요" onClose={() => setShowTrash(false)}>
          {(!trash || !trash.length) && <div className="empty">비어 있어요</div>}
          {(trash || []).map((it) => {
            const en = it.entry || {}, days = Math.floor((Date.now() - (it.deletedAt || 0)) / 86400000), left = Math.max(0, 30 - days);
            const wait = trashBusy === it.id || trashBusy === "__all";
            return (
              <div key={it.id} className="li" style={{ padding: "14px 0" }}>
                <div className="name">{en.name || "(이름 없음)"}</div>
                {en.nameKo && en.nameKo !== en.name && <div className="ko">{en.nameKo}</div>}
                <div className="tiny" style={{ marginTop: 3 }}>{en.myScore != null ? `내 점수 ${en.myScore}, ` : ""}{days === 0 ? "오늘 지움" : `${days}일 전에 지움`}, {left}일 남음</div>
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn s g" onClick={() => restoreFromTrash(it)} disabled={wait}>{trashBusy === it.id ? <Spin s={16} /> : <Icon n="undo" s={18} />}되살리기</button>
                  <button className="btn q s" onClick={() => purgeFromTrash([it.id], false)} disabled={wait}>완전히 지우기</button>
                </div>
              </div>
            );
          })}
          {trash && trash.length > 0 && (
            <button className={"btn w" + (trashEmptyArm ? " bad" : "")} style={{ marginTop: 12 }} disabled={trashBusy === "__all"}
              onClick={() => { if (trashEmptyArm) purgeFromTrash([], true); else setTrashEmptyArm(true); }}>{trashEmptyArm ? "한 번 더 누르면 모두 완전히 지워요" : "휴지통 비우기"}</button>
          )}
        </Sheet>
      )}

      {showAnaHist && (() => {
        // 셀러 찾기와 같은 규칙 + 입력했던 원문
        const q = String(anaHistQ || "").trim();
        const list = anaHist.filter((h) => {
          if (!q) return true;
          const r = h.result || {};
          const e = { name: h.name || r.name, nameKo: h.nameKo || r.nameKo, resembles: r.resembles,
            subtype: [h.kind === "whisky" ? "whisky 위스키" : "wine 와인", h.rater === "me" ? "나" : h.rater === "common" ? "다같이" : h.rater].join(" "),
            info: r.info || {}, note: (h.keys || []).join(" ") };
          return matchSearch(e, q) || (h.keys || []).some((k) => k.includes(anaNorm(q)));
        });
        return (
          <Sheet full title="지난 분석" sub={`최근 ${anaHist.length}건. 이 기기에만 저장되고, 누르면 바로 열려요`} onClose={() => setShowAnaHist(false)}>
            <Search value={anaHistQ} onChange={setAnaHistQ} label="지난 분석에서 찾기" placeholder="이름, 품종, 지역으로 찾기" />
            <div style={{ marginTop: 6 }}>{list.map((h, i) => <HistRow key={i} h={h} onClick={() => { setShowAnaHist(false); goTab("add"); setAnalyzeMode("single"); restoreAnalysis(h); }} />)}</div>
            {list.length === 0 && <div className="empty">찾는 기록이 없어요</div>}
            <button className="btn q w" style={{ marginTop: 14 }} onClick={() => { try { localStorage.removeItem(ANA_HIST_KEY); } catch (e) {} setAnaHist([]); setShowAnaHist(false); }}>지난 분석 모두 지우기</button>
          </Sheet>
        );
      })()}

      {showRecHist && (
        <Sheet title="지난 추천" sub={`최근 ${recHist.length}회. 이 기기에만 저장돼요`} onClose={() => setShowRecHist(false)}>
          {recHist.map((h, hi) => (
            <div key={hi} style={{ marginTop: hi ? 22 : 4 }}>
              <div className="lab" style={{ marginBottom: 0 }}><b>{h.at}</b>{h.forWhom && h.forWhom !== "me" ? ` ${h.forWhom === "common" ? "다 같이" : h.forWhom}` : ""}{h.condition ? `, 조건 ${h.condition}` : ""}</div>
              {(h.items || []).map((it, ii) => (
                <div key={ii} className="lr">
                  {it.predictedScore != null && <span className="num est">{it.predictedScore}</span>}
                  <span className="g"><span className="name" style={{ display: "block" }}>{it.name}</span>
                    {it.nameKo && it.nameKo !== it.name && <span className="ko" style={{ display: "block" }}>{it.nameKo}</span>}
                    {it.why && <span className="tiny" style={{ display: "block" }}>{it.why}</span>}</span>
                </div>
              ))}
            </div>
          ))}
          <button className="btn q w" style={{ marginTop: 14 }} onClick={() => { try { localStorage.removeItem(REC_HIST_KEY); } catch (e) {} setRecHist([]); setShowRecHist(false); }}>지난 추천 모두 지우기</button>
        </Sheet>
      )}

      {showCellarList && <CellarList entries={entries} critics={critics} pair={listPair} myLabel={myLabel} onPair={loadListPairing} onStock={adjustStock} onClose={() => setShowCellarList(false)} />}
      {lookOpen && <Look entries={entries} onClose={() => setLookOpen(false)} onWish={wishFromLook} onFeed={postFromLook}
        onOpen={(e) => { setLookOpen(false); gotoCellarItem(e); }}
        onDetail={(name, kind) => { setLookOpen(false); setAnalyzeMode("single"); setTab("add"); analyzeOne(name, kind); }} />}
      <AskHost />

      {/* ---------- 알림 ---------- */}
      {pendingPostDelete ? (
        <div className="toast" role="status">피드 기록을 지웠어요<button onClick={undoPostDelete}>되돌리기</button></div>
      ) : pendingDelete ? (
        <div className="toast" role="status">{trash === false ? "지웠어요" : "휴지통으로 옮겼어요"}<button onClick={undoDelete}>되돌리기</button></div>
      ) : toast ? (
        <div className={"toast " + toast.kind} role={toast.kind === "error" ? "alert" : "status"}>
          {toast.kind === "loading" ? <Spin s={18} /> : <Icon n={toast.kind === "error" ? "warn" : "check"} s={19} />}<span>{toast.msg}</span>
          {toast.action && <button onClick={() => gotoJobTab(toast.action)}>{toast.action.label}</button>}
        </div>
      ) : null}

      <nav className="nav" aria-label="메뉴"><div>
        {[["feed", "피드", "feed"], ["add", "분석", "glass"], ["cellar", "셀러", "cellar"], ["recommend", "추천", "compass"],
          SHOW_QUIZ ? ["quiz", "퀴즈", "star"] : ["top100", "TOP 100", "medal"]].map(([id, label, icon]) => (
          <button key={id} aria-current={tab === id ? "page" : undefined} onClick={() => goTab(id)}>
            <span className="ic"><Icon n={icon} s={24} w={tab === id ? 1.9 : 1.6} />
              {running(id) ? <i className="dot run" title="진행 중" />
                : tabBadge[id] && tab !== id ? <i className="dot" title="새 결과" />
                : id === "cellar" && outboxCount > 0 ? <i className="dot wait" title="보낼 기록이 있음" /> : null}</span>
            {label}
          </button>
        ))}
      </div></nav>
    </div>
  );
}

// 지난 분석 한 줄
function HistRow({ h, onClick }) {
  const who = h.rater === "me" ? "" : h.rater === "common" ? "다 같이" : h.rater;
  const inf = (h.result && h.result.info) || {};
  return (
    <button className="lr" onClick={onClick}>
      <span className="num est">{h.score != null ? h.score : "–"}</span>
      <span className="g"><span className="name" style={{ display: "block" }}>{h.name}</span>
        {h.nameKo && h.nameKo !== h.name && <span className="ko" style={{ display: "block" }}>{h.nameKo}</span>}
        <span className="meta" style={{ marginTop: 2 }}><span><KindDot kind={h.kind} />{" "}{safeStr(inf.region || inf.caskRegion).split(",")[0].replace(/\s*\(.*$/, "") || kindName(h.kind)}</span>
          {who && <span>{who} 기준</span>}{h.at ? <span>{new Date(h.at).toLocaleDateString("ko-KR")}</span> : null}</span></span>
      <Icon n="right" s={18} />
    </button>
  );
}
const PhotoPick = ({ onCamera, onGallery }) => (
  <div className="pick">
    <button type="button" className="btn" onClick={onCamera}><Icon n="camera" />사진 찍기</button>
    <button type="button" className="btn" onClick={onGallery}><Icon n="image" />갤러리</button>
  </div>
);
const Preview = ({ src, size, onRemove, onError }) => (
  <div className="pv" style={size ? null : { display: "block", textAlign: "center" }}>
    <span className="pv"><img src={src} alt="고른 사진" onError={onError} style={size ? { width: size, height: size, objectFit: "cover" } : { maxHeight: 280 }} />
      <button type="button" className="x" aria-label="사진 빼기" onClick={onRemove}><Icon n="x" s={18} w={2} /></button></span>
  </div>
);
const T100_COLOR = { NA: "", Red: "레드", White: "화이트", "Rosé": "로제", Sparkling: "스파클링", Dessert: "디저트", Fortified: "주정강화" };

ReactDOM.createRoot(document.getElementById("root")).render(<Guard><App /></Guard>);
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
