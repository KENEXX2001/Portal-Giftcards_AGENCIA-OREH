/* =========================================================
   Autenticación y cambio de contraseña por OTP · Agencia Oreh
   - Protege el acceso al gestor en index.html usando Supabase Auth.
   - Permite iniciar sesión con correo + contraseña y cambiar la
     contraseña mediante un código OTP enviado al correo.
   ========================================================= */

(function () {
  const MIN_PASSWORD_LEN = 6;
  const OTP_COOLDOWN_SEC = 60;

  let sesionActiva = null;
  let gestorIniciado = false;
  let esperandoNuevaClave = false;
  let verificandoAcceso = false;
  let otpCooldownTimer = null;
  let otpSegundosRestantes = 0;

  const $id = (id) => document.getElementById(id);

  function obtenerElementos() {
    return {
      appPage: $id("app-page"),
      heroSession: $id("hero-session"),
      heroUserEmail: $id("hero-user-email"),
      btnCambiarClave: $id("btn-cambiar-clave"),
      btnCerrarSesion: $id("btn-cerrar-sesion"),

      modal: $id("auth-modal"),
      backdrop: $id("auth-backdrop"),
      closeBtn: $id("auth-modal-close"),
      title: $id("auth-modal-title"),
      subtitle: $id("auth-modal-subtitle"),
      alertBox: $id("auth-alert"),

      formLogin: $id("form-login"),
      loginEmail: $id("login-email"),
      loginPassword: $id("login-password"),
      btnLoginSubmit: $id("btn-login-submit"),
      btnIrOtp: $id("btn-ir-otp"),

      viewOtp: $id("auth-view-otp"),
      formOtpRequest: $id("form-otp-request"),
      otpEmail: $id("otp-email"),
      btnEnviarOtp: $id("btn-enviar-otp"),
      formOtpVerify: $id("form-otp-verify"),
      otpToken: $id("otp-token"),
      otpNewPassword: $id("otp-new-password"),
      otpConfirmPassword: $id("otp-confirm-password"),
      btnConfirmarOtp: $id("btn-confirmar-otp"),
      btnYaTengoOtp: $id("btn-ya-tengo-otp"),
      btnVolverLogin: $id("btn-volver-login"),

      formRecoveryDirect: $id("form-recovery-direct"),
      recNewPassword: $id("rec-new-password"),
      recConfirmPassword: $id("rec-confirm-password"),
      btnRecSave: $id("btn-rec-save"),
    };
  }

  function mostrarAlerta(msg, tipo = "error") {
    const { alertBox } = obtenerElementos();
    if (!alertBox) return;
    if (!msg) {
      alertBox.hidden = true;
      alertBox.textContent = "";
      alertBox.className = "auth-alert";
      return;
    }
    alertBox.textContent = msg;
    alertBox.className = `auth-alert ${tipo === "ok" ? "auth-alert--ok" : "auth-alert--error"}`;
    alertBox.hidden = false;
  }

  function limpiarErroresCampos() {
    document.querySelectorAll("[data-auth-error]").forEach((el) => {
      el.textContent = "";
      const field = el.closest(".field");
      if (field) field.classList.remove("has-error");
    });
  }

  function marcarErrorCampo(key, msg) {
    const el = document.querySelector(`[data-auth-error="${key}"]`);
    if (!el) return;
    el.textContent = msg || "";
    const field = el.closest(".field");
    if (field) field.classList.toggle("has-error", !!msg);
  }

  function validarEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  function traducirErrorAuth(err) {
    const raw = String((err && err.message) || err || "");
    const msg = raw.toLowerCase();
    if (msg.includes("invalid login credentials")) {
      return "Correo o contraseña incorrectos.";
    }
    if (msg.includes("email not confirmed")) {
      return "El correo aún no ha sido confirmado en Supabase.";
    }
    if (msg.includes("token has expired") || msg.includes("otp_expired") || msg.includes("invalid token")) {
      return "El código OTP es inválido o ha expirado. Solicita uno nuevo.";
    }
    if (msg.includes("new password should be different")) {
      return "La nueva contraseña debe ser diferente a la actual.";
    }
    if (msg.includes("password should be at least")) {
      return `La contraseña debe tener al menos ${MIN_PASSWORD_LEN} caracteres.`;
    }
    if (msg.includes("rate limit") || msg.includes("for security purposes") || msg.includes("too many requests")) {
      return "Has realizado varios intentos seguidos. Espera un momento antes de volver a intentarlo.";
    }
    if (msg.includes("failed to fetch") || msg.includes("network")) {
      return "No se pudo conectar con Supabase. Verifica tu conexión a internet.";
    }
    return raw || "Ocurrió un error inesperado. Intenta de nuevo.";
  }

  function mostrarVista(vista) {
    const els = obtenerElementos();
    if (!els.modal) return;

    limpiarErroresCampos();
    els.formLogin.hidden = vista !== "login";
    els.viewOtp.hidden = vista !== "otp";
    els.formRecoveryDirect.hidden = vista !== "recovery";

    const puedeCerrar = !!sesionActiva && !esperandoNuevaClave;
    els.closeBtn.hidden = !puedeCerrar;

    if (vista === "login") {
      els.title.textContent = "Iniciar sesión";
      els.subtitle.textContent = "Ingresa tus credenciales para acceder al Gestor de Giftcards.";
    } else if (vista === "otp") {
      els.title.textContent = "Cambiar contraseña";
      els.subtitle.textContent = "Te enviaremos un código OTP a tu correo para validar el cambio de contraseña.";
      els.btnVolverLogin.hidden = !!sesionActiva && !esperandoNuevaClave;
      if (sesionActiva && sesionActiva.user && sesionActiva.user.email && !els.otpEmail.value) {
        els.otpEmail.value = sesionActiva.user.email;
      }
    } else if (vista === "recovery") {
      els.title.textContent = "Nueva contraseña";
      els.subtitle.textContent = "Define una nueva contraseña para tu cuenta.";
    }
  }

  function abrirModalAuth(vista = "login", preservarAlerta = false) {
    const els = obtenerElementos();
    if (!els.modal) return;
    if (!preservarAlerta) mostrarAlerta("");
    mostrarVista(vista);
    els.modal.hidden = false;

    const target =
      vista === "login"
        ? (els.loginEmail.value ? els.loginPassword : els.loginEmail)
        : vista === "otp"
          ? els.otpEmail
          : els.recNewPassword;
    if (target) setTimeout(() => target.focus(), 30);
  }

  function cerrarModalAuth() {
    if (!sesionActiva || esperandoNuevaClave) return;
    const { modal } = obtenerElementos();
    if (modal) modal.hidden = true;
    mostrarAlerta("");
    limpiarErroresCampos();
  }

  function actualizarCooldownOtp() {
    const { btnEnviarOtp } = obtenerElementos();
    if (!btnEnviarOtp) return;
    if (otpSegundosRestantes > 0) {
      btnEnviarOtp.disabled = true;
      btnEnviarOtp.textContent = `Reenviar código (${otpSegundosRestantes}s)`;
    } else {
      btnEnviarOtp.disabled = false;
      btnEnviarOtp.textContent = "Enviar código OTP al correo";
    }
  }

  function iniciarCooldownOtp() {
    clearInterval(otpCooldownTimer);
    otpSegundosRestantes = OTP_COOLDOWN_SEC;
    actualizarCooldownOtp();
    otpCooldownTimer = setInterval(() => {
      otpSegundosRestantes -= 1;
      if (otpSegundosRestantes <= 0) {
        clearInterval(otpCooldownTimer);
        otpCooldownTimer = null;
        otpSegundosRestantes = 0;
      }
      actualizarCooldownOtp();
    }, 1000);
  }

  async function verificarAutorizacion(session) {
    if (!session || !supabaseClient) return false;
    try {
      const { data, error } = await supabaseClient.rpc("es_usuario_autorizado");
      if (error) {
        const code = String(error.code || "");
        const msg = String(error.message || "").toLowerCase();
        // Si la función opcional aún no existe en Supabase, basta con sesión autenticada válida.
        if (code === "PGRST202" || code === "42883" || msg.includes("could not find the function")) {
          return true;
        }
        return false;
      }
      return data !== false;
    } catch (_) {
      return true;
    }
  }

  function bloquearInterfaz(vista = "login", mensajeAlerta = "") {
    const els = obtenerElementos();
    sesionActiva = null;
    gestorIniciado = false;

    if (els.appPage) els.appPage.hidden = true;
    if (els.heroSession) els.heroSession.hidden = true;
    if (els.heroUserEmail) els.heroUserEmail.textContent = "";

    if (window.GestorApp && typeof window.GestorApp.limpiarAlSalir === "function") {
      window.GestorApp.limpiarAlSalir();
    }

    abrirModalAuth(vista, !!mensajeAlerta);
    if (mensajeAlerta) mostrarAlerta(mensajeAlerta, "error");
  }

  async function activarSesion(session) {
    const els = obtenerElementos();
    if (!session) return bloquearInterfaz("login");

    if (verificandoAcceso) return;
    verificandoAcceso = true;
    try {
      const autorizado = await verificarAutorizacion(session);
      if (!autorizado) {
        await supabaseClient.auth.signOut().catch(() => {});
        bloquearInterfaz("login", "Este correo no tiene permiso para acceder al gestor.");
        return;
      }
    } finally {
      verificandoAcceso = false;
    }

    sesionActiva = session;
    if (els.appPage) els.appPage.hidden = false;
    if (els.heroSession) els.heroSession.hidden = false;
    if (els.heroUserEmail) {
      els.heroUserEmail.textContent = (session.user && session.user.email) || "Sesión activa";
    }

    if (!esperandoNuevaClave) {
      cerrarModalAuth();
    }

    if (!gestorIniciado && window.GestorApp && typeof window.GestorApp.iniciar === "function") {
      gestorIniciado = true;
      window.GestorApp.iniciar();
    }
  }

  function inicializarEventos() {
    const els = obtenerElementos();
    if (!els.modal) return;

    // Mostrar / ocultar contraseña
    document.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = $id(btn.dataset.togglePw);
        if (!input) return;
        const mostrar = input.type === "password";
        input.type = mostrar ? "text" : "password";
        btn.textContent = mostrar ? "Ocultar" : "Mostrar";
        btn.setAttribute("aria-label", mostrar ? "Ocultar contraseña" : "Mostrar contraseña");
      });
    });

    // Cerrar modal solo cuando ya hay sesión activa
    els.closeBtn.addEventListener("click", cerrarModalAuth);
    els.backdrop.addEventListener("click", cerrarModalAuth);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !els.modal.hidden && sesionActiva && !esperandoNuevaClave) {
        cerrarModalAuth();
      }
    });

    // Navegación entre vistas del modal
    els.btnIrOtp.addEventListener("click", () => {
      const correoLogin = els.loginEmail.value.trim();
      if (correoLogin) els.otpEmail.value = correoLogin;
      els.formOtpVerify.hidden = true;
      els.btnYaTengoOtp.hidden = false;
      abrirModalAuth("otp");
    });

    els.btnVolverLogin.addEventListener("click", () => {
      abrirModalAuth("login");
    });

    els.btnYaTengoOtp.addEventListener("click", () => {
      els.formOtpVerify.hidden = false;
      els.btnYaTengoOtp.hidden = true;
      mostrarAlerta("Ingresa tu correo, el código OTP recibido y tu nueva contraseña.", "ok");
      (els.otpEmail.value.trim() ? els.otpToken : els.otpEmail).focus();
    });

    // Botones del encabezado (cuando ya inició sesión)
    if (els.btnCambiarClave) {
      els.btnCambiarClave.addEventListener("click", () => {
        els.formOtpVerify.hidden = true;
        els.btnYaTengoOtp.hidden = false;
        els.otpToken.value = "";
        els.otpNewPassword.value = "";
        els.otpConfirmPassword.value = "";
        if (sesionActiva && sesionActiva.user && sesionActiva.user.email) {
          els.otpEmail.value = sesionActiva.user.email;
        }
        abrirModalAuth("otp");
      });
    }

    if (els.btnCerrarSesion) {
      els.btnCerrarSesion.addEventListener("click", async () => {
        if (!supabaseClient) return;
        els.btnCerrarSesion.disabled = true;
        try {
          await supabaseClient.auth.signOut();
          esperandoNuevaClave = false;
          els.loginPassword.value = "";
          bloquearInterfaz("login");
          if (typeof toast === "function") toast("Sesión cerrada.");
        } catch (err) {
          if (typeof toast === "function") toast(traducirErrorAuth(err), true);
        } finally {
          els.btnCerrarSesion.disabled = false;
        }
      });
    }

    // 1. Iniciar sesión con correo y contraseña
    els.formLogin.addEventListener("submit", async (e) => {
      e.preventDefault();
      limpiarErroresCampos();
      mostrarAlerta("");

      const email = els.loginEmail.value.trim();
      const password = els.loginPassword.value;

      let valido = true;
      if (!validarEmail(email)) {
        marcarErrorCampo("login-email", "Ingresa un correo electrónico válido.");
        valido = false;
      }
      if (!password) {
        marcarErrorCampo("login-password", "Ingresa tu contraseña.");
        valido = false;
      }
      if (!valido) return;

      if (!supabaseClient) {
        mostrarAlerta("No se pudo cargar el cliente de Supabase. Verifica tu conexión.");
        return;
      }

      els.btnLoginSubmit.disabled = true;
      els.btnLoginSubmit.textContent = "Verificando…";
      try {
        const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) {
          mostrarAlerta(traducirErrorAuth(error));
          return;
        }
        els.loginPassword.value = "";
        await activarSesion(data.session);
        if (sesionActiva && typeof toast === "function") {
          toast("Sesión iniciada correctamente.");
        }
      } catch (err) {
        mostrarAlerta(traducirErrorAuth(err));
      } finally {
        els.btnLoginSubmit.disabled = false;
        els.btnLoginSubmit.textContent = "Ingresar al gestor";
      }
    });

    // 2. Enviar código OTP al correo ingresado
    els.formOtpRequest.addEventListener("submit", async (e) => {
      e.preventDefault();
      limpiarErroresCampos();
      mostrarAlerta("");

      const email = els.otpEmail.value.trim();
      if (!validarEmail(email)) {
        marcarErrorCampo("otp-email", "Ingresa un correo electrónico válido.");
        return;
      }
      if (!supabaseClient) {
        mostrarAlerta("No se pudo cargar el cliente de Supabase. Verifica tu conexión.");
        return;
      }

      els.btnEnviarOtp.disabled = true;
      els.btnEnviarOtp.textContent = "Enviando OTP…";
      try {
        let enviadoPorApi = false;
        let usarFallbackSupabase = false;

        try {
          const resp = await fetch("/api/send-otp", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
          });
          const body = await resp.json().catch(() => ({}));
          if (resp.ok && body.ok !== false) {
            enviadoPorApi = true;
          } else if (resp.status === 404 || (resp.status === 503 && body.fallback)) {
            usarFallbackSupabase = true;
          } else {
            mostrarAlerta(body.error || "No se pudo enviar el código OTP.");
            actualizarCooldownOtp();
            return;
          }
        } catch (_) {
          // Entorno local sin serverless (/api): intentar envío directo con Supabase Auth
          usarFallbackSupabase = true;
        }

        if (!enviadoPorApi && usarFallbackSupabase) {
          const redirectTo = window.location.origin + window.location.pathname;
          const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo });
          if (error) {
            mostrarAlerta(traducirErrorAuth(error));
            actualizarCooldownOtp();
            return;
          }
        }

        els.formOtpVerify.hidden = false;
        els.btnYaTengoOtp.hidden = true;
        mostrarAlerta(
          `Si ${email} está registrado, recibirás un código OTP en unos segundos. Revisa tu bandeja de entrada o spam.`,
          "ok"
        );
        iniciarCooldownOtp();
        setTimeout(() => els.otpToken.focus(), 50);
      } catch (err) {
        mostrarAlerta(traducirErrorAuth(err));
        actualizarCooldownOtp();
      }
    });

    // 3. Verificar OTP y guardar nueva contraseña
    els.formOtpVerify.addEventListener("submit", async (e) => {
      e.preventDefault();
      limpiarErroresCampos();
      mostrarAlerta("");

      const email = els.otpEmail.value.trim();
      const token = els.otpToken.value.replace(/\s+/g, "");
      const newPassword = els.otpNewPassword.value;
      const confirmPassword = els.otpConfirmPassword.value;

      let valido = true;
      if (!validarEmail(email)) {
        marcarErrorCampo("otp-email", "Ingresa un correo electrónico válido.");
        valido = false;
      }
      if (!/^\d{6,8}$/.test(token)) {
        marcarErrorCampo("otp-token", "Ingresa el código OTP numérico (6 a 8 dígitos).");
        valido = false;
      }
      if (newPassword.length < MIN_PASSWORD_LEN) {
        marcarErrorCampo("otp-new-password", `Mínimo ${MIN_PASSWORD_LEN} caracteres.`);
        valido = false;
      }
      if (confirmPassword !== newPassword) {
        marcarErrorCampo("otp-confirm-password", "Las contraseñas no coinciden.");
        valido = false;
      }
      if (!valido) return;

      if (!supabaseClient) {
        mostrarAlerta("No se pudo cargar el cliente de Supabase.");
        return;
      }

      els.btnConfirmarOtp.disabled = true;
      els.btnConfirmarOtp.textContent = "Actualizando…";
      esperandoNuevaClave = true;

      try {
        const { error: otpError } = await supabaseClient.auth.verifyOtp({
          email,
          token,
          type: "recovery",
        });
        if (otpError) {
          esperandoNuevaClave = false;
          mostrarAlerta(traducirErrorAuth(otpError));
          return;
        }

        const { data: updateData, error: updateError } = await supabaseClient.auth.updateUser({
          password: newPassword,
        });
        if (updateError) {
          esperandoNuevaClave = false;
          mostrarAlerta(traducirErrorAuth(updateError));
          return;
        }

        const { data: sessionData } = await supabaseClient.auth.getSession();
        const nuevaSesion = (sessionData && sessionData.session) || sesionActiva;

        esperandoNuevaClave = false;
        els.otpToken.value = "";
        els.otpNewPassword.value = "";
        els.otpConfirmPassword.value = "";
        els.formOtpVerify.hidden = true;
        els.btnYaTengoOtp.hidden = false;

        if (nuevaSesion) {
          await activarSesion(nuevaSesion);
        } else if (updateData && updateData.user) {
          abrirModalAuth("login");
          mostrarAlerta("Contraseña actualizada. Ahora inicia sesión.", "ok");
        }
        if (typeof toast === "function") toast("Contraseña actualizada correctamente.");
      } catch (err) {
        esperandoNuevaClave = false;
        mostrarAlerta(traducirErrorAuth(err));
      } finally {
        els.btnConfirmarOtp.disabled = false;
        els.btnConfirmarOtp.textContent = "Verificar OTP y cambiar contraseña";
      }
    });

    // 4. Flujo directo si entró por enlace de recuperación (PASSWORD_RECOVERY)
    els.formRecoveryDirect.addEventListener("submit", async (e) => {
      e.preventDefault();
      limpiarErroresCampos();
      mostrarAlerta("");

      const newPassword = els.recNewPassword.value;
      const confirmPassword = els.recConfirmPassword.value;

      let valido = true;
      if (newPassword.length < MIN_PASSWORD_LEN) {
        marcarErrorCampo("rec-new-password", `Mínimo ${MIN_PASSWORD_LEN} caracteres.`);
        valido = false;
      }
      if (confirmPassword !== newPassword) {
        marcarErrorCampo("rec-confirm-password", "Las contraseñas no coinciden.");
        valido = false;
      }
      if (!valido) return;

      els.btnRecSave.disabled = true;
      els.btnRecSave.textContent = "Guardando…";
      try {
        const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
        if (error) {
          mostrarAlerta(traducirErrorAuth(error));
          return;
        }
        esperandoNuevaClave = false;
        els.recNewPassword.value = "";
        els.recConfirmPassword.value = "";
        const { data: sessionData } = await supabaseClient.auth.getSession();
        await activarSesion(sessionData && sessionData.session);
        if (typeof toast === "function") toast("Contraseña actualizada correctamente.");
      } catch (err) {
        mostrarAlerta(traducirErrorAuth(err));
      } finally {
        els.btnRecSave.disabled = false;
        els.btnRecSave.textContent = "Guardar nueva contraseña";
      }
    });
  }

  window.PortalAuth = {
    async init() {
      inicializarEventos();

      if (!supabaseClient) {
        bloquearInterfaz(
          "login",
          "No se pudo conectar con Supabase Auth. Revisa tu conexión e intenta recargar."
        );
        return;
      }

      supabaseClient.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY") {
          esperandoNuevaClave = true;
          sesionActiva = session;
          abrirModalAuth("recovery");
          mostrarAlerta("Validación completada. Ingresa tu nueva contraseña.", "ok");
          return;
        }
        if (event === "SIGNED_OUT") {
          esperandoNuevaClave = false;
          bloquearInterfaz("login");
          return;
        }
        if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
          if (!esperandoNuevaClave) {
            activarSesion(session);
          }
        }
      });

      try {
        const { data, error } = await supabaseClient.auth.getSession();
        if (error) {
          bloquearInterfaz("login", traducirErrorAuth(error));
          return;
        }
        if (data && data.session) {
          await activarSesion(data.session);
        } else {
          bloquearInterfaz("login");
        }
      } catch (err) {
        bloquearInterfaz("login", traducirErrorAuth(err));
      }
    },
  };
})();
