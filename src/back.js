// 폰의 '뒤로'가 앱을 끄는 대신 열린 창을 닫게 한다.
// 열린 것(창·탭)을 차곡차곡 쌓고, 쌓인 수만큼 브라우저 기록을 맞춰 둔다.
const { useEffect, useRef } = React;
const stack = [];
let depth = 0, skip = 0, timer = 0;
// 화면 위치는 앱이 직접 되돌린다(탭·월별 TOP). 그냥 두면 뒤로 갈 때 브라우저가 엉뚱한 자리로 옮긴다
try { history.scrollRestoration = "manual"; } catch (e) {}

function sync() {
  timer = 0;
  const want = stack.length;
  while (depth < want) { depth++; history.pushState({ vd: depth }, ""); }
  if (depth > want) { const n = depth - want; depth = want; skip++; history.go(-n); }
}
const plan = () => { if (!timer) timer = setTimeout(sync, 0); };

window.addEventListener("popstate", () => {
  if (skip) { skip--; return; }
  if (!depth) return;
  depth--;
  const top = stack.pop();
  if (top) top.close();
});
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const top = stack[stack.length - 1];
  if (top && top.esc) top.close();
});
// 창을 연 채 새로 고친 경우: 남은 기록을 걷어 낸다
try { const s = history.state; if (s && s.vd) { skip++; history.go(-s.vd); } } catch (e) {}

export function useBackClose(open, close, esc = true) {
  const cb = useRef(close);
  cb.current = close;
  useEffect(() => {
    if (!open) return;
    const item = { esc, close: () => cb.current() };
    stack.push(item);
    plan();
    return () => {
      const i = stack.indexOf(item);
      if (i >= 0) { stack.splice(i, 1); plan(); }
    };
  }, [open]);
}
