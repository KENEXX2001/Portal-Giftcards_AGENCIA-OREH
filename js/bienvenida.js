/* =========================================================
   Página de bienvenida: se abre al escanear el QR de la giftcard.
   Los datos básicos vienen dentro del propio enlace (#g=...).
   Además se consulta Supabase para conocer el saldo real y si la
   giftcard ya fue canjeada (total o parcialmente).
   ========================================================= */

// La plantilla la configura core.js: usa la imagen embebida de
// assets/giftcard-template.js (o assets/giftcard.jpg como respaldo).

function leerGiftcard() {
  const g = new URLSearchParams(location.hash.slice(1)).get("g");
  if (!g) return null;
  try {
    const p = decodificar(g);
    if (!p || !p.c || !p.n) return null;
    return {
      id: String(p.c),
      beneficiario: { nombre: String(p.n) },
      pagador: { nombre: String(p.d || "Alguien especial") },
      monto: Number(p.m) || 0,
      doble: !!p.x,                 // x=1 → promo saldo doble
      creado: p.f || new Date().toISOString().slice(0, 10),
      validoHasta: p.h || calcularVencimiento(p.f || new Date().toISOString()),
      beneficios: Array.isArray(p.b) && p.b.length ? p.b.map(String) : CONFIG.beneficios,
      mensaje: p.t ? String(p.t) : "",
    };
  } catch (_) {
    return null;
  }
}

function pintar(r, celebrar = false) {
  const efectivo = montoEfectivo(r);              // saldo total (ya doble si aplica)
  const canjeado = montoCanjeado(r);              // lo ya usado
  const disponible = r.saldo != null
    ? Math.max(Number(r.saldo) || 0, 0)           // saldo real devuelto por Supabase
    : montoDisponible(r);                         // respaldo con los datos del QR
  const canjeada = estaCanjeada(r);
  const parcial = !canjeada && canjeado > 0;

  const nombre = primerNombre(r.beneficiario.nombre);
  const pagador = r.pagador.nombre;
  const hero = $("#w-hero");
  const heroIcon = $("#w-hero-icon");
  const heroTitle = $("#w-hero-title");
  const heroSub = $("#w-hero-sub");

  if (canjeada) {
    document.title = `Giftcard canjeada · ${CONFIG.empresa}`;
    if (hero) hero.classList.add("is-redeemed");
    if (heroIcon) heroIcon.textContent = "✅";
    if (heroTitle) heroTitle.innerHTML = `¡Gracias, <span id="w-nombre">${esc(nombre)}</span>!`;
    if (heroSub) heroSub.innerHTML = `Tu giftcard de <b id="w-de">${esc(pagador)}</b> ya fue canjeada por completo`;
  } else {
    document.title = `¡Felicidades, ${nombre}! · ${CONFIG.empresa}`;
    if (hero) hero.classList.remove("is-redeemed");
    if (heroIcon) heroIcon.textContent = "🎁";
    if (heroTitle) heroTitle.innerHTML = `¡Felicidades, <span id="w-nombre">${esc(nombre)}</span>!`;
    if (heroSub) heroSub.innerHTML = `<b id="w-de">${esc(pagador)}</b> te ha regalado una giftcard`;
  }

  // Valor principal: saldo que todavía puede usar el beneficiario
  $("#w-monto").textContent = lempiras(disponible);
  $("#w-codigo").textContent = $("#w-codigo2").textContent = r.id;
  $("#w-titular").textContent = r.beneficiario.nombre;
  $("#w-fecha").textContent = fecha(r.creado + "T12:00:00", false);
  $("#w-vence").textContent = r.validoHasta ? fecha(r.validoHasta, false) : "—";

  if (canjeada || parcial) {
    const etiqueta = document.querySelector(".value-box .label");
    if (etiqueta) etiqueta.textContent = "Saldo disponible";
  }

  // Valor en la sección Detalles (con desglose si aplica promo)
  if (r.doble) {
    $("#w-monto2").innerHTML =
      `${lempiras(disponible)} <span class="badge-bono" title="Incluye bono promocional 2×1">🎉 ×2</span>`;
    const filaDesglose = $("#w-desglose-bono");
    if (filaDesglose) {
      filaDesglose.hidden = false;
      filaDesglose.querySelector("b").innerHTML =
        `${lempiras(r.monto)} <span class="text-muted small">base</span> + ${lempiras(r.monto)} <span class="text-muted small">bono 🎉</span>`;
    }
  } else {
    $("#w-monto2").textContent = lempiras(disponible);
  }

  if (canjeado > 0) {
    const filaCanjeado = $("#w-canjeado-fila");
    if (filaCanjeado) {
      filaCanjeado.hidden = false;
      $("#w-canjeado").textContent = lempiras(canjeado);
    }
  }

  if (estaVencida(r.validoHasta)) {
    const aviso = $("#w-vencida");
    aviso.hidden = false;
    aviso.textContent = `Esta giftcard venció el ${fecha(r.validoHasta, false)} y ya no puede canjearse.`;
  }

  if (r.mensaje) {
    $("#w-mensaje-box").hidden = false;
    $("#w-mensaje").textContent = `"${r.mensaje}"`;
    $("#w-mensaje-de").textContent = `— ${r.pagador.nombre}`;
  }

  // En beneficios mostrar el saldo disponible; omitir el beneficio de texto "2x1"
  // (ya está representado visualmente en el saldo)
  $("#w-beneficios").innerHTML =
    `<li><span>Saldo de <b>${lempiras(disponible)}</b> a tu favor${r.doble ? ` <span class="badge-bono" title="Promo saldo doble activa">🎉 Saldo doble</span>` : ""}.</span></li>` +
    r.beneficios
      .filter((b) => !b.toLowerCase().includes("duplicado") && !b.toLowerCase().includes("2x1"))
      .map((b) => `<li><span>${esc(b)}</span></li>`).join("");
  $("#w-pasos").innerHTML = CONFIG.comoCanjear.map((p) => `<li>${esc(p)}</li>`).join("");

  // Contacto (solo lo que esté configurado en core.js)
  const { whatsapp, correo, sitio } = CONFIG.contacto;
  const texto = `Hola, recibí la giftcard ${r.id} a nombre de ${r.beneficiario.nombre} y quiero canjearla.`;
  const enlaces = [];
  if (whatsapp) enlaces.push(`<a class="btn btn--whatsapp" href="${esc(linkWhatsApp(whatsapp, texto))}" target="_blank" rel="noopener">WhatsApp ${esc(whatsapp)}</a>`);
  if (correo) enlaces.push(`<a class="btn btn--secondary" href="mailto:${esc(correo)}?subject=${encodeURIComponent("Giftcard " + r.id)}&body=${encodeURIComponent(texto)}">${esc(correo)}</a>`);
  if (sitio) enlaces.push(`<a class="btn btn--secondary" href="${esc(sitio)}" target="_blank" rel="noopener">Sitio web</a>`);
  if (enlaces.length) {
    $("#w-contacto-box").hidden = false;
    $("#w-contacto").innerHTML = enlaces.join("");
  }

  // Imagen de la giftcard: pinta el monto efectivo (ya doble si aplica)
  dibujarGiftcard($("#w-canvas"), r, location.href).catch(() => ($(".giftcard-preview").hidden = true));

  // Descarga directa de la giftcard como imagen PNG (sin abrir el menú de compartir).
  const btnDescargar = $("#w-descargar");
  if (canjeada) {
    btnDescargar.disabled = true;
    btnDescargar.textContent = "Giftcard ya canjeada";
    btnDescargar.classList.add("is-disabled");
  } else {
    btnDescargar.disabled = false;
    btnDescargar.textContent = "Guardar mi giftcard";
    btnDescargar.classList.remove("is-disabled");
    // Se asigna onclick (no addEventListener) para que pintar() sea idempotente.
    btnDescargar.onclick = async () => {
      const canvas = $("#w-canvas");
      const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
      if (!blob) return;
      descargar(new File([blob], `giftcard-${r.id}.png`, { type: "image/png" }));
    };
  }

  // Estado visual de la giftcard canjeada / parcial
  if (canjeada) {
    const banner = $("#w-canjeada");
    banner.hidden = false;
    banner.innerHTML =
      `Esta giftcard ya fue canjeada${r.canjeadoEn ? ` el ${fecha(r.canjeadoEn, false)}` : ""}.`;

    const valueBox = document.querySelector(".value-box");
    if (valueBox) valueBox.classList.add("is-redeemed");
    const preview = document.querySelector(".giftcard-preview");
    if (preview) preview.classList.add("is-redeemed");
    const seccion = $("#w-canjear-seccion");
    if (seccion) seccion.classList.add("is-disabled");
  } else if (parcial) {
    const banner = $("#w-parcial");
    banner.hidden = false;
    banner.innerHTML =
      `Canje parcial: ya usaste <strong>${lempiras(canjeado)}</strong> de ${lempiras(efectivo)}. ` +
      `Te queda un saldo de <strong>${lempiras(disponible)}</strong>.`;
  }

  $("#ok").hidden = false;
  if (celebrar && !estaVencida(r.validoHasta) && !canjeada) confeti();
}

/* Pequeña lluvia de confeti al abrir */
function confeti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = $("#confetti");
  const ctx = c.getContext("2d");
  const colores = ["#d4a137", "#113413", "#4b6334", "#faf2e6", "#b91c1c"];
  let w, h;
  const ajustar = () => { w = c.width = innerWidth; h = c.height = innerHeight; };
  ajustar();
  addEventListener("resize", ajustar);
  const piezas = Array.from({ length: 120 }, () => ({
    x: Math.random() * w, y: -20 - Math.random() * h * 0.6,
    vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3,
    r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.2,
    s: 6 + Math.random() * 6, col: colores[(Math.random() * colores.length) | 0],
  }));
  const inicio = performance.now();
  (function frame(t) {
    ctx.clearRect(0, 0, w, h);
    piezas.forEach((p) => {
      p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.col;
      ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    });
    if (t - inicio < 4500) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, w, h);
  })(inicio);
}

/* El QR es estático: se consulta Supabase para conocer el estado real
   (saldo, canjes parciales y si ya fue canjeada). Si no hay conexión,
   se usan los datos que vienen dentro del enlace. */
async function iniciarBienvenida() {
  const giftcard = leerGiftcard();
  if (!giftcard) {
    $("#error").hidden = false;
    return;
  }

  // Primer render inmediato con los datos del QR (sin confeti todavía).
  pintar(giftcard, false);

  let estado = null;
  if (typeof consultarEstadoGiftcard === "function") {
    estado = await consultarEstadoGiftcard(giftcard.id);
  }

  if (estado && estado.ok) {
    giftcard.estado = estado.estado;
    giftcard.canjeado = Number(estado.monto_canjeado) || 0;
    giftcard.saldo = estado.saldo != null ? Number(estado.saldo) : undefined;
    giftcard.monto = Number(estado.monto) || giftcard.monto;
    giftcard.doble = !!estado.promo_doble;
    giftcard.canjeadoEn = estado.canjeado_en || null;
    giftcard.validoHasta = estado.valido_hasta || giftcard.validoHasta;
    giftcard.online = true;
  }

  // Segundo render con el estado real; aquí sí se celebra si aplica.
  pintar(giftcard, true);
}

iniciarBienvenida();
