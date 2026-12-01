# Compaginador-Web
Herramienta para compaginar pdfs para enviar a impresión.

Funciona 100 % en el navegador (usa [pdf-lib](https://pdf-lib.js.org/), incluido en `vendor/`), en cualquier sistema operativo. Sin servidor ni extensiones.

## Uso
1. Abre `index.html` (o sírvelo con `python3 -m http.server`).
2. Sube los PDFs de páginas individuales exportados desde InDesign (se ordenan por nombre; puedes reordenar arrastrando).
3. Elige el modo y descarga `compaginado.pdf`.

## Modos
- **Cuadernillo**: orden de imposición para grapar/doblar (8 | 1, 2 | 7, …), rellenando con páginas en blanco hasta múltiplo de 4.
- **Páginas enfrentadas**: dobles páginas en orden (con opción de portada sola), para revisar o entregar. No es una imposición para encuadernar.
- **Solo unir**: concatena en orden conservando giro, cajas, enlaces internos y comentarios. Los campos de formulario quedan fijados en la página.

## Imprimir el cuadernillo
- **Papel y escala**: A4, A3, Carta, Oficio (216 × 330 mm) o Tabloide, ajustando al papel o al 100 %. Sin elegir papel, la hoja mide dos páginas de ancho. En el diálogo de impresión usa «Tamaño real».
- **Páginas en blanco**: se pueden poner antes de la última página para que esta quede de contraportada.
- **Doble cara**: voltea por el borde corto; si eliges borde largo, los reversos se giran 180°.
- **Impresora de una cara**: descarga frentes y reversos por separado, con opciones para girar los reversos o invertir su orden.
- **Hoja de prueba**: úsala antes de imprimir todo, para comprobar los ajustes.
- La app muestra una ficha imprimible con los pasos para apilar, doblar y encuadernar.

## Qué pasa con tus PDFs
- Los que tienen contraseña o restricciones de seguridad se rechazan: hay que guardar antes una copia sin protección.
- Al juntar dos páginas por cara se respetan el giro y el recorte, se recorta el sangrado (TrimBox) y los campos y comentarios se fijan en la página (los enlaces no se conservan). Si algo no se puede conservar, la app avisa.
- Si hay tamaños distintos, manda el más repetido y puedes elegir ajustar, rellenar o mantener el tamaño real.
