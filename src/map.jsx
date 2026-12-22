import { C } from "./ui.jsx";
import { WINE_REGIONS } from "./regions.js";

const { useState, useEffect, useRef } = React;

export function RegionMapSvg({ info, name }) {
    const regionKey = detectRegion(info, name);
    if (!regionKey) return null;
    const R = WINE_REGIONS[regionKey];
    const hit = matchVillageIn(regionKey, info, name); // {name,ko,x,y} 또는 null

    // 위스키(스코틀랜드 등): 세로형 지도 + 증류소 별 + 지역명. 와인과 렌더 분리.
    if (R.kind === "whisky") {
      const W = R.W || 800, H = R.H || 1000;
      const dist = hit; // 증류소 매칭(있으면 별)
      return (
        <div className="nt">
          <h3 style={{ marginBottom: 8 }}>{R.title}</h3>
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxHeight: 420, display: "block", background: "#EAF0F2", borderRadius: 14, padding: 8 }}>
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
          <div className="tiny" style={{ marginTop: 8 }}>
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
      // 산지 이름은 두 줄(이름 + 설명)이라 자리를 더 준다. 선은 글자 끝에서 시작
      const room = (l) => (l.star ? 168 : 96);
      const total = arr.reduce((a, l) => a + room(l), 0);
      const gap = arr.length > 1 ? Math.min(40, (680 - total) / (arr.length - 1)) : 0;
      let y = 380 - (total + gap * (arr.length - 1)) / 2;
      arr.forEach((l) => {
        l.ly = y + (l.star ? 92 : 70); y += room(l) + gap;
        l.mid = l.ly - (l.star ? 34 : 24);
        l.lx = side === "L" ? VB_L + 40 : VB_R - 40;
        const w = String(l.ko).length * (l.star ? 98 : 62) + 18;
        l.x1 = side === "L" ? l.lx + w : l.lx - w;
        l.anchor = side === "L" ? "start" : "end";
        l.side = side;
      });
    };
    layoutSide(left, "L");
    layoutSide(right, "R");
    const allLabels = left.concat(right);

    return (
      <div className="nt">
        <h3 style={{ marginBottom: 8 }}>{R.title} 지역</h3>
        <svg viewBox={`${VB_L} 0 ${VB_W} 760`} style={{ width: "100%", display: "block", background: "#EEF4F0", borderRadius: 14, padding: 8 }}>
          <path d={R.path} fill="#E4EAD9" stroke="#B9A96E" strokeWidth="3" />
          {allLabels.map((l) => {
            return <line key={"ln" + l.name} x1={l.x1} y1={l.mid} x2={l.x} y2={l.y}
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
              <text key={"tx" + l.name} x={l.lx} y={l.ly} fontSize="66"
                fontWeight="500" fill="#241F18" textAnchor={l.anchor}>{l.ko}</text>
            )
          ))}
        </svg>
        <div className="tiny" style={{ marginTop: 8 }}>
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
export let _leafletP = null;
export function loadLeaflet() {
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
export function kmBetween(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const NEAR_KM = 60;
      // 다른 지역 산지를 '인근'으로 보는 반경
export const LABEL_MAX = 10;
    // 상시 라벨 후보 수(겹치면 디클러터로 숨김, 확대 시 다시 표시)

export function RealMap({ regionKey, hit, onFail }) {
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
      <div ref={boxRef} style={{ height: 270, borderRadius: 14, overflow: "hidden", background: "#E8E4DA" }} />
      <button onClick={toggleLock}
        style={{ position: "absolute", right: 8, bottom: 22, zIndex: 500, padding: "8px 12px",
          fontSize: 13, borderRadius: 9, border: "1px solid #b9a96e",
          background: unlocked ? "#7C2A3A" : "rgba(255,255,255,.92)", color: unlocked ? "#fff" : "#241F18",
          cursor: "pointer" }}>
        {unlocked ? "지도 고정" : "지도 조작"}
      </button>
    </div>
  );
}
export function RegionMap({ info, name }) {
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
    <div className="nt">
      <h3 style={{ marginBottom: 8 }}>{R.title}{isWhisky ? "" : " 지역"}</h3>
      <RealMap regionKey={regionKey} hit={hit} onFail={() => setFallback(true)} />
      <div className="tiny" style={{ marginTop: 8 }}>
        <div className="meta" style={{ fontSize: 13 }}>
          <span><i style={{ color: C.wine, fontStyle: "normal" }}>●</i> {isWhisky ? "이 술의 증류소" : "이 술의 산지"}</span>
          <span><i style={{ color: "#B39A55", fontStyle: "normal" }}>●</i> 같은 지역 {isWhisky ? "증류소" : "주요 산지"}</span>
          <span><i style={{ color: "#B39A55", fontStyle: "normal" }}>○</i> {NEAR_KM}km 안 다른 지역</span>
        </div>
        {hit
          ? (hit.estimated ? "산지는 AI 판정이라 추정이에요. 좌표 자체는 OSM 검증값." : "좌표는 OSM 검증값이에요.")
          : (looksBlend
              ? "여러 마을·지역 블렌드라 특정 산지가 없어 지역 전체를 표시했어요."
              : "산지 마을을 특정하지 못해 지역 전체를 표시했어요.")}
      </div>
    </div>
  );
}
// 산지/이름으로 해당 와인 지역을 판정. 없으면 null.
export function detectRegion(info, name) {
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
export function matchVillageIn(regionKey, info, name) {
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
