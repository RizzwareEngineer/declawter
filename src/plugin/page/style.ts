export const style = `
.declawter-page {
  --declawter-paper: var(--bg, light-dark(#faf9f7, #0e1015));
  --declawter-raised: var(--bg-elevated, light-dark(#fff, #191c24));
  --declawter-ink: var(--text-strong, light-dark(#211e1a, #f4f4f5));
  --declawter-soft: var(--muted, light-dark(#6e6960, #8b8b94));
  --declawter-card: var(--card, light-dark(#fff, #161920));
  --declawter-body: var(--text, light-dark(#403c35, #bcbcc0));
  --declawter-line: var(--border, light-dark(#e8e4dc, #1e2028));
  --declawter-hair: var(--border-strong, light-dark(#d6d0c5, #2e3040));
  --declawter-fill: var(--secondary, light-dark(#f4f1ec, #191c24));
  --declawter-hover: var(--bg-hover, light-dark(#efebe4, #1f2330));
  --declawter-main: var(--primary, light-dark(#bd4531, #d13c3c));
  --declawter-on-main: var(--primary-foreground, #fff);
  --declawter-pen: var(--accent, light-dark(#bd4531, #ff5c5c));
  --declawter-on-pen: var(--accent-foreground, light-dark(#fff, #0e1015));
  position: relative;
  container: declawter / inline-size;
  max-width: 1120px;
  margin-inline: auto;
  color: var(--declawter-body);
  font: 400 14px/1.5 var(--font-body, system-ui, sans-serif);
  letter-spacing: -.01em;
  overflow-x: clip;
}
.declawter-page *, .declawter-page *::before, .declawter-page *::after { box-sizing: border-box; }
.declawter-page :is(h1, h2, h3, h4, p, ul, ol, dl, dd, pre) { margin: 0; padding: 0; font-size: inherit; font-weight: inherit; }
.declawter-page :is(ul, ol) { list-style: none; }
.declawter-page strong { color: var(--declawter-ink); font-weight: 600; }
.declawter-page :focus-visible { outline: 2px solid var(--declawter-pen); outline-offset: 3px; border-radius: 4px; }
.declawter-page [tabindex="-1"]:focus { outline: none; }
.declawter-fact a { color: inherit; text-decoration-color: var(--declawter-hair); text-underline-offset: 4px; }
.declawter-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.declawter-nav { position: absolute; top: 0; right: 0; z-index: 1; display: flex; gap: 2px; padding: 3px; border: 1px solid var(--declawter-line); border-radius: 12px; background: var(--declawter-fill); }
.declawter-tab { height: 26px; padding: 0 12px; border: 0; border-radius: 9px; background: none; color: var(--declawter-soft); font: inherit; font-size: 12px; font-weight: 550; cursor: pointer; }
.declawter-tab:hover, .declawter-tab[aria-current] { color: var(--declawter-ink); }
.declawter-tab[aria-current] { background: var(--declawter-raised); box-shadow: 0 1px 2px rgb(0 0 0 / .12); }

.declawter-head { padding: 0 320px 20px 0; }
.declawter-headline { color: var(--declawter-ink); font-size: 26px !important; font-weight: 650 !important; line-height: 1.2; letter-spacing: -.03em; text-wrap: balance; }
.declawter-lead { margin-top: 4px !important; max-width: 68ch; color: var(--declawter-soft); font-size: 13px !important; text-wrap: pretty; }
.declawter-lead strong { white-space: nowrap; }
.declawter-accent { color: var(--declawter-pen); }

.declawter-figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); margin-bottom: 28px !important; border: 1px solid var(--declawter-line); border-radius: 14px; background: var(--declawter-card); overflow: hidden; }
.declawter-figure { padding: 14px 18px; box-shadow: -1px 0 0 var(--declawter-line), 0 -1px 0 var(--declawter-line); }
.declawter-figure dt { color: var(--declawter-soft); font-size: 12px; }
.declawter-figure dd { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; min-height: 30px; margin-top: 2px !important; color: var(--declawter-ink); font-size: 16px !important; font-weight: 600 !important; font-variant-numeric: tabular-nums; }
.declawter-tally { display: flex; align-items: center; gap: 14px; }
.declawter-marks { order: 1; display: flex; flex-wrap: wrap; gap: 6px 11px; padding-left: 3px; }
.declawter-five { position: relative; display: flex; gap: 4px; height: 18px; }
.declawter-five i { width: 2px; height: 100%; border-radius: 2px; background: var(--declawter-pen); transform: rotate(2deg); }
.declawter-five i:nth-child(2) { height: 94%; transform: rotate(-3deg); }
.declawter-five i:nth-child(3) { margin-top: 2px; transform: rotate(4deg); }
.declawter-five i:nth-child(4) { height: 97%; transform: rotate(-1deg); }
.declawter-five i:nth-child(5) { position: absolute; left: calc(50% - 1px); top: -3px; height: 24px; transform: rotate(-58deg); }
.declawter-flight { position: absolute; top: 0; left: 0; height: 2.4px; border-radius: 2px; background: var(--declawter-pen); transform-origin: 0 50%; pointer-events: none; }

.declawter-band { padding-bottom: 28px; scroll-margin: 24px; }
.declawter-margin { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; min-height: 30px; margin-bottom: 10px; color: var(--declawter-soft); font-size: 12.5px; }
.declawter-title { color: var(--declawter-ink); font-size: 16px !important; font-weight: 650 !important; line-height: 1.3; letter-spacing: -.02em; overflow-wrap: anywhere; }
.declawter-number { color: var(--declawter-soft); font-weight: 500; }
.declawter-searched { margin-left: auto !important; }
.declawter-all { display: flex; align-items: center; gap: 8px; color: var(--declawter-body); cursor: pointer; }
.declawter-body { border: 1px solid var(--declawter-line); border-radius: 14px; background: var(--declawter-card); }
.declawter-body:not(:has(> .declawter-rows)) { padding: 16px; }
.declawter-body > .declawter-button-quiet { margin: 10px 16px 12px; }
.declawter-empty { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; color: var(--declawter-soft); }

.declawter-row { padding-inline: 16px; border-bottom: 1px solid var(--declawter-line); scroll-margin: 80px; }
.declawter-rows > .declawter-row:last-child { border: 0; }
.declawter-line { display: grid; grid-template-columns: 18px 36px minmax(0, 1fr) auto auto; gap: 4px 14px; align-items: center; min-height: 60px; padding-block: 10px; }
.declawter-tile { display: grid; place-items: center; width: 36px; height: 36px; border: 1px solid var(--declawter-line); border-radius: 10px; background: var(--declawter-fill); color: var(--declawter-soft); font-size: 14px; font-weight: 650; }
.declawter-row-chosen .declawter-tile { border-color: transparent; background: color-mix(in srgb, var(--declawter-pen) 14%, transparent); color: var(--declawter-pen); }
.declawter-main { min-width: 0; }
.declawter-company { display: block; min-width: 0; color: var(--declawter-ink); font-size: 14px !important; font-weight: 600 !important; line-height: 1.4; overflow-wrap: anywhere; }
.declawter-ask { display: block; color: var(--declawter-ink); font-size: 13px; overflow-wrap: anywhere; }
label.declawter-company { cursor: pointer; }
.declawter-ink { position: relative; display: inline-block; max-width: 100%; vertical-align: bottom; }
.declawter-cut { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.declawter-pen { position: absolute; left: -5px; top: calc(50% - 4px); width: calc(100% + 11px); height: 10px; overflow: visible; fill: none; stroke: var(--declawter-pen); stroke-width: 2.4; stroke-linecap: round; clip-path: inset(-4px 102% -4px -4px); transition: clip-path .5s cubic-bezier(.5, 0, .1, 1); pointer-events: none; }
.declawter-pen path { vector-effect: non-scaling-stroke; }
.declawter-row-chosen .declawter-pen, .declawter-row-gone .declawter-pen { clip-path: inset(-4px); }
.declawter-say { display: block; color: var(--declawter-soft); font-size: 12.5px; }
.declawter-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
.declawter-mark { color: var(--declawter-pen); font-weight: 600; }
.declawter-cost { color: var(--declawter-ink); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
.declawter-cost small { color: var(--declawter-soft); font-size: 12px; font-weight: 400; }
.declawter-tools { display: flex; align-items: center; justify-content: flex-end; gap: 4px; min-width: 104px; margin-right: -8px; }
.declawter-turn { width: 32px; height: 32px; padding: 8px; border: 0; background: none; color: var(--declawter-soft); cursor: pointer; }
.declawter-turn svg { display: block; width: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; transition: transform .2s; }
.declawter-turn[aria-expanded="true"] svg { transform: rotate(180deg); }

.declawter-row-waiting .declawter-pen { clip-path: inset(-4px); stroke-dasharray: .1 7; }
.declawter-row-running .declawter-pen { animation: declawter-sweep 2.4s ease-in-out infinite alternate; }
@keyframes declawter-sweep { from { clip-path: inset(-4px 72% -4px -4px); } to { clip-path: inset(-4px -4px -4px 72%); } }
.declawter-row-gone .declawter-company { font-weight: 500 !important; color: var(--declawter-soft); }
.declawter-row-gone .declawter-cost { font-weight: 400; color: var(--declawter-soft); }
.declawter-row-failed .declawter-say, .declawter-row-refused .declawter-say, .declawter-row-needs-person .declawter-say { color: var(--declawter-ink); }

.declawter-tick { appearance: none; flex: none; width: 18px; height: 18px; margin: 0; border: 1.5px solid var(--declawter-hair); border-radius: 5px; background: var(--declawter-raised); cursor: pointer; }
.declawter-tick:hover { border-color: var(--declawter-soft); }
.declawter-tick:is(:checked, :indeterminate) { border-color: var(--declawter-pen); background-color: var(--declawter-pen); }
.declawter-tick:is(:checked, :indeterminate)::after { content: ""; display: block; width: 9px; height: 5px; margin: 3.5px 0 0 3px; border: solid var(--declawter-on-pen); border-width: 0 0 2px 2px; transform: rotate(-45deg); }
.declawter-tick:indeterminate::after { height: 0; border-width: 0 0 2px; margin-top: 6.5px; transform: none; }

.declawter-more { padding: 4px 0 20px 82px; display: grid; gap: 14px; max-width: 720px; }
.declawter-whole { overflow-wrap: anywhere; }
.declawter-row:has(> .declawter-more) .declawter-text { display: block; }
.declawter-row:has(> .declawter-more) .declawter-cut { white-space: normal; }
.declawter-small-title { color: var(--declawter-ink); font-weight: 600 !important; }
.declawter-complaint { padding: 14px 18px !important; border-left: 2px solid var(--declawter-pen); font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.declawter-brokers { max-height: 240px; overflow: auto; padding: 10px 18px !important; border-left: 2px solid var(--declawter-pen); font-size: 13px !important; overflow-wrap: anywhere; }
.declawter-plan { display: grid; gap: 12px; }
.declawter-steps { display: grid; gap: 4px; counter-reset: step; }
.declawter-steps li { display: grid; grid-template-columns: 18px 1fr; counter-increment: step; overflow-wrap: anywhere; }
.declawter-steps li::before { content: counter(step); color: var(--declawter-soft); }
.declawter-facts { display: grid; gap: 4px; font-size: 13px !important; }
.declawter-facts:empty { display: none; }
.declawter-fact { display: grid; grid-template-columns: 96px minmax(0, 1fr); }
.declawter-fact dt { color: var(--declawter-soft); }
.declawter-fact dd { overflow-wrap: anywhere; }
.declawter-warning { color: var(--declawter-ink) !important; padding-left: 12px !important; border-left: 2px solid var(--declawter-pen); }
.declawter-confirm { display: flex; gap: 12px; align-items: flex-start; margin-top: 14px; cursor: pointer; font-weight: 500; }

.declawter-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.declawter-button { display: inline-flex; align-items: center; min-height: 32px; padding: 5px 13px; border: 1px solid transparent; border-radius: 10px; background: none; color: var(--declawter-ink); font: inherit; font-size: 13px; font-weight: 600; line-height: 1.4; text-decoration: none; text-align: left; cursor: pointer; }
.declawter-button:disabled { opacity: .55; cursor: default; }
.declawter-button:is(.declawter-button-main, .declawter-button-ink) { background: var(--declawter-main); color: var(--declawter-on-main); }
.declawter-button:is(.declawter-button-main, .declawter-button-ink):hover:not(:disabled) { filter: brightness(1.08); }
.declawter-button-large { min-height: 40px; padding-inline: 18px; font-size: 14px; }
.declawter-button-plain { border-color: var(--declawter-hair); background: var(--declawter-raised); white-space: nowrap; }
.declawter-button-soft { min-height: 28px; padding: 3px 11px; background: var(--declawter-fill); color: var(--declawter-body); font-size: 12px; white-space: nowrap; }
.declawter-button:is(.declawter-button-plain, .declawter-button-soft):hover:not(:disabled) { background: var(--declawter-hover); color: var(--declawter-ink); }
.declawter-button-quiet { padding: 0; min-height: 0; border: 0; font-size: inherit; font-weight: 500; text-decoration: underline; text-decoration-color: var(--declawter-hair); text-underline-offset: 4px; }
.declawter-button-quiet:hover:not(:disabled) { text-decoration-color: currentColor; }

.declawter-step { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 24px; align-items: center; padding-block: 14px; }
.declawter-step p { color: var(--declawter-soft); overflow-wrap: anywhere; }

.declawter-letter { display: flex; gap: 16px; align-items: center; margin: 12px; padding: 16px; border: 1.5px dashed var(--declawter-hair); border-radius: 10px; }
.declawter-letter > div { flex: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 0 16px; }
.declawter-letter p { flex-basis: 100%; }
.declawter-letter p:not(.declawter-company, .declawter-warning) { color: var(--declawter-soft); font-size: 12.5px !important; }
.declawter-letter .declawter-actions { margin-top: 12px; }
.declawter-letter img { width: 84px; max-height: 110px; object-fit: cover; border-radius: 3px; }
.declawter-letter-reading { border-style: solid; }
.declawter-file { position: relative; }
.declawter-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; font-size: 0; }
.declawter-file:focus-within { outline: 2px solid var(--declawter-pen); outline-offset: 3px; }
.declawter-camera { display: none; }
@media (pointer: coarse) { .declawter-camera { display: inline-flex; } }

.declawter-bar { position: sticky; bottom: 12px; z-index: 2; display: flex; align-items: center; gap: 20px; margin-top: 8px; padding: 10px 10px 10px 18px; border: 1px solid var(--declawter-hair); border-radius: 14px; background: var(--declawter-raised); box-shadow: 0 10px 30px rgb(0 0 0 / .14); }
.declawter-bar p { flex: 1; }
.declawter-drawer { display: grid; grid-template-columns: minmax(0, 1fr); }
.declawter-drawer .declawter-body { padding: 10px 16px; }
.declawter-drawer .declawter-rows { margin: 10px -16px -10px; border-top: 1px solid var(--declawter-line); }

.declawter-review { display: flex; flex-direction: column; max-height: min(82vh, 860px); padding: 28px 28px 0; }
.declawter-review-title { color: var(--declawter-ink); font-size: 20px !important; font-weight: 650 !important; line-height: 1.25; letter-spacing: -.02em; overflow-wrap: anywhere; }
.declawter-review .declawter-lead { margin-top: 6px !important; }
.declawter-review > .declawter-warning { margin-top: 14px; }
.declawter-review > .declawter-rows, .declawter-scroll { flex: 1; min-height: 0; margin: 20px -28px 0 !important; padding-inline: 28px !important; overflow: auto; border-top: 1px solid var(--declawter-hair); }
.declawter-scroll { padding-block: 20px !important; }
.declawter-review-item { padding-block: 20px; border-bottom: 1px solid var(--declawter-hair); }
.declawter-review-item:last-child { border: 0; }
.declawter-plan-title { margin-bottom: 12px !important; color: var(--declawter-soft); overflow-wrap: anywhere; }
.declawter-review-end { display: flex; align-items: center; gap: 18px; margin-inline: -28px; padding: 14px 28px; border-top: 1px solid var(--declawter-hair); }
.declawter-review-end p { flex: 1; font-size: 13px !important; }

.declawter-start .declawter-head { padding: 0; }
.declawter-start .declawter-band:last-child .declawter-body { padding: 0; border: 0; background: none; }
.declawter-start .declawter-band:last-child .declawter-margin { display: none; }
.declawter-start > .declawter-lead { padding-bottom: 24px; }
.declawter-struck .declawter-pen { height: .3em; top: calc(50% - .06em); stroke-width: 3; clip-path: inset(-9px); animation: declawter-draw .9s .5s cubic-bezier(.5, 0, .1, 1) backwards; }
@keyframes declawter-draw { from { clip-path: inset(-9px 102% -9px -9px); } }
.declawter-choice { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 14px; padding: 16px; border-bottom: 1px solid var(--declawter-line); }
.declawter-choice > .declawter-tick { align-self: start; margin-top: 1px; }
.declawter-choice .declawter-plan { margin-top: 8px; }
.declawter-choice:last-child { border: 0; }
.declawter-choice .declawter-steps li { display: list-item; color: var(--declawter-soft); }
.declawter-choice .declawter-steps li::before { content: none; }
.declawter-choice .declawter-plan { gap: 6px; }
.declawter-choice .declawter-facts { display: flex; flex-wrap: wrap; gap: 2px 28px; }
.declawter-choice .declawter-fact { display: flex; gap: 8px; }
.declawter-fields { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 18px 16px; }
.declawter-field { grid-column: span 3; display: grid; gap: 5px; font-size: 13px; }
.declawter-field-street-address { grid-column: span 6; }
.declawter-field-city, .declawter-field-state, .declawter-field-zip-code { grid-column: span 2; }
.declawter-field input { width: 100%; height: 38px; padding: 0 12px; border: 1px solid var(--declawter-hair); border-radius: 10px; background: var(--declawter-raised); color: var(--declawter-ink); font: inherit; font-size: 16px; }

.declawter-seal { display: flex; }
.declawter-seal::before { content: ""; flex: none; width: 10px; height: 5px; margin: 6px 9px 0 1px; border: solid var(--declawter-ink); border-width: 0 0 1.8px 1.8px; transform: rotate(-45deg); }
.declawter-seal-open { color: var(--declawter-pen); }
.declawter-seal-open::before { height: 0; border-width: 0 0 2px; border-color: currentColor; transform: none; }
.declawter-outcome { overflow-wrap: anywhere; }
.declawter-outcome b, .declawter-verdict b { font-weight: 600; }
.declawter-places { margin-block: 18px !important; }
.declawter-place { display: grid; grid-template-columns: minmax(0, 5fr) minmax(90px, 4fr) minmax(0, 6fr); gap: 16px; align-items: stretch; font-size: 14px; }
.declawter-host { padding-block: 8px; font-family: var(--mono, ui-monospace, monospace); font-size: 13px; overflow-wrap: anywhere; }
.declawter-verdict { padding-block: 8px; }
.declawter-verdict small { display: block; font-size: 13px; color: var(--declawter-soft); }
.declawter-path { position: relative; min-height: 36px; background: linear-gradient(var(--declawter-soft), var(--declawter-soft)) no-repeat 0 18px / 100% 1px; }
.declawter-path::before { content: ""; position: absolute; left: 60%; top: 0; bottom: 0; width: 5px; background: linear-gradient(var(--declawter-ink) 11px, transparent 11px 25px, var(--declawter-ink) 25px); }
.declawter-path::after { content: ""; position: absolute; right: 0; top: 15px; width: 7px; height: 7px; border: solid var(--declawter-soft); border-width: 1px 1px 0 0; transform: rotate(45deg); }
.declawter-place-blocked .declawter-path { background: linear-gradient(var(--declawter-pen), var(--declawter-pen)) no-repeat 0 17px / 60% 2px; }
.declawter-place-blocked .declawter-path::before { background: var(--declawter-ink); }
.declawter-place-blocked .declawter-path::after { right: auto; left: calc(60% - 11px); top: 13px; width: 10px; height: 10px; border: 0; background: linear-gradient(45deg, transparent 43%, var(--declawter-pen) 43% 57%, transparent 57%), linear-gradient(-45deg, transparent 43%, var(--declawter-pen) 43% 57%, transparent 57%); transform: none; }
.declawter-place-blocked :is(.declawter-verdict b, .declawter-host) { color: var(--declawter-pen); }
.declawter-requests { max-height: 340px; margin-top: 16px !important; overflow: auto; font: 13px/1.6 var(--mono, ui-monospace, monospace); }
.declawter-requests li { display: grid; grid-template-columns: 76px 64px minmax(0, 1fr) auto; gap: 8px; }
.declawter-requests time { color: var(--declawter-soft); }
.declawter-request-blocked :not(time) { color: var(--declawter-pen); }
.declawter-target { overflow-wrap: anywhere; }
.declawter-picture { display: block; width: 100%; border: 1px solid var(--declawter-hair); border-radius: 6px; }

.declawter-notice { padding: 10px 14px !important; border: 1px solid var(--declawter-pen); border-radius: 8px; }

@container declawter (width < 760px) {
  .declawter-nav { position: static; width: max-content; max-width: 100%; margin-bottom: 18px; }
  .declawter-head { padding-right: 0; }
}
@container declawter (width < 620px) {
  .declawter-headline { font-size: 22px !important; }
  .declawter-figures { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .declawter-figure { padding: 12px 14px; }
  .declawter-figure dd { font-size: 14px !important; }
  .declawter-searched { flex: 1 1 60%; margin-left: 0 !important; }
  .declawter-title:has(+ .declawter-searched) { flex-basis: 100%; }
  .declawter-row { padding-inline: 12px; }
  .declawter-line { grid-template-columns: 18px 32px minmax(0, 1fr) auto; gap: 2px 10px; }
  .declawter-tile { width: 32px; height: 32px; }
  .declawter-main { grid-row: 1 / 3; grid-column: 3; }
  .declawter-line > :is(.declawter-tick, .declawter-no-tick, .declawter-tile) { grid-row: 1 / 3; }
  .declawter-cost { grid-column: 4; grid-row: 1; }
  .declawter-tools { grid-column: 4; grid-row: 2; min-width: 0; }
  .declawter-line:has(.declawter-cost:empty) .declawter-tools { grid-row: 1 / 3; }
  .declawter-row:not(.declawter-row-kept) .declawter-tools .declawter-button { display: none; }
  .declawter-more { padding-left: 0; }
  .declawter-step { grid-template-columns: minmax(0, 1fr); }
  .declawter-field, .declawter-field-birth-date { grid-column: span 6; }
  .declawter-field-state, .declawter-field-zip-code { grid-column: span 3; }
  .declawter-review { padding: 20px 18px 0; }
  .declawter-review > .declawter-rows, .declawter-scroll { margin-inline: -18px !important; padding-inline: 18px !important; }
  .declawter-review-end { margin-inline: -18px; padding-inline: 18px; flex-wrap: wrap; justify-content: flex-end; }
  .declawter-review-end p:not(:empty) { flex-basis: 100%; }
  .declawter-place { grid-template-columns: 64px minmax(0, 1fr); gap: 0 14px; }
  .declawter-path { grid-row: 1 / 3; grid-column: 1; }
  .declawter-host { grid-column: 2; padding-bottom: 0; }
  .declawter-verdict { grid-column: 2; padding-top: 0; }
  .declawter-requests li { grid-template-columns: 70px minmax(0, 1fr); }
  .declawter-requests .declawter-target { grid-column: 1 / -1; }
}
@media (prefers-reduced-motion: reduce) {
  .declawter-page *, .declawter-page *::before { animation: none !important; transition: none !important; }
}
`;
