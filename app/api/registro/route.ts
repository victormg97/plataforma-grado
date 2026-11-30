import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendNotificationEmail } from '@/lib/email/emailService';
import { validarCodigo } from '@/lib/enlaces/acciones';
import { resolverProfesorAsociado } from '@/lib/enlaces/autorizacion';
import {
  registroEsValido,
  type RegistroFormData,
  type TipoRegistro,
} from '@/lib/validations/registro';
import { validarTelefono } from '@/lib/validations/contacto';
import { validarAño } from '@/lib/validations/año';
import { TERMINOS_VERSION, PRIVACIDAD_VERSION } from '@/lib/config/legal';
import { INTERNAL_APPLY_HEADER, getInternalApplyToken } from '@/lib/referidos/internalApply';

/**
 * POST público: registro manual mediante un enlace de invitación.
 * Valida el código en servidor (service role), crea la cuenta, consume el enlace
 * de forma atómica (claim condicional), establece sesión y dispara el correo de
 * bienvenida (fire-and-forget).
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.code !== 'string') {
    return NextResponse.json({ error: 'VALIDACION' }, { status: 422 });
  }

  const code: string = body.code;
  const form: Partial<RegistroFormData> = body.datos ?? {};

  const admin = createAdminClient();

  // ── 1. Validar el enlace ──
  const { data: enlace } = await admin
    .from('enlaces_invitacion')
    .select('id, tipo, estado, eliminado, profesor_asignado')
    .eq('codigo', code)
    .maybeSingle();

  if (!validarCodigo(enlace)) {
    return NextResponse.json({ error: 'ENLACE_NO_DISPONIBLE' }, { status: 409 });
  }

  const tipo = enlace!.tipo as TipoRegistro;

  // ── 2. Validar entrada (misma regla que el cliente) ──
  if (!registroEsValido(form, tipo)) {
    return NextResponse.json({ error: 'VALIDACION' }, { status: 422 });
  }

  const nombre = (form.nombre ?? '').trim();
  const apellido = (form.apellido ?? '').trim();
  const email = (form.email ?? '').trim().toLowerCase();
  const password = form.password ?? '';

  // ── 3. Crear el usuario en Auth (service role, email confirmado) ──
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { nombre, apellido },
    // handle_new_user reads the role only from app_metadata (not user-editable).
    app_metadata: { rol: tipo },
  });

  if (createError || !created?.user) {
    const yaExiste =
      createError?.message?.toLowerCase().includes('already') ||
      createError?.code === 'email_exists';
    if (yaExiste) {
      return NextResponse.json({ error: 'EMAIL_EN_USO' }, { status: 409 });
    }
    return NextResponse.json({ error: 'REGISTRO_FALLIDO', message: createError?.message }, { status: 500 });
  }

  const userId = created.user.id;

  // Compensación: elimina el usuario recién creado ante un fallo posterior.
  const revertir = async () => {
    await admin.auth.admin.deleteUser(userId).catch(() => {});
  };

  // ── 4. Completar perfil y datos extra ──
  // Asegurar el rol correcto (el trigger puede no reconocer 'lector' en versiones anteriores).
  const profileUpdates: Record<string, string> = {
    rol: tipo,
    // Evidencia de consentimiento (Ley 21.719): registroEsValido ya exigió
    // aceptaTyC === true, así que aquí sellamos CUÁNDO y QUÉ versión aceptó.
    terminos_aceptados_at: new Date().toISOString(),
    terminos_version: TERMINOS_VERSION,
    privacidad_version: PRIVACIDAD_VERSION,
  };
  if (form.apellido_materno?.trim()) profileUpdates.apellido_materno = form.apellido_materno.trim();
  if (form.telefono?.trim()) {
    const tel = validarTelefono(form.telefono);
    if (tel.valido) profileUpdates.telefono = tel.normalizado;
  }
  await admin.from('profiles').update(profileUpdates).eq('id', userId);

  if (tipo === 'alumno') {
    // Resolver el profesor asociado solo si sigue válido y activo.
    let profesorId: string | null = null;
    if (enlace!.profesor_asignado) {
      const { data: prof } = await admin
        .from('profiles')
        .select('id, rol, activo')
        .eq('id', enlace!.profesor_asignado)
        .maybeSingle();
      profesorId = resolverProfesorAsociado(prof);
    }

    const anoEgresoRaw = form['año_egreso']?.trim() || null;
    if (anoEgresoRaw && !validarAño(anoEgresoRaw).valido) {
      await revertir();
      return NextResponse.json({ error: 'VALIDACION', field: 'año_egreso' }, { status: 422 });
    }

    const { error: extraError } = await admin.from('alumnos_extra').insert({
      alumno_id: userId,
      profesor_id: profesorId,
      universidad: form.universidad?.trim() || null,
      ['año_egreso']: anoEgresoRaw,
    } as never);

    if (extraError) {
      await revertir();
      return NextResponse.json({ error: 'REGISTRO_FALLIDO', message: extraError.message }, { status: 500 });
    }
  }
  // tipo 'lector': no requiere datos extra, el perfil base es suficiente

  // ── 5. Claim atómico del enlace (activo -> usado) ──
  const { data: claimed, error: claimError } = await admin
    .from('enlaces_invitacion')
    .update({ estado: 'usado', usuario_creado: userId, updated_at: new Date().toISOString() })
    .eq('id', enlace!.id)
    .eq('estado', 'activo')
    .eq('eliminado', false)
    .select('id');

  if (claimError) {
    await revertir();
    return NextResponse.json({ error: 'REGISTRO_FALLIDO', message: claimError.message }, { status: 500 });
  }
  if (!claimed || claimed.length === 0) {
    // Carrera perdida o enlace ya no activo: compensar.
    await revertir();
    return NextResponse.json({ error: 'ENLACE_USADO' }, { status: 409 });
  }

  // ── 6. Generar código de referido para el nuevo usuario (fire-and-forget) ──
  // Solo si el sistema está activo para el tenant. No bloquea registro si falla.
  void (async () => {
    try {
      const { data: refSettings } = await admin
        .from('referral_settings')
        .select('platform_enabled, tenant_enabled')
        .eq('tenant', process.env.NEXT_PUBLIC_TENANT_ID || 'cta-graduados')
        .maybeSingle();

      if (!refSettings?.platform_enabled) return;

      const { generateUserReferralCode } = await import('@/lib/referidos/codeGenerator');
      const tenantId = process.env.NEXT_PUBLIC_TENANT_ID || 'cta-graduados';

      // Get existing codes for uniqueness check
      const { data: existing } = await admin
        .from('user_referral_codes')
        .select('code')
        .eq('tenant', tenantId);

      const existingSet = new Set((existing || []).map((r: { code: string }) => r.code));
      const apellidoMaterno = form.apellido_materno?.trim() || null;

      // Try up to 3 times (code collisions are extremely unlikely)
      for (let attempt = 0; attempt < 3; attempt++) {
        const generatedCode = generateUserReferralCode(nombre, apellido, existingSet, apellidoMaterno);
        const { data: result } = await admin.rpc('assign_user_referral_code', {
          p_tenant: tenantId,
          p_user_id: userId,
          p_code: generatedCode,
        });
        if (result?.success) break;
        if (result?.error !== 'CODE_COLLISION') break;
        existingSet.add(generatedCode);
      }
    } catch {
      // Non-critical: code will be assigned on first visit to referidos page
    }
  })();

  // ── 7. Establecer sesión (cookies SSR) ──
  const supabase = await createClient();
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
  if (signInError) {
    // La cuenta y el consumo persisten; el usuario puede iniciar sesión luego.
    return NextResponse.json(
      { ok: true, redirectPath: '/login', warning: 'SESION_NO_ESTABLECIDA' },
      { status: 200 },
    );
  }

  // ── 8. Correo de bienvenida (fire-and-forget; un fallo no revierte nada) ──
  // Flujo de auto-registro: el usuario ya eligió su contraseña y tiene sesión.
  // Se usa la plantilla `bienvenida_registro` con descripción de acceso según rol.
  const { DESCRIPCION_ACCESO_ES } = await import('@/lib/email/templates/bienvenidaRegistro');
  const rolNormalizado = (tipo === 'alumno' || tipo === 'profesor' || tipo === 'lector') ? tipo : 'alumno';
  void sendNotificationEmail({
    tipo: 'bienvenida_registro',
    originadorId: userId,
    destinatarioId: userId,
    destinatarioEmail: email,
    destinatarioIdioma: null,
    variables: {
      nombre_destinatario: `${nombre} ${apellido}`.trim(),
      descripcion_acceso: DESCRIPCION_ACCESO_ES[rolNormalizado],
    },
    horarioId: null,
    eventoId: `registro:${userId}`,
  }).catch(() => {});

  // ── 9. Aplicar código referido si fue provisto (fire-and-forget) ──
  const codigoReferido: string | undefined =
    typeof body.codigoReferido === 'string' && body.codigoReferido.trim()
      ? body.codigoReferido.trim().toUpperCase()
      : undefined;

  if (codigoReferido) {
    // Import and call directly to avoid self-referencing fetch
    const { POST: applyReferral } = await import('@/app/api/referidos/apply/route');
    const applyReq = new Request('http://internal/api/referidos/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [INTERNAL_APPLY_HEADER]: getInternalApplyToken() ?? '' },
      body: JSON.stringify({ referred_user_id: userId, code: codigoReferido, tenant: process.env.NEXT_PUBLIC_TENANT_ID || 'cta-graduados' }),
    });
    if (!getInternalApplyToken()) console.error('[registro] SUPABASE_SERVICE_ROLE_KEY missing: referral code not applied');
    void applyReferral(applyReq as never).catch((error) => console.error('[registro] referral apply failed:', error));
  }

  const redirectPath = tipo === 'profesor' ? '/profesor' : tipo === 'lector' ? '/lector' : '/alumno';
  return NextResponse.json({ ok: true, redirectPath }, { status: 200 });
}
