export function libraryFixtures(origin){
  const url=origin+'/video-backgrounds/Sky.mp4';
  const lyrics=['A NEW DAY BEGINS','WE SING TOGETHER','',...Array.from({length:36},(_,index)=>
    'REHEARSAL VERSE '+(index+2)+'\nFOLLOW THE NEXT LINE\n')].join('\n');
  return {
    'mediaLibrary/stage-media-v2':{title:'Synthetic Café Video',name:'Synthetic Café Video',
      searchText:'synthetic café video',searchTerms:['synthetic','cafe','video'],
      duration:'1:02',url,link:url,mimeType:'video/mp4',mediaType:'video/mp4',folder:'Staging only'},
    'mediaLibrary/stage-legacy-video-v2':{name:'Synthetic Legacy Film',searchText:'synthetic legacy film',
      searchTerms:['synthetic','legacy','film'],link:url,mediaType:'video/mp4'},
    'songLibrary/stage-song-v2':{title:'Synthetic Harmony Song',name:'Synthetic Harmony Song',
      searchText:'synthetic harmony song',searchTerms:['synthetic','harmony','song'],
      durationSeconds:45,url,link:url,mimeType:'video/mp4',mediaType:'video/mp4',source:'Synthetic staging fixture'},
    'lyricsLibrary/stage-lyrics-v2':{title:'Synthetic Harmony Lyrics',name:'Synthetic Harmony Lyrics',
      version:'Staging verse version',content:lyrics,searchText:'synthetic harmony lyrics a new day begins',
      searchTerms:['synthetic','harmony','lyrics','new','day','begins']}
  };
}
