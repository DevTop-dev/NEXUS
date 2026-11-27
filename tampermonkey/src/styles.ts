/** All styles live inside the shadow root; nothing leaks to or from Chess.com. */
export const CSS = `
:host { all: initial !important; }
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
.panel, .launcher { font-family: "DM Sans", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #fff; font-size: 13px; line-height: 1.45; -webkit-font-smoothing: antialiased; }
.panel { position: fixed; z-index: 2147483000; display: flex; flex-direction: column; background: rgba(5,5,5,.96); border: 1px solid #252525; border-radius: 18px; overflow: hidden; backdrop-filter: blur(18px); box-shadow: 0 30px 80px -20px rgba(0,0,0,.85), 0 0 40px -18px rgba(255,255,255,.35), inset 0 1px 0 rgba(255,255,255,.05); animation: in .3s cubic-bezier(.2,.7,.2,1); }
@keyframes in { from { opacity: 0; transform: translateY(8px) scale(.985); } }
@keyframes pulse { 50% { opacity: .3; } }
header { display: flex; align-items: center; gap: 10px; padding: 11px 12px; background: linear-gradient(180deg, #111, #0b0b0b); border-bottom: 1px solid #252525; cursor: move; user-select: none; touch-action: none; }
header svg { filter: drop-shadow(0 0 6px rgba(255,255,255,.45)); flex: none; }
.brand { line-height: 1.15; min-width: 0; }
.brand b { display: block; letter-spacing: .18em; font-size: 12px; white-space: nowrap; }
.brand span { color: #999; font-size: 10px; letter-spacing: .08em; }
.conn { margin-left: auto; display: flex; align-items: center; gap: 6px; color: #999; font-size: 11px; white-space: nowrap; }
.dot { width: 7px; height: 7px; border-radius: 50%; flex: none; border: 1px solid #999; }
.dot.ok { background: #fff; border-color: #fff; box-shadow: 0 0 9px 2px rgba(255,255,255,.6); }
.dot.bad { border-color: #fff; animation: pulse 1.3s infinite; }
button { font: inherit; color: inherit; background: transparent; border: 1px solid #252525; border-radius: 9px; padding: 6px 11px; cursor: pointer; transition: background .16s, border-color .16s, box-shadow .16s, color .16s; }
button:hover:not(:disabled) { background: #1a1a1a; border-color: #3d3d3d; }
button:disabled { opacity: .4; cursor: default; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
button.primary { background: #fff; color: #000; border-color: #fff; font-weight: 600; }
button.primary:hover:not(:disabled) { background: #e8e8e8; box-shadow: 0 0 22px -6px rgba(255,255,255,.7); }
.icon { width: 26px; height: 26px; padding: 0; line-height: 1; flex: none; }
main { flex: 1; min-height: 0; overflow: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; scrollbar-width: thin; scrollbar-color: #333 transparent; }
.card { background: #111; border: 1px solid #252525; border-radius: 13px; padding: 11px 12px; flex: none; }
.card h3 { font-size: 10px; letter-spacing: .18em; text-transform: uppercase; color: #999; margin-bottom: 7px; font-weight: 600; }
.card > button, .card > .notice, .card > label.check:first-of-type { margin-top: 8px; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; flex: none; }
.stat { background: #111; border: 1px solid #252525; border-radius: 12px; padding: 9px 11px; min-width: 0; }
.stat small { display: flex; align-items: center; gap: 6px; color: #999; font-size: 10px; letter-spacing: .12em; text-transform: uppercase; }
.stat strong { display: block; margin-top: 4px; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 4px 0; }
.muted { color: #999; }
.small { font-size: 11px; }
.mono { font-family: ui-monospace, "SF Mono", Consolas, monospace; font-variant-numeric: tabular-nums; }
.break { word-break: break-all; }
.score { font-size: 30px; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.bar { height: 7px; background: #000; border: 1px solid #333; border-radius: 9px; overflow: hidden; margin-top: 6px; }
.bar i { display: block; height: 100%; background: #fff; transition: width .4s ease; }
.line { display: flex; gap: 9px; align-items: baseline; padding: 7px 0; border-top: 1px solid #252525; }
.pill { flex: none; min-width: 54px; text-align: center; border: 1px solid #252525; border-radius: 6px; padding: 1px 5px; font-weight: 600; }
.pill.top, .pill.strong { background: #fff; color: #000; border-color: #fff; }
.grade { border: 1px solid #333; border-radius: 6px; padding: 1px 6px; font-size: 11px; font-weight: 600; }
.grade.strong { background: #fff; color: #000; border-color: #fff; }
.grade.weak { border-style: dashed; border-color: #fff; }
.notice { border: 1px solid #fff; background: #1a1a1a; border-radius: 11px; padding: 9px 11px; flex: none; }
ul { list-style: none; }
li.bullet { padding: 2px 0 2px 13px; position: relative; }
li.bullet::before { content: "—"; position: absolute; left: 0; color: #666; }
input, select { font: inherit; color: #fff; background: #0b0b0b; border: 1px solid #252525; border-radius: 8px; padding: 6px 9px; min-width: 0; color-scheme: dark; }
label.field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; color: #999; font-size: 11px; }
label.check { display: flex; justify-content: space-between; align-items: center; padding: 5px 0; cursor: pointer; }
input[type="checkbox"] { accent-color: #fff; width: 16px; height: 16px; }
nav { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; padding: 8px; background: #0b0b0b; border-top: 1px solid #252525; }
nav button { padding: 7px 2px; font-size: 10.5px; border-color: transparent; color: #999; white-space: nowrap; overflow: hidden; }
nav button[aria-selected="true"] { background: #fff; color: #000; font-weight: 600; box-shadow: 0 0 18px -6px rgba(255,255,255,.8); }
.resize { position: absolute; right: 1px; bottom: 1px; width: 14px; height: 14px; cursor: nwse-resize; touch-action: none; background: linear-gradient(135deg, transparent 55%, #666 56%, transparent 66%, transparent 74%, #666 75%, transparent 85%); }
.panel.min { height: auto !important; }
.panel.min main, .panel.min nav, .panel.min .resize { display: none; }
.launcher { position: fixed; z-index: 2147483000; left: 14px; bottom: 14px; display: flex; align-items: center; gap: 8px; background: #050505; border: 1px solid #333; border-radius: 999px; padding: 8px 14px; font-weight: 600; letter-spacing: .08em; font-size: 11px; box-shadow: 0 8px 30px rgba(0,0,0,.5), 0 0 22px -10px rgba(255,255,255,.6); }
[hidden] { display: none !important; }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;
