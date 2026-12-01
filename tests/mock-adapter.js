/* Playwright serves this only as a test replacement for firebase-adapter.js. */
(() => {
  const role = localStorage.getItem('ssg-test-role') || '';
  const uid = 'synthetic-' + role;
  const key = 'ssg-test-records';
  const read = () => JSON.parse(localStorage.getItem(key) || '{}');
  const fixture = window.__fixtures;
  const guides = () => ({...fixture, ...read()});
  const allowed = new Set(['getGuide', 'getGuides', 'getBootstrap', 'warmupLibraries', 'submitOfficerRequest']);
  function call(method, args) {
    if (role === 'viewer' && !allowed.has(method)) throw new Error('AUTH_FORBIDDEN');
    switch (method) {
      case 'getGuide': return guides()[args[0]];
      case 'getGuides': return Object.values(guides());
      case 'getBootstrap': return {appUrl: location.origin + location.pathname, timezone: 'Asia/Manila'};
      case 'saveGuide': {
        const guide = {...args[0], id: args[0].id || crypto.randomUUID(), updatedAt: new Date().toISOString()};
        localStorage.setItem(key, JSON.stringify({...read(), [guide.id]: guide}));
        return {success: true, guide};
      }
      case 'getCPFCTemplate': return structuredClone(fixture.legacy);
      case 'searchMcgiSongs': return [{id:'test-song', title:'Synthetic song', source:'MCGI Song Database', link:'https://drive.google.com/file/d/synthetic/view', durationSeconds:90}];
      case 'searchMcgiMedia':
      case 'searchProgramAssets': return [
        {id:'test-media',name:'Synthetic media',url:'https://drive.google.com/file/d/synthetic/view',mimeType:'video/mp4',durationSeconds:65},
        {id:'unknown',name:'Unknown duration',url:'https://drive.google.com/file/d/unknown/view',mimeType:'video/mp4'},
        {id:'browser',name:'Browser metadata',url:location.origin+'/synthetic-test.wav',mimeType:'audio/wav'},
        {id:'test-song',name:'Synthetic song',folder:'MCGI Song Database',url:'https://drive.google.com/file/d/song/view',durationSeconds:90}
      ];
      case 'searchMcgiLyrics': return [{id:'lyric',name:'Synthetic lyrics',snippet:'Test verse',content:'Test verse'}];
      case 'getMcgiLyric': return {id:'lyric',name:'Synthetic lyrics',content:'First test verse\nSecond test verse'};
      case 'getOfficerRequests': return [{uid:'request',name:'Synthetic applicant',status:'pending'}];
      case 'listOnlineOperators': return [];
      case 'publishGuideDraft':
        localStorage.setItem('ssg-test-draft:'+args[0].id,JSON.stringify(args[0]));
        return {success:true};
      case 'approveOfficerRequest':
      case 'publishOperatorState':
      case 'markOperatorOffline':
      case 'warmupLibraries': return {success: true};
      default: throw new Error('Unmocked method: ' + method);
    }
  }
  const liveKey=id=>'ssg-test-live:'+id;
  const liveRead=id=>JSON.parse(localStorage.getItem(liveKey(id))||'null');
  function publish(id,state){
    localStorage.setItem(liveKey(id),JSON.stringify(state));
    queueMicrotask(()=>window.dispatchEvent(new CustomEvent('ssg-mock-live',{detail:id})));
  }
  const live={
    async seed(id){
      if(!liveRead(id))publish(id,SSGLiveModel.seed(guides()[id]));
    },
    subscribe(id,next){
      const dispatch=()=>next(liveRead(id),true);
      const changed=event=>{if(event.key===liveKey(id)||event.detail===id)dispatch();};
      addEventListener('storage',changed);
      addEventListener('ssg-mock-live',changed);
      queueMicrotask(dispatch);
      return ()=>{removeEventListener('storage',changed);removeEventListener('ssg-mock-live',changed);};
    },
    async commit(id,batch,actor){
      const result=SSGLiveModel.apply(liveRead(id),batch,actor);
      if(!result.conflict&&!result.duplicate){
        publish(id,result.state);
        localStorage.setItem('ssg-test-draft:'+id,JSON.stringify(SSGLiveModel.guide(result.state)));
      }
      return result;
    },
    async checkpoint(id){return call('saveGuide',[SSGLiveModel.guide(liveRead(id))]).guide;},
    async clock(){return 0;}
  };
  window.SSGFirebase = {
    live,
    onReady: callback => queueMicrotask(() => callback(role ? {uid, email:'test@example.invalid', displayName:'Production Test'} : null)),
    validateCurrentUser: async () => ({success:true, role}),
    signOut: async () => {},
    subscribeGuide: (id, callback) => {queueMicrotask(() => callback(guides()[id]));return () => {};},
    subscribeGuideDraft: (id, callback) => {queueMicrotask(() => callback(null));return () => {};},
    listOnlineOperators: (_id, callback) => {queueMicrotask(() => callback([]));return () => {};},
  };
  window.google = {script: {get run() {
    let success, failure;
    return {
      withSuccessHandler(fn){success=fn;return this;},
      withFailureHandler(fn){failure=fn;return this;},
      apiCall(method,args){Promise.resolve().then(() => call(method,args)).then(success,failure);}
    };
  }}};
})();
