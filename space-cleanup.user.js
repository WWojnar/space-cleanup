// ==UserScript==
// @name         Space Cleanup
// @namespace    local.space.cleanup
// @version      0.6.0
// @match        https://chatgpt.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const LIST = '/backend-api/files/library/nodes';
  const LIBRARY = '/backend-api/files/library';
  const ROOT = '/backend-api/files/library/directories/path';
  const TRASH = '/backend-api/files/library/files/delete-batch';

  const files = new Map(), selected = new Set();
  const directories = new Map();
  let rootId = null;

  let enabled = false, busy = false, stop = false;
  let complete = false, scope = null, page = 0;
  let cooldown = Number(GM_getValue('cooldown', 0)) || 0;

  // ─── Interface ────────────────────────────

  const host = document.createElement('div');

  host.style.cssText =
    'position:fixed;right:12px;bottom:12px;z-index:2147483647';

  document.body.append(host);

  const ui = host.attachShadow({mode:'closed'});

  ui.innerHTML = `
    <style>
      *{box-sizing:border-box}
      [hidden]{display:none!important}
      button,input,select{font:inherit}
      button{cursor:pointer;padding:5px 9px}
      button:disabled{opacity:.5;cursor:default}

      #panel{
        width:min(720px,94vw);
        max-height:80vh;
        overflow:auto;
        background:#202124;
        color:#eee;
        border:1px solid #777;
        border-radius:8px;
        padding:12px;
        font:13px system-ui;
        box-shadow:0 6px 24px #0008
      }

      #toggle{
        float:right;
        background:#333;
        color:#fff;
        border:1px solid #777;
        border-radius:6px;
        margin-top:5px
      }

      .bar{
        display:flex;
        flex-wrap:wrap;
        gap:7px;
        align-items:center;
        margin:8px 0
      }

      #q{flex:1;min-width:120px}
      #status{white-space:pre-wrap}
      #rows{max-height:44vh;overflow:auto}

      .file{
        display:flex;
        gap:8px;
        align-items:center;
        padding:6px 0;
        border-bottom:1px solid #444
      }

      .name{flex:1;overflow-wrap:anywhere}
      .muted{color:#aaa}
      #folder{max-width:220px}
      .location{display:block;color:#aaa;font-size:11px;overflow-wrap:anywhere}

      #rows.gallery{
        display:grid;
        grid-template-columns:
          repeat(auto-fill,minmax(140px,1fr));
        gap:8px
      }

      .tile{
        min-width:0;
        background:#292b2e;
        border:1px solid #555;
        border-radius:6px;
        padding:6px
      }

      .tile a{color:#8cbdf4;font-size:12px}
      .tile.chosen{border-color:#7bb7f4}
      .tile .file{border:0;align-items:flex-start}

      .thumb{
        width:100%;
        height:115px;
        display:grid;
        place-items:center;
        overflow:hidden;
        background:#191a1c;
        color:#aaa;
        border:0;
        border-radius:4px;
        padding:0
      }

      .thumb img{
        width:100%;
        height:100%;
        object-fit:contain;
        min-width:0
      }

      dialog{
        background:#202124;
        color:#fff;
        border:1px solid #777;
        border-radius:8px;
        max-width:90vw;
        max-height:90vh;
        padding:12px
      }

      dialog::backdrop{background:#000b}

      dialog img{
        display:block;
        max-width:80vw;
        max-height:72vh;
        object-fit:contain;
        margin:8px auto
      }

      #largeName{overflow-wrap:anywhere}
    </style>

    <section id="panel" hidden>

      <strong>Space Cleanup v0.6 — files only</strong>

      <div class="bar">
        <button id="scan">Scan / refresh</button>
        <button id="stop">STOP</button>

        <label>Scan delay
          <select id="speed">
            <option value="250">250 ms</option>
            <option value="1000" selected>1 s</option>
            <option value="2000">2 s</option>
          </select>
        </label>
      </div>

      <div id="status" role="status">Inactive</div>

      <div class="bar">
        <input id="q" placeholder="Search filename">
        <select id="type"></select>
        <select id="folder" aria-label="Folder or project"></select>

        <label>
          <input id="gallery" type="checkbox">
          Image previews
        </label>

        <label>
          <input id="only" type="checkbox">
          Selected only
        </label>
      </div>

      <div class="bar">
        <button id="all">Select matches</button>
        <button id="clear">Clear selection</button>
        <span id="count"></span>
      </div>

      <div id="rows"></div>

      <div class="bar">
        <button id="prev">Previous</button>
        <span id="pages"></span>
        <button id="next">Next</button>
      </div>

      <div class="bar">

        <label>Batch
          <select id="batch">
            <option>1</option>
            <option>5</option>
            <option>10</option>
            <option selected>25</option>
          </select>
        </label>

        <label>Wait
          <select id="delay">
            <option value="10000" selected>10 s</option>
            <option value="20000">20 s</option>
            <option value="30000">30 s</option>
          </select>
        </label>

        <button id="trash">Move selected to Trash</button>
      </div>

      <small class="muted">
        Owned files only.
        No chat, folder or permanent deletion.
      </small>

    </section>

    <button id="toggle">Cleanup OFF</button>

    <dialog id="large">
      <button id="closeLarge">Close</button>
      <div id="largeName"></div>
      <img id="largeImage" alt="Enlarged thumbnail">
    </dialog>
  `;

  const $ = id => ui.getElementById(id);
  const status = s => $('status').textContent = s;

  const safe = (s,prefix) =>
    typeof s === 'string' &&
    s.startsWith(prefix) &&
    s.length < 512 &&
    !/[\s\x00-\x1f]/.test(s);

  const text = s =>
    typeof s === 'string' &&
    s.length > 0 &&
    s.length <= 1024 &&
    !/[\x00-\x1f]/.test(s);

  const sleep = ms =>
    new Promise(r => setTimeout(r,ms));

  async function delay(ms) {
    const end = Date.now()+ms;

    while (!stop && Date.now()<end) {
      await sleep(Math.min(200,end-Date.now()));
    }
  }

  // ─── Rate limiting ───────────────────────

  function cooling() {
    cooldown = Math.max(
      cooldown,
      Number(GM_getValue('cooldown',0)) || 0
    );

    return Date.now()<cooldown;
  }

  function check() {
    if (stop || !enabled) {
      throw Error('Stopped');
    }

    if (cooling()) {
      throw Error(
        'Cooldown until ' +
        new Date(cooldown).toLocaleTimeString()
      );
    }
  }

  function rateLimit(response) {
    const h =
      response?.headers?.get('Retry-After') ?? null;

    const seconds = h===null ? NaN : Number(h);
    const date = h===null ? NaN : Date.parse(h);

    const ms =
      Number.isFinite(seconds) && seconds>=0
        ? seconds*1000
        : Number.isFinite(date)
          ? Math.max(0,date-Date.now())
          : 120000;

    cooldown = Math.max(
      cooldown,
      Date.now()+Math.max(ms,120000)
    );

    GM_setValue('cooldown',cooldown);

    return 'Rate limited. Cooldown until ' +
      new Date(cooldown).toLocaleTimeString();
  }

  // ─── Request handling ─────────────────────

  async function request(url,options={}) {
    check();

    const c = new AbortController();
    const timer = setTimeout(()=>c.abort(),45000);

    try {
      const r = await fetch(url,{
        ...options,
        credentials:'same-origin',
        cache:'no-store',
        signal:c.signal,
        redirect:'error'
      });

      if (r.status===429) {
        throw Error(rateLimit(r));
      }

      if (!r.ok) {
        throw Error('HTTP '+r.status);
      }

      return await r.json();

    } finally {
      clearTimeout(timer);
    }
  }

  async function session(expected=null) {
    const s = await request('/api/auth/session');

    if (
      typeof s.accessToken!=='string' ||
      !s.accessToken ||
      !s.user?.id
    ) {
      throw Error('Authenticated session unavailable');
    }

    const key = JSON.stringify([
      s.user.id,
      s.account?.id ?? null
    ]);

    if (expected!==null && key!==expected) {
      throw Error('Account changed; refresh required');
    }

    return {
      token:s.accessToken,
      key
    };
  }

  // ─── Metadata normalization ───────────────

  function thumbURL(raw) {
    if (typeof raw!=='string' || !raw) return null;

    try {
      const u = new URL(raw,location.origin);

      return (
        u.origin===location.origin &&
        !u.username &&
        !u.password &&
        (
          u.pathname==='/backend-api/estuary/content' ||
          /^\/library\/files\/[A-Za-z0-9_-]+\/thumbnail$/
            .test(u.pathname)
        )
      ) ? u.href : null;

    } catch {
      return null;
    }
  }

  function normal(n) {
    if (
      n?.kind!=='file' ||
      n.trashed_at!=null
    ) return null;

    if (
      !safe(n.id,'libfile_') ||
      !safe(n.file_id,'file_') ||
      !text(n.name)
    ) {
      throw Error('Unknown file schema');
    }

    const ext =
      typeof n.file_extension==='string' &&
      n.file_extension
        ? n.file_extension
        : n.name.includes('.')
          ? n.name.split('.').pop()
          : 'unknown';

    const type = ext.toLowerCase();

    return {
      id:n.id,
      fileId:n.file_id,
      name:n.name,
      parent:n.parent_directory_id,
      root:n.is_root_level===true,
      project:typeof n.gizmo_id==='string' ? n.gizmo_id : null,
      conflict:false,
      type,

      owned:n.access_kind==='owned',

      image:
        String(n.mime_type||'').startsWith('image/') ||
        /^(jpe?g|png|webp|gif|bmp|avif|svg|tiff?|heic|heif|ico)$/
          .test(type),

      thumb:
        thumbURL(n.thumbnail_url) ||
        thumbURL(n.thumbnail_preview_url)
    };
  }

  const eligible = f =>
    f.owned && !f.conflict &&
    typeof f.parent==='string' &&
    /^[a-zA-Z0-9_-]{1,512}$/.test(f.parent);

  // ─── Filtering ───────────────────────────

  function matches() {
    const q = $('q').value.trim().toLowerCase();
    const t = $('type').value;
    const folder = $('folder').value;

    return [...files.values()]
      .filter(f =>
        (!q || f.name.toLowerCase().includes(q)) &&
        (!t || (t==='@images' ? f.image : f.type===t)) &&
        (!folder || folderKey(f)===folder) &&
        (!$('gallery').checked || f.image) &&
        (!$('only').checked || selected.has(f.id))
      )
      .sort((a,b)=>a.name.localeCompare(b.name));
  }

  function types() {
    const t = $('type').value;

    $('type').replaceChildren(
      new Option('All types',''),
      new Option('All images','@images')
    );

    const extensions = [
      ...new Set(
        [...files.values()].map(f=>f.type)
      )
    ].sort();

    for (const k of extensions) {
      $('type').add(new Option(k,k));
    }

    if ([...$('type').options].some(o=>o.value===t)) {
      $('type').value=t;
    }
  }

  const directoryID = id =>
    typeof id==='string' && /^[a-zA-Z0-9_-]{1,512}$/.test(id);

  function folderKey(f) {
    if (f.root || (rootId && f.parent===rootId)) return '@root';
    if (directoryID(f.parent)) return 'dir:'+f.parent;
    if (directoryID(f.project)) return 'project:'+f.project;
    return '@unknown';
  }

  function folderName(key) {
    if (key==='@root') return 'Root / personal';
    if (key==='@unknown') return 'Unknown folder';
    const id=key.slice(key.indexOf(':')+1);
    return directories.get(id)?.name ||
      (key.startsWith('project:') ? 'Project ' : 'Folder ')+id.slice(-8);
  }

  function folders() {
    const current=$('folder').value;
    const counts=new Map();
    for (const f of files.values()) {
      const key=folderKey(f);
      counts.set(key,(counts.get(key)||0)+1);
    }
    $('folder').replaceChildren(new Option('All folders / projects',''));
    const keys=[...counts.keys()].sort((a,b)=>
      folderName(a).localeCompare(folderName(b)));
    for (const key of keys) {
      $('folder').add(new Option(folderName(key)+' ('+counts.get(key)+')',key));
    }
    if (counts.has(current)) $('folder').value=current;
  }

  // ─── Thumbnail engine ─────────────────────
  // Only current displayed page.
  // One request at a time.
  // No persistent preview cache.

  let observer = null;
  let generation = 0;
  let queue = [];
  let active = null;
  let controller = null;

  const objectURLs = new Set();

  function closeLarge() {
    if ($('large').open) {
      $('large').close();
    }

    $('largeImage').removeAttribute('src');
  }

  function resetPreviews() {
    generation++;

    observer?.disconnect();
    observer = null;

    queue = [];

    controller?.abort();

    closeLarge();

    for (const url of objectURLs) {
      URL.revokeObjectURL(url);
    }

    objectURLs.clear();
  }

  async function thumbnail(job) {
    const c = new AbortController();
    controller = c;

    const timer = setTimeout(()=>c.abort(),15000);

    try {
      const r = await fetch(job.file.thumb,{
        credentials:'same-origin',
        cache:'no-store',
        mode:'same-origin',
        redirect:'follow',
        referrerPolicy:'no-referrer',
        signal:c.signal
      });

      if (r.status===429) {
        $('gallery').checked=false;
        status(rateLimit(r));
        render();
        return;
      }

      if ([401,403].includes(r.status) || r.status>=500) {
        $('gallery').checked=false;
        status('Preview loading stopped: HTTP '+r.status);
        render();
        return;
      }

      if (!r.ok) {
        throw Error('Unavailable');
      }

      const max = 5*1024*1024;

      if (Number(r.headers.get('content-length'))>max) {
        throw Error('Too large');
      }

      const blob = await r.blob();

      if (
        !blob.type.startsWith('image/') ||
        blob.size>max
      ) {
        throw Error('Invalid thumbnail');
      }

      if (
        c.signal.aborted ||
        job.g!==generation ||
        !job.button.isConnected
      ) return;

      const url = URL.createObjectURL(blob);
      objectURLs.add(url);

      const img = document.createElement('img');

      img.alt=job.file.name;
      img.src=url;

      job.button.replaceChildren(img);

      job.button.onclick=()=>{
        $('largeName').textContent=job.file.name;
        $('largeImage').src=url;

        if (!$('large').open) {
          $('large').showModal();
        }
      };

    } catch {
      if (
        !c.signal.aborted &&
        job.g===generation &&
        job.button.isConnected
      ) {
        job.button.textContent='Preview unavailable';
      }

    } finally {
      clearTimeout(timer);

      if (controller===c) {
        controller=null;
      }
    }
  }

  function pump() {
    if (
      active ||
      busy ||
      !enabled ||
      !complete ||
      !$('gallery').checked ||
      cooling()
    ) return;

    let job;

    while (queue.length) {
      const candidate = queue.shift();

      if (
        candidate.g===generation &&
        candidate.button.isConnected
      ) {
        job=candidate;
        break;
      }
    }

    if (!job) return;

    active = thumbnail(job).finally(()=>{
      active=null;
      pump();
    });
  }

  function observe(jobs) {
    if (!jobs.length) return;

    const byButton = new Map(
      jobs.map(j=>[j.button,j])
    );

    observer = new IntersectionObserver(entries=>{
      for (const e of entries) {
        if (!e.isIntersecting) continue;

        observer?.unobserve(e.target);

        const j = byButton.get(e.target);

        if (j && j.g===generation) {
          queue.push(j);
        }
      }

      pump();

    },{
      root:$('rows'),
      rootMargin:'0px'
    });

    jobs.forEach(j=>observer.observe(j.button));
  }

  // ─── Controls and selection ───────────────

  function controls(list=matches()) {
    const size = $('gallery').checked ? 24 : 60;

    $('count').textContent =
      `${list.length} matches / ` +
      `${files.size} indexed / ` +
      `${selected.size} selected`;

    $('pages').textContent =
      `${page+1} / ` +
      `${Math.max(1,Math.ceil(list.length/size))}`;

    $('prev').disabled=page===0;
    $('next').disabled=(page+1)*size>=list.length;

    $('scan').disabled=busy;
    $('stop').disabled=!busy;
    $('all').disabled=busy||!complete;
    $('clear').disabled=busy;

    $('trash').disabled=
      busy||!complete||!selected.size;

    $('batch').disabled=busy;
    $('delay').disabled=busy;
    $('gallery').disabled=busy||!complete;
  }

  function selectionChanged() {
    if ($('only').checked) {
      render();
      return;
    }

    controls();

    // Avoid reloading thumbnails on selection changes.
    for (const cb of $('rows').querySelectorAll('input[data-id]')) {
      cb.checked=selected.has(cb.dataset.id);

      cb.closest('.tile')?.classList.toggle(
        'chosen',
        cb.checked
      );
    }
  }

  // ─── Render ───────────────────────────────

  function render() {
    resetPreviews();

    const list = matches();
    const gallery = $('gallery').checked;
    const size = gallery ? 24 : 60;

    page = Math.max(
      0,
      Math.min(page,Math.ceil(list.length/size)-1)
    );

    controls(list);

    $('rows').classList.toggle('gallery',gallery);
    $('rows').replaceChildren();

    const jobs = [];

    for (const f of list.slice(
      page*size,
      (page+1)*size
    )) {
      const row = document.createElement('label');
      row.className='file';

      const cb = document.createElement('input');

      cb.type='checkbox';
      cb.dataset.id=f.id;
      cb.checked=selected.has(f.id);
      cb.disabled=busy||!complete||!eligible(f);

      cb.onchange=()=>{
        cb.checked
          ? selected.add(f.id)
          : selected.delete(f.id);

        selectionChanged();
      };

      const name = document.createElement('span');

      name.className='name';

      name.textContent =
        f.name + (!eligible(f) ? ' · protected' : '');

      const locationLabel=document.createElement('span');
      locationLabel.className='location';
      locationLabel.textContent=folderName(folderKey(f))+
        (f.conflict ? ' · conflicting metadata; refresh required' : '');
      name.append(locationLabel);

      row.append(cb,name);

      if (gallery) {
        const tile = document.createElement('div');

        tile.className='tile';

        tile.classList.toggle(
          'chosen',
          cb.checked
        );

        const b = document.createElement('button');

        b.className='thumb';
        b.type='button';

        b.textContent = f.thumb
          ? 'Loading preview…'
          : 'No thumbnail supplied';

        if (f.thumb) {
          jobs.push({
            button:b,
            file:f,
            g:generation
          });
        }

        const link = document.createElement('a');

        link.href =
          '/space/file/'+encodeURIComponent(f.id);

        link.target='_blank';
        link.rel='noopener noreferrer';
        link.textContent='Open in Space';

        tile.append(b,row,link);
        $('rows').append(tile);

      } else {
        const ext = document.createElement('span');

        ext.className='muted';
        ext.textContent=f.type;

        row.append(ext);
        $('rows').append(row);
      }
    }

    if (
      enabled &&
      !busy &&
      complete &&
      gallery &&
      !cooling()
    ) {
      observe(jobs);
    }
  }

  // ─── Metadata scan ────────────────────────

  // Multiple read-only views. Keep IDs and cursors only in this page.
  const HOME_BODY = {
    home_tab:'your_items',
    include_pinned_sites:true,
    include_site_projects:true,
    include_sites:true,
    ranking_enabled:false
  };

  const SHEETS_BODY = {
    categories:['spreadsheets'],
    defer_page_sharing_badges:true,
    defer_site_metadata:true,
    enable_page_type_filters:true,
    exclude_embedded_artifacts:true,
    exclude_space_roots:true,
    include_hidden_files:false,
    include_imagegen_files:true,
    include_pages:true,
    include_saved_entities:false,
    include_sites:true,
    include_uploaded_files:true,
    limit:50,
    providers:[],
    ranking:'suggested',
    source:null,
    trashed_only:false
  };

  async function scan() {
    if (busy||!enabled) return;
    busy=true;
    stop=false;
    complete=false;
    $('gallery').checked=false;
    files.clear();
    selected.clear();
    directories.clear();
    rootId=null;
    page=0;
    scope=null;
    types();
    folders();
    render();

    if (active) await active;

    const pending=new Set(), visited=new Set();
    let pages=0, folderCount=0, sheetsAdded=0;
    let skipped=0, requests=0;

    function discover(id) {
      if (directoryID(id) && id!==rootId && !visited.has(id))
        pending.add(id);
    }

    function recordDirectory(n) {
      if (!directoryID(n.id)) throw Error('Invalid directory ID');
      if (n.access_kind!=='owned' || n.trashed_at!=null) return;
      if (n.is_root===true) return;
      if (text(n.name)) directories.set(n.id,{name:n.name});
      discover(n.id);
    }

    function record(n) {
      if (n?.kind==='directory') {
        recordDirectory(n);
        return;
      }
      if (n?.kind!=='file') {
        // Other entity types are never deletion targets.
        skipped++;
        return;
      }
      const f=normal(n);
      if (!f) return;
      const previous=files.get(f.id);
      if (previous) {
        // A move/rename/version change during a scan must not select
        // an ambiguous target. Never silently replace its delete payload.
        const conflict=previous.conflict ||
          previous.fileId!==f.fileId || previous.name!==f.name ||
          previous.parent!==f.parent || previous.owned!==f.owned;
        files.set(f.id,{
          ...previous,
          root:previous.root||f.root,
          project:previous.project||f.project,
          thumb:previous.thumb||f.thumb,
          conflict
        });
      } else {
        files.set(f.id,f);
      }
      if (f.owned && !f.root && !previous?.conflict) discover(f.parent);
    }

    function categoryNode(n) {
      // The category response uses flat file_name/directory_id records.
      // Native non-file objects must never enter the deletion engine.
      if (n?.kind==='directory') return n;
      if (n?.kind==='file') return n;
      if (n?.kind!=null || !safe(n?.id,'libfile_') ||
          !safe(n?.file_id,'file_') || !text(n?.file_name)) return null;
      return {...n,kind:'file',name:n.file_name,
        parent_directory_id:n.directory_id};
    }

    async function read(url,body=null) {
      if (requests>0) await delay(Number($('speed').value));
      check();
      if (++requests>4000) throw Error('Scan request limit');
      const s=await session(scope);
      scope=s.key;
      const options={headers:{Authorization:'Bearer '+s.token}};
      if (body!==null) {
        options.method='POST';
        options.headers['Content-Type']='application/json';
        options.body=JSON.stringify(body);
      }
      const d=await request(url,options);
      check();
      await session(scope);
      check();
      return d;
    }

    async function walk(label,load,extract) {
      const seen=new Set();
      let cursor=null;
      for (;;) {
        const d=await load(cursor);
        if (!d || !Object.hasOwn(d,'cursor'))
          throw Error('Unknown pagination format: '+label);
        const entries=extract(d);
        if (!Array.isArray(entries))
          throw Error('Unknown listing format: '+label);
        for (const n of entries) record(n);
        pages++;
        if (pages>4000) throw Error('Scan page limit');
        types();
        folders();
        render();
        status(label+': '+files.size+' files / '+pages+' pages / '+
          folderCount+' folders scanned');
        if (d.cursor===null) break;
        if (typeof d.cursor!=='string' || !d.cursor ||
          d.cursor.length>65536 || seen.has(d.cursor))
          throw Error('Invalid or repeated cursor: '+label);
        seen.add(d.cursor);
        cursor=d.cursor;
      }
    }

    function nodeURL(cursor,folder=null) {
      const q=new URLSearchParams();
      if (folder!==null) {
        q.set('parent_directory_id',folder);
        q.set('include_files','true');
        q.set('include_saved_entities','false');
      }
      if (cursor!==null) q.set('cursor',cursor);
      return LIST+(q.size?'?'+q.toString():'');
    }

    async function foldersPass() {
      while (pending.size) {
        const id=pending.values().next().value;
        pending.delete(id);
        if (id===rootId || visited.has(id)) continue;
        if (visited.size>=1000) throw Error('Folder scan limit');
        visited.add(id);
        folderCount++;
        await walk('Folder: '+folderName('dir:'+id),
          cursor=>read(nodeURL(cursor,id)),d=>d.items);
      }
    }

    try {
      status('Discovering root directory...');
      const path=await read(ROOT);
      const root=Array.isArray(path?.items) &&
        path.items.find(n=>n?.is_root===true && n.access_kind==='owned');
      if (!directoryID(root?.id)) throw Error('Root directory unavailable');
      rootId=root.id;
      visited.add(rootId);

      await walk('Default file listing',
        cursor=>read(nodeURL(cursor)),d=>d.items);

      await walk('Home directory discovery',
        cursor=>read(LIBRARY,{...HOME_BODY,cursor}),
        d=>{
          if (!Array.isArray(d.home_items))
            throw Error('Unknown home listing format');
          if (d.home_items.some(x=>!x || typeof x.node!=='object' || !x.node))
            throw Error('Unknown home entry format');
          return d.home_items.map(x=>x.node);
        });

      // First try folders directly; compare Sheets afterwards to learn
      // whether the category view contains anything missed by directories.
      await foldersPass();

      const beforeSheets=files.size;
      await walk('Sheets cross-check',
        cursor=>read(LIBRARY,{...SHEETS_BODY,cursor}),
        d=>{
          if (!Array.isArray(d.items))
            throw Error('Unknown category listing format');
          return d.items.map(categoryNode);
        });
      sheetsAdded=files.size-beforeSheets;

      // A file in Sheets may reveal a previously undiscovered directory.
      await foldersPass();

      const conflicts=[...files.values()].filter(f=>f.conflict).length;
      complete=true;
      status('Scan complete: '+files.size+' files; '+folderCount+
        ' folders scanned.\nSheets added '+sheetsAdded+
        ' unique files after the initial folder scan.'+
        (conflicts?'\n'+conflicts+' conflicting records protected.':'')+
        (skipped?'\n'+skipped+' non-file/unrecognized entries skipped.':'')+
        '\nSearch and select.');
    } catch(e) {
      complete=false;
      status('Scan stopped: '+e.message+
        '\nPartial index is read-only. Scan again.');
    } finally {
      busy=false;
      types();
      folders();
      render();
    }
  }

  // ─── Batch soft deletion ──────────────────

  async function trash() {
    if (
      busy ||
      !complete ||
      !enabled ||
      !selected.size
    ) return;

    if (cooling()) {
      status(
        'Cooldown until ' +
        new Date(cooldown).toLocaleTimeString()
      );

      return;
    }

    // Freeze selection independently of filters or DOM.
    const targets = [...selected].map(
      id=>files.get(id)
    );

    if (targets.some(f=>!f||!eligible(f))) {
      status('Protected or missing files.');
      return;
    }

    const n=targets.length;

    if (
      prompt(
        `Move ${n} selected files to Trash?\n` +
        'Previously selected files outside this filter are included.\n' +
        `Type TRASH ${n} to approve.`
      ) !== `TRASH ${n}`
    ) return;

    // Enforce limits inside the removal engine.
    const batchSize = Math.max(
      1,
      Math.min(
        25,
        Math.floor(Number($('batch').value)||1)
      )
    );

    const pause = Math.max(
      10000,
      Number($('delay').value)||10000
    );

    busy=true;
    stop=false;

    // Disable and cancel preview requests.
    $('gallery').checked=false;

    render();

    if (active) await active;

    let done=0;
    let uncertain=false;

    try {
      for (let i=0;i<n;i+=batchSize) {
        check();

        const s=await session(scope);

        check();

        const batch=targets.slice(i,i+batchSize);

        uncertain=true;

        const d=await request(TRASH,{
          method:'POST',

          headers:{
            Authorization:'Bearer '+s.token,
            'Content-Type':'application/json'
          },

          body:JSON.stringify({
            files:batch.map(f=>({
              file_id:f.fileId,
              file_name:f.name,
              library_file_id:f.id,
              parent_directory_id:f.parent
            }))
          })
        });

        if (!Array.isArray(d.files)) {
          throw Error('Missing per-file results');
        }

        const ids = new Set(batch.map(f=>f.id));
        const results = new Map();

        for (const r of d.files) {
          if (
            !ids.has(r?.library_file_id) ||
            results.has(r.library_file_id)
          ) {
            throw Error(
              'Unexpected or duplicate response ID'
            );
          }

          results.set(r.library_file_id,r);
        }

        let failed=false;

        for (const f of batch) {
          const r=results.get(f.id);

          if (
            r?.success===true &&
            Number.isInteger(r.status_code) &&
            r.status_code>=200 &&
            r.status_code<300
          ) {
            files.delete(f.id);
            selected.delete(f.id);
            done++;

          } else {
            failed=true;

            if (r?.status_code===429) {
              rateLimit(null);
            }
          }
        }

        render();

        status(
          `Trashed ${done}/${n}. ` +
          `${selected.size} still selected.`
        );

        if (failed||d.success!==true) {
          throw Error('Partial or unconfirmed result');
        }

        uncertain=false;

        if (i+batchSize<n) {
          await delay(pause);
        }
      }

      status(
        `Finished: ${done}/${n} moved to Trash.`
      );

    } catch(e) {
      if (uncertain) {
        complete=false;
      }

      status(
        `Stopped: ${e.message}\n` +
        `Confirmed: ${done}/${n}. ` +
        (
          uncertain
            ? 'Refresh before retry; latest batch may have changed server state.'
            : 'Remaining selection retained.'
        )
      );

    } finally {
      busy=false;
      types();
      folders();
      render();
    }
  }

  // ─── Event handlers ───────────────────────

  $('toggle').onclick=()=>{
    enabled=!enabled;

    $('toggle').textContent =
      enabled ? 'Cleanup ON' : 'Cleanup OFF';

    $('panel').hidden=!enabled;

    if (!enabled) {
      stop=true;
      $('gallery').checked=false;
      resetPreviews();
      return;
    }

    if (!busy&&!complete) {
      void scan();
    } else {
      render();
    }
  };

  $('scan').onclick=scan;
  $('trash').onclick=trash;

  $('stop').onclick=()=>{
    stop=true;
    status('Stopping after current request settles…');
  };

  $('all').onclick=()=>{
    for (const f of matches()) {
      if (eligible(f)) {
        selected.add(f.id);
      }
    }

    selectionChanged();
  };

  $('clear').onclick=()=>{
    selected.clear();
    selectionChanged();
  };

  for (const id of ['q','type','folder','only']) {
    $(id).oninput=()=>{
      page=0;
      render();
    };
  }

  $('gallery').onchange=()=>{
    if ($('gallery').checked) {
      if (cooling()) {
        $('gallery').checked=false;
        status('Cooldown active.');

      } else {
        $('type').value='@images';
      }
    }

    page=0;
    render();
  };

  $('prev').onclick=()=>{
    page--;
    render();
  };

  $('next').onclick=()=>{
    page++;
    render();
  };

  $('closeLarge').onclick=closeLarge;

  $('large').addEventListener('close',()=>{
    $('largeImage').removeAttribute('src');
  });

  window.addEventListener(
    'pagehide',
    resetPreviews
  );

  types();
  folders();
  render();

})();
