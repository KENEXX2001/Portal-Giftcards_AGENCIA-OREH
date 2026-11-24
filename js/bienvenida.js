/* =========================================================
   Página de bienvenida: se abre al escanear el QR de la giftcard.
   Los datos vienen dentro del propio enlace (#g=...), así que
   no necesita servidor ni base de datos.
   ========================================================= */

// La plantilla la configura core.js: usa la imagen embebida de
// assets/giftcard-template.js (o ../assets/giftcard.jpg como respaldo).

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
      creado: p.f || new Date().toISOString().slice(0, 10),
      beneficios: Array.isArray(p.b) && p.b.length ? p.b.map(String) : CONFIG.beneficios,
      mensaje: p.t ? String(p.t) : "",
    };
  } catch (_) {
    return null;
  }
}

function pintar(r) {
  document.title = `¡Felicidades, ${primerNombre(r.beneficiario.nombre)}! · ${CONFIG.empresa}`;
  $("#w-nombre").textContent = primerNombre(r.beneficiario.nombre);
  $("#w-de").textContent = r.pagador.nombre;
  $("#w-monto").textContent = $("#w-monto2").textContent = lempiras(r.monto);
  $("#w-codigo").textContent = $("#w-codigo2").textContent = r.id;
  $("#w-titular").textContent = r.beneficiario.nombre;
  $("#w-fecha").textContent = fecha(r.creado + "T12:00:00", false);

  if (r.mensaje) {
    $("#w-mensaje-box").hidden = false;
    $("#w-mensaje").textContent = `“${r.mensaje}”`;
    $("#w-mensaje-de").textContent = `— ${r.pagador.nombre}`;
  }

  $("#w-beneficios").innerHTML =
    `<li><span>Saldo de <b>${lempiras(r.monto)}</b> a tu favor.</span></li>` +
    r.beneficios.map((b) => `<li><span>${esc(b)}</span></li>`).join("");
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

  // Imagen de la giftcard (con el mismo QR que se escaneó)
  dibujarGiftcard($("#w-canvas"), r, location.href).catch(() => ($(".giftcard-preview").hidden = true));
  $("#w-descargar").addEventListener("click", async () => {
    const canvas = $("#w-canvas");
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    const file = new File([blob], `giftcard-${r.id}.png`, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { return await navigator.share({ files: [file], title: `Giftcard ${r.id}` }); } catch (e) { if (e.name === "AbortError") return; }
    }
    descargar(file);
  });

  $("#ok").hidden = false;
  confeti();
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

const giftcard = leerGiftcard();
if (giftcard) pintar(giftcard);
else $("#error").hidden = false;
