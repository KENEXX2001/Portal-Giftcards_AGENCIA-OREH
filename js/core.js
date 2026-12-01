/* =========================================================
   Código compartido: gestor (index.html) y bienvenida.html
   ========================================================= */

const CONFIG = {
  empresa: "Agencia Oreh",
  prefijo: "AO",                 // Correlativo: AO-2026-A0001
  porSerie: 1000,                // A0001–A1000, luego B0001–B1000…
  mesesVigencia: 4,              // Vigencia de cada giftcard
  codigoPais: "504",             // Para enlaces de WhatsApp

  // ── Promo saldo doble (2×1) ──────────────────────────────────────────────
  // Cuando está activa, el beneficiario recibe el doble del monto pagado.
  // Cambia a false para desactivar la promo; los registros ya creados
  // conservan su propio flag y se siguen mostrando correctamente.
  promoDoble: true,

  // Muestra el apartado "Enlace del QR" en la pestaña Giftcard.
  mostrarEnlaceQR: false,

  // Muestra (true) o esconde (false) las opciones para eliminar giftcards y borrar todo el historial.
  mostrarOpcionesBorrar: false,

  // Si se deja vacía se usa la dirección desde donde se abre el gestor.
  // IMPORTANTE: el QR solo funcionará en celulares si la app está publicada en internet.
  urlPublica: "",

  // ── Sincronización automática con Google Sheets ───────────────────────────
  // urlHoja: enlace al Google Sheet que se abre desde el Historial.
  // webhookUrl: URL del Web App de Google Apps Script (/exec) para enviar
  // cada nuevo registro automáticamente (ver google-apps-script.gs).
  googleSheets: {
    urlHoja: "https://docs.google.com/spreadsheets/d/1TUkQNQuBkfnLRrYT1_JWezbNbS1FnJxbpHhzSv3qa3w/edit?usp=sharing",
    webhookUrl: "https://script.google.com/macros/s/AKfycbzQskSlSY2_ygDUAUcr0o-LJVe3lrKFiNdj9Z_pX_GjDxRCWdckU9ZVIcQhq67CytGEyg/exec",
  },

  // Datos de contacto que se muestran en la página de bienvenida (vacío = no se muestra)
  contacto: {
    whatsapp: "",                // ej. "9570-1859"
    correo: "",                  // ej. "info@agenciaoreh.com"
    sitio: "",                   // ej. "https://www.agenciaoreh.com"
  },

  // Beneficios por defecto (se pueden editar por giftcard en el paso 2)
  beneficios: [
    "Válida para cualquiera de los cursos/diplomados de Agencia Oreh.",
    "Uso exclusivo del beneficiario, presentando su identidad.",
    "¡Valor duplicado! Por cada lempira abonado, recibe un lempira adicional de regalo (2x1 en saldo)."
  ],

  // Pasos para canjear (página de bienvenida)
  comoCanjear: [
    "Escríbenos por WhatsApp o correo indicando tu código.",
    "Te confirmaremos los servicios disponibles y agendaremos tu atención.",
    "Presenta tu identidad y tu giftcard (impresa o en el celular).",
  ],

  // Rutas de respaldo de las plantillas (relativas a las páginas de la raíz).
  // Normalmente se usan las imágenes embebidas de assets/giftcard-template.js.
  plantillas: {
    green: (window.GIFTCARD_TEMPLATES && window.GIFTCARD_TEMPLATES.green) || window.GIFTCARD_TEMPLATE_GREEN || "assets/imgs/Giftcard_green_plantilla.jpeg",
    red: (window.GIFTCARD_TEMPLATES && window.GIFTCARD_TEMPLATES.red) || window.GIFTCARD_TEMPLATE_RED || "assets/imgs/Giftcard_red_plantilla.jpeg",
  },
  plantilla: window.GIFTCARD_TEMPLATE || "assets/imgs/Giftcard_green_plantilla.jpeg",
  // Posiciones sobre la imagen (1600 x 1000)
  codigo: { x: 632, y: 950, size: 62, color: "#d4a137" },
  qr: { x: 1240, y: 282, size: 310, color: "#113413", textoColor: "#4b6334" },
  maxArchivoMB: 10,
};

/* ---------------- Utilidades ---------------- */
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];
const soloDigitos = (s = "") => String(s).replace(/\D/g, "");
const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lempiras = (n) =>
  "L " + Number(n || 0).toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fecha = (iso, conHora = true) =>
  new Date(iso).toLocaleString("es-HN", conHora ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "long" });
const primerNombre = (n = "") => n.trim().split(/\s+/)[0] || n;

/**
 * Devuelve el monto que el beneficiario puede usar realmente.
 * Si el registro tiene doble=true (promo), es el doble del pagado.
 * Se usa en TODA la capa de presentación (canvas, bienvenida, historial).
 */
const montoEfectivo = (r) => {
  const base = Number(r && r.monto) || 0;
  return (r && r.doble) ? base * 2 : base;
};

/** Monto ya canjeado (acumulado). */
const montoCanjeado = (r) => Math.max(0, Number(r && r.canjeado) || 0);

/** Saldo que todavía puede usar el beneficiario. */
const montoDisponible = (r) => {
  // Supabase devuelve `saldo` ya calculado; se usa cuando está disponible.
  if (r && r.saldo != null && !Number.isNaN(Number(r.saldo))) {
    return Math.max(Number(r.saldo), 0);
  }
  return Math.max(montoEfectivo(r) - montoCanjeado(r), 0);
};

/** True cuando la giftcard ya se canjeó por completo. */
const estaCanjeada = (r) => {
  if (!r) return false;
  if (r.estado === "canjeada") return true;
  if (r.estado === "cancelada") return false;
  return montoEfectivo(r) > 0 && montoDisponible(r) <= 0;
};

/** Estado legible para mostrar en el historial. */
const estadoGiftcard = (r) => {
  if (!r) return "—";
  if (r.estado === "cancelada") return "Cancelada";
  if (estaCanjeada(r)) return "Canjeada";
  if (r.estado === "vencida" || estaVencida(vencimientoDe(r))) return "Vencida";
  if (montoCanjeado(r) > 0) return "Parcial";
  return "Vigente";
};

function anioActual() {
  return new Date().getFullYear();
}

function letraSerie(n) {
  return String.fromCharCode(65 + Math.floor((Math.max(1, n) - 1) / CONFIG.porSerie));
}

// AO-2026-A0001 … A1000, luego B0001 …
function formatCodigo(n, anio = anioActual()) {
  const dentro = ((Math.max(1, n) - 1) % CONFIG.porSerie) + 1;
  return `${CONFIG.prefijo}-${anio}-${letraSerie(n)}${String(dentro).padStart(4, "0")}`;
}

function numeroDeCodigo(id) {
  const m = String(id || "").match(/^([A-Z]{2})-(\d{4})-([A-Z])(\d{4})$/);
  if (!m) return null;
  return {
    anio: Number(m[2]),
    numero: (m[3].charCodeAt(0) - 65) * CONFIG.porSerie + Number(m[4]),
  };
}

function maxNumeroAnio(ids, anio = anioActual()) {
  return ids.reduce((max, id) => {
    const p = numeroDeCodigo(id);
    return p && p.anio === anio ? Math.max(max, p.numero) : max;
  }, 0);
}

// Suma meses conservando el día (o el último día del mes si no existe).
function sumarMeses(iso, meses) {
  const texto = String(iso || "");
  // Las fechas sin hora se interpretan al mediodía local para no perder un día.
  const base = new Date(/^\d{4}-\d{2}-\d{2}$/.test(texto) ? `${texto}T12:00:00` : texto);
  if (Number.isNaN(base.getTime())) return null;
  const dia = base.getDate();
  const d = new Date(base.getTime());
  d.setDate(1);
  d.setMonth(d.getMonth() + meses);
  const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(dia, ultimo));
  return d;
}

function calcularVencimiento(creadoISO, meses = CONFIG.mesesVigencia) {
  const d = sumarMeses(creadoISO, meses);
  if (!d) return "";
  // Válida hasta el final del día para que la fecha mostrada sea inclusiva.
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

function vencimientoDe(r) {
  return r && (r.validoHasta || calcularVencimiento(r.creado));
}

function estaVencida(iso) {
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && Date.now() > d.getTime();
}

function linkWhatsApp(tel, texto = "") {
  let num = soloDigitos(tel);
  if (num.length === 8) num = CONFIG.codigoPais + num;
  return `https://wa.me/${num}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
}

let toastTimer;
function toast(msg, error = false) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.toggle("is-error", error);
  t.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("is-visible"), 4200);
}

/* ---------------- Enlace de bienvenida (datos en el propio QR) ----------------
   No hay servidor: los datos de la giftcard viajan codificados en el enlace
   (después del "#", que nunca se envía a ningún servidor). No se incluye
   la identidad ni datos de contacto, solo lo necesario para la bienvenida. */
function codificar(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodificar(str) {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

function payloadDe(r) {
  const p = { v: 1, c: r.id, n: r.beneficiario.nombre, d: r.pagador.nombre, m: r.monto, f: r.creado.slice(0, 10) };
  if (r.doble) p.x = 1;   // x=1 → promo saldo doble
  // Solo se agregan los beneficios si son distintos a los de por defecto (QR más simple)
  if (r.beneficios && r.beneficios.join("\n") !== CONFIG.beneficios.join("\n")) p.b = r.beneficios;
  if (r.mensaje) p.t = r.mensaje;
  const hasta = vencimientoDe(r);
  if (hasta) p.h = hasta;
  return p;
}

function baseBienvenida() {
  if (CONFIG.urlPublica) return new URL("bienvenida.html", CONFIG.urlPublica.replace(/\/?$/, "/")).href;
  // index.html y bienvenida.html viven juntos en la raíz, así que la ruta relativa es directa.
  return new URL("bienvenida.html", location.href).href.split("#")[0];
}

const urlEsPublica = () =>
  !!CONFIG.urlPublica || (/^https?:$/.test(location.protocol) && !/^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname));

function urlBienvenida(r) {
  return `${baseBienvenida()}#g=${codificar(payloadDe(r))}`;
}

/* ---------------- Dibujo de la giftcard ---------------- */
function obtenerRutaPlantilla(r) {
  const efectivo = typeof r === "number" ? r : montoEfectivo(r);
  if (r && r.plantilla === "green") return CONFIG.plantillas.green;
  if (r && r.plantilla === "red") return CONFIG.plantillas.red;
  if (efectivo === 2000) return CONFIG.plantillas.green;
  if (efectivo === 3000) return CONFIG.plantillas.red;
  return (efectivo && efectivo <= 2000) ? CONFIG.plantillas.green : CONFIG.plantillas.red;
}

const plantillasCachadas = {};
function cargarPlantilla(r) {
  const ruta = obtenerRutaPlantilla(r);
  if (plantillasCachadas[ruta]) return Promise.resolve(plantillasCachadas[ruta]);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve((plantillasCachadas[ruta] = img));
    img.onerror = () => {
      const fallback = ruta.startsWith("data:")
        ? (ruta === CONFIG.plantillas.green ? "assets/imgs/Giftcard_green_plantilla.jpeg" : "assets/imgs/Giftcard_red_plantilla.jpeg")
        : ruta;
      if (fallback !== ruta) {
        img.onerror = () => reject(new Error("No se pudo cargar la plantilla de la giftcard."));
        img.src = fallback;
      } else {
        reject(new Error("No se pudo cargar la plantilla de la giftcard."));
      }
    };
    img.src = ruta;
  });
}

function precargarPlantillas() {
  return Promise.all([cargarPlantilla(2000), cargarPlantilla(3000)]);
}

function redondeado(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function dibujarQR(ctx, texto) {
  const { x, y, size, color, textoColor } = CONFIG.qr;
  const qr = qrcode(0, texto.length > 600 ? "L" : "M");
  qr.addData(texto);
  qr.make();
  const n = qr.getModuleCount();
  const cs = size / n;

  // Fondo blanco con margen (zona de silencio)
  const pad = 14;
  ctx.save();
  ctx.shadowColor = "rgba(80,60,20,0.18)";
  ctx.shadowBlur = 14;
  ctx.fillStyle = "#ffffff";
  redondeado(ctx, x - pad, y - pad, size + pad * 2, size + pad * 2, 18);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = color;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      const x0 = Math.round(x + c * cs), y0 = Math.round(y + r * cs);
      ctx.fillRect(x0, y0, Math.round(x + (c + 1) * cs) - x0, Math.round(y + (r + 1) * cs) - y0);
    }
  }

  // Texto bajo el QR
  const cx = x + size / 2;
  ctx.fillStyle = textoColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.font = "italic 700 44px Roboto, Arial, sans-serif";
  ctx.fillText("¡Escanéame!", cx, y + size + 72);
  ctx.font = "400 34px Roboto, Arial, sans-serif";
  ctx.fillText("y descubre tu regalo", cx, y + size + 116);
}

async function dibujarGiftcard(canvas, r, url = urlBienvenida(r)) {
  const img = await cargarPlantilla(r);
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);

  try {
    await Promise.all([
      document.fonts.load("500 62px Roboto"),
      document.fonts.load("italic 700 44px Roboto"),
      document.fonts.load("400 34px Roboto"),
    ]);
  } catch (_) {}

  dibujarQR(ctx, url);

  const { x, y, size, color } = CONFIG.codigo;
  ctx.save();
  ctx.font = `500 ${size}px Roboto, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if ("letterSpacing" in ctx) ctx.letterSpacing = "3px";
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = color;
  ctx.fillText(r.id, x, y);
  ctx.restore();
  return canvas;
}

async function giftcardArchivo(r) {
  const canvas = await dibujarGiftcard(document.createElement("canvas"), r);
  const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
  return new File([blob], `giftcard-${r.id}.png`, { type: "image/png" });
}

function descargar(file) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
