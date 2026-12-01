// Cómo se ve el resultado: los pliegos tal como se leerán y las hojas tal como se imprimirán.
// Usa las funciones de app.js e impresion.js, que se cargan antes.

let view = 'list';

// Pliegos en orden de lectura: cada uno es [izq, der]. Cada lado es un índice de página,
// 'auto' (blanca de relleno), 'back' (reverso sin imprimir) o null (no hay hoja)
function readingSpreads() {
  const m = mode();
  let slots = pages.map((_, i) => i);
  if (m === 'spreads') {
    if ($('cover').checked) slots.unshift(null);
    if (slots.length % 2) slots.push('auto');
  } else if (m === 'loose' && val('printer') === 'one') {
    slots = [null, ...slots.flatMap(i => [i, 'back']), null];
  } else {
    const multiple = m === 'booklet' ? 4 : 2;
    while (slots.length % multiple) slots.push('auto');
    slots = [null, ...slots, null]; // la primera página abre a la derecha
  }
  const spreads = [];
  for (let i = 0; i < slots.length; i += 2) spreads.push([slots[i], slots[i + 1]]);
  return spreads;
}

// Qué pasa en el pliego k: dónde va el hilo o la grapa y dónde se unen dos cuadernillos
function spreadNote(k, signatures) {
  const right = 2 * k; // posición, desde 0, de la página de la derecha
  for (const s of signatures) {
    const start = s.pages[0] - 1;
    if (right === start + s.size / 2) {
      return finish() === 'grapa' ? 'Centro: aquí van las grapas' : `Centro del cuadernillo ${s.n}`;
    }
    if (s.n > 1 && right === start) return `Unión de los cuadernillos ${s.n - 1} y ${s.n}`;
  }
  return '';
}

function spreadSide(slot, size) {
  const page = typeof slot === 'number' ? pages[slot] : null;
  if (page && !page.blank) {
    const img = document.createElement('img');
    img.className = 'thumb';
    img.alt = '';
    img.draggable = false;
    if (page.thumb) img.src = page.thumb; else queueThumb(page, img);
    return img;
  }
  const empty = document.createElement('div');
  empty.className = 'thumb blank' + (slot === null ? ' none' : '');
  empty.setAttribute('aria-hidden', 'true');
  empty.style.aspectRatio = `${size.width} / ${size.height}`;
  return empty;
}

function slotName(slot) {
  if (slot === null) return '';
  if (slot === 'auto') return 'en blanco';
  if (slot === 'back') return 'sin imprimir';
  return `pág. ${slot + 1}` + (pages[slot].blank ? ' (blanca)' : '');
}

function renderSpreads() {
  const single = mode() === 'single';
  const read = view === 'read' && !single;
  $('viewSwitch').hidden = single;
  $('listView').hidden = read;
  $('readView').hidden = !read;
  document.querySelectorAll('#viewSwitch button').forEach(b =>
    b.setAttribute('aria-pressed', b.dataset.view === (read ? 'read' : 'list')));
  if (!read) return;

  const rtl = val('binding') === 'rtl';
  const size = sizeReport().ref;
  const signatures = mode() === 'booklet' ? signatureList() : [];
  $('readHint').textContent = 'Así se verán las dobles páginas al hojear' +
    (rtl ? ', leyendo de derecha a izquierda.' : '.') + ' Para cambiar el orden, vuelve a «Ordenar páginas».';
  $('spreads').replaceChildren(...readingSpreads().map((spread, k) => {
    const sides = rtl ? [spread[1], spread[0]] : spread;
    const li = document.createElement('li');
    const pair = document.createElement('div');
    pair.className = 'pair';
    pair.append(...sides.map(s => spreadSide(s, size)));
    const cap = document.createElement('div');
    cap.className = 'cap';
    cap.append(...sides.map(s => Object.assign(document.createElement('span'), { textContent: slotName(s) })));
    li.append(pair, cap);
    const note = spreadNote(k, signatures);
    if (note) li.append(Object.assign(document.createElement('span'), { className: 'badge', textContent: note }));
    return li;
  }));
}

// Una cara de la vista previa, con el número de cada página encima («en blanco» si no lleva)
function previewFace(content, layoutNow) {
  const face = document.createElement('div');
  face.className = 'face';
  const shot = document.createElement('div'); // la hoja y sus etiquetas
  shot.className = 'shot';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  shot.append(canvas);
  face.append(shot);
  // centro de cada mitad, como fracción del ancho de la hoja
  let centres = [.5];
  if (content.length === 2) {
    const off = (layoutNow.w * layoutNow.scale + layoutNow.gap) / 2 / layoutNow.sheetW;
    centres = [.5 - off, .5 + off];
  }
  const labels = content.map(i => i === null ? 'en blanco' : `pág. ${i + 1}` + (pages[i].blank ? ' · en blanco' : ''));
  labels.forEach((text, k) => {
    const tag = document.createElement('span');
    tag.className = 'tag' + (content[k] === null || pages[content[k]].blank ? ' empty' : '');
    tag.style.left = centres[k] * 100 + '%';
    tag.textContent = text;
    tag.setAttribute('aria-hidden', 'true');
    shot.append(tag);
  });
  return { face, canvas, description: labels.join(' y ') };
}

// Cada hoja se muestra con su frente y su reverso juntos
async function showPreview() {
  const btn = $('previewBtn'), pv = $('preview'), st = $('status');
  btn.disabled = true; st.className = ''; st.textContent = 'Preparando la vista previa…';
  try {
    const m = mode(), contents = buildSheets();
    const perSheet = printable() && val('printer') !== 'one' ? 2 : 1;
    const layoutNow = m === 'single' ? null : layout();
    const signatures = finish() === 'cosido' ? signatureList() : [];
    const { bytes, lost } = await buildPdf();
    const pdf = await openPdf(new Uint8Array(bytes));
    pv.innerHTML = ''; pv.hidden = false;
    pv.className = 'preview' + (perSheet === 2 ? ' sheets' : '') + (m === 'loose' ? ' loose' : '');
    for (let k = 0; k < pdf.numPages; k += perSheet) {
      const heading = signatures.find(s => s.face === k);
      if (heading) pv.append(Object.assign(document.createElement('h3'), { textContent: signatureLabel(heading) }));
      const fig = document.createElement('figure');
      const row = document.createElement('div');
      if (perSheet === 2) row.className = 'faces';
      const cap = document.createElement('figcaption');
      cap.textContent = perSheet === 2 ? `Hoja ${k / 2 + 1}` : sheetLabel(k);
      fig.append(row, cap);
      pv.append(fig);
      for (let j = 0; j < perSheet; j++) {
        const { face, canvas, description } = previewFace(contents[k + j], layoutNow);
        const label = perSheet === 2 ? (j ? 'Reverso' : 'Frente') : sheetLabel(k);
        canvas.setAttribute('aria-label', `${label}: ${description}`);
        if (perSheet === 2) face.append(Object.assign(document.createElement('small'), { textContent: label }));
        row.append(face);
        const pg = await pdf.getPage(k + j + 1);
        const base = pg.getViewport({ scale: 1 });
        const vp = pg.getViewport({ scale: Math.min(760, base.width * 2) / base.width });
        canvas.width = vp.width; canvas.height = vp.height;
        await pg.render({ canvasContext: canvas.getContext('2d'), viewport: vp, background: 'rgb(255,255,255)' }).promise;
      }
    }
    st.textContent = lostWarning(lost).trim();
    await pdf.destroy();
  } catch (e) {
    console.error(e);
    st.textContent = 'No se pudo crear la vista previa. ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

$('previewBtn').onclick = showPreview;
document.querySelectorAll('#viewSwitch button').forEach(b => b.onclick = () => {
  view = b.dataset.view;
  renderSpreads();
});
