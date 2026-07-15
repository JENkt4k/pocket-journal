'use strict';

const DB_NAME = 'pocket-journal-db';
const DB_VERSION = 1;
let db;
let entries = [];
let currentId = null;
let saveTimer = null;
let recorder = null;
let recordingStream = null;
let recordingChunks = [];
let vaultHandle = null;

const $ = id => document.getElementById(id);
const els = {
  sidebar: $('sidebar'), menuButton: $('menuButton'), newButton: $('newButton'), entryList: $('entryList'),
  searchInput: $('searchInput'), titleInput: $('titleInput'), dateInput: $('dateInput'), bodyInput: $('bodyInput'),
  saveStatus: $('saveStatus'), preview: $('preview'), editTab: $('editTab'), previewTab: $('previewTab'),
  fileInput: $('fileInput'), attachmentList: $('attachmentList'), recordButton: $('recordButton'),
  deleteButton: $('deleteButton'), exportButton: $('exportButton'), importInput: $('importInput'),
  vaultButton: $('vaultButton'), syncButton: $('syncButton'), vaultStatus: $('vaultStatus')
};

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('entries')) d.createObjectStore('entries', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('attachments')) {
        const s = d.createObjectStore('attachments', { keyPath: 'id' });
        s.createIndex('entryId', 'entryId');
      }
      if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode='readonly') { return db.transaction(store, mode).objectStore(store); }
function reqPromise(req) { return new Promise((resolve,reject)=>{ req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error); }); }
async function getAll(store) { return reqPromise(tx(store).getAll()); }
async function put(store, value) { return reqPromise(tx(store,'readwrite').put(value)); }
async function del(store, key) { return reqPromise(tx(store,'readwrite').delete(key)); }

function uid() { return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function nowLocalInput(date = new Date()) {
  const z = n => String(n).padStart(2,'0');
  return `${date.getFullYear()}-${z(date.getMonth()+1)}-${z(date.getDate())}T${z(date.getHours())}:${z(date.getMinutes())}`;
}
function escapeHtml(s='') { return s.replace(/[&<>"']/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
function safeName(name='file') { return name.replace(/[^a-zA-Z0-9._-]+/g,'_').slice(0,100) || 'file'; }

function markdownToHtml(md='') {
  const lines = md.replace(/\r/g,'').split('\n');
  let html = '', inCode = false, inList = false;
  const inline = text => escapeHtml(text)
    .replace(/`([^`]+)`/g,'<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g,'<em>$1</em>')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g,'<img alt="$1" src="$2">')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>');
  for (const line of lines) {
    if (line.startsWith('```')) { if(inList){html+='</ul>';inList=false;} html += inCode ? '</code></pre>' : '<pre><code>'; inCode=!inCode; continue; }
    if (inCode) { html += escapeHtml(line)+'\n'; continue; }
    const task = line.match(/^\s*- \[([ xX])\]\s+(.*)$/);
    const bullet = line.match(/^\s*-\s+(.*)$/);
    if (task || bullet) {
      if (!inList) { html += '<ul>'; inList=true; }
      html += task ? `<li><label><input type="checkbox" disabled ${task[1].toLowerCase()==='x'?'checked':''}> ${inline(task[2])}</label></li>` : `<li>${inline(bullet[1])}</li>`;
      continue;
    }
    if (inList) { html += '</ul>'; inList=false; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) html += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`;
    else if (/^>\s?/.test(line)) html += `<blockquote>${inline(line.replace(/^>\s?/,''))}</blockquote>`;
    else if (line.trim()) html += `<p>${inline(line)}</p>`;
    else html += '<br>';
  }
  if (inList) html += '</ul>';
  if (inCode) html += '</code></pre>';
  return html;
}

function currentEntry() { return entries.find(e=>e.id===currentId); }

async function loadEntries() {
  entries = (await getAll('entries')).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  if (!entries.length) await createEntry();
  else selectEntry(entries[0].id);
  renderEntryList();
}

async function createEntry() {
  const now = new Date();
  const e = { id:uid(), title:'New entry', body:'- [ ] ', createdAt:now.toISOString(), updatedAt:now.toISOString(), journalDate:now.toISOString() };
  await put('entries', e); entries.unshift(e); renderEntryList(); selectEntry(e.id); els.titleInput.select();
}

function selectEntry(id) {
  currentId = id;
  const e = currentEntry(); if (!e) return;
  els.titleInput.value = e.title || '';
  els.bodyInput.value = e.body || '';
  els.dateInput.value = nowLocalInput(new Date(e.journalDate || e.createdAt));
  renderPreview(); renderAttachments(); renderEntryList();
  els.sidebar.classList.remove('open');
}

function scheduleSave() {
  els.saveStatus.textContent = 'Saving…';
  clearTimeout(saveTimer); saveTimer = setTimeout(saveCurrent, 350);
}

async function saveCurrent() {
  const e = currentEntry(); if (!e) return;
  e.title = els.titleInput.value.trim() || 'Untitled';
  e.body = els.bodyInput.value;
  e.journalDate = new Date(els.dateInput.value || Date.now()).toISOString();
  e.updatedAt = new Date().toISOString();
  await put('entries', e);
  entries.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  els.saveStatus.textContent = 'Saved'; renderEntryList(); renderPreview();
}

function renderEntryList() {
  const q = els.searchInput.value.trim().toLowerCase();
  els.entryList.innerHTML='';
  entries.filter(e=>!q || `${e.title}\n${e.body}`.toLowerCase().includes(q)).forEach(e=>{
    const b=document.createElement('button'); b.className='entry-item'+(e.id===currentId?' active':'');
    const date=new Date(e.journalDate||e.createdAt).toLocaleString();
    b.innerHTML=`<strong>${escapeHtml(e.title||'Untitled')}</strong><small>${escapeHtml(date)}</small><span>${escapeHtml((e.body||'').replace(/[#*`\[\]-]/g,' ').trim().slice(0,90))}</span>`;
    b.onclick=()=>selectEntry(e.id); els.entryList.appendChild(b);
  });
}

function renderPreview() { els.preview.innerHTML = markdownToHtml(els.bodyInput.value); }

async function addFiles(fileList) {
  if (!currentId) return;
  for (const file of fileList) {
    await put('attachments', { id:uid(), entryId:currentId, name:file.name || `audio-${Date.now()}.webm`, type:file.type || 'application/octet-stream', createdAt:new Date().toISOString(), blob:file });
  }
  await renderAttachments();
}

async function entryAttachments(entryId=currentId) {
  const all = await getAll('attachments'); return all.filter(a=>a.entryId===entryId);
}

async function renderAttachments() {
  els.attachmentList.innerHTML='';
  for (const a of await entryAttachments()) {
    const row=document.createElement('div'); row.className='attachment';
    const url=URL.createObjectURL(a.blob);
    const media=a.type.startsWith('image/') ? `<img src="${url}" alt="">` : a.type.startsWith('audio/') ? `<audio controls src="${url}"></audio>` : '<div>File</div>';
    row.innerHTML=`${media}<div><strong>${escapeHtml(a.name)}</strong><br><small>${Math.ceil(a.blob.size/1024)} KB</small></div><button aria-label="Remove">×</button>`;
    row.querySelector('button').onclick=async()=>{ await del('attachments',a.id); URL.revokeObjectURL(url); renderAttachments(); };
    els.attachmentList.appendChild(row);
  }
}

async function toggleRecording() {
  if (recorder && recorder.state==='recording') { recorder.stop(); els.recordButton.textContent='● Record audio'; return; }
  try {
    recordingStream=await navigator.mediaDevices.getUserMedia({audio:true});
    const preferred=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
    recorder=new MediaRecorder(recordingStream, preferred?{mimeType:preferred}:undefined); recordingChunks=[];
    recorder.ondataavailable=e=>{ if(e.data.size) recordingChunks.push(e.data); };
    recorder.onstop=async()=>{
      const type=recorder.mimeType || 'audio/webm'; const ext=type.includes('mp4')?'m4a':'webm';
      const blob=new Blob(recordingChunks,{type}); const file=new File([blob],`recording-${new Date().toISOString().replace(/[:.]/g,'-')}.${ext}`,{type});
      recordingStream.getTracks().forEach(t=>t.stop()); await addFiles([file]);
    };
    recorder.start(1000); els.recordButton.textContent='■ Stop recording';
  } catch(err) { alert(`Microphone unavailable: ${err.message}`); }
}

async function deleteCurrent() {
  if (!currentId || !confirm('Delete this entry and its attachments?')) return;
  for (const a of await entryAttachments()) await del('attachments',a.id);
  await del('entries',currentId); entries=entries.filter(e=>e.id!==currentId); currentId=null;
  if (!entries.length) await createEntry(); else selectEntry(entries[0].id); renderEntryList();
}

function blobToDataUrl(blob) { return new Promise((resolve,reject)=>{ const r=new FileReader(); r.onload=()=>resolve(r.result); r.onerror=reject; r.readAsDataURL(blob); }); }
function dataUrlToBlob(url) { const [head,data]=url.split(','); const type=head.match(/data:(.*?);base64/)[1]; const bin=atob(data); const bytes=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i); return new Blob([bytes],{type}); }

async function exportBackup() {
  await saveCurrent();
  const atts=await getAll('attachments');
  const packed=[]; for(const a of atts) packed.push({...a,blob:await blobToDataUrl(a.blob)});
  const payload={format:'pocket-journal',version:1,exportedAt:new Date().toISOString(),entries,attachments:packed};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}); const a=document.createElement('a');
  a.href=URL.createObjectURL(blob); a.download=`pocket-journal-${new Date().toISOString().slice(0,10)}.json`; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

async function importBackup(file) {
  try {
    const payload=JSON.parse(await file.text()); if(payload.format!=='pocket-journal') throw new Error('Not a Pocket Journal backup');
    for(const e of payload.entries||[]) await put('entries',e);
    for(const a of payload.attachments||[]) await put('attachments',{...a,blob:dataUrlToBlob(a.blob)});
    await loadEntries(); alert('Backup imported. Existing entries were preserved; matching IDs were updated.');
  } catch(err) { alert(`Import failed: ${err.message}`); }
}

async function chooseVault() {
  if (!window.showDirectoryPicker) { alert('Folder access is unavailable in this browser. Use current Chrome/Edge on Android, or use Export Backup.'); return; }
  try {
    vaultHandle=await window.showDirectoryPicker({mode:'readwrite'}); await put('settings',{key:'vaultHandle',value:vaultHandle});
    els.vaultStatus.textContent=`Vault: ${vaultHandle.name}`; await writeCurrentToVault();
  } catch(err) { if(err.name!=='AbortError') alert(`Could not open folder: ${err.message}`); }
}

async function restoreVault() {
  const setting=await reqPromise(tx('settings').get('vaultHandle')); if(!setting) return;
  vaultHandle=setting.value; els.vaultStatus.textContent=`Vault remembered: ${vaultHandle.name} (tap sync to authorize)`;
}

async function ensureVaultPermission() {
  if(!vaultHandle) return false;
  const opts={mode:'readwrite'};
  if((await vaultHandle.queryPermission(opts))==='granted') return true;
  return (await vaultHandle.requestPermission(opts))==='granted';
}

async function writeFile(dir,name,data) {
  const handle=await dir.getFileHandle(name,{create:true}); const writable=await handle.createWritable(); await writable.write(data); await writable.close();
}

async function writeCurrentToVault() {
  await saveCurrent();
  if(!vaultHandle){ await chooseVault(); return; }
  if(!(await ensureVaultPermission())){ alert('Vault permission was not granted.'); return; }
  const e=currentEntry(); const entriesDir=await vaultHandle.getDirectoryHandle('entries',{create:true});
  const attRoot=await vaultHandle.getDirectoryHandle('attachments',{create:true}); const attDir=await attRoot.getDirectoryHandle(e.id,{create:true});
  const atts=await entryAttachments();
  const attachmentLines=[];
  for(const a of atts){ const name=safeName(`${a.id}-${a.name}`); await writeFile(attDir,name,a.blob); attachmentLines.push(`- attachments/${e.id}/${name}`); }
  const front=`---\nid: ${e.id}\ntitle: ${JSON.stringify(e.title)}\ndate: ${e.journalDate}\nupdated: ${e.updatedAt}\n---\n\n`;
  const appendix=attachmentLines.length?`\n\n## Attachments\n${attachmentLines.join('\n')}\n`:'';
  await writeFile(entriesDir,`${e.journalDate.slice(0,10)}-${safeName(e.title)}-${e.id.slice(0,8)}.md`,front+e.body+appendix);
  els.vaultStatus.textContent=`Vault: ${vaultHandle.name} — current entry written`;
}

function insertMarkdown(pattern) {
  const t=els.bodyInput, [before,after='']=pattern.split('|'); const start=t.selectionStart,end=t.selectionEnd,selected=t.value.slice(start,end);
  t.setRangeText(before+selected+after,start,end,'end'); t.focus(); scheduleSave();
}

function wireEvents() {
  els.menuButton.onclick=()=>els.sidebar.classList.toggle('open'); els.newButton.onclick=createEntry;
  [els.titleInput,els.bodyInput,els.dateInput].forEach(el=>el.addEventListener('input',scheduleSave));
  els.searchInput.oninput=renderEntryList;
  els.editTab.onclick=()=>{els.bodyInput.classList.remove('hidden');els.preview.classList.add('hidden');els.editTab.classList.add('active');els.previewTab.classList.remove('active');};
  els.previewTab.onclick=()=>{renderPreview();els.bodyInput.classList.add('hidden');els.preview.classList.remove('hidden');els.previewTab.classList.add('active');els.editTab.classList.remove('active');};
  document.querySelectorAll('[data-insert]').forEach(b=>b.onclick=()=>insertMarkdown(b.dataset.insert));
  els.fileInput.onchange=async()=>{await addFiles(els.fileInput.files);els.fileInput.value='';};
  els.recordButton.onclick=toggleRecording; els.deleteButton.onclick=deleteCurrent; els.exportButton.onclick=exportBackup;
  els.importInput.onchange=async()=>{if(els.importInput.files[0])await importBackup(els.importInput.files[0]);els.importInput.value='';};
  els.vaultButton.onclick=chooseVault; els.syncButton.onclick=writeCurrentToVault;
  window.addEventListener('beforeunload',()=>{ if(saveTimer) saveCurrent(); });
}

(async function init(){
  try {
    db=await openDb(); wireEvents(); await restoreVault(); await loadEntries();
    if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.error);
    if(navigator.storage?.persist) navigator.storage.persist().catch(()=>{});
  } catch(err) { document.body.innerHTML=`<pre>Startup error: ${escapeHtml(err.stack||err.message)}</pre>`; }
})();
