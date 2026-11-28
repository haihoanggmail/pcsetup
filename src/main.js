import './style.css';

const CATALOG_URL = '/catalog/apps.json';
const RUNNER_URL = '/runner/Install-HachihiApps.ps1';
const $ = (s) => document.querySelector(s);
const escapeHtml = (v='') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state = {
  catalog: null,
  runnerScript: null,
  selected: new Set(),
  category: 'all',
  search: '',
  favorites: new Set(JSON.parse(localStorage.getItem('hch-favorites') || '[]')),
  onlyFavorites: false,
  logs: JSON.parse(localStorage.getItem('hch-logs') || '[]')
};

$('#app').innerHTML = `
  <header class="topbar"><a class="brand" href="#"><span class="brand-mark">H</span><span>HACHIHI <b>PC SETUP</b><small>Windows deployment toolkit</small></span></a><div class="top-actions"><span class="status"><i></i> Catalog online</span><button class="btn btn-ghost" id="logsBtn">Nhật ký</button><button class="btn btn-ghost" id="adminBtn">Quản trị</button></div></header>
  <main class="shell">
    <section class="hero"><div><div class="eyebrow">THE SIMPLE WAY TO SET UP YOUR PC</div><h1>Cài máy mới.<br><span>Nhẹ nhàng hơn bao giờ hết.</span></h1><p>Chọn những ứng dụng bạn cần, tải 1 file duy nhất và nhấn đúp để cài tự động trên Windows — không cần mở PowerShell.</p><div class="hero-pills"><span>✓ Windows 10 / 11</span><span>✓ Chỉ 1 file .cmd</span><span>✓ Không cần mở PowerShell</span></div></div><div class="hero-art"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><div class="laptop"><div class="screen"><div class="screen-bar"></div><div class="screen-grid"><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="screen-check">✓</div></div><div class="base"></div></div><div class="floating-tag">PC READY <b>100%</b></div></div></section>
    <section class="toolbar"><div><h2>Chọn phần mềm</h2><p id="catalogMeta">Đang tải danh mục...</p></div><div class="toolbar-actions"><label class="search"><span>⌕</span><input id="searchInput" placeholder="Tìm phần mềm..." autocomplete="off"></label><button class="btn btn-soft" id="favoritesToggle">♡ Yêu thích</button><button class="btn btn-soft" id="selectFavBtn" title="Chọn nhanh các app đã lưu yêu thích">♥ Chọn yêu thích</button><button class="btn btn-soft" id="selectAllBtn">Chọn mặc định</button></div></section>
    <div class="workspace"><aside class="sidebar"><div class="side-label">DANH MỤC</div><nav id="categoryNav"></nav><div class="side-tip"><b>💡 Mẹo nhỏ</b><p>Nhấn trực tiếp vào thẻ phần mềm để chọn nhanh. Lưu app hay dùng vào Yêu thích để lần sau chọn chỉ với 1 click.</p></div></aside><section class="catalog-area"><div class="catalog-head"><span id="resultCount">0 ứng dụng</span><span class="safe-note">Nhấn vào thẻ để chọn · Tạo 1 file cài đặt duy nhất</span></div><div id="appGrid" class="app-grid"><div class="loading">Đang tải danh sách phần mềm…</div></div></section></div>
    <section class="selection-bar"><div class="selection-info"><div class="selection-count"><b id="selectedCount">0</b><span>đã chọn</span></div><div><strong id="selectedNames">Chưa chọn ứng dụng nào</strong><small>Tải 1 file HACHIHI-Setup.cmd, nhấn đúp để cài tuần tự trên Windows.</small></div></div><div class="selection-actions"><button class="btn btn-ghost" id="clearBtn">Bỏ chọn</button><button class="btn btn-primary" id="downloadBtn">Tải bộ cài (.cmd) <span>↓</span></button></div></section>
    <section class="howto"><div><span class="step-no">01</span><b>Chọn ứng dụng</b><small>Nhấn vào thẻ phần mềm cần cài</small></div><span class="step-arrow">→</span><div><span class="step-no">02</span><b>Tải 1 file .cmd</b><small>Nhấn Tải bộ cài để tải ngay</small></div><span class="step-arrow">→</span><div><span class="step-no">03</span><b>Nhấn đúp để chạy</b><small>Mở file vừa tải, không cần PowerShell</small></div></section>
    <footer><span>© HACHIHI PC Setup · V1.0</span><span>Chỉ cài phần mềm từ nguồn bạn tin cậy.</span></footer>
  </main>
  <dialog id="adminDialog" class="modal"><form method="dialog" class="modal-card" id="adminForm"><div class="modal-head"><div><div class="eyebrow">CATALOG MANAGEMENT</div><h2>Quản trị danh mục</h2></div><button class="icon-btn" value="cancel">✕</button></div><div class="notice">V1 sử dụng GitHub Contents API. Token chỉ lưu trong phiên trình duyệt hiện tại, không gửi về máy chủ. Hãy tạo Fine-grained PAT chỉ cấp quyền Contents: Read and write cho đúng repository.</div><div class="form-grid"><label>GitHub username / organization<input id="ghOwner" placeholder="hachihi" /></label><label>Repository<input id="ghRepo" placeholder="hachihi-pc-setup" /></label><label>Branch<input id="ghBranch" value="main" /></label><label>Fine-grained token<input id="ghToken" type="password" placeholder="github_pat_…" autocomplete="off" /></label></div><div class="admin-tools"><button type="button" class="btn btn-soft" id="loadCatalogBtn">Tải JSON hiện tại</button><button type="button" class="btn btn-soft" id="validateBtn">Kiểm tra JSON</button><button type="button" class="btn btn-soft" id="exportCatalogBtn">Xuất JSON</button></div><label class="editor-label">Nội dung catalog/apps.json<textarea id="catalogEditor" spellcheck="false"></textarea></label><div class="modal-foot"><span id="adminStatus" class="muted">Không lưu token trên server.</span><button type="button" class="btn btn-primary" id="publishBtn">Lưu lên GitHub</button></div></form></dialog>
  <dialog id="logsDialog" class="modal"><div class="modal-card"><div class="modal-head"><div><div class="eyebrow">LOCAL ACTIVITY</div><h2>Nhật ký gần đây</h2></div><button class="icon-btn" id="closeLogs">✕</button></div><p class="muted">Nhật ký trên website chỉ ghi thao tác tải bộ cài. Kết quả cài đặt chi tiết nằm trong thư mục logs cạnh file cài đặt trên máy tính.</p><div id="logsList" class="logs-list"></div><div class="modal-foot"><button class="btn btn-soft" id="clearLogsBtn">Xóa nhật ký web</button><button class="btn btn-primary" id="closeLogs2">Đóng</button></div></div></dialog>
  <dialog id="downloadDialog" class="modal"><div class="modal-card"><div class="modal-head"><div><div class="eyebrow">1-CLICK INSTALLER READY</div><h2 id="downloadTitle">Đã tải bộ cài HACHIHI-Setup.cmd</h2></div><button class="icon-btn" id="closeDownload">✕</button></div><div class="oneclick-box"><div class="download-file oneclick-main"><span class="file-icon cmd">CMD</span><div><b>HACHIHI-Setup.cmd</b><small id="downloadCountLabel">Gồm 0 ứng dụng · Chỉ cần mở là chạy ngay</small></div><button class="btn btn-primary" id="cmdRedownloadBtn">Tải lại (.cmd)</button></div><div class="oneclick-steps"><div><span>1</span><p>Mở thư mục <b>Downloads</b> (Tải xuống) trên Windows.</p></div><div><span>2</span><p><b>Nhấn đúp</b> vào file <b>HACHIHI-Setup.cmd</b> để bắt đầu cài đặt tự động — <b>không cần mở PowerShell</b>.</p></div></div></div><div class="notice warning">Nếu Windows SmartScreen hiện thông báo <i>"Windows protected your PC"</i>, hãy nhấn <b>More info</b> → <b>Run anyway</b>. Một số trình cài phần mềm có thể hiện hộp thoại UAC để xác nhận cài đặt.</div><details class="advanced-box"><summary>Tùy chọn nâng cao (tải riêng PowerShell .ps1 &amp; selection.json)</summary><div class="download-steps"><div class="download-file"><span class="file-icon">PS</span><div><b>Install-HachihiApps.ps1</b><small>PowerShell Runner riêng</small></div><a class="btn btn-soft" href="${RUNNER_URL}" download>Tải Runner</a></div><div class="download-file"><span class="file-icon json">{ }</span><div><b>selection.json</b><small id="jsonCountLabel">Danh sách ứng dụng đã chọn</small></div><button class="btn btn-soft" id="selectionDownload">Tải JSON</button></div></div><div class="command"><code>powershell -ExecutionPolicy Bypass -File .\Install-HachihiApps.ps1</code><button class="copy-btn" id="copyCommand">Sao chép</button></div></details><p class="muted small" id="downloadError" style="color:#ff8f8f;display:none"></p><p class="muted small">Không chạy script từ nguồn không rõ. Bạn có thể mở file .cmd bằng Notepad để xem toàn bộ mã trước khi chạy.</p></div></dialog>
`;

function saveLog(action, detail) {
  state.logs.unshift({ time: new Date().toLocaleString('vi-VN'), action, detail });
  state.logs = state.logs.slice(0, 30);
  localStorage.setItem('hch-logs', JSON.stringify(state.logs));
}
function persistFavorites() { localStorage.setItem('hch-favorites', JSON.stringify([...state.favorites])); }
function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function renderCategories() {
  const cats = [{id:'all',name:'Tất cả phần mềm',icon:'▦'}, ...state.catalog.categories];
  $('#categoryNav').innerHTML = cats.map(c => `<button class="category-link ${state.category===c.id?'active':''}" data-category="${escapeHtml(c.id)}"><span>${c.icon}</span>${escapeHtml(c.name)}<small>${c.id==='all'?state.catalog.apps.filter(a=>a.enabled).length:state.catalog.apps.filter(a=>a.enabled&&a.category===c.id).length}</small></button>`).join('');
  $('#categoryNav').querySelectorAll('[data-category]').forEach(b=>b.addEventListener('click',()=>{state.category=b.dataset.category;state.onlyFavorites=false;$('#favoritesToggle').classList.remove('active');renderCategories();renderApps();}));
}

function renderApps() {
  let apps=state.catalog.apps.filter(a=>a.enabled);
  if(state.category!=='all') apps=apps.filter(a=>a.category===state.category);
  if(state.onlyFavorites) apps=apps.filter(a=>state.favorites.has(a.id));
  if(state.search) apps=apps.filter(a=>(a.name+' '+a.description+' '+(a.tags||[]).join(' ')).toLowerCase().includes(state.search.toLowerCase()));
  $('#resultCount').textContent=`${apps.length} ứng dụng`;
  if(!apps.length){$('#appGrid').innerHTML='<div class="empty">Không tìm thấy ứng dụng phù hợp.</div>';return;}
  $('#appGrid').innerHTML=apps.map(a=>{
    const cat=state.catalog.categories.find(c=>c.id===a.category);
    const chosen=state.selected.has(a.id);
    const fav=state.favorites.has(a.id);
    return `<article class="app-card ${chosen?'chosen':''}" data-card="${escapeHtml(a.id)}"><label class="app-select"><input type="checkbox" data-app="${escapeHtml(a.id)}" ${chosen?'checked':''}><span class="checkmark">✓</span></label><button type="button" class="favorite ${fav?'is-fav':''}" data-fav="${escapeHtml(a.id)}" title="${fav?'Bỏ yêu thích':'Thêm yêu thích'}">${fav?'♥':'♡'}</button><div class="app-icon ${escapeHtml(a.category)}">${cat?.icon||'▣'}</div><div class="app-name">${escapeHtml(a.name)}</div><div class="app-desc">${escapeHtml(a.description||'')}</div><div class="app-meta"><span>${escapeHtml(cat?.name||'Khác')}</span><span>${a.type==='font'?'FONT':'WINGET'}</span></div></article>`;
  }).join('');

  $('#appGrid').querySelectorAll('[data-app]').forEach(el=>el.addEventListener('change',()=>{
    el.checked?state.selected.add(el.dataset.app):state.selected.delete(el.dataset.app);
    renderApps();
    renderSelection();
  }));
  $('#appGrid').querySelectorAll('[data-card]').forEach(card=>card.addEventListener('click',(e)=>{
    if(e.target.closest('.favorite')||e.target.closest('.app-select'))return;
    const id=card.dataset.card;
    state.selected.has(id)?state.selected.delete(id):state.selected.add(id);
    renderApps();
    renderSelection();
  }));
  $('#appGrid').querySelectorAll('[data-fav]').forEach(el=>el.addEventListener('click',(e)=>{
    e.stopPropagation();
    const id=el.dataset.fav;
    state.favorites.has(id)?state.favorites.delete(id):state.favorites.add(id);
    persistFavorites();
    renderApps();
    updateFavButton();
  }));
}

function updateFavButton() {
  const btn = $('#selectFavBtn');
  if (!btn || !state.catalog) return;
  const enabledFavs = state.catalog.apps.filter(a => a.enabled && state.favorites.has(a.id)).length;
  btn.disabled = enabledFavs === 0;
  btn.textContent = enabledFavs ? `♥ Chọn yêu thích (${enabledFavs})` : '♥ Chọn yêu thích';
}

function renderSelection(){
  const apps=state.catalog.apps.filter(a=>state.selected.has(a.id));
  $('#selectedCount').textContent=apps.length;
  $('#selectedNames').textContent=apps.length?apps.map(a=>a.name).join(', '):'Chưa chọn ứng dụng nào';
  $('#downloadBtn').disabled=!apps.length;
}

function getSelection(){
  return {
    schemaVersion:1,
    generatedAt:new Date().toISOString(),
    source:'HACHIHI PC Setup',
    apps:state.catalog.apps.filter(a=>state.selected.has(a.id)).map(({id,name,type,packageId,downloadUrl,sha256,description})=>({id,name,type,packageId,downloadUrl,sha256,description}))
  };
}

function downloadBlob(name, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadText(name, text, mime) {
  downloadBlob(name, text, mime);
}

async function ensureRunnerScript() {
  if (state.runnerScript) return state.runnerScript;
  const res = await fetch(RUNNER_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Không tải được Runner (HTTP ${res.status})`);
  state.runnerScript = await res.text();
  return state.runnerScript;
}

function buildOneClickCmdText(runnerPs1, selection) {
  const selectionB64 = toBase64Utf8(JSON.stringify(selection));
  const injectedPs1 = runnerPs1.replace(
    '# __HACHIHI_EMBEDDED_SELECTION__',
    `$EmbeddedSelectionBase64 = '${selectionB64}'`
  );
  const cmdHeader = [
    '@echo off',
    'chcp 65001 >nul',
    'title HACHIHI PC Setup',
    'setlocal',
    'set "HCH_SELF=%~f0"',
    'where powershell.exe >nul 2>&1',
    'if errorlevel 1 (',
    '  echo Khong tim thay PowerShell tren Windows nay.',
    '  pause',
    '  exit /b 1',
    ')',
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $raw = [IO.File]::ReadAllText($env:HCH_SELF, (New-Object System.Text.UTF8Encoding($false))); $marker = \'###HACHIHI_\' + \'RUNNER_PS1###\'; $idx = $raw.IndexOf($marker); if ($idx -lt 0) { throw \'Khong doc duoc noi dung Runner.\' }; $ps = $raw.Substring($idx + $marker.Length).TrimStart([char]13, [char]10); $tmp = Join-Path $env:TEMP (\'HCH-Run-\' + [Guid]::NewGuid().ToString(\'N\')); New-Item -ItemType Directory -Path $tmp -Force | Out-Null; try { $psFile = Join-Path $tmp \'Install-HachihiApps.ps1\'; [IO.File]::WriteAllText($psFile, $ps, (New-Object System.Text.UTF8Encoding($true))); & $psFile -LogRoot ([IO.Path]::GetDirectoryName($env:HCH_SELF)); exit $LASTEXITCODE } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue } } catch { Write-Host $_.Exception.Message -ForegroundColor Red; Read-Host \'Nhan Enter de dong\'; exit 1 }"',
    'exit /b %errorlevel%',
    '###HACHIHI_RUNNER_PS1###'
  ].join('\r\n');
  const normalizedPs1 = injectedPs1.replace(/\r?\n/g, '\r\n');
  return `${cmdHeader}\r\n${normalizedPs1}`;
}

async function triggerOneClickDownload() {
  const errEl = $('#downloadError');
  errEl.style.display = 'none';
  const data = getSelection();
  $('#downloadCountLabel').textContent = `Gồm ${data.apps.length} ứng dụng · Chỉ cần nhấn đúp là chạy`;
  $('#jsonCountLabel').textContent = `Danh sách ${data.apps.length} ứng dụng đã chọn`;
  try {
    const runner = await ensureRunnerScript();
    const cmdText = buildOneClickCmdText(runner, data);
    downloadBlob('HACHIHI-Setup.cmd', cmdText, 'application/octet-stream');
    $('#downloadTitle').textContent = 'Đã tải HACHIHI-Setup.cmd';
    saveLog('Tải bộ cài 1-click', `${data.apps.length} ứng dụng (.cmd)`);
  } catch (e) {
    $('#downloadTitle').textContent = 'Không tạo được file .cmd';
    errEl.textContent = `Lỗi: ${e.message}. Bạn có thể dùng mục Tùy chọn nâng cao bên dưới.`;
    errEl.style.display = 'block';
  }
}

function validateCatalog(c){
  if(!c||c.schemaVersion!==1||!Array.isArray(c.categories)||!Array.isArray(c.apps))throw new Error('Cấu trúc catalog không hợp lệ hoặc schemaVersion không phải 1.');
  const ids=new Set();
  for(const a of c.apps){
    if(!a.id||!a.name||!a.category||!['winget','font'].includes(a.type))throw new Error(`Ứng dụng thiếu trường bắt buộc hoặc type không hợp lệ: ${a.id||'(không có ID)'}`);
    if(ids.has(a.id))throw new Error(`Trùng ID ứng dụng: ${a.id}`);
    ids.add(a.id);
    if(a.type==='winget'&&!a.packageId)throw new Error(`${a.name}: thiếu packageId.`);
    if(a.type==='font'&&a.enabled&&!a.downloadUrl)throw new Error(`${a.name}: font đang bật nhưng chưa có downloadUrl.`);
    if(a.type==='font'&&a.downloadUrl&&!/^https:\/\//i.test(a.downloadUrl))throw new Error(`${a.name}: downloadUrl phải dùng HTTPS.`);
  }
  return true;
}

async function init(){
  try{
    const res=await fetch(CATALOG_URL,{cache:'no-store'});
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    state.catalog=await res.json();
    validateCatalog(state.catalog);
    state.selected=new Set(state.catalog.apps.filter(a=>a.enabled&&a.defaultSelected).map(a=>a.id));
    $('#catalogMeta').textContent=`${state.catalog.apps.filter(a=>a.enabled).length} ứng dụng · Phiên bản ${state.catalog.catalogVersion||'1.0'}`;
    renderCategories();
    renderApps();
    renderSelection();
    updateFavButton();
    ensureRunnerScript().catch(()=>{});
  }catch(e){
    $('#catalogMeta').textContent='Không tải được danh mục';
    $('#appGrid').innerHTML=`<div class="empty">Lỗi tải catalog: ${escapeHtml(e.message)}</div>`;
  }
}

$('#searchInput').addEventListener('input',e=>{state.search=e.target.value;renderApps();});
$('#favoritesToggle').addEventListener('click',()=>{state.onlyFavorites=!state.onlyFavorites;state.category='all';$('#favoritesToggle').classList.toggle('active',state.onlyFavorites);renderCategories();renderApps();});
$('#selectFavBtn').addEventListener('click',()=>{state.catalog.apps.filter(a=>a.enabled&&state.favorites.has(a.id)).forEach(a=>state.selected.add(a.id));renderApps();renderSelection();});
$('#selectAllBtn').addEventListener('click',()=>{state.catalog.apps.filter(a=>a.enabled&&a.defaultSelected).forEach(a=>state.selected.add(a.id));renderApps();renderSelection();});
$('#clearBtn').addEventListener('click',()=>{state.selected.clear();renderApps();renderSelection();});
$('#downloadBtn').addEventListener('click',async()=>{await triggerOneClickDownload();$('#downloadDialog').showModal();});
$('#cmdRedownloadBtn').addEventListener('click',async()=>{await triggerOneClickDownload();});
$('#closeDownload').addEventListener('click',()=>$('#downloadDialog').close());
$('#selectionDownload').addEventListener('click',()=>{const data=getSelection();downloadText('selection.json',JSON.stringify(data,null,2),'application/json');saveLog('Tải selection.json',`${data.apps.length} ứng dụng`);});
$('#copyCommand').addEventListener('click',async()=>{await navigator.clipboard.writeText('powershell -ExecutionPolicy Bypass -File .\\Install-HachihiApps.ps1');$('#copyCommand').textContent='Đã sao chép';});
$('#logsBtn').addEventListener('click',()=>{renderLogs();$('#logsDialog').showModal();});
function renderLogs(){ $('#logsList').innerHTML=state.logs.length?state.logs.map(l=>`<div class="log-row"><b>${escapeHtml(l.action)}</b><span>${escapeHtml(l.detail)}</span><small>${escapeHtml(l.time)}</small></div>`).join(''):'<div class="empty">Chưa có nhật ký trên website.</div>'; }
$('#closeLogs').addEventListener('click',()=>$('#logsDialog').close());$('#closeLogs2').addEventListener('click',()=>$('#logsDialog').close());
$('#clearLogsBtn').addEventListener('click',()=>{state.logs=[];localStorage.setItem('hch-logs','[]');renderLogs();});
$('#adminBtn').addEventListener('click',()=>{$('#catalogEditor').value=JSON.stringify(state.catalog,null,2);$('#adminDialog').showModal();});
$('#adminDialog').addEventListener('close',()=>{$('#ghToken').value='';});
$('#loadCatalogBtn').addEventListener('click',async()=>{try{const owner=$('#ghOwner').value.trim(),repo=$('#ghRepo').value.trim(),branch=$('#ghBranch').value.trim()||'main',token=$('#ghToken').value.trim();if(!owner||!repo||!token)throw new Error('Nhập owner, repository và token.');const r=await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/public/catalog/apps.json?ref=${encodeURIComponent(branch)}`,{headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});if(!r.ok)throw new Error(`GitHub trả về HTTP ${r.status}`);const j=await r.json();$('#catalogEditor').value=decodeURIComponent(escape(atob(j.content.replace(/\n/g,''))));$('#adminStatus').textContent='Đã tải catalog từ GitHub.';}catch(e){$('#adminStatus').textContent=e.message;}});
$('#validateBtn').addEventListener('click',()=>{try{const c=JSON.parse($('#catalogEditor').value);validateCatalog(c);$('#adminStatus').textContent=`JSON hợp lệ · ${c.apps.length} ứng dụng.`;}catch(e){$('#adminStatus').textContent=`Lỗi: ${e.message}`;}});
$('#exportCatalogBtn').addEventListener('click',()=>{try{const c=JSON.parse($('#catalogEditor').value);validateCatalog(c);downloadText('apps.json',JSON.stringify(c,null,2),'application/json');}catch(e){$('#adminStatus').textContent=`Lỗi: ${e.message}`;}});
$('#publishBtn').addEventListener('click',async()=>{try{const owner=$('#ghOwner').value.trim(),repo=$('#ghRepo').value.trim(),branch=$('#ghBranch').value.trim()||'main',token=$('#ghToken').value.trim();if(!owner||!repo||!token)throw new Error('Nhập owner, repository và token.');const c=JSON.parse($('#catalogEditor').value);validateCatalog(c);const api=`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/public/catalog/apps.json`;const headers={Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};const old=await fetch(`${api}?ref=${encodeURIComponent(branch)}`,{headers});if(!old.ok)throw new Error(`Không đọc được file trên GitHub (HTTP ${old.status}). Kiểm tra quyền Contents.`);const oldData=await old.json();const content=btoa(unescape(encodeURIComponent(JSON.stringify(c,null,2)+'\n')));const put=await fetch(api,{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({message:'Update HACHIHI PC Setup app catalog',content,sha:oldData.sha,branch})});if(!put.ok){const err=await put.json();throw new Error(err.message||`GitHub HTTP ${put.status}`);}$('#adminStatus').textContent='Đã commit catalog lên GitHub. Vercel sẽ tự deploy nếu đã kết nối repository.';saveLog('Cập nhật danh mục',`${c.apps.length} ứng dụng`);}catch(e){$('#adminStatus').textContent=`Không thể lưu: ${e.message}`;}});
init();
