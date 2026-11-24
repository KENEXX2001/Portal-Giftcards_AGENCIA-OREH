# Portal Giftcard · Agencia Oreh

## Estructura

```
index.html                  → Redirige a html/index.html (para abrir desde la raíz)
html/
  index.html                → Gestor de giftcards
  bienvenida.html           → Página que se abre al escanear el QR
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

Las páginas están en `html/`, por eso sus referencias suben un nivel:

- CSS: `../css/styles.css`
- JavaScript: `../js/...`
- Recursos: `../assets/...`

La página de bienvenida se resuelve como `bienvenida.html` junto a `index.html`
(ambas están en `html/`).

## Publicación

Si subes el proyecto a un hosting, abre el gestor desde la raíz (redirige solo)
o directamente desde `/html/index.html`.

En `js/core.js` puedes configurar:

```js
urlPublica: "https://tu-sitio.com/html/"
```

Debe apuntar a la carpeta que contiene `bienvenida.html`. Si se deja vacía, el QR
usará la dirección desde donde se abrió el gestor.
