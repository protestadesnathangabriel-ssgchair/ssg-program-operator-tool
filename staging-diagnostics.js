/* A local-only, opt-in trace. Record fixed categories and protocol counters, never payloads. */
(() => {
  if (!(location.protocol === 'https:' && /^ssg-operate-v2-staging(?:-[a-z0-9]{2,7})?\.(?:web\.app|firebaseapp\.com)$/.test(location.hostname)) &&
      !(window.SSG_STEP4_EMULATOR === true && location.hostname === ['127','0','0','1'].join('.'))) return;
  const events = [];
  let started, controller, observer, timer, nextFrame = 0, frameStart;
  let panel, startButton, downloadButton, status;
  const round = value => Math.round(value * 10) / 10;
  const time = () => round(performance.now() - started);
  function record(type, fields = {}) {
    if (!controller) return;
    if (performance.now() - started >= 90000) {
      stop();
      return;
    }
    events.push({at: time(), type, ...fields});
    if (events.length === 600) stop();
  }
  function stop() {
    if (!controller) return;
    controller.abort();
    controller = null;
    observer?.disconnect();
    observer = null;
    clearTimeout(timer);
    cancelAnimationFrame(nextFrame);
    nextFrame = 0;
    updateControls();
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
  function updateControls() {
    if (!panel) return;
    startButton.hidden = !!controller;
    downloadButton.hidden = !controller && !events.length;
    downloadButton.textContent = controller ? 'Stop and Download' : 'Download Diagnostic Recording';
    status.textContent = controller ? 'Recording diagnostics' : events.length ? 'Diagnostic recording stopped' : '';
  }

  function mount(container) {
    if (!container) return;
    if (!panel) {
      panel = document.createElement('div');
      panel.className = 'toolbar-left';
      startButton = document.createElement('button');
      downloadButton = document.createElement('button');
      for (const button of [startButton, downloadButton]) {
        button.type = 'button';
        button.className = 'btn';
      }
      startButton.textContent = 'Start Diagnostic Recording';
      startButton.addEventListener('click', start);
      downloadButton.addEventListener('click', download);
      status = document.createElement('span');
      status.className = 'save-status';
      status.setAttribute('role','status');
      panel.append(startButton, downloadButton, status);
      updateControls();
    }
    container.append(panel);
  }

  function reset() {
    stop();
    events.length = 0;
    updateControls();
  }

  function start() {
    if (controller) return;
    events.length = 0;
    started = performance.now();
    controller = new AbortController();
    const {signal} = controller;
    timer = setTimeout(stop, 90000);
    record('recordingStarted');
    updateControls();
    const input = event => event.target.matches?.('#page-editor .seq-title,#page-editor .seq-unified-input');
    for (const type of ['beforeinput','input','compositionstart','compositionupdate','compositionend']) {
      document.addEventListener(type, event => {
        if (!input(event)) return;
        const start = performance.now();
        const mode = /^(?:insertText|insertCompositionText|insertReplacementText|insertFromPaste|insertLineBreak|deleteContentBackward|historyUndo|historyRedo)$/.test(event.inputType)
          ? event.inputType : 'other';
        record(type, {mode, composing: !!event.isComposing, delay: round(Math.max(0,start-event.timeStamp))});
        if (!signal.aborted && (type === 'beforeinput' || type === 'input')) {
          queueMicrotask(() => { if (!signal.aborted) record(type+'Dispatch',{duration:round(performance.now()-start)}); });
          if (!nextFrame) {
            frameStart = start;
            const target = event.target;
            nextFrame = requestAnimationFrame(() => {
              nextFrame = 0;
              record('inputFrame',{duration:round(performance.now()-frameStart),detached:!target.isConnected});
            });
          }
        }
      }, {capture:true,signal});
    }
    if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
      observer = new PerformanceObserver(list => {
        if (signal.aborted) return;
        for (const entry of list.getEntries()) record('longTask',{duration:round(entry.duration)});
      });
      observer.observe({type:'longtask'});
    }
  }
  // Only application call sites supply fixed-schema fields; the trace never inspects user values.
  window.SSGStagingTrace = Object.freeze({mount,record,stop,reset,get active(){return !!controller;}});
})();
