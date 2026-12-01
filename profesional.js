// Para imprenta y acabado profesional: sangrado, marcas, arrastre, lomo, cubierta y revisión previa.
// Usa las funciones de app.js e impresion.js, que se cargan antes.

const number = (id, min, max, fallback) => {
  const v = parseFloat($(id).value);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};
const bleedValue = () => number('bleed', 0, 10, 3) * MM;
const paperThickness = () => number('thickness', .03, .6, .1); // mm

// Sangrado que viene incluido en el tamaño de las páginas, sin que el PDF lo declare
const declaredBleed = () =>
  printable() && $('keepBleed').checked && $('bleedIncluded').checked ? bleedValue() : 0;

// Los lados de una página sin girar, vistos como quedan después de aplicar /Rotate (horario)
const TURNS = {
  0: { l: 'l', r: 'r', b: 'b', t: 't' },
  90: { l: 'b', r: 't', b: 'r', t: 'l' },
  180: { l: 'r', r: 'l', b: 't', t: 'b' },
  270: { l: 't', r: 'b', b: 'l', t: 'r' }
};
const turnSides = (sides, rot) =>
  Object.fromEntries(Object.entries(TURNS[rot]).map(([shown, own]) => [shown, sides[own]]));

// Marcas fuera de la página: de corte en las esquinas y, discontinua, la del doblez.
// box = tamaño final en la hoja; cuts = cortes verticales intermedios
function drawMarks(sheet, box, l, { cuts = [], fold = 0 } = {}) {
  const offset = Math.max(l.bleed, 3 * MM), length = 5 * MM;
  const line = (x1, y1, x2, y2, dashArray) => sheet.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 },
    thickness: .25, color: cmyk(1, 1, 1, 1), dashArray }); // en todas las tintas
  const vertical = (x, dash) => {
    line(x, box.y1 + offset, x, box.y1 + offset + length, dash);
    line(x, box.y0 - offset, x, box.y0 - offset - length, dash);
  };
  if (l.crop) {
    [box.x0, ...cuts, box.x1].forEach(x => vertical(x));
    for (const y of [box.y0, box.y1]) {
      line(box.x0 - offset, y, box.x0 - offset - length, y);
      line(box.x1 + offset, y, box.x1 + offset + length, y);
    }
  }
  if (fold) vertical(fold, [2, 2]);
}

// Cuánto hay que mover hacia el doblez el contenido de la cara k: cada hoja que va por dentro
// sobresale un grosor más, y al cortar perdería ese tanto de margen
function creepShift(signatures, k, step) {
  const s = signatures.find(x => k >= x.face && k < x.face + x.faces);
  return Math.floor((k - s.face) / 2) * step; // 0 en la hoja exterior
}

// Lomo aproximado, en mm: los folios más la cola (y el hilo, si va cosido)
function spineInfo() {
  const sewn = finish() === 'cosido';
  const leaves = sewn ? signatureSizes(pages.length).reduce((a, b) => a + b, 0) / 2
    : val('printer') === 'one' ? pages.length : Math.ceil(pages.length / 2);
  const extra = sewn ? 1 : .5;
  return { leaves, extra, width: leaves * paperThickness() + extra };
}

// Tamaño de la página una vez terminada, en puntos
function finalPage(l) {
  if (l.around) return { w: l.w * l.scale, h: l.h * l.scale };
  return { w: mode() === 'booklet' ? l.sheetW / 2 : l.sheetW, h: l.sheetH };
}

const decimal = v => v.toLocaleString('es', { maximumFractionDigits: 2 });

function coverSize() {
  const l = layout(), page = finalPage(l), spine = spineInfo().width * MM;
  return { page, spine, width: page.w * 2 + spine, height: page.h, bleed: bleedValue() };
}

// Plantilla de la cubierta abierta: contraportada, lomo y portada, con las guías para diseñarla
async function buildCover() {
  const { page, spine, width, height, bleed } = coverSize();
  const out = await PDFDocument.create();
  const regular = await out.embedFont(PDFLib.StandardFonts.Helvetica);
  const bold = await out.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const m = bleed + 16 * MM;
  const sheet = out.addPage([width + m * 2, height + m * 2]);
  const x0 = m, y0 = m, x1 = m + width, y1 = m + height;
  const trimColor = cmyk(1, 0, 0, 0), bleedColor = cmyk(0, 1, 0, 0);
  const frame = (grow, color, dash) => sheet.drawRectangle({ x: x0 - grow, y: y0 - grow,
    width: width + grow * 2, height: height + grow * 2, borderColor: color, borderWidth: .5, borderDashArray: dash });
  frame(bleed, bleedColor, [3, 3]);
  frame(0, trimColor);
  const folds = [x0 + page.w, x0 + page.w + spine];
  folds.forEach(x => sheet.drawLine({ start: { x, y: y0 - bleed }, end: { x, y: y1 + bleed },
    thickness: .5, color: trimColor, dashArray: [2, 2] }));
  drawMarks(sheet, { x0, x1, y0, y1 }, { bleed, crop: true }, { cuts: folds });

  // texto centrado en un ancho dado, encogido si no cabe
  const write = (text, x, y, room, size, font = regular) => {
    const fitted = Math.min(size, size * room / font.widthOfTextAtSize(text, size));
    sheet.drawText(text, { x: x + (room - font.widthOfTextAtSize(text, fitted)) / 2, y, size: fitted, font });
  };
  const rtl = val('binding') === 'rtl';
  const faces = rtl ? ['PORTADA', 'CONTRAPORTADA'] : ['CONTRAPORTADA', 'PORTADA'];
  [x0, folds[1]].forEach((x, i) => {
    write(faces[i], x + page.w * .15, y0 + height / 2, page.w * .7, 20, bold);
    write(`${toMm(page.w)} × ${toMm(page.h)} mm`, x + page.w * .15, y0 + height / 2 - 18, page.w * .7, 10);
  });
  // el nombre del lomo va girado, a lo largo
  const label = `LOMO ${decimal(spine / MM)} mm`, size = Math.min(10, spine * .7);
  sheet.drawText(label, { x: folds[0] + spine / 2 + size * .35,
    y: y0 + (height - bold.widthOfTextAtSize(label, size)) / 2, size, font: bold, rotate: degrees(90) });
  write(`Cubierta abierta: ${decimal(width / MM)} × ${decimal(height / MM)} mm · lomo ${decimal(spine / MM)} mm · sangrado ${decimal(bleed / MM)} mm`,
    x0, y1 + m - 5 * MM, width, 9);
  write('Azul: corte y doblez. Magenta: hasta aquí deben llegar los fondos. Quita estas guías antes de imprimir.',
    x0, 3 * MM, width, 8);
  return out.save();
}

// Ajustes del apartado «Para imprenta» en el paso de impresión
function updateProOptions() {
  const m = mode(), booklet = m === 'booklet';
  const spine = finish() === 'cosido' || finish() === 'pegado';
  $('pro').hidden = !printable();
  if (!printable()) return;
  const keep = $('keepBleed').checked, crop = $('cropMarks').checked, creep = booklet && $('creep').checked;
  $('bleedFields').hidden = !keep && !spine;
  $('bleedIncludedRow').hidden = !keep || !pages.some(p => !p.blank && !pageGeometry(p, true).ownBleed);
  $('creepRow').hidden = !booklet;
  $('thicknessRow').hidden = $('thicknessHint').hidden = !creep && !spine;
  $('spineBox').hidden = !spine;
  $('coverStatus').textContent = '';

  const note = m === 'loose' && (keep || crop)
    ? 'Con marcas de corte o sangrado, las páginas salen a su tamaño final y no se les añade margen: deja en tu diseño el espacio para encuadernar.'
    : crop && !keep ? 'Si tienes fondos o imágenes hasta el borde, conserva también el sangrado: sin él, al cortar puede quedar un filo blanco.' : '';
  $('proNote').textContent = note;
  $('proNote').hidden = !note;

  $('creepNote').hidden = !creep;
  if (creep) {
    const most = Math.max(...signatureSizes(pages.length)) / 4;
    $('creepNote').textContent = most < 2
      ? 'Con una sola hoja por cuadernillo no hay arrastre que compensar.'
      : `En la hoja central, el contenido se mueve ${decimal((most - 1) * paperThickness())} mm hacia el doblez. ` +
        'Sirve si vas a recortar el borde después de doblar.';
  }
  if (spine) {
    const info = spineInfo(), size = coverSize();
    $('spineNote').textContent = `Lomo aproximado: ${decimal(info.width)} mm (${info.leaves} folios de ${decimal(paperThickness())} mm, ` +
      `más ${decimal(info.extra)} mm de ${finish() === 'cosido' ? 'hilo y cola' : 'cola'}). ` +
      `Cubierta abierta: ${decimal(size.width / MM)} × ${decimal(size.height / MM)} mm, más el sangrado. ` +
      'Mide el bloque ya armado antes de imprimir la cubierta.';
  }
}

/* Revisión previa */

const MIN_DPI = 200;
const SPINE_SAFE = { grapa: 5, cosido: 8, espiral: 10, pegado: 15 }; // mm libres junto al lomo
const EDGE_SAFE = 3; // mm libres junto al corte

// Resolución más baja entre las imágenes de una página, al tamaño en que se imprimirán
function lowestDpi(ops, scale) {
  const { OPS, Util } = pdfjsLib;
  let matrix = [1, 0, 0, 1, 0, 0], low = Infinity;
  const stack = [];
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    if (fn === OPS.save) stack.push(matrix);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) matrix = stack.pop() || matrix;
    else if (fn === OPS.transform) matrix = Util.transform(matrix, args);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (args && args[0]) matrix = Util.transform(matrix, args[0]);
    } else {
      let pixels;
      if (fn === OPS.paintImageXObject) pixels = [args[1], args[2]];
      else if (fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) pixels = [args[0].width, args[0].height];
      else return;
      // una imagen ocupa el cuadrado unidad transformado por la matriz
      const wide = Math.hypot(matrix[0], matrix[1]) * scale, tall = Math.hypot(matrix[2], matrix[3]) * scale;
      if (wide < 20 || tall < 20) return; // adornos de menos de 7 mm
      low = Math.min(low, pixels[0] / (wide / 72), pixels[1] / (tall / 72));
    }
  });
  return low;
}

// Nombres de las fuentes que la página usa sin llevarlas dentro del PDF
function unembeddedFonts(page) {
  const context = page.doc.context, found = new Set(), seen = new Set();
  const walk = resources => {
    if (!(resources instanceof PDFDict)) return;
    const fonts = resources.lookup(name('Font'));
    if (fonts instanceof PDFDict) {
      for (const [, ref] of fonts.entries()) {
        const font = context.lookup(ref);
        if (!(font instanceof PDFDict)) continue;
        const type = String(font.lookup(name('Subtype')));
        if (type === '/Type3') continue; // sus letras van dibujadas en el propio PDF
        let owner = font;
        if (type === '/Type0') {
          const children = font.lookup(name('DescendantFonts'));
          owner = children instanceof PDFArray ? children.lookup(0) : null;
        }
        const info = owner instanceof PDFDict && owner.lookup(name('FontDescriptor'));
        if (info instanceof PDFDict && ['FontFile', 'FontFile2', 'FontFile3'].some(k => info.has(name(k)))) continue;
        found.add(String(font.lookup(name('BaseFont')) || '/sin nombre').slice(1).replace(/^[A-Z]{6}\+/, ''));
      }
    }
    const objects = resources.lookup(name('XObject'));
    if (objects instanceof PDFDict) {
      for (const [, ref] of objects.entries()) {
        const object = context.lookup(ref);
        if (object instanceof PDFStream && !seen.has(object)) {
          seen.add(object);
          walk(object.dict.lookup(name('Resources')));
        }
      }
    }
  };
  walk(page.node.Resources());
  return [...found];
}

// Distancia de lo que se ve de la página hasta el borde final, ya en la hoja (puntos)
function finalPadding(l, item) {
  const cellW = l.w * l.scale, cellH = l.h * l.scale;
  const x = (cellW - item.shownW * l.scale) / 2, y = (cellH - item.shownH * l.scale) / 2;
  if (l.around) return { spine: x, outer: x, vertical: y };
  const vertical = y + (l.sheetH - cellH) / 2;
  if (mode() === 'booklet') {
    return { spine: x + l.gap / 2, outer: x + (l.sheetW - cellW * 2 - l.gap) / 2, vertical };
  }
  const extra = Math.max(0, (l.sheetW - l.margin - cellW) / 2);
  return { spine: x + l.margin + extra, outer: x + extra, vertical };
}

// Cuánto le queda al texto de la página hasta cada lado de lo que se ve (en puntos de la página)
function textClearance(items, view) {
  const room = { l: Infinity, r: Infinity, b: Infinity, t: Infinity };
  for (const t of items) {
    if (!t.str || !t.str.trim()) continue;
    const [a, b, c, d, x, y] = t.transform;
    const along = Math.hypot(a, b) || 1, up = Math.hypot(c, d) || 1;
    const run = [a / along * t.width, b / along * t.width], rise = [c / up * t.height, d / up * t.height];
    const xs = [0, run[0], rise[0], run[0] + rise[0]].map(v => x + v);
    const ys = [0, run[1], rise[1], run[1] + rise[1]].map(v => y + v);
    const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    // fuera de lo que se imprime (anotaciones de imprenta, por ejemplo)
    if (right < view.left || left > view.right || top < view.bottom || bottom > view.top) continue;
    room.l = Math.min(room.l, left - view.left);
    room.r = Math.min(room.r, view.right - right);
    room.b = Math.min(room.b, bottom - view.bottom);
    room.t = Math.min(room.t, view.top - top);
  }
  return room;
}

// [1, 2, 3, 7] -> «1–3, 7»
function pageList(numbers) {
  const parts = [];
  for (const n of [...new Set(numbers)].sort((a, b) => a - b)) {
    const last = parts[parts.length - 1];
    if (last && n === last[1] + 1) last[1] = n; else parts.push([n, n]);
  }
  return parts.slice(0, 12).map(range).join(', ') + (parts.length > 12 ? '…' : '');
}

const onPages = numbers => `${new Set(numbers).size === 1 ? 'Página' : 'Páginas'} ${pageList(numbers)}`;

let checkRun = 0;
function clearCheck() {
  checkRun++; // descarta una revisión en marcha: los ajustes han cambiado
  $('checkResults').replaceChildren();
  $('checkStatus').textContent = '';
  $('checkBtn').disabled = false;
}

// Devuelve los avisos como [correcto, título, detalle], o null si se canceló
async function inspect(progress) {
  const run = checkRun, print = printable(), m = mode();
  const l = m === 'single' ? null : layout();
  const report = sizeReport();
  const fit = report.others.length ? val('fit') : 'contain';
  const k = l ? l.scale : 1;
  const lowRes = [], fonts = new Map(), turned = [], spine = [], edge = [], noBleed = [], failed = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i], n = i + 1;
    if (p.blank) continue;
    progress(`Revisando la página ${n} de ${pages.length}…`);
    try {
      const page = p.doc.getPage(p.idx);
      unembeddedFonts(page).forEach(f => fonts.set(f, [...(fonts.get(f) || []), n]));
      const g = geometry(page, true);
      if (Math.abs(g.width - g.height) > 3 && (g.width > g.height) !== (report.ref.width > report.ref.height)) turned.push(n);
      const item = l ? fitPage(page, l.w, l.h, fit, l.bleed / k) : null;
      if (l && !item) continue; // página sin contenido
      const source = await (await p.src.pdf).getPage(p.idx + 1);
      const ops = await source.getOperatorList({ annotationMode: pdfjsLib.AnnotationMode.DISABLE });
      const dpi = lowestDpi(ops, (item ? item.s : 1) * k);
      if (dpi < MIN_DPI - 1) lowRes.push([n, Math.round(dpi)]);
      if (print) {
        const binding = marginOnLeft(i) ? 'l' : 'r', away = binding === 'l' ? 'r' : 'l';
        const room = turnSides(textClearance((await source.getTextContent()).items, item.view), item.rot);
        const pad = finalPadding(l, item), unit = item.s * k;
        if (room[binding] * unit + pad.spine < SPINE_SAFE[finish()] * MM - .5) spine.push(n);
        const near = [room[away] * unit + pad.outer, room.t * unit + pad.vertical, room.b * unit + pad.vertical];
        if (Math.min(...near) < EDGE_SAFE * MM - .5) edge.push(n);
        if (l.bleed) {
          // al doblar, el lado del lomo no se corta
          const sides = ['l', 'r', 't', 'b'].filter(s => !(m === 'booklet' && s === binding));
          if (sides.some(s => item.ext[s] * k < l.bleed - 1)) noBleed.push(n);
        }
      }
      source.cleanup();
    } catch (e) {
      console.warn('Página sin revisar', n, e);
      failed.push(n);
    }
    if (run !== checkRun) return null;
  }

  const results = [];
  const add = (ok, title, detail = '') => results.push([ok, title, detail]);
  if (lowRes.length) {
    add(false, 'Imágenes con poca resolución', `Por debajo de ${MIN_DPI} ppp pueden verse pixeladas: ` +
      lowRes.slice(0, 12).map(([n, dpi]) => `página ${n} (${dpi} ppp)`).join(', ') + (lowRes.length > 12 ? '…' : '') + '.');
  } else add(true, `Imágenes con ${MIN_DPI} ppp o más`);
  if (fonts.size) {
    add(false, 'Fuentes sin incrustar', [...fonts].map(([font, list]) => `${font} (${onPages(list).toLowerCase()})`).join(', ') +
      '. La imprenta puede cambiarlas: vuelve a exportar el PDF incrustando las fuentes.');
  } else add(true, 'Fuentes incrustadas');
  if (turned.length) add(false, 'Orientación distinta', `${onPages(turned)}: van en otra orientación que la mayoría.`);
  else add(true, 'Todas las páginas tienen la misma orientación');
  if (print) {
    if (spine.length) add(false, 'Texto muy cerca del lomo', `${onPages(spine)}: hay texto a menos de ${SPINE_SAFE[finish()]} mm y puede costar leerlo.`);
    else add(true, `Texto a ${SPINE_SAFE[finish()]} mm o más del lomo`);
    if (edge.length) add(false, 'Texto muy cerca del borde', `${onPages(edge)}: hay texto a menos de ${EDGE_SAFE} mm y puede perderse al imprimir o cortar.`);
    else add(true, `Texto a ${EDGE_SAFE} mm o más de los bordes`);
    if (l.bleed) {
      if (noBleed.length) add(false, 'Falta sangrado', `${onPages(noBleed)}: no tienen ${decimal(l.bleed / MM)} mm por fuera del corte.`);
      else add(true, `Sangrado de ${decimal(l.bleed / MM)} mm en todas las páginas`);
    }
  }
  if (failed.length) add(false, 'Sin revisar', `${onPages(failed)}: no se pudieron analizar.`);
  return results;
}

async function runCheck() {
  clearCheck();
  const run = checkRun, status = $('checkStatus');
  $('checkBtn').disabled = true;
  try {
    const results = await inspect(text => { status.textContent = text; });
    if (!results || run !== checkRun) return;
    $('checkResults').replaceChildren(...results.map(([ok, title, detail]) => {
      const li = document.createElement('li');
      li.className = ok ? 'ok' : 'warn';
      const strong = document.createElement('strong');
      strong.textContent = (ok ? '✓ ' : '⚠ ') + title + (detail ? '. ' : '');
      li.append(strong, detail);
      return li;
    }));
    const warnings = results.filter(r => !r[0]).length;
    status.textContent = (warnings ? `Hay ${warnings} ${warnings === 1 ? 'aviso' : 'avisos'}.` : 'Sin avisos.') +
      ' No se revisa el color ni lo cerca que estén las imágenes y los dibujos de los bordes.';
  } catch (e) {
    console.error(e);
    status.textContent = 'No se pudo hacer la revisión. ' + e.message;
  } finally {
    if (run === checkRun) $('checkBtn').disabled = false;
  }
}

$('checkBtn').onclick = runCheck;
$('coverBtn').onclick = async () => {
  const status = $('coverStatus');
  try {
    download(await buildCover(), 'plantilla-cubierta.pdf');
    status.textContent = 'Listo: se ha descargado plantilla-cubierta.pdf.';
  } catch (e) {
    console.error(e);
    status.textContent = 'No se pudo crear la plantilla. ' + e.message;
  }
};
