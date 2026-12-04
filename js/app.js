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
  // Si el contador quedó atrasado respecto a los códigos ya usados, lo corrige.
  async crear(data) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(["giftcards", "meta"], "readwrite");
      } catch (err) {
        return reject(err);
      }
      const tienda = tx.objectStore("giftcards");
      const meta = tx.objectStore("meta");
      let error = null;
      let registro;

      const capturar = (req) => {
        req.onerror = () => { error = error || req.error; };
        return req;
      };

      try {
        const anio = anioActual();
        const contadorReq = capturar(meta.get(`contador-${anio}`));
        contadorReq.onsuccess = () => {
          const contador = (contadorReq.result && contadorReq.result.value) || 0;
          const clavesReq = capturar(tienda.getAllKeys());
          clavesReq.onsuccess = () => {
            try {
              const usado = maxNumeroAnio(clavesReq.result, anio);
              const n = Math.max(contador, usado) + 1;
              if (n > 26 * CONFIG.porSerie) {
                throw new Error("Se agotaron las series de este año (A–Z).");
              }
              const creado = new Date().toISOString();
              registro = {
                ...data,
                anio,
                numero: n,
                serie: letraSerie(n),
                id: formatCodigo(n, anio),
                estado: "pagada",
                canjeado: 0,
                creado,
                validoHasta: calcularVencimiento(creado),
              };
              capturar(meta.put({ key: `contador-${anio}`, value: n }));
              capturar(tienda.add(registro));
            } catch (err) {
              error = error || err;
              try { tx.abort(); } catch (_) {}
            }
          };
        };
      } catch (err) {
        error = error || err;
        try { tx.abort(); } catch (_) {}
      }

      tx.oncomplete = () => resolve(registro);
      // Se usa onabort (no onerror): en onerror tx.error todavía es null.
      tx.onabort = () => reject(error || tx.error || new Error("No se pudo guardar la giftcard en la base de datos."));
    });
  },
  claves: () => DB._req("giftcards", (s) => s.getAllKeys()),
  async siguiente(anio = anioActual()) {
    const [contador, claves] = await Promise.all([
      DB._req("meta", (s) => s.get(`contador-${anio}`)).then((r) => (r ? r.value : 0)),
      DB.claves(),
    ]);
    return Math.max(contador, maxNumeroAnio(claves, anio)) + 1;
  },
  todos: () => DB._req("giftcards", (s) => s.getAll()).then((l) => l.sort((a, b) => new Date(b.creado) - new Date(a.creado))),
  obtener: (id) => DB._req("giftcards", (s) => s.get(id)),
  // Registra un canje parcial o total en el modo local (IndexedDB).
  // Nota: el QR solo refleja los canjes guardados en Supabase.
  async canjear(codigo, monto = null, nota = null) {
    const r = await DB.obtener(codigo);
    if (!r) throw new Error("Giftcard no encontrada.");
    const saldo = montoDisponible(r);
    if (saldo <= 0) throw new Error("Esta giftcard no tiene saldo disponible.");
    const usar = monto == null ? saldo : Number(monto);
    if (!(usar > 0)) throw new Error("El monto debe ser mayor que cero.");
    if (usar > saldo) throw new Error("El monto excede el saldo disponible.");

    const nuevoCanjeado = montoCanjeado(r) + usar;
    const nuevoSaldo = Math.max(montoEfectivo(r) - nuevoCanjeado, 0);
    const actualizado = {
      ...r,
      canjeado: nuevoCanjeado,
      estado: nuevoSaldo <= 0 ? "canjeada" : (r.estado || "pagada"),
      canjeadoEn: nuevoSaldo <= 0 ? new Date().toISOString() : (r.canjeadoEn || null),
    };
    await DB._req("giftcards", (s) => s.put(actualizado), "readwrite");
    return {
      ok: true,
      monto_usado: usar,
      monto_canjeado: nuevoCanjeado,
      saldo: nuevoSaldo,
      estado: actualizado.estado,
    };
  },
  eliminar: (id) => DB._req("giftcards", (s) => s.delete(id), "readwrite"),
  // Borra todas las giftcards y reinicia el correlativo.
  eliminarTodo() {
    return this.open().then((db) => new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(["giftcards", "meta"], "readwrite");
      } catch (err) {
        return reject(err);
      }
      let error = null;
      const capturar = (req) => {
        req.onerror = () => { error = error || req.error; };
        return req;
      };
      capturar(tx.objectStore("giftcards").clear());
      capturar(tx.objectStore("meta").clear());
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(error || tx.error || new Error("No se pudo borrar el historial."));
    }));
  },
};

/* ---------------- Selección de almacenamiento (Supabase o IndexedDB) ---------------- */
const Store = (typeof SupaDB !== "undefined" && SupaDB.disponible()) ? SupaDB : DB;

/* ---------------- Estado ---------------- */
const state = {
  voucher: null,   // { blob, tipo, nombre }
  pago: null,      // datos validados del paso 1
  actual: null,    // giftcard mostrada en el paso 3
};

async function actualizarSiguiente() {
  try {
    const n = await Store.siguiente();
    $("#hero-siguiente").textContent = n > 26 * CONFIG.porSerie ? "Límite" : formatCodigo(n);
  } catch (_) {}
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
const MAX_MONTO = 9999;

function formatearMonto(input) {
  const pos = input.selectionStart ?? input.value.length;
  const digitosAntes = soloDigitos(input.value.slice(0, pos)).length;
  let digitos = soloDigitos(input.value).replace(/^0+(?=\d)/, "");

  if (Number(digitos) > MAX_MONTO) {
    digitos = String(MAX_MONTO);
    toast(`El monto máximo es ${lempiras(MAX_MONTO)}.`, true);
  }

  const formateado = digitos.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  input.value = formateado;

  // Conserva el cursor contando dígitos (las comas no cuentan)
  let i = 0;
  let vistos = 0;
  while (i < formateado.length && vistos < digitosAntes) {
    if (/\d/.test(formateado[i])) vistos++;
    i++;
  }
  input.setSelectionRange(i, i);
}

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
    } else if (input.dataset.mask === "monto") {
      formatearMonto(input);
    }
  });
});

// Backspace sobre una coma borra el dígito anterior
const inputMonto = $("[data-mask='monto']");
if (inputMonto) {
  inputMonto.addEventListener("keydown", (e) => {
    const input = e.currentTarget;
    if (e.key !== "Backspace" || input.selectionStart !== input.selectionEnd) return;
    const pos = input.selectionStart;
    if (input.value[pos - 1] === ",") input.setSelectionRange(pos - 1, pos - 1);
  });
}

/* ---------------- Validación ---------------- */
const reglas = {
  requerido: (v) => (v.trim() ? "" : "Este campo es obligatorio."),
  identidad: (v) => (!v || soloDigitos(v).length === 13 ? "" : "La identidad debe tener 13 dígitos."),
  telefono: (v) => (!v || soloDigitos(v).length >= 8 ? "" : "Ingresa un teléfono válido (8 dígitos)."),
  correo: (v) => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "" : "Correo no válido."),
  monto: (v) => {
    const n = Number(soloDigitos(v));
    if (!(n > 0)) return "Selecciona un monto de la giftcard.";
    if (n !== 1000 && n !== 1500) return "Selecciona una opción válida (L 1,000.00 o L 1,500.00).";
    return "";
  },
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

$$("form input, form textarea, form select").forEach((i) => {
  const limpiar = () => i.name && marcarError(i.form, i.name, "");
  i.addEventListener("input", limpiar);
  i.addEventListener("change", limpiar);
});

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
    residencia: [],
    monto: [reglas.monto],
  });
  const faltaVoucher = !state.voucher;
  marcarError(form, "voucher", faltaVoucher ? "Adjunta el comprobante de pago." : "");
  if (!datos || faltaVoucher) return toast("Revisa los campos marcados.", true);

  datos.monto = Number(soloDigitos(datos.monto));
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
$("#vigencia-hint").textContent =
  `La giftcard será válida durante ${CONFIG.mesesVigencia} meses desde su creación.`;

function mensajeError(err) {
  if (err && err.name === "QuotaExceededError") {
    return "No hay espacio para guardar. Elimina giftcards antiguas o sube un comprobante más liviano.";
  }
  if (err && err.name === "DataCloneError") {
    return "El comprobante no se pudo guardar. Intenta con otra imagen o PDF.";
  }
  if (err && err.name === "ConstraintError") {
    return "El código de la giftcard ya existe. Recarga la página e inténtalo de nuevo.";
  }
  return "No se pudo guardar la giftcard." + (err && err.message ? ` (${err.message})` : "");
}

$("#form-beneficiario").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.pago) return irA("pago");
  const form = e.currentTarget;
  const datos = validar(form, {
    nombre: [reglas.requerido],
    identidad: [reglas.requerido, reglas.identidad],
    telefono: [reglas.telefono],
    correo: [reglas.correo],
    residencia: [],
    beneficios: [(v) => (v.trim() ? "" : "Escribe al menos un beneficio.")],
  });
  if (!datos) return toast("Revisa los campos marcados.", true);

  const { beneficios, ...beneficiario } = datos;
  const btn = $("#btn-generar");
  btn.disabled = true;
  try {
    const { monto, ...pagador } = state.pago;
    const registro = await Store.crear({
      monto,
      doble: CONFIG.promoDoble,       // guarda si la promo estaba activa al crear
      plantilla: monto === 1000 ? "green" : "red",
      pagador,
      beneficiario,
      beneficios: beneficios.split("\n").map((s) => s.trim()).filter(Boolean),
      mensaje: form.elements.mensaje.value.trim(),
      voucher: state.voucher,
    });
    $(".tab[data-tab='beneficiario']").classList.add("is-done");
    await mostrarGiftcard(registro);
    actualizarSiguiente();

    const sync = await enviarAGoogleSheets(registro);
    if (sync.enviado) {
      toast(`Giftcard ${registro.id} creada y guardada en Google Sheets.`);
    } else if (sync.error) {
      toast(`Giftcard ${registro.id} creada, pero no se pudo enviar a Google Sheets.`, true);
    } else {
      toast(`Giftcard ${registro.id} creada con éxito.`);
    }
  } catch (err) {
    console.error("Error al guardar la giftcard:", err);
    toast(mensajeError(err), true);
  } finally {
    btn.disabled = false;
  }
});

/* ---------------- Paso 3: giftcard ---------------- */
async function mostrarGiftcard(r) {
  state.actual = r;
  const url = urlBienvenida(r);
  await dibujarGiftcard($("#gc-canvas"), r, url);

  const vence = vencimientoDe(r);
  $("#gc-codigo").textContent = r.id;
  $("#gc-fecha").textContent = fecha(r.creado);
  $("#qr-url").value = url;
  $("#btn-abrir").href = url;
  $("#qr-enlace-section").style.display = CONFIG.mostrarEnlaceQR ? "" : "none";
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
      ${p.residencia ? `<p>${esc(p.residencia)}</p>` : ""}
    </div>`;
  $("#gc-detalles").innerHTML =
    (estaCanjeada(r)
      ? `<div class="full"><p class="redeemed-note">Esta giftcard ya fue canjeada${
          r.canjeadoEn ? ` el ${fecha(r.canjeadoEn)}` : ""
        }.</p></div>`
      : "") +
    persona("Beneficiario", r.beneficiario) +
    persona("Pagado por", r.pagador) +
    `<div><h4>Monto pagado</h4><p class="accent"><strong>${lempiras(r.monto)}</strong>${
      r.doble ? ' <span class="badge-bono" title="Promo saldo doble">🎉 ×2</span>' : ""
    }</p></div>` +
    `<div><h4>Saldo total</h4><p>${lempiras(montoEfectivo(r))}</p></div>` +
    `<div><h4>Canjeado</h4><p>${lempiras(montoCanjeado(r))}</p></div>` +
    `<div><h4>Saldo disponible</h4><p class="accent"><strong>${lempiras(montoDisponible(r))}</strong></p></div>` +
    `<div><h4>Estado</h4><p>${estadoGiftcard(r)}</p></div>` +
    `<div><h4>Válida hasta</h4><p>${vence ? fecha(vence, false) : "—"}${estaVencida(vence) ? ' · <b class="accent">Vencida</b>' : ""}</p></div>` +
    `<div><h4>Comprobante</h4><p><button type="button" class="btn btn--secondary btn--sm" id="gc-ver-voucher">Ver comprobante</button></p></div>` +
    (r.mensaje ? `<div class="full"><h4>Mensaje</h4><p>${esc(r.mensaje)}</p></div>` : "");
  $("#gc-ver-voucher").addEventListener("click", () => verVoucher(r));

  const puedeCompartir = typeof navigator.share === "function";
  $("#share-hint").textContent = puedeCompartir
    ? "Descarga la imagen, comparte el enlace en tus apps o cópialo al portapapeles."
    : "Descarga la imagen o copia el enlace único de la giftcard para compartirlo.";

  const btnCopiarEnlace = $("#btn-copiar-enlace");
  if (btnCopiarEnlace) {
    clearTimeout(copiarEnlaceTimer);
    btnCopiarEnlace.classList.remove("is-copied");
    const span = btnCopiarEnlace.querySelector(".btn-text");
    if (span) span.textContent = "Copiar enlace";
  }

  irA("giftcard");
}

async function copiarAlPortapapeles(texto) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(texto);
      return;
    } catch (_) {}
  }
  const input = document.createElement("textarea");
  input.value = texto;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.appendChild(input);
  input.select();
  document.execCommand("copy");
  document.body.removeChild(input);
}

let copiarEnlaceTimer;
async function copiarEnlaceGiftcard() {
  const r = state.actual;
  if (!r) return;
  await copiarAlPortapapeles(urlBienvenida(r));

  const btn = $("#btn-copiar-enlace");
  const textSpan = btn && btn.querySelector(".btn-text");
  if (btn && textSpan) {
    clearTimeout(copiarEnlaceTimer);
    textSpan.textContent = "¡Copiado!";
    btn.classList.add("is-copied");
    copiarEnlaceTimer = setTimeout(() => {
      textSpan.textContent = "Copiar enlace";
      btn.classList.remove("is-copied");
    }, 1500);
  }
  toast("Enlace copiado.");
}

async function compartirEnlace() {
  const r = state.actual;
  if (!r) return;
  const url = urlBienvenida(r);
  const titulo = `🎁 Giftcard ${CONFIG.empresa} (${r.id})`;
  const texto =
    `¡Hola ${primerNombre(r.beneficiario.nombre)}! 🎁 ` +
    `${r.pagador.nombre} te ha regalado una Giftcard de ${CONFIG.empresa}.`;

  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: titulo, text: texto, url });
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }

  await copiarAlPortapapeles(url);
  toast("Enlace copiado para compartir.");
}

$("#btn-descargar").addEventListener("click", async () => state.actual && descargar(await giftcardArchivo(state.actual)));
$("#btn-compartir-enlace").addEventListener("click", compartirEnlace);
$("#btn-copiar-enlace").addEventListener("click", copiarEnlaceGiftcard);
$("#btn-copiar").addEventListener("click", async () => {
  await copiarAlPortapapeles($("#qr-url").value);
  toast("Enlace copiado.");
});

// Deja el asistente como recién abierto: paso 1 vacío y pasos 2 y 3 bloqueados.
function reiniciarFlujo() {
  $("#form-pago").reset();
  $("#form-beneficiario").reset();
  campoBeneficios.value = CONFIG.beneficios.join("\n");
  limpiarVoucher();
  state.pago = null;
  state.actual = null;
  $$(".field.has-error").forEach((f) => f.classList.remove("has-error"));
  $$("[data-error]").forEach((e) => (e.textContent = ""));
  $$(".tab").forEach((t) => t.classList.remove("is-done"));
  $(".tab[data-tab='beneficiario']").disabled = true;
  $(".tab[data-tab='giftcard']").disabled = true;
  irA("pago");
}

$("#btn-nueva").addEventListener("click", reiniciarFlujo);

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

async function verVoucher(r) {
  if (!r.voucher) return toast("Esta giftcard no tiene comprobante.", true);
  let url;
  if (r.voucher.blob) {
    modalUrl = URL.createObjectURL(r.voucher.blob);
    url = modalUrl;
  } else if (r.voucher.path && typeof SupaDB !== "undefined") {
    try {
      url = await SupaDB.obtenerUrlVoucher(r.voucher.path);
    } catch (err) {
      console.error("Error al obtener comprobante:", err);
      return toast("No se pudo cargar el comprobante desde Supabase.", true);
    }
  } else {
    return toast("Esta giftcard no tiene comprobante disponible.", true);
  }
  const cuerpo = r.voucher.tipo === "application/pdf"
    ? `<iframe src="${url}" title="Comprobante"></iframe>`
    : `<img src="${url}" alt="Comprobante" />`;
  abrirModal(
    `<h3>Comprobante · ${esc(r.id)}</h3>${cuerpo}` +
    `<a class="btn btn--secondary btn--block" href="${url}" target="_blank" rel="noopener" download="comprobante-${esc(r.id)}">Descargar comprobante</a>`
  );
}

/* ---------------- Historial ---------------- */
const HISTORIAL_POR_PAGINA = 5;
let cache = [];
let histPaginaActual = 1;

/** Una giftcard se puede canjear si está pagada, vigente y con saldo. */
function puedeCanjear(r) {
  if (!r) return false;
  if (r.estado && r.estado !== "pagada") return false;
  if (estaVencida(vencimientoDe(r))) return false;
  return montoDisponible(r) > 0;
}

function fechaLocalISO(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function coincideFiltroFecha(r) {
  const modo = $("#hist-fecha-modo").value;
  if (modo === "todas") return true;
  const f = fechaLocalISO(r.creado);
  if (!f) return false;
  if (modo === "unica") {
    const unica = $("#hist-fecha-unica").value;
    return !unica || f === unica;
  }
  if (modo === "rango") {
    const desde = $("#hist-fecha-desde").value;
    const hasta = $("#hist-fecha-hasta").value;
    if (desde && f < desde) return false;
    if (hasta && f > hasta) return false;
    return true;
  }
  return true;
}

function actualizarControlesFecha() {
  const modo = $("#hist-fecha-modo").value;
  $("#hist-wrap-unica").hidden = modo !== "unica";
  $("#hist-wrap-rango").hidden = modo !== "rango";
  $("#btn-limpiar-filtros").hidden = modo === "todas";

  const desdeEl = $("#hist-fecha-desde");
  const hastaEl = $("#hist-fecha-hasta");
  hastaEl.min = desdeEl.value || "";
  desdeEl.max = hastaEl.value || "";
}

function construirBotonesPagina(actual, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const paginas = new Set([1, total, actual - 1, actual, actual + 1]);
  const ordenadas = [...paginas].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const resultado = [];
  for (let i = 0; i < ordenadas.length; i++) {
    if (i > 0 && ordenadas[i] - ordenadas[i - 1] > 1) resultado.push("...");
    resultado.push(ordenadas[i]);
  }
  return resultado;
}

function pintarPaginacion(total, totalPaginas, inicio, cantidadEnPagina) {
  const nav = $("#hist-paginacion");
  if (!total) {
    nav.hidden = true;
    nav.innerHTML = "";
    return;
  }
  nav.hidden = false;
  const desde = inicio + 1;
  const hasta = inicio + cantidadEnPagina;
  const info = `<span class="hist-pagination__info">Mostrando ${desde}–${hasta} de ${total}</span>`;
  if (totalPaginas <= 1) {
    nav.innerHTML = info;
    return;
  }
  const items = construirBotonesPagina(histPaginaActual, totalPaginas).map((p) =>
    p === "..."
      ? `<span class="hist-page-ellipsis" aria-hidden="true">…</span>`
      : `<button type="button" class="hist-page-btn${p === histPaginaActual ? " is-active" : ""}" data-pagina="${p}"${p === histPaginaActual ? ' aria-current="page"' : ""}>${p}</button>`
  ).join("");
  nav.innerHTML = `
    ${info}
    <div class="hist-pagination__controls">
      <button type="button" class="hist-page-btn" data-pagina="${histPaginaActual - 1}"${histPaginaActual <= 1 ? " disabled" : ""} aria-label="Página anterior">‹</button>
      ${items}
      <button type="button" class="hist-page-btn" data-pagina="${histPaginaActual + 1}"${histPaginaActual >= totalPaginas ? " disabled" : ""} aria-label="Página siguiente">›</button>
    </div>`;
}

async function renderHistorial() {
  try {
    cache = await Store.todos();
  } catch (err) {
    console.error("Error al cargar historial:", err);
    toast("No se pudo cargar el historial desde la base de datos.", true);
    cache = [];
  }
  $("#hist-cantidad").textContent = cache.length;
  // Se muestran dos cifras: lo ya canjeado y el saldo que queda por usar.
  $("#hist-canjeado").textContent = lempiras(cache.reduce((s, r) => s + montoCanjeado(r), 0));
  $("#hist-total").textContent = lempiras(cache.reduce((s, r) => s + montoDisponible(r), 0));
  const mostrarBorrar = CONFIG.mostrarOpcionesBorrar !== false;
  $("#btn-borrar-todo").style.display = mostrarBorrar ? "" : "none";
  $("#hint-borrar-todo").style.display = mostrarBorrar ? "" : "none";
  actualizarControlesFecha();
  pintarLista();
}

function pintarLista() {
  const q = $("#hist-buscar").value.trim().toLowerCase();
  const lista = cache.filter((r) => {
    const coincideTexto = !q ||
      [r.id, r.pagador.nombre, r.beneficiario.nombre, r.beneficiario.identidad, r.pagador.identidad,
       r.beneficiario.telefono, r.pagador.telefono, r.beneficiario.residencia, r.pagador.residencia]
        .filter(Boolean).join(" ").toLowerCase().includes(q);
    return coincideTexto && coincideFiltroFecha(r);
  });

  const totalPaginas = Math.max(1, Math.ceil(lista.length / HISTORIAL_POR_PAGINA));
  if (histPaginaActual > totalPaginas) histPaginaActual = totalPaginas;
  if (histPaginaActual < 1) histPaginaActual = 1;

  const inicio = (histPaginaActual - 1) * HISTORIAL_POR_PAGINA;
  const paginaItems = lista.slice(inicio, inicio + HISTORIAL_POR_PAGINA);

  $("#hist-lista").innerHTML = paginaItems.length
    ? paginaItems.map((r) => {
        const efectivo = montoEfectivo(r);
        const canjeado = montoCanjeado(r);
        const disponible = montoDisponible(r);
        const estado = estadoGiftcard(r);
        const clase = estado.toLowerCase();
        const canjeable = puedeCanjear(r);
        const montoLabel = r.doble
          ? `${lempiras(efectivo)} <span class="badge-bono" title="Saldo doble: ${lempiras(r.monto)} base + ${lempiras(r.monto)} bono">🎉 ×2</span>`
          : lempiras(efectivo);
        const montoSubLabel = r.doble
          ? `<span class="text-muted small"> · pagado ${lempiras(r.monto)} + bono ${lempiras(r.monto)}</span>`
          : "";
        return `
      <div class="hist-item${estado === "Canjeada" ? " is-redeemed" : ""}">
        <div class="hist-item__top">
          <div>
            <div class="hist-item__title">${esc(r.beneficiario.nombre)} · ${montoLabel}</div>
            <div class="hist-item__sub">De ${esc(r.pagador.nombre)} · ${fecha(r.creado)} · ${
              estaVencida(vencimientoDe(r)) ? '<b class="accent">Vencida</b>' : `Vence ${fecha(vencimientoDe(r), false)}`
            }${montoSubLabel}</div>
            <div class="hist-item__badges">
              <span class="hist-status hist-status--${clase}">${estado}</span>
              <span class="text-muted small">Canjeado ${lempiras(canjeado)} · Disponible ${lempiras(disponible)}</span>
            </div>
          </div>
          <span class="pill">${esc(r.id)}</span>
        </div>
        <div class="hist-item__actions">
          <button class="btn btn--gold btn--sm" data-accion="ver" data-id="${esc(r.id)}">Ver giftcard</button>
          <button class="btn btn--primary btn--sm" data-accion="canjear" data-id="${esc(r.id)}"${canjeable ? "" : " disabled"}>Canjear</button>
          <button class="btn btn--secondary btn--sm" data-accion="voucher" data-id="${esc(r.id)}">Comprobante</button>
          ${CONFIG.mostrarOpcionesBorrar !== false ? `<button class="btn btn--danger btn--sm" data-accion="eliminar" data-id="${esc(r.id)}">Eliminar</button>` : ""}
        </div>
      </div>`;
      }).join("")
    : `<p class="empty">${cache.length ? "Sin resultados para los filtros aplicados." : "Aún no hay giftcards registradas."}</p>`;

  pintarPaginacion(lista.length, totalPaginas, inicio, paginaItems.length);
}

$("#hist-buscar").addEventListener("input", () => {
  histPaginaActual = 1;
  pintarLista();
});

$("#hist-fecha-modo").addEventListener("change", () => {
  histPaginaActual = 1;
  actualizarControlesFecha();
  pintarLista();
});

["#hist-fecha-unica", "#hist-fecha-desde", "#hist-fecha-hasta"].forEach((sel) => {
  $(sel).addEventListener("change", () => {
    histPaginaActual = 1;
    actualizarControlesFecha();
    pintarLista();
  });
});

$("#btn-limpiar-filtros").addEventListener("click", () => {
  $("#hist-fecha-modo").value = "todas";
  $("#hist-fecha-unica").value = "";
  $("#hist-fecha-desde").value = "";
  $("#hist-fecha-hasta").value = "";
  histPaginaActual = 1;
  actualizarControlesFecha();
  pintarLista();
});

$("#hist-paginacion").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-pagina]");
  if (!btn || btn.disabled) return;
  const pagina = Number(btn.dataset.pagina);
  if (!Number.isFinite(pagina) || pagina === histPaginaActual) return;
  histPaginaActual = pagina;
  pintarLista();
});

$("#hist-lista").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-accion]");
  if (!btn) return;
  const r = await Store.obtener(btn.dataset.id);
  if (!r) return;
  if (btn.dataset.accion === "ver") mostrarGiftcard(r);
  if (btn.dataset.accion === "canjear") abrirCanje(r);
  if (btn.dataset.accion === "voucher") verVoucher(r);
  if (btn.dataset.accion === "eliminar" &&
      CONFIG.mostrarOpcionesBorrar !== false &&
      confirm(`¿Eliminar la giftcard ${r.id}? El correlativo no se volverá a usar.`)) {
    await Store.eliminar(r.id);
    if (state.actual && state.actual.id === r.id) {
      state.actual = null;
      $(".tab[data-tab='giftcard']").disabled = true;
    }
    const sync = await eliminarDeGoogleSheets(r.id);
    if (sync.error) {
      toast(`Giftcard ${r.id} eliminada localmente, pero no se pudo borrar de Google Sheets.`, true);
    } else {
      toast(`Giftcard ${r.id} eliminada.`);
    }
    renderHistorial();
  }
});

/* ---------------- Canje parcial / total ---------------- */
function abrirCanje(r) {
  if (!puedeCanjear(r)) {
    return toast("Esta giftcard no está disponible para canjear.", true);
  }
  const saldo = montoDisponible(r);
  const canjeado = montoCanjeado(r);

  abrirModal(
    `<h3>Canjear giftcard · ${esc(r.id)}</h3>` +
    `<p class="muted small">Beneficiario: <strong>${esc(r.beneficiario.nombre)}</strong></p>` +
    `<div class="box box--summary">` +
      `<div class="row"><span>Saldo total</span><b>${lempiras(montoEfectivo(r))}</b></div>` +
      `<div class="row"><span>Ya canjeado</span><b>${lempiras(canjeado)}</b></div>` +
      `<div class="row"><span>Saldo disponible</span><b class="accent">${lempiras(saldo)}</b></div>` +
    `</div>` +
    `<div class="field">` +
      `<label for="canje-monto">Monto a canjear (L)</label>` +
      `<input id="canje-monto" type="number" min="0.01" max="${saldo}" step="0.01" value="${saldo.toFixed(2)}" inputmode="decimal" />` +
      `<small class="error" data-error="canje-monto"></small>` +
    `</div>` +
    `<div class="modal__actions">` +
      `<button type="button" class="btn btn--secondary" id="canje-cancelar">Cancelar</button>` +
      `<button type="button" class="btn btn--secondary" id="canje-todo">Canjear todo</button>` +
      `<button type="button" class="btn btn--primary" id="canje-confirmar">Canjear</button>` +
    `</div>`
  );

  const input = $("#canje-monto");
  $("#canje-cancelar").addEventListener("click", cerrarModal);
  const confirmar = async (monto) => {
    const btn = $("#canje-confirmar");
    const btnTodo = $("#canje-todo");
    btn.disabled = true;
    btnTodo.disabled = true;
    btn.textContent = "Canjeando…";
    try {
      const res = await Store.canjear(r.id, monto);
      cerrarModal();
      if (state.actual && state.actual.id === r.id) {
        state.actual = await Store.obtener(r.id);
      }
      await renderHistorial();
      toast(
        `Canje de ${lempiras(res.monto_usado)} registrado. ` +
        (res.saldo > 0
          ? `Saldo disponible: ${lempiras(res.saldo)}.`
          : "La giftcard quedó totalmente canjeada.")
      );
    } catch (err) {
      console.error("Error al canjear la giftcard:", err);
      toast(err.message || "No se pudo canjear la giftcard.", true);
      btn.disabled = false;
      btnTodo.disabled = false;
      btn.textContent = "Canjear";
    }
  };

  // null = el servidor/local canjea exactamente el saldo restante.
  $("#canje-todo").addEventListener("click", () => confirmar(null));
  $("#canje-confirmar").addEventListener("click", () => {
    const monto = Number(input.value);
    if (!(monto > 0)) return toast("Ingresa un monto mayor que cero.", true);
    if (monto > saldo) return toast(`El monto no puede superar ${lempiras(saldo)}.`, true);
    confirmar(monto);
  });
}

/* ---------------- Exportar a Excel (.xlsx) ---------------- */
const COLUMNAS_EXCEL = [
  { titulo: "Código", ancho: 14 },
  { titulo: "Fecha", ancho: 22 },
  { titulo: "Válida hasta", ancho: 22 },
  { titulo: "Estado", ancho: 12 },
  { titulo: "Monto (L)", ancho: 13, numero: true },
  { titulo: "Canjeado (L)", ancho: 13, numero: true },
  { titulo: "Saldo disponible (L)", ancho: 16, numero: true },
  { titulo: "Pagador", ancho: 24 },
  { titulo: "ID pagador", ancho: 18 },
  { titulo: "Tel pagador", ancho: 14 },
  { titulo: "Correo pagador", ancho: 26 },
  { titulo: "Residencia pagador", ancho: 30 },
  { titulo: "Beneficiario", ancho: 24 },
  { titulo: "ID beneficiario", ancho: 18 },
  { titulo: "Tel beneficiario", ancho: 14 },
  { titulo: "Correo beneficiario", ancho: 26 },
  { titulo: "Residencia beneficiario", ancho: 30 },
  { titulo: "Mensaje", ancho: 40 },
  { titulo: "Enlace QR", ancho: 50 },
];

const escaparXml = (v) => String(v ?? "")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
  .replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));

const letraColumna = (i) => String.fromCharCode(65 + i);

function celdaXml(ref, valor, estilo = 0) {
  if (typeof valor === "number" && Number.isFinite(valor)) {
    return `<c r="${ref}" s="${estilo}"><v>${valor}</v></c>`;
  }
  return `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${escaparXml(valor)}</t></is></c>`;
}

const TABLA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLA_CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Empaqueta los archivos en un ZIP sin compresión (formato .xlsx).
function crearZip(archivos) {
  const enc = new TextEncoder();
  const ahora = new Date();
  const hora = ((ahora.getHours() << 11) | (ahora.getMinutes() << 5) | (ahora.getSeconds() >> 1)) & 0xffff;
  const fechaDos = (((ahora.getFullYear() - 1980) << 9) | ((ahora.getMonth() + 1) << 5) | ahora.getDate()) & 0xffff;
  const partes = [];
  const central = [];
  let offset = 0;

  for (const { nombre, contenido } of archivos) {
    const nombreBytes = enc.encode(nombre);
    const datos = enc.encode(contenido);
    const crc = crc32(datos);

    const local = new Uint8Array(30 + nombreBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);       // versión necesaria
    lv.setUint16(6, 0x0800, true);   // nombres en UTF-8
    lv.setUint16(8, 0, true);        // sin compresión
    lv.setUint16(10, hora, true);
    lv.setUint16(12, fechaDos, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, datos.length, true);
    lv.setUint32(22, datos.length, true);
    lv.setUint16(26, nombreBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nombreBytes, 30);
    partes.push(local, datos);

    const cen = new Uint8Array(46 + nombreBytes.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, hora, true);
    cv.setUint16(14, fechaDos, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, datos.length, true);
    cv.setUint32(24, datos.length, true);
    cv.setUint16(28, nombreBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cen.set(nombreBytes, 46);
    central.push(cen);

    offset += local.length + datos.length;
  }

  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, archivos.length, true);
  ev.setUint16(10, archivos.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...partes, ...central, eocd], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

function filaRegistro(r) {
  const vence = vencimientoDe(r);
  return [
    r.id,
    fecha(r.creado),
    vence ? fecha(vence, false) : "",
    estadoGiftcard(r),
    Number(r.monto) || 0,
    montoCanjeado(r),
    montoDisponible(r),
    r.pagador.nombre,
    r.pagador.identidad,
    r.pagador.telefono,
    r.pagador.correo,
    r.pagador.residencia,
    r.beneficiario.nombre,
    r.beneficiario.identidad,
    r.beneficiario.telefono,
    r.beneficiario.correo,
    r.beneficiario.residencia,
    r.mensaje,
    urlBienvenida(r),
  ];
}

function archivoExcel(registros) {
  const encabezados = COLUMNAS_EXCEL.map((c) => c.titulo);
  const filas = registros.map(filaRegistro);

  const filaXml = (valores, indice, estilos) =>
    `<row r="${indice}">` +
    valores.map((v, j) => celdaXml(`${letraColumna(j)}${indice}`, v, estilos ? estilos(j) : 0)).join("") +
    `</row>`;

  const filasXml =
    filaXml(encabezados, 1, () => 1) +
    filas.map((f, i) => filaXml(f, i + 2, (j) => (COLUMNAS_EXCEL[j].numero ? 2 : 0))).join("");

  const columnasXml = COLUMNAS_EXCEL
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho}" customWidth="1"/>`)
    .join("");

  const ultimaFila = filas.length + 1;
  const ultimaCol = letraColumna(COLUMNAS_EXCEL.length - 1);

  const hoja = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `<cols>${columnasXml}</cols>` +
      `<sheetData>${filasXml}</sheetData>` +
      `<autoFilter ref="A1:${ultimaCol}${ultimaFila}"/>` +
    `</worksheet>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets><sheet name="Giftcards" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="3">` +
        `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
        `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
        `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`;

  return crearZip([
    { nombre: "[Content_Types].xml", contenido: contentTypes },
    { nombre: "_rels/.rels", contenido: rels },
    { nombre: "xl/workbook.xml", contenido: workbook },
    { nombre: "xl/_rels/workbook.xml.rels", contenido: workbookRels },
    { nombre: "xl/styles.xml", contenido: styles },
    { nombre: "xl/worksheets/sheet1.xml", contenido: hoja },
  ]);
}

/* ---------------- Google Sheets ---------------- */
async function sincronizarGoogleSheets(payload) {
  const webhookUrl = CONFIG.googleSheets && CONFIG.googleSheets.webhookUrl
    ? CONFIG.googleSheets.webhookUrl.trim()
    : "";
  if (!webhookUrl) return { enviado: false, error: false };

  try {
    await fetch(webhookUrl, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    return { enviado: true, error: false };
  } catch (err) {
    console.error("Error al sincronizar con Google Sheets:", err);
    return { enviado: false, error: true };
  }
}

// Google Sheets conserva el formato anterior (sin las columnas de canje),
// porque el script solo agrega/elimina filas y no actualiza encabezados.
const COLUMNAS_SHEETS = COLUMNAS_EXCEL.filter(
  (c) => c.titulo !== "Canjeado (L)" && c.titulo !== "Saldo disponible (L)"
);
function filaRegistroSheets(r) {
  return filaRegistro(r).filter((_, i) => i !== 5 && i !== 6);
}

const enviarAGoogleSheets = (registro) => sincronizarGoogleSheets({
  accion: "crear",
  encabezados: COLUMNAS_SHEETS.map((c) => c.titulo),
  fila: filaRegistroSheets(registro),
});

const eliminarDeGoogleSheets = (id) => sincronizarGoogleSheets({
  accion: "eliminar",
  id,
});

const limpiarGoogleSheets = () => sincronizarGoogleSheets({
  accion: "eliminarTodo",
});

const btnVerSheets = $("#btn-ver-sheets");
if (btnVerSheets && CONFIG.googleSheets && CONFIG.googleSheets.urlHoja) {
  btnVerSheets.href = CONFIG.googleSheets.urlHoja;
}

$("#btn-exportar").addEventListener("click", () => {
  if (!cache.length) return toast("No hay datos para exportar.", true);
  try {
    const blob = archivoExcel(cache);
    descargar(new File([blob], `giftcards-${new Date().toISOString().slice(0, 10)}.xlsx`, { type: blob.type }));
    toast("Archivo de Excel exportado.");
  } catch (err) {
    console.error("Error al exportar a Excel:", err);
    toast("No se pudo exportar el archivo de Excel.", true);
  }
});

$("#btn-borrar-todo").addEventListener("click", () => {
  if (CONFIG.mostrarOpcionesBorrar === false) return;
  const n = cache.length;
  const detalle = n
    ? `Se eliminarán ${n} giftcard${n === 1 ? "" : "s"} junto con sus comprobantes. `
    : "No hay giftcards registradas, pero se reiniciará el correlativo. ";
  abrirModal(
    `<h3>Eliminar todos los comprobantes</h3>` +
    `<p>¿Estás seguro de borrar <strong>todas las giftcards</strong> y <strong>reiniciar los correlativos</strong>?</p>` +
    `<p class="muted small">${detalle}La próxima giftcard empezará desde el primer código. Esta acción no se puede deshacer.</p>` +
    `<div class="modal__actions">` +
      `<button type="button" class="btn btn--secondary" id="btn-cancelar-borrar">Cancelar</button>` +
      `<button type="button" class="btn btn--primary" id="btn-confirmar-borrar">Sí, estoy seguro</button>` +
    `</div>`
  );
  $("#btn-cancelar-borrar").addEventListener("click", cerrarModal);
  $("#btn-confirmar-borrar").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Borrando…";
    try {
      await Store.eliminarTodo();
      const sync = await limpiarGoogleSheets();
      cerrarModal();
      $("#hist-buscar").value = "";
      await renderHistorial();
      reiniciarFlujo();
      actualizarSiguiente();
      if (sync.error) {
        toast("Se borraron las giftcards localmente, pero no se pudo limpiar Google Sheets.", true);
      } else {
        toast("Se borraron todas las giftcards. El correlativo se reinició.");
      }
    } catch (err) {
      console.error("Error al borrar el historial:", err);
      btn.disabled = false;
      btn.textContent = "Sí, estoy seguro";
      toast("No se pudo borrar el historial." + (err && err.message ? ` (${err.message})` : ""), true);
    }
  });
});

/* ---------------- Inicio controlado por autenticación ---------------- */
window.GestorApp = {
  iniciar() {
    Store.open().then(actualizarSiguiente).catch(() => toast("No se pudo conectar con la base de datos.", true));
    precargarPlantillas().catch((e) => toast(e.message, true));
    const tabActiva = $(".tab.is-active");
    if (tabActiva && tabActiva.dataset.tab === "historial") {
      renderHistorial();
    }
  },
  limpiarAlSalir() {
    cache = [];
    histPaginaActual = 1;
    $("#hist-lista").innerHTML = "";
    $("#hist-paginacion").hidden = true;
    $("#hero-siguiente").textContent = "—";
    cerrarModal();
    reiniciarFlujo();
  },
};

if (typeof PortalAuth !== "undefined" && typeof PortalAuth.init === "function") {
  PortalAuth.init();
} else {
  window.GestorApp.iniciar();
}
