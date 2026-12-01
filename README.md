# Portal Giftcard · Agencia Oreh

## Estructura

```
index.html                  → Gestor de giftcards
bienvenida.html             → Página que se abre al escanear el QR
home.html                   → Página pública de compra
css/
  styles.css                → Estilos de las páginas
js/
  core.js                   → Configuración, utilidades, dibujo de la giftcard y QR
  app.js                    → Lógica del gestor (historial, canjes, IndexedDB)
  supabase.js               → Conexión con Supabase y consulta pública del estado
  bienvenida.js             → Lógica de la página de bienvenida
assets/
  giftcard-template.js      → Plantilla de la giftcard embebida (base64)
  giftcard.jpg              → Plantilla de respaldo
  qrcode.js                 → Generador de códigos QR
supabase/
  schema.sql                → Esquema completo para instalaciones nuevas
  migracion_canjes_parciales.sql → Migración para bases ya existentes
  enable_public_portal.sql  → Políticas para el portal sin login (rol anon)
  reset_pruebas.sql         → Reset total para pruebas
```

## Paleta visual

| Rol | Color | HEX |
| --- | --- | --- |
| Verde bosque | Fondos de autoridad, títulos y QR | `#113413` |
| Verde oliva | Textos secundarios y detalles | `#4B6334` |
| Dorado | Bordes, iconos, códigos y estados activos | `#D4A137` |
| Crema | Fondo general de la página | `#FAF2E6` |
| Blanco | Tarjetas, formularios y contenedores | `#FFFFFF` |
| Rojo carmesí | Botones principales (CTA) | `#B91C1C` |
| Rojo carmesí hover | Estado hover de los CTA | `#991B1B` |

La distribución sigue la regla 60-30-10: 60% crema/blanco, 30% verdes y
10% rojo/dorado. Los tokens están definidos al inicio de `css/styles.css`.

## Rutas

Las páginas están en la raíz, por eso sus referencias son directas:

- CSS: `css/styles.css`
- JavaScript: `js/...`
- Recursos: `assets/...`

La página de bienvenida se resuelve como `bienvenida.html` junto a `index.html`.

## Correlativo y vigencia

- Formato: `AO-2026-A0001`. El año se detecta automáticamente al crear la giftcard.
- Cada serie admite 1,000 códigos: `A0001`–`A1000`, luego `B0001`–`B1000`, y así hasta `Z1000`.
- Cada giftcard guarda su fecha de creación y `validoHasta` (4 meses después).
- Al escanear el QR, la página de bienvenida muestra la fecha límite y avisa si la giftcard ya venció.

## Canje de giftcards (parcial y total)

Cada giftcard guarda su saldo total (`monto_efectivo`, ya con la promo ×2 si
aplica) y un acumulado de lo canjeado (`monto_canjeado`). El saldo disponible
siempre se calcula como:

```
saldo = monto_efectivo - monto_canjeado
```

### En el gestor (Historial)

- Cada registro muestra el estado: **Vigente**, **Parcial**, **Canjeada** o
  **Vencida**.
- La fila de resumen muestra tres cifras: **Giftcards emitidas**,
  **Total canjeado** y **Saldo disponible**.
- El botón **Canjear** abre un modal donde se ingresa el monto a canjear.
  - Se prellena con el saldo disponible y se puede editar para un canje parcial.
  - **Canjear todo** registra el canje por el saldo restante.
  - El botón se deshabilita si la giftcard no está `pagada`, está vencida o ya no
    tiene saldo.
- Al canjear, el registro se actualiza con el nuevo saldo y el estado cambia a
  `canjeada` cuando el saldo llega a cero.
- El detalle de la giftcard muestra **Monto pagado**, **Saldo total**,
  **Canjeado**, **Saldo disponible** y **Estado**.
- La exportación a Excel incluye las columnas **Canjeado (L)** y
  **Saldo disponible (L)**.

### En la página del QR (`bienvenida.html`)

El QR es estático, por lo que la página consulta el estado real en Supabase al
abrirse (`consultar_estado_giftcard`) y muestra:

- **Canje parcial:** un aviso con lo ya canjeado y el saldo restante, sin
  deshabilitar la giftcard.
- **Canje total:** el aviso **“Esta giftcard ya fue canjeada”**, el valor en tono
  apagado (escala de grises), la descarga **“Guardar mi giftcard”** deshabilitada
  y la sección de pasos/contacto atenuada.
- Si no hay conexión con Supabase, se usan los datos que vienen dentro del QR
  (en ese caso no se puede detectar el canje).

## Base de datos (Supabase)

### Instalación nueva

Ejecuta `supabase/schema.sql` completo en **Supabase → SQL Editor**. Ya incluye
`monto_canjeado`, las vistas `v_giftcards` / `v_resumen` con saldo y las RPC:

- `canjear_giftcard(p_codigo, p_monto, p_nota)` — canje parcial o total. Si
  `p_monto` es `NULL`, canjea todo el saldo.
- `consultar_estado_giftcard(p_codigo)` — estado y montos públicos (sin datos
  personales) para la página del QR.

### Base ya existente

Ejecuta **una sola vez** `supabase/migracion_canjes_parciales.sql` en
**Supabase → SQL Editor**. La migración:

1. Agrega `giftcards.monto_canjeado numeric(10,2) NOT NULL DEFAULT 0` con su
   restricción `>= 0`, y `giftcards_eventos.monto_usado numeric(10,2)`.
2. Marca como totalmente canjeadas las giftcards antiguas en estado `canjeada`.
3. Recrea `v_giftcards` agregando `monto_canjeado` y `saldo`.
4. Recrea `v_resumen` agregando `total_canjeado` y `saldo_total`.
5. Elimina la versión anterior `canjear_giftcard(text, text)` y crea
   `canjear_giftcard(text, numeric, text)`.
6. Crea `consultar_estado_giftcard(text)` y otorga permisos a `anon` y
   `authenticated`.

> El canje solo se permite cuando la giftcard está en estado `pagada`. Las
> giftcards creadas por el portal ya se guardan directamente como `pagada`.

### Estados

| Estado | Significado |
| --- | --- |
| `pendiente` | Reservado para un futuro flujo de aprobación de pago. |
| `pagada` | Pago confirmado, disponible para canjear. |
| `canjeada` | Saldo agotado (canje total). |
| `vencida` | Pasó la fecha de validez sin canjear. |
| `cancelada` | Cancelada por el administrador. |

## Publicación

Si subes el proyecto a un hosting (Vercel, Netlify, etc.), publica la raíz del
proyecto: `/` sirve `index.html` y `/bienvenida.html` queda disponible para el QR.
No hace falta build ni configuración adicional.

En `js/core.js` puedes configurar:

```js
urlPublica: "https://tu-sitio.com/"
```

Debe apuntar a la carpeta que contiene `bienvenida.html`. Si se deja vacía, el QR
usará la dirección desde donde se abrió el gestor.
