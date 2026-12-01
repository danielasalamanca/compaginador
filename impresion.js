// Todo lo relativo a imprimir: papel y escala, tipo de impresora, hoja de prueba e instrucciones.
// Usa las funciones y constantes de app.js, que se carga antes.

// [nombre, ancho, alto] en mm, en horizontal
const PAPERS = {
  a4: ['A4', 297, 210],
  a3: ['A3', 420, 297],
  carta: ['Carta', 279.4, 215.9],
  oficio: ['Oficio', 330, 216],
  tabloide: ['Tabloide', 431.8, 279.4],
  sra3: ['SRA3', 450, 320]
};

const toMm = v => Math.round(v / MM);

// Medidas de la hoja compaginada. El papel y la escala solo se eligen al encuadernar;
// sin papel elegido, la hoja mide lo mismo que las páginas que lleva.
function layout() {
  const report = sizeReport();
  const w = report.ref.width, h = report.ref.height;
  const m = mode(), loose = m === 'loose';
  const limit = (id, max) => Math.min(max, Math.max(0, parseFloat($(id).value) || 0)) * MM;
  const bound = m === 'booklet' || loose;
  const bleed = bound && $('keepBleed').checked ? bleedValue() : 0;
  const crop = bound && $('cropMarks').checked;
  const fold = !loose && $('marks').checked;
  // sitio alrededor de la página para que las marcas queden fuera de ella
  const around = crop || fold ? Math.max(bleed, 3 * MM) + 6 * MM : bleed;
  const creep = m === 'booklet' && $('creep').checked ? paperThickness() * MM : 0;
  // con hojas sueltas hay una página por cara y un margen; al doblar, dos y un espacio central
  const cols = loose ? 1 : 2, gap = loose ? 0 : limit('gap', 30);
  const margin = loose && !bleed && !crop ? limit('margin', 40) : 0;
  const paper = bound ? PAPERS[$('paper').value] : null;
  let sheetW = w * cols + gap + around * 2, sheetH = h + around * 2;
  if (paper) {
    const upright = loose && h >= w; // hojas sueltas verticales: papel en vertical
    sheetW = paper[upright ? 2 : 1] * MM;
    sheetH = paper[upright ? 1 : 2] * MM;
  }
  const areaW = sheetW - gap - margin - around * 2, areaH = sheetH - around * 2;
  // márgenes, marcas y espacio central se miden en el papel: no se escalan
  const scale = paper && val('scale') === 'real' ? 1 : Math.min(areaW / (w * cols), areaH / h);
  const clipped = w * cols * scale > areaW + 1.5 || h * scale > areaH + 1.5;
  return { w, h, gap, margin, bleed, crop, fold, around, creep, others: report.others,
    paper: paper ? paper[0] : null, scale, sheetW, sheetH, clipped };
}

const orientation = l => l.sheetH > l.sheetW ? 'vertical' : 'horizontal';

// El borde vertical de la hoja: voltear por él deja los reversos derechos, como al pasar una página
const naturalEdge = l => l.sheetH > l.sheetW ? 'long' : 'short';

// Nombre del papel que hay que cargar en la impresora
function paperName(l) {
  const a = toMm(l.sheetW), b = toMm(l.sheetH);
  const size = `${a} × ${b} mm`;
  if (l.paper) return `${l.paper} (${size})`;
  const near = (x, y) => Math.abs(x - y) < 1.5;
  const wmm = l.sheetW / MM, hmm = l.sheetH / MM;
  const same = Object.values(PAPERS).find(p => (near(p[1], wmm) && near(p[2], hmm)) || (near(p[2], wmm) && near(p[1], hmm)));
  return same ? `${same[0]} (${size})` : `${size} (no es un tamaño estándar)`;
}

const printable = () => mode() === 'booklet' || mode() === 'loose';
const isManual = () => printable() && val('printer') === 'manual';

// ¿Hay que girar 180° los reversos? Equivale a voltear por el otro borde
const backsRotated = () => printable() && val('printer') !== 'one' &&
  (val('printer') === 'duplex' ? val('edge') !== naturalEdge(layout()) : $('rotateBacks').checked);

function rotateBacks(doc) {
  if (!backsRotated()) return;
  doc.getPages().forEach((p, i) => { if (i % 2) p.setRotation(degrees(180)); });
}

// Separa un PDF de caras alternas en «frentes» o «reversos» para imprimir por una sola cara
async function splitFaces(bytes, part) {
  if (part === 'all') return bytes;
  const source = await PDFDocument.load(bytes);
  const wanted = source.getPageIndices().filter(i => i % 2 === (part === 'fronts' ? 0 : 1));
  if (part === 'backs' && $('reverseBacks').checked) wanted.reverse();
  const out = await PDFDocument.create();
  (await out.copyPages(source, wanted)).forEach(p => out.addPage(p));
  return out.save();
}

function download(bytes, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// Hoja de prueba: el trabajo en miniatura con números grandes. A doble cara basta una hoja;
// a una cara se usan dos, para comprobar también el orden de los reversos.
async function buildTestPdf() {
  const l = layout();
  const loose = mode() === 'loose', rtl = val('binding') === 'rtl';
  const count = (loose ? 2 : 4) * (isManual() ? 2 : 1);
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  let faces = loose ? numbers.map(n => [n]) : imposeBooklet(numbers);
  if (rtl && !loose) faces = faces.map(f => [f[1], f[0]]);
  const out = await PDFDocument.create();
  const regular = await out.embedFont(PDFLib.StandardFonts.Helvetica);
  const bold = await out.embedFont(PDFLib.StandardFonts.HelveticaBold);
  faces.forEach((face, k) => {
    const sheet = out.addPage([l.sheetW, l.sheetH]);
    const cell = l.sheetW / face.length;
    const unit = Math.min(cell, l.sheetH);
    let start = 0, width = cell;
    if (loose) {
      // franja gris donde irá la encuadernación (de al menos 8 mm para que se vea)
      const strip = Math.max(8 * MM, l.margin), left = marginOnLeft(k);
      sheet.drawRectangle({ x: left ? 0 : l.sheetW - strip, y: 0, width: strip, height: l.sheetH, color: rgb(.82, .82, .82) });
      start = left ? strip : 0;
      width = cell - strip;
    }
    face.forEach((n, side) => {
      // centra un texto en su hueco y lo encoge si no cabe
      const write = (text, y, size, font = regular) => {
        const fitted = Math.min(size, size * (width * .82) / font.widthOfTextAtSize(text, size));
        sheet.drawText(text, { x: start + cell * side + (width - font.widthOfTextAtSize(text, fitted)) / 2, y, size: fitted, font });
      };
      write('ARRIBA', l.sheetH * .84, unit * .08, bold);
      write(String(n), l.sheetH * .42, unit * .46, bold);
      write(`Hoja de prueba ${Math.floor(k / 2) + 1}, ${k % 2 ? 'reverso' : 'frente'}`, l.sheetH * .28, unit * .045);
      write(loose ? 'La franja gris es el lado de la encuadernación.' : `Al doblar, las páginas van del 1 al ${count},`, l.sheetH * .2, unit * .035);
      write(loose ? 'Al pasar la hoja, todo debe verse derecho.' : 'en orden y sin ninguna de cabeza.', l.sheetH * .15, unit * .035);
    });
  });
  rotateBacks(out);
  return out.save();
}

async function downloadTest(part) {
  const st = $('status');
  try {
    const filename = { all: 'prueba.pdf', fronts: 'prueba-frentes.pdf', backs: 'prueba-reversos.pdf' }[part];
    download(await splitFaces(await buildTestPdf(), part), filename);
    st.className = 'ok';
    st.textContent = `Listo: se ha descargado ${filename}.`;
  } catch (e) {
    console.error(e);
    st.className = '';
    st.textContent = 'No se pudo crear la hoja de prueba. ' + e.message;
  }
}

const setRadio = (name, value) => document.querySelector(`input[name=${name}][value=${value}]`).checked = true;

// Valores que se proponen solos mientras no los toques
let marginTouched = false, edgeTouched = false;
const DEFAULT_MARGIN = { espiral: 12, pegado: 10 };

function updateDefaults() {
  const loose = mode() === 'loose';
  if (loose && !marginTouched) $('margin').value = DEFAULT_MARGIN[finish()];
  if (!loose && val('printer') === 'one') setRadio('printer', 'duplex');
  if (!edgeTouched) setRadio('edge', naturalEdge(layout()));
}

// Los nombres de papel se muestran con la orientación con que se van a usar
function updatePaperList() {
  const l = layout(), loose = mode() === 'loose', upright = loose && l.h >= l.w;
  for (const option of $('paper').options) {
    const p = PAPERS[option.value];
    option.textContent = p
      ? `${p[0]} (${Math.round(p[upright ? 2 : 1])} × ${Math.round(p[upright ? 1 : 2])} mm)`
      : loose ? 'Igual a tus páginas' : 'Igual a dos páginas juntas';
  }
}

function updatePrintOptions() {
  const show = printable();
  $('print-opts').hidden = !show;
  $('test-sec').hidden = $('guide').hidden = !show;
  $('blankFix').hidden = $('blankFixDone').hidden = true;
  if (!show) {
    $('go').hidden = false;
    $('goFronts').hidden = $('goBacks').hidden = $('rotatedNote').hidden = true;
    return;
  }
  updateDefaults();
  updatePaperList();
  const loose = mode() === 'loose', manual = isManual(), one = val('printer') === 'one';
  $('oneRow').hidden = !loose;
  $('scale-row').hidden = $('paper').value === 'auto';
  $('duplexOpts').hidden = manual || one;
  $('manualOpts').hidden = !manual;
  $('go').hidden = manual;
  $('goFronts').hidden = $('goBacks').hidden = !manual;
  $('test-sec').hidden = one;
  $('testBtn').hidden = manual;
  $('testFronts').hidden = $('testBacks').hidden = !manual;
  $('rotatedNote').hidden = !backsRotated();
  $('testText').textContent = loose
    ? 'Imprímela con los mismos ajustes, pasa la hoja como en un libro y comprueba que los números están derechos y la franja gris queda en el mismo borde del papel.'
    : 'Imprímela con los mismos ajustes, dóblala y comprueba que los números van en orden y derechos.';

  // aviso de páginas en blanco, con la opción de ponerlas antes de la contraportada
  const missing = (4 - pages.length % 4) % 4;
  $('blankFix').hidden = loose || !missing || pages.length < 2;
  if (!$('blankFix').hidden) {
    $('blankFixText').textContent = (missing === 1 ? 'Falta 1 página' : `Faltan ${missing} páginas`) +
      ' para completar las hojas. Si no haces nada, se ' + (missing === 1 ? 'añadirá' : 'añadirán') +
      ' al final y la contraportada quedará en blanco.';
    $('blankBefore').textContent = missing === 1 ? 'Ponerla antes de la última página' : 'Ponerlas antes de la última página';
  }

  const l = layout();
  const natural = naturalEdge(l);
  const recommended = 'Lo recomendado. Compruébalo con la prueba.';
  const other = 'Si tu impresora no deja elegir el otro. Los reversos se giran 180°.';
  $('shortNote').textContent = natural === 'short' ? recommended : other;
  $('longNote').textContent = natural === 'long' ? recommended : other;
  const percent = Math.round(l.scale * 100);
  $('paperNote').textContent = `Hoja: ${paperName(l)}, en ${orientation(l)}. Tus páginas saldrán al ${percent} % de su tamaño.` +
    (l.clipped ? ` No caben al 100 %${l.around ? ' con sus marcas o sangrado' : ''}: se recortarán los bordes. Elige «Ajustar al papel» o un papel más grande.` : '') +
    (l.paper && l.around && percent < 100 ? ' Para que salgan al 100 % con sus marcas o sangrado, usa un papel más grande.' : '') +
    (!l.paper && l.around ? ' Incluye sitio para las marcas o el sangrado: elige el papel de tu impresora para centrarlo en él.' : '');
  updateGuide(l, percent);
}

const plural = (k, a, b) => `${k} ${k === 1 ? a : b}`;

// Pasos de impresión, iguales para todas las encuadernaciones
function printSteps(l, percent, sheets) {
  const manual = isManual(), one = val('printer') === 'one';
  return [
    ['Papel', `${plural(sheets, 'hoja', 'hojas')} de ${paperName(l)}.`],
    ['Escala', `En la ventana de impresión elige «Tamaño real» o «100 %», orientación ${orientation(l)}. Tus páginas salen al ${percent} %.`],
    ...(manual ? [
      ['Imprime los frentes', 'Imprime «compaginado-frentes.pdf» por una sola cara.'],
      ['Imprime los reversos', 'Sin desordenar las hojas, devuélvelas a la bandeja igual que en la prueba e imprime «compaginado-reversos.pdf».']
    ] : one ? [['Una cara', 'Imprime «compaginado.pdf» por una sola cara.']]
      : [['Doble cara', `Imprime «compaginado.pdf» a doble cara, volteando por el borde ${val('edge') === 'long' ? 'largo' : 'corto'}.`]])
  ];
}

// Cómo armar cada encuadernación una vez impresa
function bindingSteps(l, sheets) {
  const rtl = val('binding') === 'rtl';
  const side = rtl ? 'derecho' : 'izquierdo';
  const total = sheets * 4;
  const steps = assemblySteps(l, sheets, side, total);
  if (!l.crop) return steps;
  // los folios sueltos se cortan antes de armar; los doblados, ya encuadernados
  const loose = mode() === 'loose';
  const cut = ['Corta', loose ? 'Recorta cada hoja por las marcas de corte, antes de apilarlas.'
    : 'Con el bloque ya unido, recorta por las marcas de corte arriba, abajo y por el lado contrario al lomo.'];
  steps.splice(loose ? 0 : steps.findIndex(s => s[0] === (finish() === 'cosido' ? 'Termina' : 'Revisa')), 0, cut);
  return steps;
}

function assemblySteps(l, sheets, side, total) {
  switch (finish()) {
    case 'grapa': return [
      ['Apila', sheets === 1
        ? 'Deja la cara de la portada hacia fuera.'
        : `Con los frentes hacia abajo, pon primero la hoja 1 (la de la portada) y encima las siguientes, en orden. La 1 queda por fuera y la ${sheets} en el centro.`],
      ['Dobla', 'Dobla todo por la mitad, con la portada hacia fuera.'],
      ['Encuaderna', 'Grapa o cose sobre el doblez, en dos o tres puntos.'],
      ['Revisa', `Hojéalo: las ${total} páginas deben estar en orden y derechas.`]
    ];
    case 'cosido': {
      const list = signatureList();
      return [
        ['Separa los cuadernillos', list.map(signatureLabel).join('. ') + '.'],
        ['Apila y dobla cada uno', 'Con los frentes hacia abajo, pon primero la hoja que lleva la primera página del grupo y encima las demás, en orden. Dobla el grupo por la mitad, con esa página hacia fuera, y marca bien el doblez.'],
        ['Ordénalos', `Apílalos del 1 al ${list.length}.` + ($('spineMarks').checked && list.length > 1 ? ' Las rayas del lomo deben formar una escalera continua.' : ' Comprueba que los números de página siguen de uno a otro.')],
        ['Perfora', 'Marca en el doblez los mismos puntos en todos los cuadernillos (de tres a cinco) y perfóralos antes de coser.'],
        ['Cose', 'Pasa el hilo por los agujeros de cada cuadernillo y, al llegar a cada extremo, anúdalo con el del cuadernillo anterior.'],
        ['Termina', 'Aprieta el lomo, refuérzalo con cola y coloca la cubierta.'],
        ['Revisa', `Hojéalo: las ${total} páginas deben estar en orden y derechas.`]
      ];
    }
    case 'espiral': return [
      ['Ordena', 'Apila las hojas en orden, con la página 1 arriba, y pon una cubierta delante y detrás si la usas.'],
      ['Perfora', `Perfora por el borde ${side}, ${l.margin ? `dentro del margen de ${toMm(l.margin)} mm` : 'sin pasar del espacio que dejaste en tu diseño'}. Haz tandas pequeñas que quepan en la perforadora.`],
      ['Encuaderna', 'Coloca la espiral o las anillas.'],
      ['Revisa', `Hojéalo: las ${pages.length} páginas deben estar en orden y derechas.`]
    ];
    case 'pegado': return [
      ['Iguala', `Apila las hojas en orden y golpéalas contra la mesa hasta que el borde ${side} quede perfectamente parejo.`],
      ['Sujeta', 'Prénsalas entre dos cartones, dejando asomar el lomo unos milímetros. Lija suavemente ese borde.'],
      ['Encola', 'Aplica cola blanca de encuadernar en varias capas finas, dejando secar entre una y otra.'],
      ['Pon la cubierta', 'Envuelve el bloque con la cubierta, presiona el lomo y deja secar bajo peso varias horas.'],
      ['Revisa', `Abre el libro con cuidado: las ${pages.length} páginas deben estar en orden y bien sujetas.`]
    ];
  }
}

const GUIDE_TITLES = { grapa: 'Cómo imprimir y armar tu cuadernillo', cosido: 'Cómo imprimir y coser tu libro',
  espiral: 'Cómo imprimir y encuadernar con espiral o anillas', pegado: 'Cómo imprimir y pegar tu libro' };

function updateGuide(l, percent) {
  const faces = buildSheets().length;
  const sheets = val('printer') === 'one' ? faces : faces / 2;
  $('guideTitle').textContent = GUIDE_TITLES[finish()];
  $('guideSteps').replaceChildren(...[...printSteps(l, percent, sheets), ...bindingSteps(l, sheets)].map(([title, text]) => {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = title + '. ';
    li.append(strong, text);
    return li;
  }));
}

$('margin').addEventListener('input', () => { marginTouched = true; });
document.querySelectorAll('input[name=edge]').forEach(el => el.addEventListener('input', () => { edgeTouched = true; }));
// al cambiar de encuadernación, el volteo vuelve a ser el recomendado
document.querySelectorAll('input[name=finish]').forEach(el => el.addEventListener('input', () => { edgeTouched = false; }));
$('blankBefore').onclick = () => {
  const missing = (4 - pages.length % 4) % 4;
  const at = pages.length - 1;
  insertBlanks(at, missing);
  render();
  const done = $('blankFixDone');
  done.textContent = missing === 1
    ? `Se insertó 1 página en blanco: es la página ${at + 1}. Puedes quitarla en el paso 3.`
    : `Se insertaron ${missing} páginas en blanco: de la ${at + 1} a la ${at + missing}. Puedes quitarlas en el paso 3.`;
  done.hidden = false;
  done.focus();
};
$('testBtn').onclick = () => downloadTest('all');
$('testFronts').onclick = () => downloadTest('fronts');
$('testBacks').onclick = () => downloadTest('backs');
$('printGuide').onclick = () => {
  document.body.classList.add('printing-guide');
  window.print();
};
window.addEventListener('afterprint', () => document.body.classList.remove('printing-guide'));
