/* =========================================================
   Gestor de Giftcards · Agencia Oreh (index.html)
   - Datos guardados en el navegador (IndexedDB).
   - El correlativo es único e incremental (nunca se reutiliza,
     aunque se elimine una giftcard).
   - Requiere core.js (CONFIG, utilidades, dibujo y QR).
   ========================================================= */

/* ---------------- Base de datos (IndexedDB) ---------------- */
const DB = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("giftcards-oreh", 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore("giftcards", { keyPath: "id" });
        db.createObjectStore("meta", { keyPath: "key" });
      };
      req.onsuccess = () => resolve((this._db = req.result));
      req.onerror = () => reject(req.error);
    });
  },
  _req(store, fn, mode = "readonly") {
    return this.open().then((db) => new Promise((resolve, reject) => {
      const req = fn(db.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  },
  // Asigna el siguiente correlativo y guarda la giftcard en una sola transacción.
  async crear(data) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["giftcards", "meta"], "readwrite");
      const meta = tx.objectStore("meta");
      let registro;
      meta.get("contador").onsuccess = (e) => {
        const n = ((e.target.result && e.target.result.value) || 0) + 1;
        meta.put({ key: "contador", value: n });
        registro = { ...data, numero: n, id: formatCodigo(n), creado: new Date().toISOString() };
        tx.objectStore("giftcards").add(registro);
      };
      tx.oncomplete = () => resolve(registro);
      tx.onerror = () => reject(tx.error);
    });
  },
  contador: () => DB._req("meta", (s) => s.get("contador")).then((r) => (r ? r.value : 0)),
  todos: () => DB._req("giftcards", (s) => s.getAll()).then((l) => l.sort((a, b) => b.numero - a.numero)),
  obtener: (id) => DB._req("giftcards", (s) => s.get(id)),
  eliminar: (id) => DB._req("giftcards", (s) => s.delete(id), "readwrite"),
};

/* ---------------- Estado ---------------- */
const state = {
  voucher: null,   // { blob, tipo, nombre }
  pago: null,      // datos validados del paso 1
  actual: null,    // giftcard mostrada en el paso 3
};

async function actualizarSiguiente() {
  try { $("#hero-siguiente").textContent = formatCodigo((await DB.contador()) + 1); } catch (_) {}
}

/* ---------------- Pestañas ---------------- */
function irA(tab) {
  const btn = $(`.tab[data-tab="${tab}"]`);
  btn.disabled = false;
  $$(".tab").forEach((t) => t.classList.toggle("is-active", t === btn));
  $$(".panel").forEach((p) => p.classList.toggle("is-active", p.id === `panel-${tab}`));
  if (tab === "historial") renderHistorial();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$$(".tab").forEach((t) => t.addEventListener("click", () => !t.disabled && irA(t.dataset.tab)));
$$("[data-goto]").forEach((b) => b.addEventListener("click", () => irA(b.dataset.goto)));

/* ---------------- Máscaras de entrada ---------------- */
$$("[data-mask]").forEach((input) => {
  input.addEventListener("input", () => {
    const d = soloDigitos(input.value);
    if (input.dataset.mask === "dni") {
      const v = d.slice(0, 13);
      input.value = [v.slice(0, 4), v.slice(4, 8), v.slice(8)].filter(Boolean).join("-");
    } else if (input.dataset.mask === "tel") {
      if (input.value.trim().startsWith("+")) return; // número internacional: sin formato
      const v = d.slice(0, 8);
      input.value = v.length > 4 ? `${v.slice(0, 4)}-${v.slice(4)}` : v;
    }
  });
});

/* ---------------- Validación ---------------- */
const reglas = {
  requerido: (v) => (v.trim() ? "" : "Este campo es obligatorio."),
  identidad: (v) => (!v || soloDigitos(v).length === 13 ? "" : "La identidad debe tener 13 dígitos."),
  telefono: (v) => (!v || soloDigitos(v).length >= 8 ? "" : "Ingresa un teléfono válido (8 dígitos)."),
  correo: (v) => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "" : "Correo no válido."),
  monto: (v) => (Number(v) > 0 ? "" : "Ingresa un monto mayor a 0."),
};

function validar(form, esquema) {
  let ok = true;
  const datos = {};
  for (const [campo, fns] of Object.entries(esquema)) {
    const input = form.elements[campo];
    const valor = input ? input.value.trim() : "";
    datos[campo] = valor;
    const msg = fns.map((fn) => fn(valor)).find(Boolean) || "";
    marcarError(form, campo, msg);
    if (msg) ok = false;
  }
  return ok ? datos : null;
}

function marcarError(form, campo, msg) {
  const el = $(`[data-error="${campo}"]`, form);
  if (!el) return;
  el.textContent = msg;
  el.closest(".field").classList.toggle("has-error", !!msg);
}

$$("form input, form textarea").forEach((i) =>
  i.addEventListener("input", () => i.name && marcarError(i.form, i.name, ""))
);

/* ---------------- Voucher ---------------- */
const dz = $("#dropzone");
const inputVoucher = $("#voucher");

["dragenter", "dragover"].forEach((ev) =>
  dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("is-over"); })
);
["dragleave", "drop"].forEach((ev) =>
  dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("is-over"); })
);
dz.addEventListener("drop", (e) => e.dataTransfer.files[0] && cargarVoucher(e.dataTransfer.files[0]));
inputVoucher.addEventListener("change", () => inputVoucher.files[0] && cargarVoucher(inputVoucher.files[0]));
$("#voucher-remove").addEventListener("click", (e) => { e.preventDefault(); limpiarVoucher(); });

async function cargarVoucher(file) {
  const esImagen = file.type.startsWith("image/");
  const esPdf = file.type === "application/pdf";
  if (!esImagen && !esPdf) return toast("Solo se permiten imágenes o PDF.", true);
  if (file.size > CONFIG.maxArchivoMB * 1024 * 1024) return toast(`El archivo supera ${CONFIG.maxArchivoMB} MB.`, true);

  const blob = esImagen ? await comprimirImagen(file) : file;
  state.voucher = { blob, tipo: blob.type, nombre: file.name };

  $("#dropzone-empty").hidden = true;
  $("#dropzone-preview").hidden = false;
  $("#voucher-img").hidden = !esImagen;
  $("#voucher-pdf").hidden = esImagen;
  if (esImagen) $("#voucher-img").src = URL.createObjectURL(blob);
  else $("#voucher-pdf-name").textContent = file.name;
  marcarError($("#form-pago"), "voucher", "");
}

function limpiarVoucher() {
  state.voucher = null;
  inputVoucher.value = "";
  $("#voucher-img").removeAttribute("src");
  $("#dropzone-empty").hidden = false;
  $("#dropzone-preview").hidden = true;
}

// Reduce fotos grandes para no llenar el almacenamiento
function comprimirImagen(file, max = 1600, calidad = 0.85) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => resolve(b || file), "image/jpeg", calidad);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

/* ---------------- Paso 1: pago ---------------- */
$("#form-pago").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const datos = validar(form, {
    nombre: [reglas.requerido],
    identidad: [reglas.identidad],
    telefono: [reglas.telefono],
    correo: [reglas.correo],
    monto: [reglas.monto],
  });
  const faltaVoucher = !state.voucher;
  marcarError(form, "voucher", faltaVoucher ? "Adjunta el comprobante de pago." : "");
  if (!datos || faltaVoucher) return toast("Revisa los campos marcados.", true);

  datos.monto = Math.round(Number(datos.monto) * 100) / 100;
  state.pago = datos;
  $(".tab[data-tab='pago']").classList.add("is-done");
  $("#resumen-pago").innerHTML = `
    <div class="row"><span>Pagado por</span><b>${esc(datos.nombre)}</b></div>
    <div class="row"><span>Comprobante</span><span>${esc(state.voucher.nombre)}</span></div>
    <div class="row"><span>Monto de la giftcard</span><b class="big">${lempiras(datos.monto)}</b></div>`;
  irA("beneficiario");
});

/* ---------------- Paso 2: beneficiario + generar ---------------- */
const campoBeneficios = $("#b-beneficios");
campoBeneficios.value = CONFIG.beneficios.join("\n");

$("#form-beneficiario").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.pago) return irA("pago");
  const form = e.currentTarget;
  const datos = validar(form, {
    nombre: [reglas.requerido],
    identidad: [reglas.requerido, reglas.identidad],
    telefono: [reglas.telefono],
    correo: [reglas.correo],
    beneficios: [(v) => (v.trim() ? "" : "Escribe al menos un beneficio.")],
  });
  if (!datos) return toast("Revisa los campos marcados.", true);

  const { beneficios, ...beneficiario } = datos;
  const btn = $("#btn-generar");
  btn.disabled = true;
  try {
    const { monto, ...pagador } = state.pago;
    const registro = await DB.crear({
      monto,
      pagador,
      beneficiario,
      beneficios: beneficios.split("\n").map((s) => s.trim()).filter(Boolean),
      mensaje: form.elements.mensaje.value.trim(),
      voucher: state.voucher,
    });
    $(".tab[data-tab='beneficiario']").classList.add("is-done");
    await mostrarGiftcard(registro);
    actualizarSiguiente();
    toast(`Giftcard ${registro.id} creada con éxito.`);
  } catch (err) {
    console.error(err);
    toast("No se pudo guardar la giftcard.", true);
  } finally {
    btn.disabled = false;
  }
});

/* ---------------- Paso 3: giftcard ---------------- */
async function mostrarGiftcard(r) {
  state.actual = r;
  const url = urlBienvenida(r);
  await dibujarGiftcard($("#gc-canvas"), r, url);

  $("#gc-codigo").textContent = r.id;
  $("#gc-fecha").textContent = fecha(r.creado);
  $("#qr-url").value = url;
  $("#btn-abrir").href = url;
  $("#qr-aviso").innerHTML = urlEsPublica()
    ? "Al escanear el QR se abre esta página de bienvenida personalizada:"
    : "⚠ La app no está publicada en internet, así que el QR apunta a este equipo y <b>no abrirá en otros celulares</b>. " +
      "Sube la carpeta a un hosting (ej. Vercel o Netlify) o configura <code>CONFIG.urlPublica</code> en core.js.";

  const persona = (titulo, p) => `
    <div><h4>${titulo}</h4>
      <p><strong>${esc(p.nombre)}</strong></p>
      ${p.identidad ? `<p>ID ${esc(p.identidad)}</p>` : ""}
      ${p.telefono ? `<p>${esc(p.telefono)}</p>` : ""}
      ${p.correo ? `<p>${esc(p.correo)}</p>` : ""}
    </div>`;
  $("#gc-detalles").innerHTML =
    persona("Beneficiario", r.beneficiario) +
    persona("Pagado por", r.pagador) +
    `<div><h4>Monto</h4><p class="accent"><strong>${lempiras(r.monto)}</strong></p></div>` +
    `<div><h4>Comprobante</h4><p><button type="button" class="btn btn--secondary btn--sm" id="gc-ver-voucher">Ver comprobante</button></p></div>` +
    (r.mensaje ? `<div class="full"><h4>Mensaje</h4><p>${esc(r.mensaje)}</p></div>` : "");
  $("#gc-ver-voucher").addEventListener("click", () => verVoucher(r));

  const puedeCompartir = navigator.canShare && navigator.canShare({ files: [new File([""], "a.png", { type: "image/png" })] });
  $("#share-hint").textContent = puedeCompartir
    ? "Al compartir se abrirá el menú del dispositivo con la imagen adjunta."
    : "En computadora la imagen se descarga y se abre WhatsApp o el correo: solo adjúntala al mensaje.";

  irA("giftcard");
}

function mensaje(r) {
  return (
    `¡Hola ${primerNombre(r.beneficiario.nombre)}! 🎁\n` +
    `${r.pagador.nombre} te ha regalado una Giftcard de ${CONFIG.empresa} por ${lempiras(r.monto)}.\n` +
    `Código: ${r.id}\n` +
    (urlEsPublica() ? `Descubre tu regalo aquí: ${urlBienvenida(r)}\n` : "") +
    `¡Que la disfrutes!`
  );
}

async function compartir(canal) {
  const r = state.actual;
  if (!r) return;
  const file = await giftcardArchivo(r);
  const texto = mensaje(r);

  // Celular (y algunos navegadores de escritorio): compartir con la imagen adjunta
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `Giftcard ${r.id}`, text: texto });
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }

  // Alternativa: descargar la imagen y abrir WhatsApp / correo con el texto listo
  descargar(file);
  if (canal === "whatsapp") {
    window.open(linkWhatsApp(r.beneficiario.telefono, texto), "_blank");
  } else {
    const asunto = `🎁 Tu Giftcard ${CONFIG.empresa} (${r.id})`;
    window.location.href =
      `mailto:${encodeURIComponent(r.beneficiario.correo || "")}` +
      `?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto)}`;
  }
  toast("Imagen descargada: adjúntala al mensaje antes de enviarlo.");
}

$("#btn-descargar").addEventListener("click", async () => state.actual && descargar(await giftcardArchivo(state.actual)));
$("#btn-whatsapp").addEventListener("click", () => compartir("whatsapp"));
$("#btn-correo").addEventListener("click", () => compartir("correo"));
$("#btn-copiar").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("#qr-url").value);
  } catch (_) {
    $("#qr-url").select();
    document.execCommand("copy");
  }
  toast("Enlace copiado.");
});

$("#btn-nueva").addEventListener("click", () => {
  $("#form-pago").reset();
  $("#form-beneficiario").reset();
  campoBeneficios.value = CONFIG.beneficios.join("\n");
  limpiarVoucher();
  state.pago = null;
  $$(".tab").forEach((t) => t.classList.remove("is-done"));
  $(".tab[data-tab='beneficiario']").disabled = true;
  $(".tab[data-tab='giftcard']").disabled = true;
  irA("pago");
});

/* ---------------- Modal ---------------- */
let modalUrl;
function abrirModal(html) {
  $("#modal-body").innerHTML = html;
  $("#modal").hidden = false;
}
function cerrarModal() {
  $("#modal").hidden = true;
  $("#modal-body").innerHTML = "";
  if (modalUrl) URL.revokeObjectURL(modalUrl);
  modalUrl = null;
}
$$("[data-close]").forEach((el) => el.addEventListener("click", cerrarModal));
document.addEventListener("keydown", (e) => e.key === "Escape" && cerrarModal());

function verVoucher(r) {
  if (!r.voucher) return toast("Esta giftcard no tiene comprobante.", true);
  modalUrl = URL.createObjectURL(r.voucher.blob);
  const cuerpo = r.voucher.tipo === "application/pdf"
    ? `<iframe src="${modalUrl}" title="Comprobante"></iframe>`
    : `<img src="${modalUrl}" alt="Comprobante" />`;
  abrirModal(
    `<h3>Comprobante · ${esc(r.id)}</h3>${cuerpo}` +
    `<a class="btn btn--secondary btn--block" href="${modalUrl}" download="comprobante-${esc(r.id)}">Descargar comprobante</a>`
  );
}

/* ---------------- Historial ---------------- */
let cache = [];
async function renderHistorial() {
  cache = await DB.todos();
  $("#hist-cantidad").textContent = cache.length;
  $("#hist-total").textContent = lempiras(cache.reduce((s, r) => s + Number(r.monto || 0), 0));
  pintarLista();
}

function pintarLista() {
  const q = $("#hist-buscar").value.trim().toLowerCase();
  const lista = cache.filter((r) =>
    !q ||
    [r.id, r.pagador.nombre, r.beneficiario.nombre, r.beneficiario.identidad, r.pagador.identidad,
     r.beneficiario.telefono, r.pagador.telefono]
      .filter(Boolean).join(" ").toLowerCase().includes(q)
  );
  $("#hist-lista").innerHTML = lista.length
    ? lista.map((r) => `
      <div class="hist-item">
        <div class="hist-item__top">
          <div>
            <div class="hist-item__title">${esc(r.beneficiario.nombre)} · ${lempiras(r.monto)}</div>
            <div class="hist-item__sub">De ${esc(r.pagador.nombre)} · ${fecha(r.creado)}</div>
          </div>
          <span class="pill">${esc(r.id)}</span>
        </div>
        <div class="hist-item__actions">
          <button class="btn btn--gold btn--sm" data-accion="ver" data-id="${esc(r.id)}">Ver giftcard</button>
          <button class="btn btn--secondary btn--sm" data-accion="voucher" data-id="${esc(r.id)}">Comprobante</button>
          <button class="btn btn--danger btn--sm" data-accion="eliminar" data-id="${esc(r.id)}">Eliminar</button>
        </div>
      </div>`).join("")
    : `<p class="empty">${cache.length ? "Sin resultados para la búsqueda." : "Aún no hay giftcards registradas."}</p>`;
}

$("#hist-buscar").addEventListener("input", pintarLista);

$("#hist-lista").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-accion]");
  if (!btn) return;
  const r = await DB.obtener(btn.dataset.id);
  if (!r) return;
  if (btn.dataset.accion === "ver") mostrarGiftcard(r);
  if (btn.dataset.accion === "voucher") verVoucher(r);
  if (btn.dataset.accion === "eliminar" &&
      confirm(`¿Eliminar la giftcard ${r.id}? El correlativo no se volverá a usar.`)) {
    await DB.eliminar(r.id);
    if (state.actual && state.actual.id === r.id) {
      state.actual = null;
      $(".tab[data-tab='giftcard']").disabled = true;
    }
    toast(`Giftcard ${r.id} eliminada.`);
    renderHistorial();
  }
});

$("#btn-exportar").addEventListener("click", () => {
  if (!cache.length) return toast("No hay datos para exportar.", true);
  const cols = ["Código", "Fecha", "Monto", "Pagador", "ID pagador", "Tel pagador", "Correo pagador",
                "Beneficiario", "ID beneficiario", "Tel beneficiario", "Correo beneficiario", "Mensaje", "Enlace QR"];
  const filas = cache.map((r) => [
    r.id, fecha(r.creado), r.monto,
    r.pagador.nombre, r.pagador.identidad, r.pagador.telefono, r.pagador.correo,
    r.beneficiario.nombre, r.beneficiario.identidad, r.beneficiario.telefono, r.beneficiario.correo,
    r.mensaje, urlBienvenida(r),
  ]);
  const csv = [cols, ...filas]
    .map((f) => f.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
  descargar(new File(["﻿" + csv], `giftcards-${new Date().toISOString().slice(0, 10)}.csv`, { type: "text/csv" }));
});

/* ---------------- Inicio ---------------- */
DB.open().then(actualizarSiguiente).catch(() => toast("Tu navegador no permite guardar datos (IndexedDB).", true));
cargarPlantilla().catch((e) => toast(e.message, true));
