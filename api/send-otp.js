const nodemailer = require("nodemailer");
const { createClient } = require("@supabase/supabase-js");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function esPlaceholder(valor = "") {
  const v = String(valor || "").trim();
  return !v || v.startsWith("tu_") || v.includes("tu-correo-verificado@tudominio.com");
}

function leerBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch (_) {
      return {};
    }
  }
  return req.body;
}

function obtenerRedirectTo(req) {
  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  if (host) return `${proto}://${host}/`;
  return "https://portal-giftcards-agencia-oreh.vercel.app/";
}

function construirHtmlOtp(otp) {
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;background:#faf2e6;padding:28px 16px;color:#113413;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1.5px solid #d4a137;border-radius:16px;overflow:hidden;">
      <div style="background:#113413;padding:22px 24px;color:#ffffff;">
        <p style="margin:0 0 6px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#f4d58d;font-weight:700;">
          Agencia Oreh · Gestor de Giftcards
        </p>
        <h1 style="margin:0;font-size:22px;line-height:1.2;color:#ffffff;">
          Código de verificación (OTP)
        </h1>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#113413;">
          Recibimos una solicitud para cambiar la contraseña de acceso al <strong>Gestor de Giftcards</strong>.
        </p>
        <p style="margin:0 0 10px;font-size:14px;color:#4b6334;">
          Ingresa este código OTP en el portal:
        </p>
        <div style="margin:14px 0 18px;padding:16px;text-align:center;background:#fdf8ef;border:1.5px dashed #d4a137;border-radius:12px;">
          <span style="font-family:'Courier New',monospace;font-size:32px;font-weight:700;letter-spacing:6px;color:#113413;">
            ${otp}
          </span>
        </div>
        <p style="margin:0;font-size:13px;line-height:1.5;color:#4b6334;">
          Si no solicitaste este cambio, puedes ignorar este mensaje. Tu contraseña actual seguirá funcionando.
        </p>
      </div>
    </div>
  </div>`;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Método no permitido." });
  }

  const body = leerBody(req);
  const email = String(body.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ ok: false, error: "Ingresa un correo electrónico válido." });
  }

  const smtpHost = process.env.SMTP_HOST || "smtp-relay.brevo.com";
  const smtpPort = Number(process.env.SMTP_PORT || 587);
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const smtpFrom = process.env.SMTP_FROM;
  const supabaseUrl = process.env.SUPABASE_URL || "https://rztjlcrvkwhpxkwolkdv.supabase.co";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (
    esPlaceholder(smtpUser) ||
    esPlaceholder(smtpPass) ||
    esPlaceholder(smtpFrom) ||
    esPlaceholder(serviceRoleKey)
  ) {
    return res.status(503).json({
      ok: false,
      fallback: true,
      error: "Faltan variables de entorno de Brevo SMTP o SUPABASE_SERVICE_ROLE_KEY.",
    });
  }

  try {
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const { data, error } = await supabaseAdmin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: {
        redirectTo: obtenerRedirectTo(req),
      },
    });

    if (error) {
      const msg = String(error.message || "").toLowerCase();
      // No revelar si un correo existe o no en auth.users
      if (msg.includes("not found") || msg.includes("unable to find") || error.status === 404) {
        return res.status(200).json({ ok: true });
      }
      if (msg.includes("rate limit") || error.status === 429) {
        return res.status(429).json({
          ok: false,
          error: "Demasiadas solicitudes. Espera unos segundos antes de reintentar.",
        });
      }
      console.error("Error generateLink en Supabase:", error);
      return res.status(500).json({ ok: false, error: "No se pudo generar el código OTP." });
    }

    const otp = data && data.properties && data.properties.email_otp;
    if (!otp) {
      return res.status(500).json({ ok: false, error: "Supabase no devolvió un código OTP." });
    }

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });

    await transporter.sendMail({
      from: smtpFrom,
      to: email,
      subject: "Código OTP para cambiar tu contraseña · Agencia Oreh",
      text: `Tu código OTP para cambiar la contraseña en el Gestor de Giftcards de Agencia Oreh es: ${otp}`,
      html: construirHtmlOtp(otp),
    });

    return res.status(200).json({ ok: true, provider: "brevo" });
  } catch (err) {
    console.error("Error al enviar OTP vía Brevo SMTP:", err);
    return res.status(502).json({
      ok: false,
      error: "No se pudo enviar el correo vía Brevo SMTP. Verifica las credenciales SMTP y el remitente.",
    });
  }
};
