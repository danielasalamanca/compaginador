# Compaginador-Web
Herramienta para compaginar pdfs para enviar a impresión.

Funciona 100 % en el navegador (usa [pdf-lib](https://pdf-lib.js.org/), incluido en `vendor/`), en cualquier sistema operativo. Sin servidor ni extensiones.

## Uso
1. Abre `index.html` (o sírvelo con `python3 -m http.server`).
2. Elige cómo vas a encuadernar.
3. Sube tus PDFs, sueltos o de varias páginas (se ordenan por nombre; puedes reordenar arrastrando). Con «Ver como se leerá» se ven las dobles páginas tal como quedarán al hojear.
4. Ajusta la impresión y descarga el PDF.

Al cambiar `style.css`, `app.js`, `impresion.js`, `vistas.js` o `profesional.js`, sube el número de `?v=` en `index.html`: así nadie ve la página nueva con archivos antiguos guardados en su navegador.

## Encuadernaciones
- **Grapado**: orden de imposición para doblar por la mitad (8 | 1, 2 | 7, …), rellenando con páginas en blanco hasta múltiplo de 4.
- **Cosido en cuadernillos**: lo mismo repartido en cuadernillos de 8, 16 o 32 páginas; el último se queda con las que sobran. Marcas opcionales en el lomo para ordenarlos.
- **Hojas sueltas**: una página por cara, con margen de encuadernación en el borde interior. A doble cara o a una sola. Después se elige espiral o anillas, o pegado en el lomo, que solo cambian el margen propuesto y los pasos de armado.
- **Solo ver dobles páginas**: en orden (con opción de portada sola), para revisar o entregar. No es una imposición para encuadernar.
- **Solo unir**: concatena en orden conservando giro, cajas, enlaces internos y comentarios. Los campos de formulario quedan fijados en la página.

## Imprimir
- **Papel y escala**: A4, A3, SRA3, Carta, Oficio (216 × 330 mm) o Tabloide, ajustando al papel o al 100 %. Sin elegir papel, la hoja mide lo mismo que las páginas que lleva. En el diálogo de impresión usa «Tamaño real».
- **Páginas en blanco**: en grapado y cosido se pueden poner antes de la última página para que esta quede de contraportada.
- **Doble cara**: la app propone el borde por el que voltear; si eliges el otro, los reversos se giran 180°.
- **Impresora de una cara**: descarga frentes y reversos por separado, con opciones para girar los reversos o invertir su orden.
- **Hoja de prueba**: úsala antes de imprimir todo, para comprobar los ajustes.
- **Vista previa**: cada hoja con su frente y su reverso.
- La app muestra una ficha imprimible con los pasos para armar la encuadernación elegida.

## Para imprenta
- **Marcas de corte** fuera de la página; la marca de doblez también queda fuera.
- **Sangrado**: se conserva el que traigan las páginas (TrimBox/CropBox), hasta la medida elegida; junto al doblez solo ocupa el espacio central, si lo hay. Se puede indicar que el tamaño de la página ya lo incluye.
- **Arrastre** (grapado y cosido): acerca al doblez el contenido de las hojas interiores según el grosor del papel. Sirve si el borde se recorta después de doblar.
- **Lomo y cubierta** (cosido y pegado): estimación del lomo (folios × grosor, más 1 mm si va cosido o 0,5 mm si va pegado) y plantilla en PDF de la cubierta abierta. Hay que confirmar la medida con el bloque armado.
- **Revisión previa**: imágenes de menos de 200 ppp, fuentes sin incrustar, orientación distinta, texto cerca del lomo o del borde y sangrado insuficiente. No revisa el color ni la posición de imágenes y dibujos.

## Qué pasa con tus PDFs
- Los que tienen contraseña o restricciones de seguridad se rechazan: hay que guardar antes una copia sin protección.
- Al compaginar (todo menos «Solo unir») se respetan el giro y el recorte, se recorta el sangrado (TrimBox) salvo que pidas conservarlo y los campos y comentarios se fijan en la página (los enlaces no se conservan). Si algo no se puede conservar, la app avisa.
- Si hay tamaños distintos, manda el más repetido y puedes elegir ajustar, rellenar o mantener el tamaño real.
