import { myTopByMonth, kstDate } from "./lib.js";
import { Icon, Chip, BottleThumb } from "./ui.jsx";
import { useBackClose } from "./back.js";

const { useMemo, useRef, useLayoutEffect } = React;

// 나의 TOP > 월별. 기본은 달마다 1~3위를 쭉 훑어보는 목록, 한 달을 고르면 그 달 전체 순위.
// 순위 한 줄(row)과 사진(photo)·열기(onOpen)는 '나의 TOP' 전체 보기와 같은 것을 받아 쓴다.
export function MyMonths({ entries, sel, onSel, row, photo, onOpen }) {
  const months = useMemo(() => myTopByMonth(entries), [entries]);
  const month = months.find((m) => m.key === sel) || null;
  const box = useRef(null), bar = useRef(null), at = useRef(0), was = useRef(sel);
  useBackClose(!!month, () => onSel(null));
  // 한 달로 들어가면 위에서부터, 돌아오면 보던 달부터
  useLayoutEffect(() => {
    if (was.current === sel) return;
    if (sel && box.current) { const y = box.current.getBoundingClientRect().top + window.scrollY - 12; if (window.scrollY > y) window.scrollTo(0, y); }
    else if (!sel) window.scrollTo(0, at.current);
    was.current = sel;
  }, [sel]);
  // 고른 달 칩이 늘 가운데쯤 보이게
  useLayoutEffect(() => {
    const el = bar.current, on = el && el.querySelector("[aria-pressed=true]");
    if (on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [sel]);
  const now = kstDate().slice(0, 7);
  const years = months.length && months[0].year !== months[months.length - 1].year;
  const go = (k) => { if (!month) at.current = window.scrollY; onSel(k); };

  if (month) {
    const first = month.items.filter((x) => x.rank === 1);
    const solo = first.length === 1 ? first[0].e : null;
    return (
      <div ref={box}>
        <div ref={bar} className="chips sc" style={{ position: "relative", marginTop: 10, marginBottom: 8 }}>
          <button type="button" className="chip" onClick={() => onSel(null)}><Icon n="left" s={16} />모든 달</button>
          {months.map((m) => <Chip key={m.key} on={m === month} onClick={() => go(m.key)}>{years && m.year !== months[0].year ? `${m.year % 100}년 ` : ""}{m.month}월{m.bulk ? "까지" : ""} <small>{m.items.length}</small></Chip>)}
        </div>
        {solo && (
          <div className="mhero">
            <BottleThumb c={photo(solo)} h={184} w={128} />
            <div className="g">
              <div className="tiny">{label(month, now, 1)}</div>
              <NameButton e={solo} big onOpen={onOpen} />
              <div className="big">{solo.myScore}</div>
            </div>
          </div>
        )}
        {(solo ? month.items.slice(1) : month.items).map((x) => row(x))}
      </div>
    );
  }
  return (
    <div ref={box}>
      {months.map((m, i) => {
        const top = m.items.filter((x) => x.rank === 1), win = top.slice(0, 3);
        const rest = m.items.slice(top.length, Math.max(top.length, 3)), more = m.items.length - win.length - rest.length;
        return (
          <section key={m.key} className="mo">
            {years && (i === 0 || months[i - 1].year !== m.year) && <div className="yr">{m.year}년</div>}
            <h3 className="mh"><b>{m.month}</b>월{m.bulk ? "까지" : ""}<em>{m.items.length}종{m.key === now ? ", 진행 중" : ""}</em></h3>
            {m.bulk && <div className="tiny" style={{ margin: "-4px 0 8px" }}>앱을 시작하며 예전에 마신 술까지 한꺼번에 적은 달이에요.</div>}
            {win.map(({ e }) => (
              <div key={e.id} className="win">
                <div className="g">
                  <NameButton e={e} onOpen={onOpen} />
                  <span className="scr"><span className="num">{e.myScore}</span>{label(m, now, top.length)}</span>
                </div>
                <BottleThumb c={photo(e)} h={win.length > 1 ? 92 : 124} w={win.length > 1 ? 64 : 86} />
              </div>
            ))}
            {top.length > win.length && <div className="tiny" style={{ padding: "2px 0 6px" }}>같은 점수가 {top.length - win.length}종 더 있어요.</div>}
            {rest.map(({ e, rank }) => (
              <button key={e.id} type="button" className="ln" onClick={() => onOpen(e)}>
                <i>{rank}</i><span className="name">{e.name}</span><b>{e.myScore}</b>
              </button>
            ))}
            {more > 0 && <button type="button" className="btn q s mmore" onClick={() => go(m.key)}>{m.month}월{m.bulk ? "까지" : ""} 전체 보기<Icon n="right" s={15} /></button>}
          </section>
        );
      })}
    </div>
  );
}
function label(m, now, ties) {
  if (ties > 1) return "공동 1위";
  return m.key === now ? "지금까지 1위" : m.bulk ? "1위" : `${m.month}월의 와인`;
}
function NameButton({ e, big, onOpen }) {
  return (
    <button type="button" className="nb" onClick={() => onOpen(e)}>
      <span className={"name" + (big ? " l" : "")}>{e.name}</span>
      {e.nameKo && e.nameKo !== e.name && <span className="ko">{e.nameKo}</span>}
    </button>
  );
}
