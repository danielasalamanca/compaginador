const { PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber, PDFRef, PDFStream, rgb, degrees,
  pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject, cmyk, rectangle, clip, endPath } = PDFLib;
const MM = 72 / 25.4;
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
const $ = id => document.getElementById(id);
const val = name => document.querySelector(`input[name=${name}]:checked`).value;

// De la encuadernación elegida sale la forma de compaginar:
// booklet = dos páginas por cara para doblar · loose = hojas sueltas con margen ·
// spreads = dobles páginas en orden · single = solo unir
const MODES = { grapa: 'booklet', cosido: 'booklet', espiral: 'loose', pegado: 'loose', revisar: 'spreads', unir: 'single' };
// con hojas sueltas, la encuadernación concreta (espiral o pegado) se elige en los ajustes
const finish = () => val('finish') === 'sueltas' ? val('joint') : val('finish');
const mode = () => MODES[finish()];

// pages: { name, doc (PDFDocument), src, idx } o { blank: true } para las insertadas a mano
let pages = [];
let dragFrom = null;
let removed = null; // copia para deshacer «Quitar todas»

// Un solo worker compartido: si no, pdf.js crea uno por cada documento abierto
let pdfWorker;
// isEvalSupported:false impide que un PDF malicioso ejecute código (CVE-2024-4367)
const openPdf = bytes => pdfjsLib.getDocument({ data: bytes, isEvalSupported: false,
  worker: pdfWorker || (pdfWorker = new pdfjsLib.PDFWorker()) }).promise;

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });

async function addFiles(files) {
  const list = [...files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  list.sort((a, b) => collator.compare(a.name, b.name));
  const errors = [], locked = [];
  if (list.length) forgetRemoved();
  showError(list.length === 0 && files.length ? 'Solo se pueden subir archivos PDF.' : '');
  for (const f of list) {
    try {
      const buf = await f.arrayBuffer();
      // Sin ignoreEncryption: un PDF protegido se copiaría cifrado y saldría en blanco
      const doc = await PDFDocument.load(buf);
      const src = { bytes: buf, pdf: openPdf(new Uint8Array(buf.slice(0))) };
      for (let i = 0; i < doc.getPageCount(); i++) {
        pages.push({ name: f.name, doc, src, idx: i, multi: doc.getPageCount() > 1 });
      }
    } catch (e) {
      console.warn(f.name, e);
      (/encrypted/i.test(e.message) ? locked : errors).push(f.name);
    }
  }
  const problems = [];
  if (locked.length) problems.push(`No se añadió: ${locked.join(', ')}. Tiene contraseña o restricciones de seguridad y saldría en blanco. Guarda una copia sin protección y vuelve a subirla.`);
  if (errors.length) problems.push(`No se pudo leer: ${errors.join(', ')}. Comprueba que no esté dañado.`);
  if (problems.length) showError(problems.join(' '));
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

function move(from, to, action) {
  if (to < 0 || to >= pages.length) return;
  pages.splice(to, 0, pages.splice(from, 1)[0]);
  render({ focus: action && { i: to, action } });
}

// Área útil de una página, en coordenadas del PDF: CropBox (lo que muestra un visor) o,
// con trim, el tamaño final tras el corte (TrimBox). width y height ya tienen en cuenta el giro.
function geometry(page, trim) {
  const rect = r => ({ left: Math.min(r.x, r.x + r.width), right: Math.max(r.x, r.x + r.width),
    bottom: Math.min(r.y, r.y + r.height), top: Math.max(r.y, r.y + r.height) });
  const cut = (a, b) => {
    const r = { left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
      bottom: Math.max(a.bottom, b.bottom), top: Math.min(a.top, b.top) };
    return r.right > r.left && r.top > r.bottom ? r : a;
  };
  const visible = cut(rect(page.getMediaBox()), rect(page.getCropBox()));
  let box = trim ? cut(visible, rect(page.getTrimBox())) : visible;
  const smaller = r => visible.right - visible.left - (r.right - r.left) > 1 || visible.top - visible.bottom - (r.top - r.bottom) > 1;
  const ownBleed = smaller(box);
  // sangrado que viene incluido en el tamaño de la página sin que el PDF lo declare
  const inset = trim && !ownBleed ? declaredBleed() : 0;
  if (inset && box.right - box.left > inset * 2 && box.top - box.bottom > inset * 2) {
    box = { left: box.left + inset, right: box.right - inset, bottom: box.bottom + inset, top: box.top - inset };
  }
  const rot = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
  const bw = box.right - box.left, bh = box.top - box.bottom;
  return { box, visible, rot, ownBleed, bleed: smaller(box), width: rot % 180 ? bh : bw, height: rot % 180 ? bw : bh };
}

const pageGeometry = (p, trim) => geometry(p.doc.getPage(p.idx), trim);
const A4 = { width: 595.28, height: 841.89 };

// Tamaño de una hoja en blanco: el de la página real anterior, o la siguiente (A4 si no hay ninguna)
function sizeNear(i, trim) {
  const p = pages.slice(0, i + 1).reverse().find(x => !x.blank) || pages.find(x => !x.blank);
  return p ? pageGeometry(p, trim) : A4;
}

// Tamaño final más repetido (manda en las hojas compaginadas) y páginas que no coinciden con él
function sizeReport() {
  const groups = [], real = [];
  pages.forEach((p, i) => {
    if (p.blank) return;
    const g = pageGeometry(p, true);
    let group = groups.find(x => Math.abs(x.width - g.width) < 3 && Math.abs(x.height - g.height) < 3); // ≈ 1 mm
    if (!group) groups.push(group = { width: g.width, height: g.height, count: 0 });
    group.count++;
    real.push({ n: i + 1, group, bleed: g.bleed });
  });
  const ref = groups.reduce((best, g) => !best || g.count > best.count ? g : best, null);
  return {
    ref: ref || A4,
    others: real.filter(r => r.group !== ref).map(r => r.n),
    bleed: real.some(r => r.bleed)
  };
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
  $('pages-sec').hidden = $('go-sec').hidden = !has; // el paso de ajustes lo decide updatePlan
  $('count').textContent = pages.length;
  const ol = $('pages');
  ol.innerHTML = '';
  pages.forEach((p, i) => {
    const li = document.createElement('li');
    li.draggable = true;
    li.tabIndex = -1;
    // el número va primero para que no lo corte un nombre de archivo largo
    const label = p.blank ? 'En blanco' : (p.multi ? `pág. ${p.idx + 1} · ` : '') + p.name;
    const thumb = p.blank ? '<div class="thumb blank" aria-hidden="true"></div>' : '<img class="thumb" alt="" width="120" height="160" draggable="false">';
    li.innerHTML = `${thumb}<span class="pn">Página ${i + 1}</span><span class="pf"></span>
      <div class="acts">
        <button type="button" data-a="prev" aria-label="Mover la página ${i + 1} antes">←</button>
        <button type="button" data-a="next" aria-label="Mover la página ${i + 1} después">→</button>
        <button type="button" data-a="del" aria-label="Quitar la página ${i + 1}">✕</button>
      </div>
      <button type="button" data-a="add" class="add-blank" aria-label="Insertar una página en blanco después de la página ${i + 1}">+ Blanca después</button>`;
    const pf = li.querySelector('.pf');
    pf.textContent = pf.title = label;
    const img = li.querySelector('.thumb');
    if (p.blank) {
      const size = sizeNear(i, false);
      img.style.aspectRatio = `${size.width} / ${size.height}`;
    } else if (p.thumb) img.src = p.thumb; else queueThumb(p, img);
    const [prev, next, del, add] = li.querySelectorAll('button');
    add.onclick = () => { insertBlanks(i + 1, 1); render({ focus: { i: i + 1, action: 'add' } }); };
    prev.disabled = i === 0;
    next.disabled = i === pages.length - 1;
    prev.onclick = () => move(i, i - 1, 'prev');
    next.onclick = () => move(i, i + 1, 'next');
    del.onclick = () => { pages.splice(i, 1); render({ focus: { i: Math.min(i, pages.length - 1), action: 'del' } }); };
    li.ondragstart = () => { dragFrom = i; li.classList.add('drag'); };
    li.ondragend = () => { li.classList.remove('drag'); dragFrom = null; };
    li.ondragover = e => { e.preventDefault(); li.classList.add('over'); };
    li.ondragleave = () => li.classList.remove('over');
    li.ondrop = e => {
      e.preventDefault();
      li.classList.remove('over');
      const from = dragFrom;
      dragFrom = null; // al redibujar, este li ya no recibe «dragend»
      if (from !== null && from !== i) move(from, i);
    };
    ol.appendChild(li);
  });
  fillBlankPos();
  if (opts.focus) {
    // mantener el foco en la misma acción; si ya no se puede repetir, en la página
    // (nunca en la flecha contraria: otro Enter desharía el movimiento)
    const li = ol.children[opts.focus.i];
    const btn = li && li.querySelector(`[data-a="${opts.focus.action}"]`);
    if (btn) (btn.disabled ? li : btn).focus();
  }
  updatePlan();
}

// Orden de un cuadernillo: caras alternas (frente, reverso), rellenando hasta un múltiplo de 4
function imposeBooklet(items) {
  const seq = [...items], faces = [];
  while (seq.length % 4) seq.push(null);
  const n = seq.length;
  for (let i = 0; i < n / 2; i += 2) {
    faces.push([seq[n - 1 - i], seq[i]]);     // frente
    faces.push([seq[i + 1], seq[n - 2 - i]]); // reverso
  }
  return faces;
}

// Páginas (ya con las blancas de relleno) de cada cuadernillo. Grapado: uno solo.
// Cosido: del tamaño elegido, y el último se queda con las que sobran.
function signatureSizes(n) {
  const size = finish() === 'cosido' ? Number(val('sigSize')) : Infinity;
  const sizes = [];
  for (let left = Math.ceil(n / 4) * 4; left > 0; left -= size) sizes.push(Math.min(size, left));
  return sizes;
}

// Caras de todos los cuadernillos, uno detrás de otro
function imposeSignatures(items) {
  let at = 0;
  return signatureSizes(items.length).flatMap(size => imposeBooklet(items.slice(at, at += size)));
}

// Devuelve la lista de caras: cada una es [izq, der] o, con una página por cara, [página].
// Son índices de página (null = en blanco)
function buildSheets() {
  const m = mode(), rtl = val('binding') === 'rtl', cover = $('cover').checked;
  let seq = pages.map((_, i) => i);
  let sheets = [];
  if (m === 'single') return seq.map(i => [i]);
  if (m === 'loose') {
    if (val('printer') !== 'one' && seq.length % 2) seq.push(null); // reverso de la última hoja
    return seq.map(i => [i]);
  }
  if (m === 'spreads') {
    if (cover) seq.unshift(null); // portada sola a la derecha
    if (seq.length % 2) seq.push(null);
    for (let i = 0; i < seq.length; i += 2) sheets.push([seq[i], seq[i + 1]]);
  } else {
    sheets = imposeSignatures(seq);
  }
  if (rtl) sheets = sheets.map(s => [s[1], s[0]]);
  return sheets;
}

function updateTips() {
  const n = pages.length, m = mode(), cover = $('cover').checked;
  const plural = (k, a, b) => `${k} ${k === 1 ? a : b}`;
  let html;
  if (m === 'single') {
    html = '<p class="good">Con "Solo unir" sirve cualquier número de páginas.</p>';
  } else if (m === 'loose') {
    html = `<p class="good">✓ Con hojas sueltas sirve cualquier número de páginas.</p>
      <p>A doble cara cada hoja lleva 2 páginas; si el total es impar, el último reverso queda en blanco.</p>`;
  } else if (m === 'booklet') {
    const up = Math.ceil(n / 4) * 4, down = Math.floor(n / 4) * 4;
    const chips = [4, 8, 12, 16, 20, 24, 28, 32].filter(x => x <= Math.max(32, up)).map(x => `<span>${x}</span>`).join('');
    if (n % 4 === 0) {
      html = `<p class="good">✓ ${n} páginas es un número perfecto: no sobran huecos.</p>`;
    } else {
      html = `<p class="warn">Con ${n} páginas sobran huecos: las hojas dobladas necesitan un múltiplo de 4.</p><ul>
        <li>Añade ${plural(up - n, 'página', 'páginas')} hasta llegar a <strong>${up}</strong>.</li>
        ${down >= 4 ? `<li>O quita ${plural(n - down, 'página', 'páginas')} para quedarte en <strong>${down}</strong>.</li>` : ''}
        <li>Si no cambias nada, ${up - n === 1 ? 'se añadirá' : 'se añadirán'} ${plural(up - n, 'página en blanco', 'páginas en blanco')} al final, y la contraportada quedará en el interior.</li>
        <li>Para ponerlas antes de la contraportada, usa el botón del paso 4; para otro lugar, «Insertar páginas en blanco».</li></ul>`;
    }
    html += `<p style="margin-top:12px">Cada hoja impresa a doble cara aporta 4 páginas. Números que encajan:</p><div class="chips">${chips}</div>`;
    if (finish() === 'grapa') {
      html += '<p style="margin-top:10px" class="hint">Pasadas unas 60–80 páginas, el cuadernillo se abulta al doblarse. Conviene coserlo en varios.</p>';
    }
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

function sheetLabel(k) {
  if (mode() === 'single' || (mode() === 'loose' && val('printer') === 'one')) return 'Hoja ' + (k + 1);
  if (mode() === 'spreads') return 'Doble ' + (k + 1);
  return (k % 2 ? 'Reverso' : 'Frente') + ' ' + (Math.floor(k / 2) + 1);
}

// «Cuadernillo 2: hojas 5–8, páginas 17–32»
function signatureList() {
  let page = 0, sheet = 0;
  return signatureSizes(pages.length).map((size, i) => {
    const info = { n: i + 1, size, face: sheet * 2, faces: size / 2,
      sheets: [sheet + 1, sheet + size / 4], pages: [page + 1, page + size] };
    page += size;
    sheet += size / 4;
    return info;
  });
}

const range = ([a, b]) => a === b ? String(a) : `${a}–${b}`;
const signatureLabel = s => `Cuadernillo ${s.n}: ${s.sheets[0] === s.sheets[1] ? 'hoja' : 'hojas'} ${range(s.sheets)}, páginas ${range(s.pages)}`;

// Ajustes propios de cada encuadernación (qué se muestra en el paso de impresión)
function updateFinishOptions() {
  const m = mode(), sewn = finish() === 'cosido';
  $('opts').hidden = !pages.length || m === 'single';
  $('sewnOpts').hidden = !sewn;
  $('spine-row').hidden = !sewn;
  $('looseOpts').hidden = m !== 'loose';
  const keepBleed = printable() && $('keepBleed').checked;
  // al cortar a tamaño final no hay sitio para añadir un margen
  $('marginField').hidden = $('marginNote').hidden = keepBleed || $('cropMarks').checked;
  $('cover-row').hidden = m !== 'spreads';
  $('moreOpts').hidden = m === 'loose';
  $('thickNote').hidden = finish() !== 'grapa' || pages.length <= 80;
  $('bleedNote').textContent = keepBleed ? 'El sangrado se conserva por fuera del tamaño final.'
    : m === 'loose' ? 'Tus páginas traen sangrado. Se recortan al tamaño final.'
    : 'Tus páginas traen sangrado. Al juntarlas de dos en dos se recortan al tamaño final.';
  if (m === 'loose') {
    const side = val('binding') === 'rtl' ? 'derecho' : 'izquierdo';
    $('marginNote').textContent = `Espacio libre en el borde ${side} de cada página (en los reversos, en el borde contrario), para ` +
      (finish() === 'espiral' ? 'las perforaciones. Entre 10 y 20 mm, según la espiral o las anillas.' : 'la cola y la apertura del libro. Unos 10 mm.');
  }
  if (sewn) {
    const list = signatureList(), sizes = list.map(s => s.size);
    const total = sizes.reduce((a, b) => a + b, 0) / 4;
    let note = list.length === 1
      ? `Sale un solo cuadernillo de ${sizes[0]} páginas (${total} ${total === 1 ? 'hoja' : 'hojas'}). Para coser varios, elige menos páginas por cuadernillo.`
      : `Salen ${list.length} cuadernillos (${sizes.length > 6 ? `${list.length - 1} de ${sizes[0]} y el último de ${sizes[sizes.length - 1]}` : sizes.join(' + ')} páginas) en ${total} hojas.`;
    if (list.length > 1 && sizes[sizes.length - 1] < sizes[0]) note += ' El último es más pequeño que los demás.';
    $('sigNote').textContent = note;
  }
}

function updateSizeNotes() {
  const { ref, others, bleed } = sizeReport();
  $('bleedNote').hidden = !bleed;
  $('fit-row').hidden = !others.length;
  if (!others.length) return;
  const mm = v => Math.round(v / MM);
  const list = others.slice(0, 8).join(', ') + (others.length > 8 ? '…' : '');
  $('sizeNote').textContent = `La mayoría mide ${mm(ref.width)} × ${mm(ref.height)} mm y ese será el tamaño de cada ${mode() === 'loose' ? 'página' : 'mitad'}. ` +
    `${others.length === 1 ? 'Es distinta la página' : `Son distintas ${others.length} páginas:`} ${list}.`;
}

function updatePlan() {
  updateTips();
  updateFinishOptions();
  if (!pages.length) return;
  const m = mode();
  const lab = i => i === null ? 'en blanco' : 'pág. ' + (i + 1) + (pages[i].blank ? ' (en blanco)' : '');
  clearPreview();
  updateSizeNotes();
  updatePrintOptions(); // primero: puede cambiar el tipo de impresora
  updateProOptions();
  clearCheck();
  renderSpreads();
  const sheets = buildSheets();
  const blanks = sheets.flat().filter(x => x === null).length;
  const added = blanks ? `, con ${blanks} ${blanks === 1 ? 'página en blanco añadida automáticamente' : 'páginas en blanco añadidas automáticamente'}` : '';
  const count = (k, a, b) => `${k} ${k === 1 ? a : b}`;
  let summary;
  if (m === 'single') {
    summary = `Se generará un PDF de ${count(pages.length, 'página', 'páginas')}, una por hoja.`;
  } else if (m === 'spreads') {
    summary = `Se generará un PDF de ${count(sheets.length, 'doble página', 'dobles páginas')}${added}, para revisar o entregar. No sirve para encuadernar.`;
  } else {
    const one = val('printer') === 'one';
    const files = isManual() ? 'Se generarán dos PDF (frentes y reversos) con' : 'Se generará un PDF de';
    const hojas = one ? sheets.length : sheets.length / 2;
    summary = `${files} ${count(sheets.length, 'cara', 'caras')} (${count(hojas, 'hoja', 'hojas')} ` +
      `${one ? 'impresas por un lado' : `impresa${hojas === 1 ? '' : 's'} por ambos lados`})${added}.` +
      (one ? '' : ' Antes de imprimir todo, haz la prueba.');
  }
  $('summary').textContent = summary;
  const signatures = finish() === 'cosido' ? signatureList() : [];
  $('plan').innerHTML = sheets.map((s, k) => {
    const heading = signatures.find(x => x.face === k);
    return (heading ? `<strong>${signatureLabel(heading)}</strong><br>` : '') +
      `${sheetLabel(k)}: ${s.map(lab).join(' y ')}`;
  }).join('<br>');
}

const name = k => PDFName.of(k);
const MARK = 'CompPag'; // marca temporal: «este enlace apunta a la página N de su archivo»

// Página a la que apunta un enlace interno (o null si no es un enlace interno)
function linkTarget(annot) {
  const action = annot.lookup(name('A'));
  const dest = annot.lookup(name('Dest')) || (action instanceof PDFDict ? action.lookup(name('D')) : null);
  return dest instanceof PDFArray && dest.get(0) instanceof PDFRef ? dest : null;
}

// Estampa en el contenido la apariencia de una anotación (campo, comentario, sello, firma…).
// Devuelve false si debía verse pero el PDF no trae con qué dibujarla.
function stamp(page, annot) {
  const ctx = page.doc.context;
  const numbers = a => Array.from({ length: a.size() }, (_, i) => a.lookup(i, PDFNumber).asNumber());
  const flags = annot.lookup(name('F'));
  const f = flags instanceof PDFNumber ? flags.asNumber() : 0;
  if (f & 2 || (f & 32 && !(f & 4))) return true; // oculta: no había nada que ver
  const rect = annot.lookup(name('Rect'));
  if (!(rect instanceof PDFArray)) return true;
  const [ax, ay, bx, by] = numbers(rect);
  const x = Math.min(ax, bx), y = Math.min(ay, by), w = Math.abs(bx - ax), h = Math.abs(by - ay);
  if (!w || !h) return true;
  const ap = annot.lookup(name('AP'));
  if (!(ap instanceof PDFDict)) return false;
  let ref = ap.get(name('N'));
  let form = ctx.lookup(ref);
  if (form instanceof PDFDict) { // casillas y botones: una apariencia por estado
    const state = annot.lookup(name('AS'));
    ref = state && form.get(state);
    if (!ref) return true;
    form = ctx.lookup(ref);
  }
  if (!(form instanceof PDFStream) || !(ref instanceof PDFRef)) return false;
  const bbox = form.dict.lookup(name('BBox'));
  if (!(bbox instanceof PDFArray)) return false;
  const matrix = form.dict.lookup(name('Matrix'));
  const [a, b, c, d, e, g] = matrix instanceof PDFArray ? numbers(matrix) : [1, 0, 0, 1, 0, 0];
  const [l, bt, r, t] = numbers(bbox);
  const corners = [[l, bt], [l, t], [r, bt], [r, t]].map(([u, v]) => [a * u + c * v + e, b * u + d * v + g]);
  const xs = corners.map(q => q[0]), ys = corners.map(q => q[1]);
  const qw = Math.max(...xs) - Math.min(...xs), qh = Math.max(...ys) - Math.min(...ys);
  if (!qw || !qh) return false;
  form.dict.set(name('Type'), name('XObject'));
  form.dict.set(name('Subtype'), name('Form'));
  const sx = w / qw, sy = h / qh;
  const key = page.node.newXObject('Annot', ref);
  page.pushOperators(pushGraphicsState(),
    concatTransformationMatrix(sx, 0, 0, sy, x - sx * Math.min(...xs), y - sy * Math.min(...ys)),
    drawObject(key), popGraphicsState());
  return true;
}

// Genera las apariencias que falten en los formularios rellenados
async function refreshFields(doc) {
  const acro = doc.catalog.lookup(name('AcroForm'));
  if (!(acro instanceof PDFDict)) return;
  try {
    const form = doc.getForm();
    const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    const all = String(acro.lookup(name('NeedAppearances'))) === 'true';
    for (const field of form.getFields()) {
      try {
        if (all || field.needsAppearancesUpdate()) field.defaultUpdateAppearances(font);
      } catch (e) { console.warn('No se pudo redibujar un campo', e); }
    }
  } catch (e) { console.warn('Formulario no legible', e); }
}

// Copia de trabajo de un archivo (el original no se toca). Al unir solo se estampan los campos
// de formulario, y se conservan enlaces y comentarios; al compaginar se estampa todo lo visible,
// porque incrustar una página descarta sus anotaciones.
async function prepare(src, wanted, single) {
  const doc = await PDFDocument.load(src.bytes);
  await refreshFields(doc);
  const all = doc.getPages();
  const pageIndex = new Map(all.map((p, i) => [p.ref, i]));
  const lost = new Map();
  for (const i of wanted) {
    const page = all[i], annots = page.node.Annots();
    if (!annots) continue;
    const keep = [];
    for (let k = 0; k < annots.size(); k++) {
      const annot = annots.lookup(k);
      if (!(annot instanceof PDFDict)) continue;
      const type = String(annot.lookup(name('Subtype')));
      if (single && type !== '/Widget') {
        const dest = type === '/Link' && linkTarget(annot);
        if (dest) {
          const to = pageIndex.get(dest.get(0));
          // un enlace a una página quitada arrastraría esa página dentro del PDF
          if (!wanted.has(to)) continue;
          dest.set(0, name(MARK + to)); // se reconecta después de copiar
        }
        annot.delete(name('P')); // referencia opcional a su página, que se duplicaría al copiar
        keep.push(annots.get(k));
      } else if (type !== '/Link' && type !== '/Popup') {
        try {
          if (!stamp(page, annot)) lost.set(i, (lost.get(i) || 0) + 1);
        } catch (e) { console.warn(e); lost.set(i, (lost.get(i) || 0) + 1); }
      }
    }
    page.node.set(name('Annots'), doc.context.obj(keep));
  }
  await doc.flush();
  return { doc, lost };
}

// Una copia de trabajo por archivo, solo con las páginas que siguen en la lista
async function prepareAll(single) {
  const wanted = new Map();
  for (const p of pages) {
    if (p.blank) continue;
    if (!wanted.has(p.src)) wanted.set(p.src, new Set());
    wanted.get(p.src).add(p.idx);
  }
  const ready = new Map();
  let lost = 0;
  for (const [src, set] of wanted) {
    const r = await prepare(src, set, single);
    r.lost.forEach(n => lost += n);
    ready.set(src, r.doc);
  }
  return { ready, lost };
}

// Apunta los enlaces internos a las páginas ya copiadas
function relink(copied, targets) {
  for (const page of copied) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let k = 0; k < annots.size(); k++) {
      const annot = annots.lookup(k);
      if (!(annot instanceof PDFDict)) continue;
      const action = annot.lookup(name('A'));
      const dest = annot.lookup(name('Dest')) || (action instanceof PDFDict ? action.lookup(name('D')) : null);
      if (dest instanceof PDFArray && targets.has(dest.get(0))) dest.set(0, targets.get(dest.get(0)));
    }
  }
}

// «Solo unir»: copia las páginas enteras (giro, cajas, enlaces y comentarios incluidos)
async function joinPages(out, ready) {
  const copies = new Map(); // entrada de la lista -> página copiada
  for (const [src, doc] of ready) {
    const mine = pages.filter(p => p.src === src);
    const copied = await out.copyPages(doc, mine.map(p => p.idx));
    mine.forEach((p, k) => copies.set(p, copied[k]));
    relink(copied, new Map(mine.map((p, k) => [name(MARK + p.idx), copied[k].ref])));
  }
  pages.forEach((p, i) => {
    if (!p.blank) return out.addPage(copies.get(p));
    const size = sizeNear(i, false);
    out.addPage([size.width, size.height]);
  });
}

// Calcula cómo entra una página en un hueco de cellW × cellH según «fit»:
// contain = se ve entera, cover = llena el hueco, actual = 100 %. Lo que sobresale se recorta.
// bleed = cuánto sangrado conservar alrededor, medido en el hueco; solo el que la página tenga.
function fitPage(page, cellW, cellH, fit, bleed = 0) {
  if (!page.node.Contents()) return null; // pdf-lib no puede incrustar páginas vacías
  const g = geometry(page, true);
  const s = fit === 'actual' ? 1 : (fit === 'cover' ? Math.max : Math.min)(cellW / g.width, cellH / g.height);
  const visW = Math.min(g.width, cellW / s), visH = Math.min(g.height, cellH / s);
  const turned = g.rot % 180 !== 0;
  const bw = turned ? visH : visW, bh = turned ? visW : visH;
  const cx = (g.box.left + g.box.right) / 2, cy = (g.box.bottom + g.box.top) / 2;
  const view = { left: cx - bw / 2, right: cx + bw / 2, bottom: cy - bh / 2, top: cy + bh / 2 };
  const spare = room => Math.max(0, Math.min(bleed / s, room));
  const more = { l: spare(view.left - g.visible.left), r: spare(g.visible.right - view.right),
    b: spare(view.bottom - g.visible.bottom), t: spare(g.visible.top - view.top) };
  const crop = { left: view.left - more.l, right: view.right + more.r, bottom: view.bottom - more.b, top: view.top + more.t };
  const shown = turnSides(more, g.rot);
  const ext = { l: shown.l * s, r: shown.r * s, b: shown.b * s, t: shown.t * s }; // sangrado ya en el hueco
  return { page, crop, view, rot: g.rot, s, ext, shownW: visW * s, shownH: visH * s };
}

// Incrusta de una vez las páginas de cada archivo para que compartan fuentes e imágenes:
// una por una, cada página se llevaría su propia copia y el PDF pesaría muchísimo más
async function embedByFile(out, items) {
  const files = new Map();
  for (const item of items) {
    if (!item) continue;
    if (!files.has(item.page.doc)) files.set(item.page.doc, []);
    files.get(item.page.doc).push(item);
  }
  for (const group of files.values()) {
    const embedded = await out.embedPages(group.map(x => x.page), group.map(x => x.crop));
    group.forEach((x, i) => x.ep = embedded[i]);
  }
}

// Dibuja una página incrustada centrada en su hueco (x, y, cellW, cellH) a la escala k,
// aplicando el giro (/Rotate es horario). dx la desplaza; allow limita cuánto puede salirse
// por cada lado de su sitio (sangrado), y recorta el resto.
function place(sheet, item, x, y, cellW, cellH, k, { dx = 0, allow } = {}) {
  if (!item) return;
  const { ep, rot, ext } = item;
  const shownW = item.shownW * k, shownH = item.shownH * k;
  const left = x + (cellW - shownW) / 2, bottom = y + (cellH - shownH) / 2;
  // lo incrustado puede incluir sangrado alrededor de lo que se ve
  const w = shownW + (ext.l + ext.r) * k, h = shownH + (ext.b + ext.t) * k;
  const at = { x: left - ext.l * k + dx, y: bottom - ext.b * k };
  if (allow) {
    sheet.pushOperators(pushGraphicsState(), rectangle(left - allow.l, bottom - allow.b,
      shownW + allow.l + allow.r, shownH + allow.b + allow.t), clip(), endPath());
  }
  const turned = rot % 180 !== 0;
  sheet.drawPage(ep, {
    x: at.x + (rot === 180 || rot === 270 ? w : 0),
    y: at.y + (rot === 90 || rot === 180 ? h : 0),
    width: turned ? h : w, height: turned ? w : h, rotate: degrees((360 - rot) % 360)
  });
  if (allow) sheet.pushOperators(popGraphicsState());
}

// Una raya sobre el lomo de cada cuadernillo, cada vez más abajo: al apilarlos en orden
// se ve una escalera. Va en la cara exterior (la primera de cada cuadernillo).
function drawSpineMarks(out, sheetW, y, height) {
  const list = signatureList();
  const length = Math.min(18, height * .8 / list.length);
  list.forEach((s, i) => out.getPage(s.face).drawRectangle({
    x: sheetW / 2 - 2, y: y + height * .9 - (i + 1) * length, width: 4, height: length, color: rgb(0, 0, 0) }));
}

// ¿El margen de encuadernación va a la izquierda en la cara k?
const marginOnLeft = k => (val('printer') === 'one' || k % 2 === 0) === (val('binding') === 'ltr');

// forPrint aplica los ajustes de impresora; la vista previa muestra todas las caras derechas
async function buildPdf(forPrint = false) {
  const sheets = buildSheets();
  const m = mode();
  const out = await PDFDocument.create();
  const { ready, lost } = await prepareAll(m === 'single');
  if (m === 'single') {
    await joinPages(out, ready);
  } else {
    const l = layout();
    const { w, h, gap, margin, others, scale, sheetW, sheetH, bleed, creep } = l;
    const fit = others.length ? val('fit') : 'contain';
    const cellW = w * scale, cellH = h * scale;
    const y = (sheetH - cellH) / 2;
    const signatures = creep ? signatureList() : [];

    // Incrustar cada página una sola vez
    const items = pages.map(p => p.blank ? null : fitPage(ready.get(p.src).getPage(p.idx), w, h, fit, bleed / scale));
    await embedByFile(out, items);
    const item = i => i === null ? null : items[i];

    sheets.forEach((s, k) => {
      const pg = out.addPage([sheetW, sheetH]);
      if (m === 'loose') {
        // la página se centra en lo que deja libre el margen; si no cabe, se recorta por fuera.
        // Para cortar a tamaño final va siempre centrada.
        const side = margin + Math.max(0, (sheetW - margin - cellW) / 2);
        const x = l.around || bleed ? (sheetW - cellW) / 2 : marginOnLeft(k) ? side : sheetW - side - cellW;
        place(pg, item(s[0]), x, y, cellW, cellH, scale,
          { allow: bleed ? { l: bleed, r: bleed, b: bleed, t: bleed } : null });
        if (l.crop) drawMarks(pg, { x0: x, x1: x + cellW, y0: y, y1: y + cellH }, l);
        return;
      }
      // el bloque de dos páginas va centrado: el doblez cae en la mitad del papel
      const x = (sheetW - cellW * 2 - gap) / 2;
      const shift = creep ? creepShift(signatures, k, creep) : 0;
      // junto al doblez el sangrado solo puede ocupar medio espacio central
      const inner = Math.min(bleed, gap / 2);
      const allow = side => bleed || creep
        ? { l: side ? inner : bleed, r: side ? bleed : inner, b: bleed, t: bleed } : null;
      place(pg, item(s[0]), x, y, cellW, cellH, scale, { dx: shift, allow: allow(0) });
      place(pg, item(s[1]), x + cellW + gap, y, cellW, cellH, scale, { dx: -shift, allow: allow(1) });
      if (l.crop || l.fold) {
        drawMarks(pg, { x0: x, x1: x + cellW * 2 + gap, y0: y, y1: y + cellH }, l,
          { cuts: gap ? [x + cellW, x + cellW + gap] : [], fold: l.fold ? sheetW / 2 : 0 });
      }
    });
    if (finish() === 'cosido' && $('spineMarks').checked) drawSpineMarks(out, sheetW, y, cellH);
    if (forPrint) rotateBacks(out);
  }
  return { bytes: await out.save(), lost };
}

const lostWarning = n => !n ? '' : ` Atención: ${n === 1 ? '1 comentario o campo no se pudo conservar' : `${n} comentarios o campos no se pudieron conservar`}. Revisa el resultado antes de imprimir.`;

// part: 'all', o 'fronts' / 'backs' para imprimir por una sola cara
async function generate(part) {
  const buttons = [$('go'), $('goFronts'), $('goBacks')], st = $('status');
  buttons.forEach(b => b.disabled = true); st.className = ''; st.textContent = 'Preparando tu PDF…';
  try {
    const { bytes, lost } = await buildPdf(true);
    const filename = { all: 'compaginado.pdf', fronts: 'compaginado-frentes.pdf', backs: 'compaginado-reversos.pdf' }[part];
    download(await splitFaces(bytes, part), filename);
    st.className = lost ? '' : 'ok';
    st.textContent = `Listo: tu PDF se ha descargado como ${filename}.` + lostWarning(lost);
  } catch (e) {
    console.error(e);
    st.textContent = 'No se pudo crear el PDF. ' + e.message;
  } finally {
    buttons.forEach(b => b.disabled = false);
  }
}

function clearPreview() {
  const pv = $('preview');
  if (pv) { pv.innerHTML = ''; pv.hidden = true; }
}

$('file').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
// Los archivos se pueden soltar en cualquier punto: fuera de la zona, el navegador
// abriría el PDF y se perdería el trabajo
const drop = $('drop');
const hasFiles = e => [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragover', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  drop.classList.add('over');
});
window.addEventListener('dragleave', e => { if (!e.relatedTarget) drop.classList.remove('over'); });
window.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  drop.classList.remove('over');
  addFiles(e.dataTransfer.files);
});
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
function forgetRemoved() {
  removed = null;
  $('undo').hidden = true;
}
$('clear').onclick = () => {
  removed = pages;
  pages = [];
  showError('');
  $('status').textContent = $('blankStatus').textContent = '';
  render();
  $('undoText').textContent = removed.length === 1 ? 'Quitaste 1 página.' : `Quitaste ${removed.length} páginas.`;
  $('undo').hidden = false;
  $('undoBtn').focus();
};
$('undoBtn').onclick = () => {
  if (!removed) return;
  pages = removed;
  forgetRemoved();
  render();
  $('clear').focus();
};
document.querySelectorAll('#finish-sec input, #opts input, #opts select').forEach(el => el.addEventListener('change', updatePlan));
$('toSewn').onclick = () => {
  const radio = document.querySelector('input[name=finish][value=cosido]');
  radio.checked = true;
  updatePlan();
  document.querySelector('input[name=sigSize]:checked').focus();
};
$('go').onclick = () => generate('all');
$('goFronts').onclick = () => generate('fronts');
$('goBacks').onclick = () => generate('backs');
$('tipsBtn').onclick = () => {
  const open = $('tips').hidden;
  $('tips').hidden = !open;
  $('tipsBtn').setAttribute('aria-expanded', open);
};
