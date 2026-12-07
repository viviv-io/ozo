// The Live link demo page (/api/livelink/demo): the link on its own, with no build step. Shows what Live sends and
// plays a few chords back into the device's track. Same-origin requests only.
export const DEMO_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Live link</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root { color-scheme: dark; font: 14px/1.4 system-ui, sans-serif; }
  body { margin: 0; padding: 20px; background: #0d0d12; color: #e6e6ee; }
  h1 { font-size: 16px; margin: 0 0 12px; }
  .chip { display: inline-block; padding: 3px 10px; border-radius: 99px; background: #23232d; }
  .chip.on { background: #1f3b2c; color: #9ff0c0; }
  .grid { display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; margin: 16px 0; }
  .beats { display: flex; gap: 6px; margin: 10px 0; }
  .beats span { width: 26px; height: 26px; border-radius: 6px; background: #23232d; }
  .beats span.on { background: #8f7cff; }
  .meter { height: 8px; background: #23232d; border-radius: 4px; overflow: hidden; margin: 4px 0; width: 300px; }
  .meter i { display: block; height: 100%; background: #6fd3a0; width: 0; }
  button { background: #2b2b38; color: inherit; border: 1px solid #3a3a4a; border-radius: 6px; padding: 8px 12px; margin: 0 6px 6px 0; cursor: pointer; }
  small { color: #8a8a9a; }
</style></head><body>
<h1>Live link</h1>
<span id="chip" class="chip">Live not linked</span>
<div class="beats" id="beats"></div>
<div class="meter"><i id="ml"></i></div><div class="meter"><i id="mr"></i></div>
<div class="grid" id="grid"></div>
<p>Play into the device's track (needs Receive on in the device):</p>
<div id="pads"></div>
<button id="panic">All notes off</button>
<p><small>Put the ozo Link device on a MIDI track in Live. It talks to ozo over UDP on this machine only; the port is in the device and in ozo's settings (liveLink.port).</small></p>
<script>
const $ = (id) => document.getElementById(id);
let snap = null, at = 0;
const beatsEl = $('beats');
const CHORDS = { 'Bm': [59, 62, 66], 'G': [55, 59, 62], 'Em': [52, 55, 59], 'F#': [54, 58, 61] };
for (const [name, notes] of Object.entries(CHORDS)) {
  const b = document.createElement('button'); b.textContent = name;
  b.onclick = () => fetch('/api/livelink/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: notes.map((p) => ({ pitch: p, velocity: 100, ms: 900 })) }) });
  $('pads').appendChild(b);
}
$('panic').onclick = () => fetch('/api/livelink/panic', { method: 'POST' });
const es = new EventSource('/api/livelink/stream');
es.onmessage = (e) => { snap = JSON.parse(e.data); at = performance.now(); draw(); };
function draw() {
  if (!snap) return;
  const st = snap.state;
  $('chip').textContent = snap.linked ? 'Live linked · ' + Math.round(st.tempo * 100) / 100 + ' bpm' + (st.playing ? '' : ' · stopped') : (snap.error || 'Live not linked (listening on UDP ' + snap.port + ')');
  $('chip').className = 'chip' + (snap.linked ? ' on' : '');
  $('ml').style.width = Math.round(st.level[0] * 100) + '%';
  $('mr').style.width = Math.round(st.level[1] * 100) + '%';
  const rows = [['Playing', st.playing ? 'yes' : 'no'], ['Beat', st.beat.toFixed(2)], ['Signature', st.sig.join('/')], ['Scene', st.scene || '-'], ['Clip playing', st.clip || '-'], ['Clip selected', st.selected || '-'], ['Track', st.track || '-']];
  $('grid').innerHTML = rows.map(([k, v]) => '<b>' + k + '</b><span></span>').join('');
  [...$('grid').querySelectorAll('span')].forEach((s, i) => { s.textContent = rows[i][1]; });
}
function frame() {
  if (snap) {
    const st = snap.state, n = st.sig[0];
    const beat = st.playing ? st.beat + ((performance.now() - at) / 60000) * st.tempo : st.beat;
    if (beatsEl.children.length !== n) { beatsEl.innerHTML = ''; for (let i = 0; i < n; i++) beatsEl.appendChild(document.createElement('span')); }
    const k = Math.floor(((beat % n) + n) % n);
    [...beatsEl.children].forEach((s, i) => s.className = i === k && snap.linked ? 'on' : '');
  }
  requestAnimationFrame(frame);
}
frame();
</script></body></html>`;
