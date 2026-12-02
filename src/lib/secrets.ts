/**
 * Secreto de firma de sesiones (JWT y cookie de admin legacy).
 *
 * Antes había un string fijo de respaldo en el código: si faltaba AUTH_SECRET en producción,
 * cualquiera que leyera el repo podía firmar sesiones válidas. Ahora:
 *  1. AUTH_SECRET / NEXTAUTH_SECRET si están configurados (lo correcto).
 *  2. Si no, un secreto derivado de otra variable privada que la app necesita para funcionar
 *     (DATABASE_URL o AUTH_GOOGLE_SECRET). Nunca es público y mantiene el login andando.
 *  3. Si no hay ninguna, falla: es preferible no loguear a nadie que aceptar sesiones forjables.
 */
let warned = false;

export function getSigningSecret(): string {
  const direct = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (direct && direct.length >= 16) return direct;

  const base =
    process.env.DATABASE_URL || process.env.AUTH_GOOGLE_SECRET || process.env.GOOGLE_CLIENT_SECRET;
  if (base && !base.includes("invalid:invalid")) {
    if (!warned) {
      warned = true;
      console.error(
        "[secrets] AUTH_SECRET no está configurado (o es muy corto). Usando un secreto derivado. " +
          "Configurá AUTH_SECRET con `wrangler secret put AUTH_SECRET`."
      );
    }
    return `derived:v1:${base}`;
  }

  throw new Error("AUTH_SECRET no configurado: no se pueden firmar ni verificar sesiones.");
}
