# LUXUR Ops · Design System — Q4 2026 «Trimestre dorado»

Sistema de diseño de la app de operaciones de LUXUR. Es la fuente de verdad para cualquier
pantalla nueva: lo que está aquí es lo que ya existe en `index.html`, `calendar.html`,
`bodega.html`, `coleccion.html` y `supplier.html`. Si una propuesta contradice esto, está mal
aunque se vea bonita. (La versión anterior, con Cormorant y Outfit, quedó retirada en octubre
de 2026: este documento la reemplaza por completo.)

---

## 0 · Contexto antes que estética

**Se usa en el celular, de pie, en una bodega o en la tienda.** Móvil primero. Targets de 44px.
El desktop es el móvil con más aire, no otra app.

**Quien lo usa es operativa, no analista.** Marca etapas, aprueba piezas, cuenta jeans, pide
insumos. Una pantalla que obliga a estudiar fracasó.

**La marca es un jean.** Crema, papel, rosa, tinta. Boutique, no SaaS. Siempre que haya
producto, está la foto del jean.

---

## 1 · Color

### Tokens (`:root`)

| Token | Hex | Qué es |
|---|---|---|
| `--cream` | `#EDEBE6` | Fondo de página. Nunca blanco puro de fondo. |
| `--paper` | `#FBFAF7` | Superficie de tarjeta, input, píldora. Es "blanco" sin serlo. |
| `--cream-dark` | `#E6E2DC` | Suave: pistas, chips inactivos, separadores gruesos. |
| `--line` | `#BDBAB3` | Línea cuando hace falta una. |
| `--rosa` | `#EECDCC` | Acento suave: tarjeta de acción, chip activo, resaltado en el hero. |
| `--rosa-hot` | `#E3A7AE` | Acento medio: hover, atención sin alarma. |
| `--rosa-deep` | `#C9868E` | Acento de marca: botón principal rosa, foco, dato destacado. |
| `--black` | `#1C1C1C` | Tinta: texto, hero oscuro, botón definitivo. |
| `--ink-warm` | `#3A2E2E` | Tinta cálida para fondos oscuros con rosa encima. |
| `--grey` | `#5A5A5A` | Texto secundario. |

### Semánticos: reservados, nunca decorativos

| Token | Hex | Significado único |
|---|---|---|
| `--green-ok` | `#5a7a4f` | A tiempo · stock sano (> 5) · sincronizado |
| `--yellow-low` | `#c4a04a` | En riesgo · stock bajo (1–5) · atención |
| `--red-out` | `#b8504a` | Atrasado · agotado (≤ 0) · falla |

Si algo es verde, está bien; si es rojo, alguien tiene que hacer algo hoy. Nada más usa esos tres.

### Reglas de color

- El rosa es acento o superficie de **acción**, no fondo de lectura larga.
- El negro sólido es para lo definitivo: el hero que resume, el botón que ejecuta.
- Un solo elemento `--rosa-deep` por bloque.
- **El único degradado permitido es el del hero oscuro** (rosa que entra por la esquina
  superior derecha). En tarjetas, chips y botones: colores planos.

---

## 2 · Tipografía

Una familia para todo, un peso por trabajo. Montserrat solo para el logotipo.

```html
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700&family=Montserrat:wght@500;600;700&display=swap">
```

| Rol | Fuente | Tamaño / peso | Detalle |
|---|---|---|---|
| Logo | Montserrat 600 | 22px | `letter-spacing: normal`. Nunca otra fuente, nunca tracking. |
| Cifra grande | Poppins 300 | 42–48px · `line-height:.9–.95` | `letter-spacing:-.02em`. La cifra manda. |
| Frase del hero | Poppins 300 | 23px · `line-height:1.25` | `<b>` 600 para lo que importa; `<em>` 600 en rosa para el dato. |
| Título de hoja | Poppins 500 | 22px | `letter-spacing:-.01em` |
| Título de tarjeta | Poppins 500–600 | 15–16px | Nombre de la referencia, del lote, de la clienta. |
| Cuerpo | Poppins 400 | 14px · `line-height:1.5` | |
| Meta | Poppins 400–500 | 12–13px · `--grey` | Fecha, proveedor, cantidad. |
| Etiqueta (`.eyebrow`, `.k`) | Poppins 600 | 9.5–11px · MAYÚSCULAS | `letter-spacing:.14–.16em`. La firma del sistema. |
| Número en tabla | Poppins 400–500 | 13–14px | `font-variant-numeric: tabular-nums` |

El cuerpo de página arranca en Poppins 300: lo que debe pesar se sube a 500/600, no al revés.

---

## 3 · Forma

**Radios** — `14px` input · `18–20px` tarjeta · `22px` tarjeta de semana · `26px` hero y hoja
· `999px` píldora, chip, botón, barra de pestañas.

**Sombras** — una sola, casi invisible. Nada de sombras "elevadas": se probaron y la dueña las
quitó ("estas sombras no me gustan").
```css
box-shadow: 0 1px 2px rgba(0,0,0,.04);     /* tarjeta, píldora, input */
box-shadow: 0 0 0 3px rgba(201,134,142,.35); /* foco */
```
La hoja que sube es la única excepción: `0 -10px 40px rgba(0,0,0,.18)` porque flota sobre todo.

**Espaciado** — escala de 4: `4 · 8 · 10 · 12 · 14 · 16 · 20 · 24`. Separación entre tarjetas
10px en riel, 14px en lista. Padding interno 14–20px. Respiro entre bloques 16–24px.

**Bordes** — casi no hay; separa el color de fondo (papel sobre crema). Cuando hace falta,
`1px solid rgba(0,0,0,.08)`. Sin barras laterales de color en tarjetas: el estado va como punto
sobre la foto o como texto.

---

## 4 · El lenguaje de pantalla

Toda sección se lee en el mismo orden. Esto es lo que hace que la app se sienta una sola.

### 1. Hero que resume (`.sec-hero`)
Tarjeta oscura, radio 26px, degradado rosa desde la esquina. Arriba una etiqueta `.k` (qué
sección es), abajo **una frase** `.say` en Poppins 300 que responde la pregunta de la sección
("Hay <em>3 jeans</em> por recibir en tienda y la casa tiene <b>412</b>"). Variante `.light`
sobre rosa para estados tranquilos. Nunca dos frases, nunca una tabla dentro.

### 2. Rieles (`.rail` + `.eyebrow`)
Carruseles horizontales con `scroll-snap`. Cada riel lleva su etiqueta `.eyebrow` arriba y,
cuando ayuda, un `.rail-hint` abajo ("desliza para ver más"). Dentro van tarjetas del mismo
tipo: acciones (`.act-card`), producto, persona, lote, insumo.

### 3. Tarjeta de acción (`.act-card`)
72% del ancho, máx. 280px, radio 20px. `.dark` para la acción principal (negro, texto crema),
`.rosa` para las secundarias. Título corto + una línea `span` que dice qué va a pasar.

### 4. Pestañas de sección (`.sub-tabs[data-tabs]`)
Píldora gris translúcida con botones `[data-tab]`; cada panel es `[data-panel="ns:tab"]`.
Se conectan solas con `wireSubTabs()`. Máximo cinco pestañas; la primera es la que responde
"¿qué tengo que hacer?".

### 5. Hoja que sube (`.need-sheet`)
El detalle **siempre** vive aquí, nunca aplastado en la tarjeta. Fondo crema, radio 26px arriba,
agarradera `.gr`, título h3 + `.sub`, bloques `.need-flow` (grilla etiqueta/valor con fila
`.tot`), inputs `.sh-inp`, chips `.chips`, acciones `.sh-acts` con `.sh-btn` (la principal
`.dark`), errores `.sh-err`. Cierra tocando el fondo o la X.

### 6. Píldoras (`.pill`, `.sync-pill`)
Filtros y estados compactos. Papel, radio 999px, 12px/600. La píldora de sincronización del
Inicio usa el semáforo y abre su propia hoja.

### Producto
Siempre con foto (`findCatalogPhoto` / `medellin_stock.image`). Tallas como chips
`S 7 · M 12` coloreadas por el semáforo, y el número siempre junto al color.

---

## 5 · Reglas de la casa

Nacieron de errores reales. Romperlas es repetirlos.

- **Primero la frase, después las tarjetas, el detalle al tocar.** Si la pantalla inicial
  necesita una tabla, está mal planteada.
- **Nada de tablas a la vista, ni bullets, ni separadores "·" en el texto.** Las listas se
  convierten en tarjetas; la coma y el punto bastan.
- **Un dato por tarjeta.** Lo urgente arriba; lo demás en la hoja.
- **El estado se dice en palabras.** "2 semanas tarde" gana a un punto rojo. El color acompaña.
- **Ningún estado vacío mudo.** El espacio explica qué falta y qué botón lo resuelve.
- **Los números son de verdad.** Nunca placeholder: inventario, fecha y precio reales, en COP
  sin decimales (`$219,000`).
- **Sombras planas, bordes casi invisibles, un solo degradado (el hero).**
- **Una acción obvia por pantalla.** Si hay dos botones del mismo peso, uno sobra.

---

## 6 · Voz

Español directo, en segunda persona; "Spanglish" solo en copy hacia la clienta. Los botones
dicen qué pasa ("Confirmar recepción", "Registrar compra"), nunca "OK". Los errores dicen qué
pasó y cómo se arregla. Los títulos se escriben como se habla: "Qué se pide", "En casa",
"Sin despachar".

---

## 7 · Al diseñar una pantalla nueva

1. Escribe la frase del hero: ¿qué responde esta pantalla en tres segundos?
2. Decide la acción única: esa es la `.act-card.dark`.
3. Reparte el resto en rieles de tarjetas iguales; cada tarjeta abre una hoja.
4. Fondo crema, tarjetas papel, un solo `--rosa-deep`, foto del jean si hay producto.
5. Revisa a 390px antes que en cualquier otro ancho, con el pulgar, no con el mouse.
6. Corre `npm test`: la página nueva entra a `tests/smoke.mjs`.
