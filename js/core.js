/* =========================================================
   Código compartido: gestor (index.html) y bienvenida.html
   ========================================================= */

const CONFIG = {
  empresa: "Agencia Oreh",
  prefijo: "PB",                 // Correlativo: PB-000-001
  codigoPais: "504",             // Para enlaces de WhatsApp

  // URL pública de la carpeta que contiene bienvenida.html (ej. "https://giftcards-oreh.vercel.app/html/").
  // Si se deja vacía se usa la dirección desde donde se abre el gestor.
  // IMPORTANTE: el QR solo funcionará en celulares si la app está publicada en internet.
  urlPublica: "",

  // Datos de contacto que se muestran en la página de bienvenida (vacío = no se muestra)
  contacto: {
    whatsapp: "",                // ej. "9570-1859"
    correo: "",                  // ej. "info@agenciaoreh.com"
    sitio: "",                   // ej. "https://www.agenciaoreh.com"
  },

  // Beneficios por defecto (se pueden editar por giftcard en el paso 2)
  beneficios: [
    "Válida para cualquiera de los servicios de Agencia Oreh.",
    "Presenta el código de tu giftcard al momento de canjearla.",
    "Uso exclusivo del beneficiario, presentando su identidad.",
  ],

  // Pasos para canjear (página de bienvenida)
  comoCanjear: [
    "Escríbenos por WhatsApp o correo indicando tu código.",
    "Te confirmaremos los servicios disponibles y agendaremos tu atención.",
    "Presenta tu identidad y tu giftcard (impresa o en el celular).",
  ],

  // Ruta de respaldo de la plantilla (relativa a las páginas que están en html/).
  // Normalmente se usa la imagen embebida de assets/giftcard-template.js.
  plantilla: window.GIFTCARD_TEMPLATE || "../assets/giftcard.jpg",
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

function formatCodigo(n) {
  const s = String(n).padStart(6, "0");
  return `${CONFIG.prefijo}-${s.slice(0, -3)}-${s.slice(-3)}`;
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
  // Solo se agregan los beneficios si son distintos a los de por defecto (QR más simple)
  if (r.beneficios && r.beneficios.join("\n") !== CONFIG.beneficios.join("\n")) p.b = r.beneficios;
  if (r.mensaje) p.t = r.mensaje;
  return p;
}

function baseBienvenida() {
  if (CONFIG.urlPublica) return new URL("bienvenida.html", CONFIG.urlPublica.replace(/\/?$/, "/")).href;
  // index.html y bienvenida.html viven juntos en html/, así que la ruta relativa es directa.
  return new URL("bienvenida.html", location.href).href.split("#")[0];
}

const urlEsPublica = () =>
  !!CONFIG.urlPublica || (/^https?:$/.test(location.protocol) && !/^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname));

function urlBienvenida(r) {
  return `${baseBienvenida()}#g=${codificar(payloadDe(r))}`;
}

/* ---------------- Dibujo de la giftcard ---------------- */
let plantillaImg;
function cargarPlantilla() {
  if (plantillaImg) return Promise.resolve(plantillaImg);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve((plantillaImg = img));
    img.onerror = () => reject(new Error("No se pudo cargar la plantilla de la giftcard."));
    img.src = CONFIG.plantilla;
  });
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
  const img = await cargarPlantilla();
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
