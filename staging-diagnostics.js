/* A local-only, opt-in trace. Record fixed categories and protocol counters, never payloads. */
(() => {
  if (!(location.protocol === 'https:' && /^ssg-operate-v2-staging(?:-[a-z0-9]{2,7})?\.web\.app$/.test(location.hostname)) &&
      !(window.SSG_STEP4_EMULATOR === true && location.hostname === ['127','0','0','1'].join('.'))) return;
  if (new URLSearchParams(location.search).get('ssgTrace') !== '1') return;

  const started = performance.now();
  const events = [];
  const controller = new AbortController();
  let observer, timer, active = true, nextFrame = 0, frameStart;
  const round = value => Math.round(value * 10) / 10;
  const time = () => round(performance.now() - started);
  function record(type, fields = {}) {
    if (!active) return;
    events.push({at: time(), type, ...fields});
    if (events.length === 600) stop();
  }
  function stop() {
    active = false;
    controller.abort();
    observer?.disconnect();
    clearTimeout(timer);
    cancelAnimationFrame(nextFrame);
    if (button) button.textContent = 'Download trace';
  }
  function download() {
    stop();
    const blob = new Blob([JSON.stringify({version: 1, events}, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ssg-staging-trace.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  let button;
  document.addEventListener('DOMContentLoaded', () => {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn small';
    button.textContent = active ? 'Stop and download trace' : 'Download trace';
    Object.assign(button.style,{position:'fixed',bottom:'8px',right:'8px',zIndex:'2000'});
    button.addEventListener('click',download);
    document.body.appendChild(button);
  }, {once:true});
  timer = setTimeout(stop, 90000);
  const input = event => event.target.matches?.('#page-editor .seq-title,#page-editor .seq-unified-input');
  for (const type of ['beforeinput','input','compositionstart','compositionupdate','compositionend']) {
    document.addEventListener(type, event => {
      if (!input(event)) return;
      const start = performance.now();
      const mode = /^(?:insertText|insertCompositionText|insertReplacementText|insertFromPaste|insertLineBreak|deleteContentBackward|historyUndo|historyRedo)$/.test(event.inputType)
        ? event.inputType : 'other';
      record(type, {mode, composing: !!event.isComposing, delay: round(Math.max(0,start-event.timeStamp))});
      if (type === 'beforeinput' || type === 'input') {
        queueMicrotask(() => record(type+'Dispatch',{duration:round(performance.now()-start)}));
        if (!nextFrame) {
          frameStart = start;
          const target = event.target;
          nextFrame = requestAnimationFrame(() => {
            nextFrame = 0;
            record('inputFrame',{duration:round(performance.now()-frameStart),detached:!target.isConnected});
          });
        }
      }
    }, {capture:true,signal:controller.signal});
  }
  if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
    observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) record('longTask',{duration:round(entry.duration)});
    });
    observer.observe({type:'longtask'});
  }
  // Only application call sites supply fixed-schema fields; the trace never inspects user values.
  window.SSGStagingTrace = Object.freeze({record,stop,get active(){return active;}});
})();
