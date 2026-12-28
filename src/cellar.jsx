import { safeStr, criticKey, ownPhoto, priceLabel, SHOW_QUIZ, searchMatch, KO_ALIAS } from "./lib.js";
import { Icon, Spin, Chip, Search, KindDot, kindName, People, Note, Details, InfoTable, Sheet, ScoreInput, ScoreNum, AxisBars,
  CriticBadges, T100Badges, BottleThumb } from "./ui.jsx";
import { RegionMap } from "./map.jsx";

const { useState, memo } = React;

// 기록에 저장된 평론가 점수·병 사진 우선, 없으면 이번에 조회한 값
export function criticsOf(e, live) {
  const inf = e.info || {};
  if (inf.criticsChecked || (inf.critics && inf.critics.length) || inf.bottle) {
    if (live && live.loading) return live;
    return { scores: inf.critics || [], image: inf.bottle && inf.bottle.image, imagePage: inf.bottle && inf.bottle.page };
  }
  return live || null;
}
// 내가 찍은 사진 우선, 없거나 안 열리면 웹에서 찾은 병 사진
export function photoOf(list, critics) {
  let web = null;
  for (const m of list) { const c = criticsOf(m, critics[criticKey(m.name)]); if (c && c.image) { web = c; break; } }
  const mine = list.find((m) => m.image);
  return mine ? { ...ownPhoto(mine.image), fallback: web } : web;
}
function oldWish(e) {
  const m = String(e.date || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return !!m && (Date.now() - new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()) / 86400000 >= 60;
}
export function Stock({ n, onChange, label = "보유", children }) {
  return (
    <div className="panel in2 row" style={{ marginTop: 14, padding: "8px 8px 8px 14px" }}>
      <span className="g" style={{ fontSize: 15 }}>{label}{children}</span>
      <div className="step">
        <button type="button" className="ib" aria-label="한 병 빼기" disabled={!n} onClick={() => onChange(-1)}><Icon n="minus" s={18} /></button>
        <b aria-live="polite">{n}병</b>
        <button type="button" className="ib" aria-label="한 병 넣기" onClick={() => onChange(1)}><Icon n="plus" s={18} /></button>
      </div>
    </div>
  );
}

// 셀러 한 줄. 바뀐 카드만 다시 그리도록 memo — act는 늘 같은 객체라 비교에 걸리지 않는다
export const CellarCard = memo(function CellarCard({ e, open, sm, live, t100, raters, myLabel, busy, pairBusy, edit, who, act }) {
  const [rate, setRate] = useState(false);
  const wish = e.status === "wishlist", stock = Number(e.stock) || 0;
  const c = criticsOf(e, live), photo = e.image ? { ...ownPhoto(e.image), fallback: c } : c;
  const ko = e.nameKo && e.nameKo !== e.name ? e.nameKo : "";
  const small = sm && !open;
  const meta = (
    <div className="meta">
      <KindDot kind={e.kind} /><span>{kindName(e.kind)}</span>
      {wish && <span>위시</span>}
      {stock > 0 && <span className="st">보유 {stock}병</span>}
      {e.date && <span>{String(e.date).slice(0, 10)}</span>}
      {wish && oldWish(e) && <span>오래 담아 둠</span>}
      {e._pending && <span>보내는 중</span>}
    </div>
  );
  const key = (ev) => { if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); act.toggle(e.id); } };
  // 누르는 곳은 글 전체, 키보드·화면낭독기에는 이름이 단추(안에 다른 단추가 들어 있어서)
  const head = { className: "li-m", onClick: () => act.toggle(e.id) };
  const name = <div className="name" role="button" tabIndex={0} aria-expanded={open} onKeyDown={key}>{e.name}</div>;

  if (small) return (
    <article className="li sm" id={"cellar-item-" + e.id}>
      <div className="li-h">
        <BottleThumb c={photo} h={66} w={48} />
        <div {...head}>
          {name}
          {ko && <div className="ko">{ko}</div>}
          <div className="meta" style={{ marginTop: 2 }}><KindDot kind={e.kind} />{wish && <span>위시</span>}{stock > 0 && <span className="st">{stock}병</span>}
            {e._pending && <span>보내는 중</span>}{!wish && !stock && e.date ? <span>{String(e.date).slice(0, 10)}</span> : null}</div>
        </div>
        {(e.myScore != null || e.predictedScore != null) && (
          <div className="r"><div className={"num" + (e.myScore == null ? " est" : "")}>{e.myScore ?? e.predictedScore}</div>{e.myScore == null ? "예측" : ""}</div>
        )}
      </div>
    </article>
  );
  return (
    <article className={"li" + (open ? " open" : "")} id={"cellar-item-" + e.id}>
      <div className="li-h">
        <div {...head}>
          {meta}
          {name}
          {ko && <div className="ko">{ko}</div>}
          <CriticBadges c={c} quiet />
          <T100Badges matches={t100} onOpen={act.openT100} />
          <ScoreNum mine={e.myScore} pred={e.predictedScore} />
        </div>
        <div className="li-s">
          <button type="button" className="ib" aria-label={safeStr(e.name) + " 지우기"} onClick={() => act.remove(e.id)}><Icon n="x" s={18} /></button>
          <BottleThumb c={photo} h={150} w={104} />
        </div>
      </div>
      {open && <Opened {...{ e, wish, stock, raters, myLabel, busy, pairBusy, edit, who, act }} />}
      {wish && !open && (rate
        ? <div style={{ marginTop: 12 }}><ScoreInput initial={e.predictedScore} onSubmit={(s) => { setRate(false); act.taste(e.id, s); }} /></div>
        : <button type="button" className="btn s" style={{ marginTop: 12 }} onClick={() => setRate(true)}>마셔봤어요, 점수 주기</button>)}
    </article>
  );
});

function Opened({ e, wish, stock, raters, myLabel, busy, pairBusy, edit, who, act }) {
  const others = Object.keys(e.scores || {});
  const cur = who === "나" ? e.myScore : (e.scores || {})[who];
  const pairing = e.pairing || (e.detail && e.detail.pairing);
  return (
    <div className="li-b">
      {e.image && <img src={e.image} alt="내가 찍은 사진" loading="lazy" decoding="async" onError={act.imgFallback}
        style={{ width: "100%", maxHeight: 300, objectFit: "cover", borderRadius: 14, display: "block" }} />}
      <Stock n={stock} onChange={(d) => act.stock(e, d)} />
      <InfoTable inf={e.info} kind={e.kind} uncertain={e.infoUncertain} />
      <Note t="닮은 것">{safeStr(e.resembles)}</Note>
      <Note t="분석 근거">{safeStr(e.reason)}</Note>
      <Details d={e.detail} skip={{ pairing: true }} />
      <Note t="페어링">{safeStr(pairing)}</Note>
      {(e.note || e.companions) && <Note t="메모">{[e.companions && "함께: " + e.companions, e.note].filter(Boolean).join("\n")}</Note>}
      {e.axes && <div className="nt"><h3>특성</h3><AxisBars axes={e.axes} /></div>}
      <RegionMap info={e.info} name={e.name} />

      <div className="nt" style={{ marginTop: 22 }}>
        <h3>점수</h3>
        <div className="tags" style={{ margin: "4px 0 12px" }}>
          {e.myScore != null && <span className="tag"><b>{myLabel}</b>{e.myScore}</span>}
          {others.map((n) => <span key={n} className="tag"><b>{n}</b>{e.scores[n]}</span>)}
          {e.predictedScore != null ? <span className="tag"><b>예측</b>{e.predictedScore}</span>
            : <button type="button" className="btn s" disabled={busy} onClick={() => act.predict(e)}>{busy ? <Spin s={16} /> : null}예측 점수 내기</button>}
        </div>
        <People items={["나"].concat(raters).map((n) => [n, n === "나" ? myLabel : n])} isOn={(n) => who === n}
          onPick={(n) => act.setWho(e.id, n)} onAdd={() => act.friend((nm) => act.setWho(e.id, nm))} />
        <div style={{ marginTop: 10 }}>
          <ScoreInput key={who} initial={cur != null ? cur : (who === "나" ? e.predictedScore : null)} onSubmit={(s) => act.rate(e.id, who === "나" ? "me" : who, s)} />
        </div>
        {cur != null && <button type="button" className="btn q s w" style={{ marginTop: 6 }} onClick={() => act.unrate(e, who)}>
          {who === "나" ? myLabel : who} 점수 지우기</button>}
      </div>

      <div className="acts">
        {!e.axes && <button type="button" className="btn s" disabled={busy} onClick={() => act.axes(e)}>{busy ? <Spin s={16} /> : <Icon n="tune" s={18} />}특성 분석</button>}
        {!pairing && <button type="button" className="btn s" disabled={pairBusy} onClick={() => act.pairing(e)}>{pairBusy ? <Spin s={16} /> : <Icon n="fork" s={18} />}페어링 보기</button>}
        {!wish && <button type="button" className="btn s" onClick={() => act.share(e)}><Icon n="share" s={18} />피드에 올리기</button>}
        {SHOW_QUIZ && <button type="button" className="btn s" onClick={() => act.quiz(e)}>퀴즈</button>}
        <button type="button" className="btn s" aria-expanded={!!edit} onClick={() => (edit ? act.editCancel() : act.editStart(e))}><Icon n="edit" s={18} />정보 고치기</button>
        {!wish && <button type="button" className="btn s" onClick={() => act.toWish(e)}><Icon n="wish" s={18} />위시리스트로 되돌리기</button>}
      </div>
      {edit && <EditForm v={edit} set={act.editSet} onCancel={act.editCancel} onSave={() => act.editSave(e)} />}
    </div>
  );
}

function EditForm({ v, set, onCancel, onSave }) {
  return (
    <div className="panel in2" style={{ marginTop: 14 }}>
      <div className="lab">이름</div>
      <input className="in" value={v.name} aria-label="이름" onChange={(ev) => set({ name: ev.target.value })} />
      <div className="lab" style={{ marginTop: 14 }}>한글 표기 (선택)</div>
      <input className="in" value={v.nameKo} aria-label="한글 표기" placeholder="예: 라르망디에-베르니에" onChange={(ev) => set({ nameKo: ev.target.value })} />
      <div className="lab" style={{ marginTop: 14 }}>종류</div>
      <div className="chips">
        {[["wine", "와인"], ["whisky", "위스키"]].map(([k, label]) => (
          <Chip key={k} on={v.kind === k} onClick={() => set({ kind: k, subtype: k === "whisky" ? "whisky" : (v.subtype === "whisky" ? "" : v.subtype) })}>{label}</Chip>
        ))}
      </div>
      {v.kind === "wine" && (
        <div className="chips" style={{ marginTop: 8 }}>
          {[["", "미지정"], ["champagne", "샴페인"], ["white", "화이트"], ["red", "레드"], ["rose", "로제"], ["sweet", "스위트"]].map(([k, label]) => (
            <Chip key={k || "none"} on={v.subtype === k} onClick={() => set({ subtype: k })}>{label}</Chip>
          ))}
        </div>
      )}
      <div className="lab" style={{ marginTop: 14 }}>함께한 사람</div>
      <input className="in" value={v.companions} aria-label="함께한 사람" onChange={(ev) => set({ companions: ev.target.value })} />
      <div className="lab" style={{ marginTop: 14 }}>메모</div>
      <textarea className="in" rows={3} value={v.note} aria-label="메모" onChange={(ev) => set({ note: ev.target.value })} />
      <div className="row" style={{ marginTop: 16 }}>
        <button type="button" className="btn q" onClick={onCancel}>취소</button>
        <button type="button" className="btn p g" onClick={onSave}>저장</button>
      </div>
    </div>
  );
}

// 셀러 리스트 — 보유 병을 메뉴판처럼. 같은 술이 여러 기록이면 한 줄로 합쳐 보인다
export function CellarList({ entries, critics, pair, myLabel, onPair, onStock, onClose }) {
  const [q, setQ] = useState("");
  const map = {};
  entries.filter((e) => (Number(e.stock) || 0) > 0).forEach((e) => {
    const k = safeStr(e.name).trim().toLowerCase().replace(/\s+/g, "");
    const g = map[k] || (map[k] = { ...e, stock: 0, _m: [] });
    g.stock += Number(e.stock) || 0;
    g._m.push(e);
    if ((!g.info || !g.info.price) && e.info && e.info.price) g.info = e.info; // 가격이 있는 기록을 대표로
    if (g.myScore == null && e.myScore != null) g.myScore = e.myScore;
    if (g.predictedScore == null && e.predictedScore != null) g.predictedScore = e.predictedScore;
  });
  const held = Object.values(map), finding = !!q.trim();
  // 합친 줄은 원래 기록 중 하나라도 맞으면 나온다
  const hit = finding ? held.filter((g) => g._m.some((e) => searchMatch(e, q, KO_ALIAS))) : held;
  const bottles = (l) => l.reduce((t, g) => t + g.stock, 0);
  const row = (g) => {
    const lp = pair[g.id] || {}, d = lp.data;
    const crit = g._m.find((m) => m.info && m.info.critics && m.info.critics.length) || g._m.find((m) => m.info && m.info.bottle) || g;
    const price = priceLabel(g.info);
    return (
      <article className="li" key={g.id}>
        <div className="li-h">
          <div className="li-m" onClick={() => onPair(g)}>
            <div className="name" style={{ marginTop: 0 }} role="button" tabIndex={0} aria-expanded={!!lp.open}
              onKeyDown={(ev) => { if (ev.key === "Enter") onPair(g); }}>{g.name}</div>
            {g.nameKo && g.nameKo !== g.name && <div className="ko">{g.nameKo}</div>}
            <div className="meta" style={{ marginTop: 4 }}><span className="st">{g.stock}병</span>{price && <span>{price}</span>}
              {g.myScore != null ? <span style={{ color: "var(--gold)" }}>{g.myScore}점</span> : g.predictedScore != null ? <span style={{ color: "var(--slate)" }}>예측 {g.predictedScore}</span> : null}</div>
            <CriticBadges c={criticsOf(crit, critics[criticKey(crit.name)])} quiet />
            <div className="row" style={{ marginTop: 10 }} onClick={(ev) => ev.stopPropagation()}>
              <button type="button" className="btn s" onClick={() => { const t = g._m.find((m) => (Number(m.stock) || 0) > 0); if (t) onStock(t, -1); }}><Icon n="minus" s={16} />마심</button>
              <button type="button" className="btn s" onClick={() => onStock(g._m[0], 1)}><Icon n="plus" s={16} />입고</button>
              <button type="button" className="ib" aria-label="어울리는 음식" onClick={() => onPair(g)}>{lp.loading ? <Spin /> : <Icon n="fork" />}</button>
            </div>
          </div>
          <BottleThumb c={photoOf([g].concat(g._m), critics)} h={104} w={72} />
        </div>
        {lp.open && d && (
          <div className="panel in2" style={{ marginTop: 12 }}>
            {[["식사", d.meals], ["안주", d.snacks]].map(([t, list], i) => ((list || []).length > 0 && (
              <div key={t} className="nt" style={i ? null : { marginTop: 0 }}><h3>{t}</h3>
                <div>{list.map((m, j) => <div key={j}>{safeStr(m.food)}{m.why && <span className="sub"> {safeStr(m.why)}</span>}</div>)}</div></div>
            )))}
            <Note t="서빙">{safeStr(d.serving)}</Note>
            <Note t="피할 조합">{safeStr(d.avoid)}</Note>
          </div>
        )}
      </article>
    );
  };
  const sec = (t, list) => (list.length > 0 && (
    <section className="sec" style={{ marginTop: 14 }}><h3 className="h2" style={{ marginBottom: 6 }}>{t}</h3>
      {list.sort((a, b) => (a.subtype || "").localeCompare(b.subtype || "") || (a.name || "").localeCompare(b.name || "")).map(row)}</section>
  ));
  return (
    <Sheet full title="셀러 리스트" onClose={onClose}
      sub={`${myLabel}, ${held.length}종 ${bottles(held)}병. 술을 누르면 어울리는 음식을 추천해요`}>
      {!held.length && <div className="empty"><b>보유한 병이 없어요</b>셀러에서 기록을 펼쳐 병 수를 넣으면 여기에 모여요.</div>}
      {held.length > 5 && <div className="stick"><Search value={q} onChange={setQ} label="셀러 리스트에서 찾기" placeholder="이름, 품종, 지역으로 찾기" />
        {finding && hit.length > 0 && <div className="tiny" role="status" style={{ marginTop: 8 }}>{hit.length}종 {bottles(hit)}병</div>}</div>}
      {finding && !hit.length && <div className="empty"><b>보유한 병 중에는 없어요</b>다 마신 술이나 위시까지 찾으려면 셀러 화면의 찾기를 쓰세요.</div>}
      {sec("와인", hit.filter((g) => g.kind !== "whisky"))}
      {sec("위스키", hit.filter((g) => g.kind === "whisky"))}
    </Sheet>
  );
}
