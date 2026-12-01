// Todo lo relativo a imprimir: papel y escala, tipo de impresora, hoja de prueba e instrucciones.
// Usa las funciones y constantes de app.js, que se carga antes.

// [nombre, ancho, alto] en mm, en horizontal
const PAPERS = {
  a4: ['A4', 297, 210],
  a3: ['A3', 420, 297],
  carta: ['Carta', 279.4, 215.9],
  oficio: ['Oficio', 330, 216],
  tabloide: ['Tabloide', 431.8, 279.4]
};

const toMm = v => Math.round(v / MM);

// Medidas de la hoja compaginada. El papel y la escala solo se eligen en el cuadernillo;
// sin papel elegido, la hoja mide dos páginas de ancho.
function layout() {
  const report = sizeReport();
  const w = report.ref.width, h = report.ref.height;
  const gap = Math.min(30, Math.max(0, parseFloat($('gap').value) || 0)) * MM;
  const paper = val('mode') === 'booklet' ? PAPERS[$('paper').value] : null;
  const base = { w, h, gap, others: report.others, paper: paper ? paper[0] : null };
  if (!paper) return { ...base, scale: 1, sheetW: w * 2 + gap, sheetH: h, clipped: false };
  const sheetW = paper[1] * MM, sheetH = paper[2] * MM;
  // el espacio central se mide en el papel: no se escala
  const scale = val('scale') === 'fit' ? Math.min((sheetW - gap) / (w * 2), sheetH / h) : 1;
  const clipped = w * 2 * scale + gap > sheetW + 1.5 || h * scale > sheetH + 1.5;
  return { ...base, scale, sheetW, sheetH, clipped };
}

// Nombre del papel que hay que cargar en la impresora
function paperName(l) {
  const size = `${toMm(l.sheetW)} × ${toMm(l.sheetH)} mm`;
  if (l.paper) return `${l.paper} (${size})`;
  const same = Object.values(PAPERS).find(p => Math.abs(p[1] - l.sheetW / MM) < 1.5 && Math.abs(p[2] - l.sheetH / MM) < 1.5);
  return same ? `${same[0]} (${size})` : `${size} (no es un tamaño estándar)`;
}

const isManual = () => val('mode') === 'booklet' && val('printer') === 'manual';

// ¿Hay que girar 180° los reversos? Equivale a voltear por el borde largo
const backsRotated = () => val('mode') === 'booklet' &&
  (val('printer') === 'duplex' ? val('edge') === 'long' : $('rotateBacks').checked);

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

// Hoja de prueba: un cuadernillo en miniatura con números grandes. A doble cara basta una hoja;
// a una cara se usan dos, para comprobar también el orden de los reversos.
async function buildTestPdf() {
  const l = layout();
  const count = isManual() ? 8 : 4;
  let faces = imposeBooklet(Array.from({ length: count }, (_, i) => i + 1));
  if (val('binding') === 'rtl') faces = faces.map(f => [f[1], f[0]]);
  const out = await PDFDocument.create();
  const regular = await out.embedFont(PDFLib.StandardFonts.Helvetica);
  const bold = await out.embedFont(PDFLib.StandardFonts.HelveticaBold);
  faces.forEach((face, k) => {
    const sheet = out.addPage([l.sheetW, l.sheetH]);
    const half = l.sheetW / 2;
    const unit = Math.min(half, l.sheetH);
    face.forEach((n, side) => {
      // centra un texto en su mitad y lo encoge si no cabe
      const write = (text, y, size, font = regular) => {
        const fitted = Math.min(size, size * (half * .82) / font.widthOfTextAtSize(text, size));
        sheet.drawText(text, { x: half * side + (half - font.widthOfTextAtSize(text, fitted)) / 2, y, size: fitted, font });
      };
      write('ARRIBA', l.sheetH * .84, unit * .08, bold);
      write(String(n), l.sheetH * .42, unit * .46, bold);
      write(`Hoja de prueba ${Math.floor(k / 2) + 1}, ${k % 2 ? 'reverso' : 'frente'}`, l.sheetH * .28, unit * .045);
      write(`Al doblar, las páginas van del 1 al ${count},`, l.sheetH * .2, unit * .035);
      write('en orden y sin ninguna de cabeza.', l.sheetH * .15, unit * .035);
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

function updatePrintOptions() {
  const booklet = val('mode') === 'booklet', manual = isManual();
  $('booklet-print').hidden = !booklet;
  $('scale-row').hidden = $('paper').value === 'auto';
  $('duplexOpts').hidden = manual;
  $('manualOpts').hidden = !manual;
  $('go').hidden = manual;
  $('goFronts').hidden = $('goBacks').hidden = !manual;
  $('test-sec').hidden = !booklet;
  $('testBtn').hidden = manual;
  $('testFronts').hidden = $('testBacks').hidden = !manual;
  $('guide').hidden = !booklet;
  $('rotatedNote').hidden = !backsRotated();

  // aviso de páginas en blanco, con la opción de ponerlas antes de la contraportada
  const missing = (4 - pages.length % 4) % 4;
  $('blankFix').hidden = !booklet || !missing || pages.length < 2;
  $('blankFixDone').hidden = true;
  if (!$('blankFix').hidden) {
    $('blankFixText').textContent = (missing === 1 ? 'Falta 1 página' : `Faltan ${missing} páginas`) +
      ' para completar el cuadernillo. Si no haces nada, se ' + (missing === 1 ? 'añadirá' : 'añadirán') +
      ' al final y la contraportada quedará en blanco.';
    $('blankBefore').textContent = missing === 1 ? 'Ponerla antes de la última página' : 'Ponerlas antes de la última página';
  }

  if (!booklet) return;
  const l = layout();
  const percent = Math.round(l.scale * 100);
  $('paperNote').textContent = `Hoja: ${paperName(l)}, en horizontal. Tus páginas saldrán al ${percent} % de su tamaño.` +
    (l.clipped ? ' No caben al 100 %: se recortarán los bordes. Elige «Ajustar al papel» o un papel más grande.' : '');
  updateGuide(l, percent);
}

function updateGuide(l, percent) {
  const sheets = Math.ceil(pages.length / 4);
  const manual = isManual();
  const hojas = sheets === 1 ? '1 hoja' : `${sheets} hojas`;
  const steps = [
    ['Papel', `${hojas} de ${paperName(l)}.`],
    ['Escala', `En la ventana de impresión elige «Tamaño real» o «100 %», orientación horizontal. Tus páginas salen al ${percent} %.`],
    manual
      ? ['Imprime los frentes', 'Imprime «compaginado-frentes.pdf» por una sola cara.']
      : ['Doble cara', `Imprime «compaginado.pdf» a doble cara, volteando por el borde ${val('edge') === 'long' ? 'largo' : 'corto'}.`],
    ...(manual ? [['Imprime los reversos', 'Sin desordenar las hojas, devuélvelas a la bandeja igual que en la prueba e imprime «compaginado-reversos.pdf».']] : []),
    ['Apila', sheets === 1
      ? 'Deja la cara de la portada hacia fuera.'
      : `Con los frentes hacia abajo, pon primero la hoja 1 (la de la portada) y encima las siguientes, en orden. La 1 queda por fuera y la ${sheets} en el centro.`],
    ['Dobla', 'Dobla todo por la mitad, con la portada hacia fuera.'],
    ['Encuaderna', 'Grapa o cose sobre el doblez, en dos o tres puntos.'],
    ['Revisa', `Hojéalo: las ${sheets * 4} páginas deben estar en orden y derechas.`]
  ];
  $('guideSteps').replaceChildren(...steps.map(([title, text]) => {
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = title + '. ';
    li.append(strong, text);
    return li;
  }));
  $('guideWarn').hidden = sheets <= 20;
}

$('blankBefore').onclick = () => {
  const missing = (4 - pages.length % 4) % 4;
  const at = pages.length - 1;
  insertBlanks(at, missing);
  render();
  const done = $('blankFixDone');
  done.textContent = missing === 1
    ? `Se insertó 1 página en blanco: es la página ${at + 1}. Puedes quitarla en el paso 2.`
    : `Se insertaron ${missing} páginas en blanco: de la ${at + 1} a la ${at + missing}. Puedes quitarlas en el paso 2.`;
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
