# Portal Giftcard · Agencia Oreh

## Estructura

```
index.html                  → Gestor de giftcards
bienvenida.html             → Página que se abre al escanear el QR
css/
  styles.css                → Estilos de ambas páginas
js/
  core.js                   → Configuración, utilidades, dibujo de la giftcard y QR
  app.js                    → Lógica del gestor (IndexedDB e historial)
  bienvenida.js             → Lógica de la página de bienvenida
assets/
  giftcard-template.js      → Plantilla de la giftcard embebida (base64)
  giftcard.jpg              → Plantilla de respaldo
  qrcode.js                 → Generador de códigos QR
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
