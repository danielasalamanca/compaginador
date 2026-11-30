const { PDFDocument, rgb } = PDFLib;
const MM = 72 / 25.4;
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
const $ = id => document.getElementById(id);
const val = name => document.querySelector(`input[name=${name}]:checked`).value;

// pages: { name, doc (PDFDocument), idx } o { blank: true } para las insertadas a mano
let pages = [];
let dragFrom = null;

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });

async function addFiles(files) {
  const list = [...files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  list.sort((a, b) => collator.compare(a.name, b.name));
  const errors = [];
  showError(list.length === 0 && files.length ? 'Solo se pueden subir archivos PDF.' : '');
  for (const f of list) {
    try {
      const buf = await f.arrayBuffer();
      const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
      const src = { pdf: pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise };
      for (let i = 0; i < doc.getPageCount(); i++) {
        pages.push({ name: f.name, doc, src, idx: i, multi: doc.getPageCount() > 1 });
      }
    } catch (e) {
      errors.push(f.name);
    }
  }
  if (errors.length) showError('No se pudo leer: ' + errors.join(', ') + '. Comprueba que no estén protegidos o dañados.');
  render();
}

let thumbQueue = Promise.resolve();
function queueThumb(p, img) {
  thumbQueue = thumbQueue.then(async () => {
    if (!p.thumb) {
      try {
        const pg = await (await p.src.pdf).getPage(p.idx + 1);
        const base = pg.getViewport({ scale: 1 });
        const vp = pg.getViewport({ scale: 240 / base.width });
        const c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await pg.render({ canvasContext: c.getContext('2d'), viewport: vp, background: 'rgb(255,255,255)' }).promise;
        p.thumb = c.toDataURL('image/jpeg', .8);
        img.width = vp.width / 2; img.height = vp.height / 2;
      } catch (e) { console.warn('Miniatura no disponible', e); return; }
    }
    if (img.isConnected) img.src = p.thumb;
  });
}

function showError(msg) {
  const e = $('error');
  e.textContent = msg || '';
  e.hidden = !msg;
}

function move(from, to) {
  if (to < 0 || to >= pages.length) return;
  pages.splice(to, 0, pages.splice(from, 1)[0]);
  render({ focus: to });
}

// Tamaño de referencia para una hoja en blanco: la página real anterior, o la siguiente (A4 si no hay ninguna)
function sizeNear(i) {
  const p = pages.slice(0, i + 1).reverse().find(x => !x.blank) || pages.find(x => !x.blank);
  return p ? p.doc.getPage(p.idx).getSize() : { width: 595.28, height: 841.89 };
}

function insertBlanks(at, count) {
  pages.splice(at, 0, ...Array.from({ length: count }, () => ({ blank: true })));
}

// Opciones de "Dónde": la posición k inserta después de la página k (0 = al principio)
function fillBlankPos() {
  const sel = $('blankPos');
  const atEnd = sel.selectedIndex === sel.options.length - 1;
  const old = sel.selectedIndex;
  sel.replaceChildren(new Option('Al principio', 0),
    ...pages.map((_, i) => new Option(i === pages.length - 1 ? 'Al final' : `Después de la página ${i + 1}`, i + 1)));
  sel.selectedIndex = atEnd ? pages.length : Math.min(old, pages.length);
}

// Ordena los archivos por nombre; las páginas en blanco se quedan en su posición
function sortByName() {
  const real = pages.filter(p => !p.blank).sort((a, b) => collator.compare(a.name, b.name) || a.idx - b.idx);
  pages = pages.map(p => p.blank ? p : real.shift());
  render();
}

function render(opts = {}) {
  const has = pages.length > 0;
  $('pages-sec').hidden = $('opts').hidden = $('go-sec').hidden = !has;
  $('count').textContent = pages.length;
  const ol = $('pages');
  ol.innerHTML = '';
  pages.forEach((p, i) => {
    const li = document.createElement('li');
    li.draggable = true;
    const label = p.blank ? 'En blanco' : p.name + (p.multi ? ` (pág. ${p.idx + 1})` : '');
    const thumb = p.blank ? '<div class="thumb blank" aria-hidden="true"></div>' : '<img class="thumb" alt="" width="120" height="160">';
    li.innerHTML = `${thumb}<span class="pn">Página ${i + 1}</span><span class="pf"></span>
      <div class="acts">
        <button type="button" data-a="prev" aria-label="Mover la página ${i + 1} antes">←</button>
        <button type="button" data-a="next" aria-label="Mover la página ${i + 1} después">→</button>
        <button type="button" data-a="del" aria-label="Quitar la página ${i + 1}">✕</button>
      </div>
      <button type="button" class="add-blank" aria-label="Insertar una página en blanco después de la página ${i + 1}">+ Blanca después</button>`;
    const pf = li.querySelector('.pf');
    pf.textContent = pf.title = label;
    const img = li.querySelector('.thumb');
    if (p.blank) {
      const size = sizeNear(i);
      img.style.aspectRatio = `${size.width} / ${size.height}`;
    } else if (p.thumb) img.src = p.thumb; else queueThumb(p, img);
    const [prev, next, del, add] = li.querySelectorAll('button');
    add.onclick = () => { insertBlanks(i + 1, 1); render({ focus: i + 1 }); };
    prev.disabled = i === 0;
    next.disabled = i === pages.length - 1;
    prev.onclick = () => move(i, i - 1);
    next.onclick = () => move(i, i + 1);
    del.onclick = () => { pages.splice(i, 1); render({ focus: Math.min(i, pages.length - 1) }); };
    li.ondragstart = () => { dragFrom = i; li.classList.add('drag'); };
    li.ondragend = () => { li.classList.remove('drag'); dragFrom = null; };
    li.ondragover = e => { e.preventDefault(); li.classList.add('over'); };
    li.ondragleave = () => li.classList.remove('over');
    li.ondrop = e => { e.preventDefault(); if (dragFrom !== null && dragFrom !== i) move(dragFrom, i); };
    ol.appendChild(li);
  });
  fillBlankPos();
  if (opts.focus !== undefined && opts.focus >= 0) {
    // mantener el foco en el botón que acaba de usarse (o en el vecino si se quitó)
    const li = ol.children[opts.focus];
    const btn = li && li.querySelectorAll('button:not(:disabled)')[0];
    if (btn) btn.focus();
  }
  updatePlan();
}

// Devuelve la lista de hojas: cada hoja es [izq, der] con índices de página (null = en blanco)
function buildSheets() {
  const mode = val('mode'), rtl = val('binding') === 'rtl', cover = $('cover').checked;
  let seq = pages.map((_, i) => i);
  let sheets = [];
  if (mode === 'single') {
    return seq.map(i => [i]);
  }
  if (mode === 'spreads') {
    if (cover) seq.unshift(null); // portada sola a la derecha
    if (seq.length % 2) seq.push(null);
    for (let i = 0; i < seq.length; i += 2) sheets.push([seq[i], seq[i + 1]]);
  } else {
    while (seq.length % 4) seq.push(null);
    const n = seq.length;
    for (let i = 0; i < n / 2; i += 2) {
      sheets.push([seq[n - 1 - i], seq[i]]);         // frente
      sheets.push([seq[i + 1], seq[n - 2 - i]]);     // reverso
    }
  }
  if (rtl) sheets = sheets.map(s => [s[1], s[0]]);
  return sheets;
}

function updateTips() {
  const n = pages.length, mode = val('mode'), cover = $('cover').checked;
  const plural = (k, a, b) => `${k} ${k === 1 ? a : b}`;
  let html;
  if (mode === 'single') {
    html = '<p class="good">Con "Solo unir" sirve cualquier número de páginas.</p>';
  } else if (mode === 'booklet') {
    const up = Math.ceil(n / 4) * 4, down = Math.floor(n / 4) * 4;
    const chips = [4, 8, 12, 16, 20, 24, 28, 32].filter(x => x <= Math.max(32, up)).map(x => `<span>${x}</span>`).join('');
    if (n % 4 === 0) {
      html = `<p class="good">✓ ${n} páginas es un número perfecto para un cuadernillo.</p>`;
    } else {
      html = `<p class="warn">Con ${n} páginas sobran huecos: un cuadernillo necesita un múltiplo de 4.</p><ul>
        <li>Añade ${plural(up - n, 'página', 'páginas')} hasta llegar a <strong>${up}</strong>.</li>
        ${down >= 4 ? `<li>O quita ${plural(n - down, 'página', 'páginas')} para quedarte en <strong>${down}</strong>.</li>` : ''}
        <li>Si no cambias nada, ${up - n === 1 ? 'se añadirá' : 'se añadirán'} ${plural(up - n, 'página en blanco', 'páginas en blanco')} al final, y la contraportada quedará en el interior.</li>
        <li>Para elegir dónde van las páginas en blanco, usa «Insertar páginas en blanco».</li></ul>`;
    }
    html += `<p style="margin-top:12px">Cada hoja impresa a doble cara aporta 4 páginas. Números que encajan:</p><div class="chips">${chips}</div>
      <p style="margin-top:10px" class="hint">Pasadas unas 60–80 páginas, el cuadernillo se abulta al doblarse. Conviene dividirlo en varios.</p>`;
  } else {
    const ok = cover ? n % 2 === 1 : n % 2 === 0;
    if (ok) {
      html = `<p class="good">✓ ${n} páginas encaja bien${cover ? ' con portada sola' : ''}.</p>`;
    } else {
      html = `<p class="warn">Con ${n} páginas ${cover ? 'y portada sola ' : ''}quedará una página sola al final.</p>
        <ul><li>${cover ? 'Usa un número impar' : 'Usa un número par'}: añade o quita 1 página (${n + 1} o ${Math.max(1, n - 1)}).</li></ul>`;
    }
  }
  $('tips').innerHTML = html;
}

function sheetLabel(k, mode) {
  if (mode === 'single') return 'Hoja ' + (k + 1);
  return mode === 'booklet' ? (k % 2 ? 'Reverso' : 'Frente') + ' ' + (Math.floor(k / 2) + 1) : 'Cara ' + (k + 1);
}

function updatePlan() {
  updateTips();
  if (!pages.length) return;
  const sheets = buildSheets();
  const lab = i => i === null ? 'en blanco' : 'pág. ' + (i + 1) + (pages[i].blank ? ' (en blanco)' : '');
  const mode = val('mode');
  clearPreview();
  $('more').hidden = mode === 'single';
  $('cover-row').hidden = mode !== 'spreads';
  const blanks = sheets.flat().filter(x => x === null).length;
  let summary, rows;
  if (mode === 'single') {
    summary = `Se generará un PDF de ${pages.length} páginas, una por hoja.`;
    rows = sheets.map((s, k) => `Hoja ${k + 1}: ${lab(s[0])}`);
  } else {
    const hojas = Math.ceil(sheets.length / 2);
    summary = `Se generará un PDF de ${sheets.length} caras (${hojas} ${hojas === 1 ? 'hoja' : 'hojas'} a doble cara)` +
      (blanks ? `, con ${blanks} ${blanks === 1 ? 'página en blanco añadida automáticamente' : 'páginas en blanco añadidas automáticamente'}` : '') +
      '. Al imprimir, elige doble cara y voltear por el borde corto.';
    rows = sheets.map((s, k) => `${sheetLabel(k, mode)}: ${lab(s[0])} y ${lab(s[1])}`);
  }
  $('summary').textContent = summary;
  $('plan').innerHTML = rows.join('<br>');
}

async function buildPdfBytes() {
  {
    const sheets = buildSheets();
    const out = await PDFDocument.create();
    const first = sizeNear(0);
    const w = first.width, h = first.height;
    const gap = (parseFloat($('gap').value) || 0) * MM;
    const marks = $('marks').checked;
    const mode = val('mode');

    // Incrustar cada página una sola vez
    // (las páginas sin contenido quedan en null: pdf-lib no puede incrustarlas)
    const embedded = await Promise.all(pages.map(p => {
      const src = p.blank ? null : p.doc.getPage(p.idx);
      return src && src.node.Contents() ? out.embedPage(src) : null;
    }));

    const place = (page, ep, x, cellW, cellH) => {
      if (!ep) return;
      const s = Math.min(cellW / ep.width, cellH / ep.height);
      const dw = ep.width * s, dh = ep.height * s;
      page.drawPage(ep, { x: x + (cellW - dw) / 2, y: (cellH - dh) / 2, width: dw, height: dh });
    };

    for (const s of sheets) {
      if (mode === 'single') {
        const ep = embedded[s[0]];
        const p = pages[s[0]];
        const size = ep || (p.blank ? sizeNear(s[0]) : p.doc.getPage(p.idx).getSize());
        const pg = out.addPage([size.width, size.height]);
        if (ep) pg.drawPage(ep);
        continue;
      }
      const pg = out.addPage([w * 2 + gap, h]);
      place(pg, s[0] === null ? null : embedded[s[0]], 0, w, h);
      place(pg, s[1] === null ? null : embedded[s[1]], w + gap, w, h);
      if (marks) {
        const cx = w + gap / 2;
        pg.drawLine({ start: { x: cx, y: 0 }, end: { x: cx, y: 8 }, thickness: .5, color: rgb(0, 0, 0) });
        pg.drawLine({ start: { x: cx, y: h }, end: { x: cx, y: h - 8 }, thickness: .5, color: rgb(0, 0, 0) });
      }
    }
    return await out.save();
  }
}

async function generate() {
  const btn = $('go'), st = $('status');
  btn.disabled = true; st.className = ''; st.textContent = 'Preparando tu PDF…';
  try {
    const bytes = await buildPdfBytes();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    a.download = 'compaginado.pdf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    st.className = 'ok'; st.textContent = 'Listo: tu PDF se ha descargado como compaginado.pdf.';
  } catch (e) {
    console.error(e);
    st.textContent = 'No se pudo crear el PDF. ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

function clearPreview() {
  const pv = $('preview');
  if (pv) { pv.innerHTML = ''; pv.hidden = true; }
}

async function showPreview() {
  const btn = $('previewBtn'), pv = $('preview'), st = $('status');
  btn.disabled = true; st.className = ''; st.textContent = 'Preparando la vista previa…';
  try {
    const mode = val('mode');
    const bytes = await buildPdfBytes();
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
    pv.innerHTML = ''; pv.hidden = false;
    for (let k = 1; k <= pdf.numPages; k++) {
      const pg = await pdf.getPage(k);
      const base = pg.getViewport({ scale: 1 });
      const vp = pg.getViewport({ scale: Math.min(760, base.width * 2) / base.width });
      const fig = document.createElement('figure');
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', sheetLabel(k - 1, mode));
      fig.appendChild(c);
      const cap = document.createElement('figcaption');
      cap.textContent = sheetLabel(k - 1, mode);
      fig.appendChild(cap);
      pv.appendChild(fig);
      await pg.render({ canvasContext: c.getContext('2d'), viewport: vp, background: 'rgb(255,255,255)' }).promise;
    }
    st.textContent = '';
  } catch (e) {
    console.error(e);
    st.textContent = 'No se pudo crear la vista previa. ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

$('file').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
const drop = $('drop');
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
$('sort').onclick = sortByName;
$('blankForm').onsubmit = e => {
  e.preventDefault();
  const input = $('blankCount');
  const count = Math.min(500, Math.max(1, Math.floor(Number(input.value)) || 1));
  input.value = count;
  const at = Number($('blankPos').value);
  insertBlanks(at, count);
  render();
  $('blankStatus').textContent = count === 1
    ? `Se insertó 1 página en blanco: es la página ${at + 1}.`
    : `Se insertaron ${count} páginas en blanco: de la página ${at + 1} a la ${at + count}.`;
};
$('clear').onclick = () => { pages = []; showError(''); $('status').textContent = $('blankStatus').textContent = ''; render(); $('file').focus(); };
document.querySelectorAll('#opts input, #opts select').forEach(el => el.addEventListener('change', updatePlan));
$('go').onclick = generate;
$('previewBtn').onclick = showPreview;
$('tipsBtn').onclick = () => {
  const open = $('tips').hidden;
  $('tips').hidden = !open;
  $('tipsBtn').setAttribute('aria-expanded', open);
};
