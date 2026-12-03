(() => {
  const panel = document.getElementById('video');
  if (!panel || document.getElementById('ttrTimeline')) return;
  const section = document.createElement('div');
  section.id = 'ttrTimeline';
  section.className = 'control-card';
  section.innerHTML = `
    <h3>🎬 Multi-clip timeline</h3>
    <p class="note">Add several videos, trim each section, split clips, change their order, then preview or export the complete sequence.</p>
    <input id="timelineFiles" class="field" type="file" accept="video/*" multiple>
    <div id="timelineList" aria-live="polite"><p class="note">Your clips will appear here in editing order.</p></div>
    <div id="timelineVisual" style="margin:14px 0;padding:12px;border:1px solid #333;border-radius:14px;background:#101010">
      <strong>Visual timeline</strong><div id="timelineTracks" style="display:flex;gap:8px;overflow-x:auto;padding:12px 0;min-height:92px"></div>
      <label for="timelineScrub" class="note">Timeline playhead</label><input id="timelineScrub" type="range" min="0" max="0" step=".1" value="0" style="width:100%" disabled><div id="timelineClock" class="note">00:00 / 00:00</div>
    </div>
    <div id="timelineAudioPanel" style="margin:14px 0;padding:12px;border:1px solid #333;border-radius:14px;background:#101010">
      <strong>🎵 Audio track</strong>
      <p class="note">Add background music or a voice recording to play over your video sequence.</p>
      <input id="timelineAudioFile" class="field" type="file" accept="audio/*">
      <div id="timelineAudioName" class="note">No audio track added yet.</div>
      <label for="timelineAudioVolume" class="note">Music volume</label>
      <input id="timelineAudioVolume" type="range" min="0" max="1" step=".05" value=".65" style="width:100%">
      <button id="timelineAudioRemove" class="secondary" type="button" disabled>Remove audio</button>
      <audio id="timelineAudio" preload="auto" style="display:none"></audio>
    </div>
    <div id="timelineVoicePanel" style="margin:14px 0;padding:12px;border:1px solid #333;border-radius:14px;background:#101010">
      <strong>🎙️ Voiceover recording</strong>
      <p class="note">Record your voice using your microphone. Your voiceover will play from the beginning alongside the video and music.</p>
      <div class="controls">
        <button id="voiceRecord" class="gold" type="button">● Record voiceover</button>
        <button id="voiceStop" class="secondary" type="button" disabled>Stop recording</button>
        <button id="voiceRemove" class="secondary" type="button" disabled>Remove voiceover</button>
      </div>
      <div id="voiceStatus" class="note" aria-live="polite">No voiceover recorded yet.</div>
      <label for="voiceVolume" class="note">Voiceover volume</label>
      <input id="voiceVolume" type="range" min="0" max="1" step=".05" value="1" style="width:100%">
      <audio id="timelineVoice" preload="auto" style="display:none"></audio>
    </div>
    <div class="stage" style="display:flex;align-items:center;justify-content:center;min-height:240px;height:auto;aspect-ratio:auto;margin-top:12px;background:#000">
      <video id="timelinePreview" playsinline controls class="hidden" style="display:block;width:auto;height:auto;max-width:100%;max-height:70vh;object-fit:contain;background:#000"></video>
      <div id="timelineEmpty" class="empty">Import videos to build your timeline.</div>
    </div>
    <div class="controls">
      <button id="timelinePlay" class="gold" disabled>▶ Preview sequence</button>
      <button id="timelineStop" class="secondary" disabled>Stop</button>
      <button id="timelineExport" class="secondary" disabled>Export timeline</button>
    </div>
    <div id="timelineStatus" class="status" aria-live="polite"></div>
    <a id="timelineDownload" class="gold hidden" download="ttr-edited-timeline.webm">Save finished timeline</a>
    <p class="note">Export is created as a WebM video. Keep this page open until the export finishes. Audio from the video clips is included where the browser supports audio capture.</p>
  `;
  const oldStage = panel.querySelector('.stage');
  panel.insertBefore(section, oldStage || panel.firstChild);
  const $ = id => document.getElementById(id);
  let clips = [], urls = [], activeIndex = 0, playing = false, exporting = false;
  const video = $('timelinePreview');
  let audioContext = null, audioDestination = null, mediaSource = null, musicSource = null, voiceSource = null, exportRecorder = null, exportChunks = [], raf = 0, musicUrl = null, voiceUrl = null, micStream = null, voiceRecorder = null, voiceChunks = [];
  const music = $('timelineAudio');
  const voice = $('timelineVoice');
  const status = msg => $('timelineStatus').textContent = msg;
  function addFile(file) {
    if (!file.type.startsWith('video/')) return;
    const url = URL.createObjectURL(file); urls.push(url);
    const clip = { id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()), file, url, start: 0, end: null, duration: 0, thumbs: [] };
    clips.push(clip);
    const temp = document.createElement('video');
    temp.preload = 'metadata'; temp.src = url;
    temp.onloadedmetadata = () => { clip.duration = Number.isFinite(temp.duration) ? temp.duration : 0; clip.end = clip.duration; makeThumbnails(clip); render(); };
  }
  function makeThumbnails(clip) {
    if (clip.thumbs.length || !clip.duration) return;
    const source = document.createElement('video'); source.muted = true; source.preload = 'auto'; source.src = clip.url;
    const times = [0.12, 0.5, 0.88].map(p => Math.min(Math.max(0.05, clip.duration * p), Math.max(0.05, clip.duration - 0.05)));
    let index = 0;
    const capture = () => {
      if (index >= times.length) { source.remove(); renderVisual(); return; }
      source.currentTime = times[index];
    };
    source.onseeked = () => {
      try { const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90; canvas.getContext('2d').drawImage(source,0,0,160,90); clip.thumbs[index] = canvas.toDataURL('image/jpeg',0.65); } catch(e) {}
      index++; capture();
    };
    source.onloadedmetadata = capture; source.onerror = () => source.remove();
  }
  function formatTime(value) {
    value = Math.max(0, Math.floor(value || 0));
    return String(Math.floor(value/60)).padStart(2,'0') + ':' + String(value%60).padStart(2,'0');
  }
  function totalDuration() { return clips.reduce((sum,c)=>sum+Math.max(0,(c.end||0)-c.start),0); }
  function renderVisual() {
    const track = $('timelineTracks'); if (!track) return;
    track.innerHTML = '';
    clips.forEach((clip,i) => {
      const tile = document.createElement('button'); tile.type='button'; tile.className='secondary';
      tile.style.cssText='flex:0 0 auto;width:190px;min-height:78px;padding:7px;border:1px solid #555;border-radius:10px;text-align:left;background:#202020;color:#fff;overflow:hidden';
      tile.title='Preview clip '+(i+1);
      const strip=document.createElement('div'); strip.style.cssText='display:flex;gap:3px;height:54px;overflow:hidden;border-radius:6px;background:#080808';
      (clip.thumbs.length ? clip.thumbs : []).forEach(src=>{const img=document.createElement('img');img.src=src;img.style.cssText='width:33.33%;height:54px;object-fit:cover';strip.append(img);});
      if (!clip.thumbs.length) { const placeholder=document.createElement('span');placeholder.textContent='🎞';placeholder.style.cssText='margin:auto;font-size:24px';strip.append(placeholder); }
      const caption=document.createElement('small');caption.textContent=(i+1)+'. '+formatTime(clip.end-clip.start);caption.style.cssText='display:block;margin-top:5px;white-space:nowrap';
      tile.append(strip,caption); tile.onclick=()=>{video.pause();loadClip(i);const go=()=>{video.currentTime=clip.start;video.play().catch(()=>{});};if(video.readyState>=1)go();else video.onloadedmetadata=go;};
      track.append(tile);
    });
    const scrub=$('timelineScrub'), total=totalDuration(); scrub.max=String(total);scrub.disabled=!clips.length;
    $('timelineClock').textContent=formatTime(Number(scrub.value))+ ' / '+formatTime(total);
  }
  function seekTimeline(value) {
    let remaining=Math.max(0,Number(value)||0), index=0;
    while(index<clips.length-1 && remaining>(clips[index].end-clips[index].start)){remaining-=clips[index].end-clips[index].start;index++;}
    const clip=clips[index]; if(!clip)return;
    video.pause(); loadClip(index);
    const target=Math.min(clip.end,clip.start+remaining);
    const seek=()=>{video.currentTime=target;};
    if(video.readyState>=1)seek();else video.onloadedmetadata=seek;
    $('timelineClock').textContent=formatTime(Number(value))+' / '+formatTime(totalDuration());
  }
  function render() {
    const host = $('timelineList'); host.innerHTML = '';
    if (!clips.length) { host.innerHTML = '<p class="note">Your clips will appear here in editing order.</p>'; }
    clips.forEach((clip, i) => {
      const card = document.createElement('div'); card.className = 'control-card'; card.style.margin = '10px 0';
      const heading = document.createElement('strong'); heading.textContent = (i + 1) + '. ' + clip.file.name;
      const meta = document.createElement('p'); meta.className = 'note'; meta.textContent = 'Trim range: ' + clip.start.toFixed(1) + 's – ' + (clip.end ?? 0).toFixed(1) + 's';
      const fields = document.createElement('div'); fields.style.display = 'grid'; fields.style.gridTemplateColumns = '1fr 1fr'; fields.style.gap = '8px';
      const start = document.createElement('input'); start.className = 'field'; start.type = 'number'; start.min = '0'; start.step = '.1'; start.value = clip.start; start.setAttribute('aria-label','Start time in seconds');
      const end = document.createElement('input'); end.className = 'field'; end.type = 'number'; end.min = '0'; end.step = '.1'; end.value = clip.end ?? 0; end.setAttribute('aria-label','End time in seconds');
      start.placeholder = 'Start seconds'; end.placeholder = 'End seconds';
      start.onchange = () => { clip.start = Math.max(0, Math.min(Number(start.value)||0, (clip.end||0)-.1)); render(); };
      end.onchange = () => { clip.end = Math.max(clip.start+.1, Math.min(Number(end.value)||0, clip.duration||Number(end.value)||0)); render(); };
      fields.append(start,end);
      const actions = document.createElement('div'); actions.className = 'controls';
      const make = (label, fn, disabled=false) => { const b=document.createElement('button'); b.className='secondary'; b.textContent=label; b.disabled=disabled; b.onclick=fn; return b; };
      actions.append(
        make('↑ Move up',()=>{if(i){[clips[i-1],clips[i]]=[clips[i],clips[i-1]];render()}},i===0),
        make('↓ Move down',()=>{if(i<clips.length-1){[clips[i+1],clips[i]]=[clips[i],clips[i+1]];render()}},i===clips.length-1),
        make('Split at midpoint',()=>{const mid=(clip.start+clip.end)/2;if(mid-clip.start<.1||clip.end-mid<.1){status('This clip is too short to split.');return}const second={...clip,id:String(Date.now()+Math.random()),start:mid};clip.end=mid;clips.splice(i+1,0,second);render();status('Clip split into two timeline sections.')}),
        make('Remove',()=>{clips.splice(i,1);render();status('Clip removed from timeline.')})
      );
      card.append(heading,meta,fields,actions); host.append(card);
    });
    const ready = clips.length>0 && clips.every(c=>Number.isFinite(c.end)&&c.end>c.start);
    $('timelinePlay').disabled = !ready; $('timelineExport').disabled = !ready || exporting;
    $('timelineStop').disabled = !playing && !exporting;
    renderVisual();
    if (ready) { $('timelineEmpty').classList.add('hidden'); video.classList.remove('hidden'); }
    else { $('timelineEmpty').classList.remove('hidden'); video.classList.add('hidden'); }
  }
  function loadClip(index, seek=true) {
    activeIndex=index; const c=clips[index]; if(!c)return;
    if(video.src!==c.url){video.src=c.url;video.load();}
    const go=()=>{if(seek)video.currentTime=c.start;};
    if(video.readyState>=1)go();else video.onloadedmetadata=go;
  }
  function stopSequence() {
    playing=false; exporting=false; video.pause(); music.pause(); music.currentTime=0; voice.pause(); voice.currentTime=0; cancelAnimationFrame(raf);
    if(exportRecorder && exportRecorder.state==='recording') exportRecorder.stop();
    $('timelinePlay').disabled=!clips.length; $('timelineExport').disabled=!clips.length;
    $('timelineStop').disabled=true;
  }
  async function playSequence() {
    if(!clips.length)return; stopSequence(); playing=true; $('timelineStop').disabled=false;
    let index=0;
    const next=async()=>{
      if(!playing)return;
      if(index>=clips.length){stopSequence();status('Timeline preview finished.');return}
      const c=clips[index++];loadClip(index-1);
      const ready=()=>{if(!playing)return;video.currentTime=c.start;video.play().catch(()=>status('Press Play on the preview to allow playback.'));};
      if(video.readyState>=1)ready();else video.onloadedmetadata=ready;
      video.ontimeupdate=()=>{if(playing && video.currentTime>=c.end-.04){video.pause();next();}};
      video.onended=()=>{if(playing)next();};
    };
    if (music.src) { music.currentTime=0; music.volume=Number($('timelineAudioVolume').value); music.play().catch(()=>{}); }
    if (voice.src) { voice.currentTime=0; voice.volume=Number($('voiceVolume').value); voice.play().catch(()=>{}); }
    status('Playing your clips with the audio track…'); await next();
  }
  function setupAudio() {
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC) return null;
    if(!audioContext){audioContext=new AC();audioDestination=audioContext.createMediaStreamDestination();mediaSource=audioContext.createMediaElementSource(video);mediaSource.connect(audioDestination);mediaSource.connect(audioContext.destination);}
    if(music.src && !musicSource){musicSource=audioContext.createMediaElementSource(music);musicSource.connect(audioDestination);musicSource.connect(audioContext.destination);}
    if(voice.src && !voiceSource){voiceSource=audioContext.createMediaElementSource(voice);voiceSource.connect(audioDestination);voiceSource.connect(audioContext.destination);}
    return audioDestination;
  }
  async function exportSequence() {
    if(!clips.length||exporting)return;
    if(!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream){status('Timeline export is not supported in this browser. Try Chrome.');return;}
    stopSequence(); exporting=true; playing=true;
    const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#000';ctx.fillRect(0,0,canvas.width,canvas.height);
    const stream=canvas.captureStream(30);
    const audio=setupAudio();
    if(audio){try{await audioContext.resume();audio.stream.getAudioTracks().forEach(t=>stream.addTrack(t));}catch(e){}}
    if(music.src){music.pause();music.currentTime=0;music.volume=Number($('timelineAudioVolume').value);}
    if(voice.src){voice.pause();voice.currentTime=0;voice.volume=Number($('voiceVolume').value);}
    exportChunks=[];
    const mime=['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
    try{exportRecorder=new MediaRecorder(stream,mime?{mimeType:mime}:{});}catch(e){status('Could not start export: '+e.message);stream.getTracks().forEach(t=>t.stop());stopSequence();return;}
    exportRecorder.ondataavailable=e=>{if(e.data.size)exportChunks.push(e.data);};
    exportRecorder.onstop=()=>{
      const blob=new Blob(exportChunks,{type:exportRecorder.mimeType||'video/webm'});
      const url=URL.createObjectURL(blob);$('timelineDownload').href=url;$('timelineDownload').classList.remove('hidden');
      stream.getTracks().forEach(t=>t.stop()); playing=false;exporting=false;$('timelineStop').disabled=true;$('timelinePlay').disabled=false;$('timelineExport').disabled=false;
      status('Export complete. Save your edited timeline below.');
    };
    exportRecorder.start();
    let index=0, frameCount=0;
    const draw=()=>{
      if(!exporting)return;
      if(video.readyState>=2){ctx.fillStyle='#000';ctx.fillRect(0,0,canvas.width,canvas.height);const scale=Math.min(canvas.width/video.videoWidth,canvas.height/video.videoHeight);const w=video.videoWidth*scale,h=video.videoHeight*scale;ctx.drawImage(video,(canvas.width-w)/2,(canvas.height-h)/2,w,h);}
      raf=requestAnimationFrame(draw);
    }; draw();
    const advance=()=>{
      if(!exporting)return;
      if(index>=clips.length){stopSequence();return;}
      const c=clips[index++];loadClip(index-1);
      const begin=()=>{if(!exporting)return;video.currentTime=c.start;video.play().catch(()=>{status('Playback was blocked. Tap Preview sequence once, then try Export again.');stopSequence();});};
      if(video.readyState>=1)begin();else video.onloadedmetadata=begin;
      video.ontimeupdate=()=>{if(exporting&&video.currentTime>=c.end-.04){video.pause();advance();}};
      video.onended=()=>{if(exporting)advance();};
    };
    status('Exporting all timeline clips… Keep this page open.');
    if(music.src) music.play().catch(()=>status('Browser blocked the music track. Start preview once, then try export again.'));
    if(voice.src) voice.play().catch(()=>status('Browser blocked the voiceover. Start preview once, then try export again.'));
    advance();
  }
  $('timelineAudioFile').addEventListener('change',e=>{
    const file=e.target.files && e.target.files[0]; if(!file)return;
    if(musicUrl)URL.revokeObjectURL(musicUrl);
    musicUrl=URL.createObjectURL(file); music.src=musicUrl; music.load();
    $('timelineAudioName').textContent='Audio track: '+file.name;
    $('timelineAudioRemove').disabled=false;
    if(musicSource){try{musicSource.disconnect();}catch(err){} musicSource=null;}
    status('Audio track added. It will play with the video sequence and be included in export.'); e.target.value='';
  });
  $('timelineAudioVolume').addEventListener('input',e=>{music.volume=Number(e.target.value);});
  $('voiceVolume').addEventListener('input',e=>{voice.volume=Number(e.target.value);});
  $('voiceRecord').addEventListener('click', async ()=>{
    if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder){
      $('voiceStatus').textContent='Voice recording is not supported here. Open this page in Chrome and allow microphone access.'; return;
    }
    try {
      micStream=await navigator.mediaDevices.getUserMedia({audio:true});
      voiceChunks=[];
      const options={};
      if(MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) options.mimeType='audio/webm;codecs=opus';
      voiceRecorder=new MediaRecorder(micStream,options);
      voiceRecorder.ondataavailable=e=>{if(e.data.size)voiceChunks.push(e.data);};
      voiceRecorder.onstop=()=>{
        const blob=new Blob(voiceChunks,{type:voiceRecorder.mimeType||'audio/webm'});
        if(voiceUrl)URL.revokeObjectURL(voiceUrl);
        voiceUrl=URL.createObjectURL(blob); voice.src=voiceUrl; voice.load();
        if(voiceSource){try{voiceSource.disconnect();}catch(err){}voiceSource=null;}
        $('voiceStatus').textContent='Voiceover ready. It will play from the beginning with your video and music.';
        $('voiceRemove').disabled=false;
        if(micStream)micStream.getTracks().forEach(t=>t.stop());
        micStream=null;
      };
      voiceRecorder.start();
      $('voiceRecord').disabled=true;$('voiceStop').disabled=false;
      $('voiceStatus').textContent='Recording… Speak clearly into your microphone.';
    } catch(err) {
      $('voiceStatus').textContent='Microphone access failed: '+(err.message||'Please allow microphone access in your browser settings.');
      if(micStream)micStream.getTracks().forEach(t=>t.stop());
      micStream=null;
    }
  });
  $('voiceStop').addEventListener('click',()=>{
    if(voiceRecorder && voiceRecorder.state==='recording')voiceRecorder.stop();
    $('voiceRecord').disabled=false;$('voiceStop').disabled=true;
  });
  $('voiceRemove').addEventListener('click',()=>{
    voice.pause();voice.removeAttribute('src');voice.load();
    if(voiceUrl){URL.revokeObjectURL(voiceUrl);voiceUrl=null;}
    if(voiceSource){try{voiceSource.disconnect();}catch(err){}voiceSource=null;}
    $('voiceStatus').textContent='No voiceover recorded yet.';$('voiceRemove').disabled=true;
  });
  $('timelineAudioRemove').addEventListener('click',()=>{
    music.pause();music.removeAttribute('src');music.load();
    if(musicUrl){URL.revokeObjectURL(musicUrl);musicUrl=null;}
    if(musicSource){try{musicSource.disconnect();}catch(err){}musicSource=null;}
    $('timelineAudioName').textContent='No audio track added yet.';$('timelineAudioRemove').disabled=true;status('Audio track removed.');
  });
  $('timelineFiles').addEventListener('change',e=>{Array.from(e.target.files||[]).forEach(addFile);e.target.value='';status('Added clips to your timeline.');});
  $('timelinePlay').onclick=playSequence;
  $('timelineStop').onclick=()=>{stopSequence();status('Timeline stopped.');};
  $('timelineExport').onclick=exportSequence;
  $('timelineScrub').addEventListener('input',e=>seekTimeline(e.target.value));
  $('timelineScrub').addEventListener('change',e=>seekTimeline(e.target.value));
  render();
})();