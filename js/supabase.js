/* =========================================================
   Conexión con Supabase · Portal Giftcards Agencia Oreh
   - Requiere: @supabase/supabase-js@2 (CDN en index.html)
   - Expone `SupaDB` con la misma interfaz que `DB` en app.js.
   ========================================================= */

const SUPABASE_CONFIG = {
  url: "https://rztjlcrvkwhpxkwolkdv.supabase.co",
  key: "sb_publishable_cpATkBLIZQl48tqWPRPSzA_1utHlnVj",
  bucketVouchers: "vouchers",
};

const supabaseClient =
  window.supabase && typeof window.supabase.createClient === "function"
    ? window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.key)
    : null;

/**
 * Convierte una fila de la vista `v_giftcards` al formato de registro
 * que utiliza el frontend (`app.js` y `core.js`).
 */
function mapearRegistroDesdeSupabase(row) {
  return {
    uuid: row.id,
    id: row.codigo,
    anio: row.anio,
    numero: row.numero,
    serie: row.serie,
    monto: Number(row.monto) || 0,
    doble: !!row.promo_doble,
    plantilla: row.plantilla || (Number(row.monto) === 1000 ? "green" : "red"),
    estado: row.estado,
    creado: row.creado_en,
    validoHasta: row.valido_hasta,
    canjeadoEn: row.canjeado_en,
    mensaje: row.mensaje || "",
    beneficios: Array.isArray(row.beneficios) ? row.beneficios : [],
    pagador: {
      id: row.comprador_id,
      nombre: row.comprador_nombre || "",
      identidad: row.comprador_identidad || "",
      telefono: row.comprador_telefono || "",
      correo: row.comprador_correo || "",
      residencia: row.comprador_residencia || "",
    },
    beneficiario: {
      id: row.beneficiario_id,
      nombre: row.beneficiario_nombre || "",
      identidad: row.beneficiario_identidad || "",
      telefono: row.beneficiario_telefono || "",
      correo: row.beneficiario_correo || "",
      residencia: row.beneficiario_residencia || "",
    },
    voucher: row.voucher_path
      ? {
          path: row.voucher_path,
          tipo: row.voucher_tipo || "image/jpeg",
          nombre: row.voucher_nombre || "comprobante",
        }
      : null,
  };
}

const SupaDB = {
  disponible() {
    return !!supabaseClient;
  },

  async open() {
    if (!supabaseClient) {
      throw new Error("No se cargó el SDK de Supabase.");
    }
    return supabaseClient;
  },

  async siguiente() {
    const { data, error } = await supabaseClient.rpc("siguiente_correlativo");
    if (error) throw error;
    const parsed = numeroDeCodigo(data);
    return parsed ? parsed.numero : 1;
  },

  async subirVoucher(voucher) {
    if (!voucher || !voucher.blob) return null;
    const ext =
      voucher.tipo === "application/pdf"
        ? "pdf"
        : voucher.tipo === "image/png"
          ? "png"
          : voucher.tipo === "image/webp"
            ? "webp"
            : "jpg";
    const nombreSeguro = (voucher.nombre || `comprobante.${ext}`)
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(-60);
    const path = `${anioActual()}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${nombreSeguro}`;

    const { error } = await supabaseClient.storage
      .from(SUPABASE_CONFIG.bucketVouchers)
      .upload(path, voucher.blob, {
        contentType: voucher.tipo || "application/octet-stream",
        upsert: false,
      });

    if (error) throw error;
    return {
      path,
      tipo: voucher.tipo,
      nombre: voucher.nombre,
    };
  },

  async obtenerUrlVoucher(path) {
    if (!path) return null;
    const { data, error } = await supabaseClient.storage
      .from(SUPABASE_CONFIG.bucketVouchers)
      .createSignedUrl(path, 60 * 10); // válida por 10 minutos
    if (error) throw error;
    return data.signedUrl;
  },

  async descargarVoucherBlob(path) {
    if (!path) return null;
    const { data, error } = await supabaseClient.storage
      .from(SUPABASE_CONFIG.bucketVouchers)
      .download(path);
    if (error) throw error;
    return data;
  },

  async crear(data) {
    let voucherInfo = null;
    if (data.voucher && data.voucher.blob) {
      voucherInfo = await this.subirVoucher(data.voucher);
    }

    const { data: res, error } = await supabaseClient.rpc("crear_giftcard", {
      p_comprador_nombre: data.pagador.nombre,
      p_comprador_identidad: data.pagador.identidad || null,
      p_comprador_telefono: data.pagador.telefono || null,
      p_comprador_correo: data.pagador.correo || null,
      p_comprador_residencia: data.pagador.residencia || null,
      p_beneficiario_nombre: data.beneficiario.nombre,
      p_beneficiario_identidad: data.beneficiario.identidad,
      p_beneficiario_telefono: data.beneficiario.telefono || null,
      p_beneficiario_correo: data.beneficiario.correo || null,
      p_beneficiario_residencia: data.beneficiario.residencia || null,
      p_monto: data.monto,
      p_promo_doble: !!data.doble,
      p_plantilla: data.plantilla || (data.monto === 1000 ? "green" : "red"),
      p_mensaje: data.mensaje || null,
      p_beneficios: Array.isArray(data.beneficios) ? data.beneficios : [],
      p_voucher_path: voucherInfo ? voucherInfo.path : null,
      p_voucher_tipo: voucherInfo ? voucherInfo.tipo : null,
      p_voucher_nombre: voucherInfo ? voucherInfo.nombre : null,
    });

    if (error) {
      // Si falló la inserción en DB, limpiamos el voucher subido para no dejar basura
      if (voucherInfo && voucherInfo.path) {
        supabaseClient.storage.from(SUPABASE_CONFIG.bucketVouchers).remove([voucherInfo.path]).catch(() => {});
      }
      throw error;
    }

    const parsed = numeroDeCodigo(res.codigo);
    return {
      uuid: res.id,
      id: res.codigo,
      anio: parsed ? parsed.anio : anioActual(),
      numero: parsed ? parsed.numero : 1,
      serie: parsed ? letraSerie(parsed.numero) : "A",
      monto: Number(res.monto),
      doble: !!res.promo_doble,
      plantilla: data.plantilla || (data.monto === 1000 ? "green" : "red"),
      creado: res.creado_en,
      validoHasta: res.valido_hasta,
      pagador: data.pagador,
      beneficiario: data.beneficiario,
      beneficios: data.beneficios,
      mensaje: data.mensaje,
      voucher: voucherInfo
        ? { ...voucherInfo, blob: data.voucher ? data.voucher.blob : null }
        : data.voucher,
    };
  },

  async todos() {
    const { data, error } = await supabaseClient
      .from("v_giftcards")
      .select("*")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data || []).map(mapearRegistroDesdeSupabase);
  },

  async obtener(codigo) {
    const { data, error } = await supabaseClient
      .from("v_giftcards")
      .select("*")
      .eq("codigo", codigo)
      .maybeSingle();
    if (error) throw error;
    return data ? mapearRegistroDesdeSupabase(data) : null;
  },

  async eliminar(codigo) {
    const { data, error } = await supabaseClient.rpc("eliminar_giftcard", {
      p_codigo: codigo,
    });
    if (error) throw error;
    if (data && data.voucher_path) {
      await supabaseClient.storage
        .from(SUPABASE_CONFIG.bucketVouchers)
        .remove([data.voucher_path])
        .catch(() => {});
    }
    return data;
  },

  async eliminarTodo() {
    const { data, error } = await supabaseClient.rpc("reiniciar_giftcards");
    if (error) throw error;
    if (data && Array.isArray(data.voucher_paths) && data.voucher_paths.length) {
      await supabaseClient.storage
        .from(SUPABASE_CONFIG.bucketVouchers)
        .remove(data.voucher_paths)
        .catch(() => {});
    }
    return data;
  },
};
