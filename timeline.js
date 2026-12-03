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
  let audioContext = null, audioDestination = null, mediaSource = null, exportRecorder = null, exportChunks = [], raf = 0;
  const status = msg => $('timelineStatus').textContent = msg;
  function addFile(file) {
    if (!file.type.startsWith('video/')) return;
    const url = URL.createObjectURL(file); urls.push(url);
    const clip = { id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()), file, url, start: 0, end: null };
    clips.push(clip);
    const temp = document.createElement('video');
    temp.preload = 'metadata'; temp.src = url;
    temp.onloadedmetadata = () => { clip.end = Number.isFinite(temp.duration) ? temp.duration : 0; render(); };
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
    playing=false; exporting=false; video.pause(); cancelAnimationFrame(raf);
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
    status('Playing your clips in timeline order…'); await next();
  }
  function setupAudio() {
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC) return null;
    if(!audioContext){audioContext=new AC();audioDestination=audioContext.createMediaStreamDestination();mediaSource=audioContext.createMediaElementSource(video);mediaSource.connect(audioDestination);mediaSource.connect(audioContext.destination);}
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
    advance();
  }
  $('timelineFiles').addEventListener('change',e=>{Array.from(e.target.files||[]).forEach(addFile);e.target.value='';status('Added clips to your timeline.');});
  $('timelinePlay').onclick=playSequence;
  $('timelineStop').onclick=()=>{stopSequence();status('Timeline stopped.');};
  $('timelineExport').onclick=exportSequence;
  render();
})();