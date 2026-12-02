import { Hono } from "hono";
import { RpcRedirectError } from "./redirect";
import * as appActions from "./actions/app-actions";
import * as adminActions from "./actions/admin-actions";
import * as gruposActions from "./actions/grupos-actions";
import * as groupAdminActions from "./actions/group-admin-actions";
import * as loginActions from "./actions/login-actions";
import * as perfilActions from "./actions/perfil-actions";
import * as superadminActions from "./actions/superadmin-actions";
import { getSessionUser } from "@/lib/session";
import { isAdmin as isLegacyAdmin } from "@/lib/admin";
import { requireSuperAdmin } from "@/lib/superadmin";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MODULES: Record<string, Record<string, (...args: any[]) => Promise<any>>> = {
  app: appActions,
  admin: adminActions,
  grupos: gruposActions,
  "group-admin": groupAdminActions,
  login: loginActions,
  perfil: perfilActions,
  superadmin: superadminActions,
};

function deserializeArg(arg: unknown): unknown {
  if (
    arg &&
    typeof arg === "object" &&
    "__formData" in arg &&
    Array.isArray((arg as { __formData: unknown }).__formData)
  ) {
    const fd = new FormData();
    for (const pair of (arg as { __formData: [string, string][] }).__formData) {
      if (Array.isArray(pair) && pair.length >= 2) {
        fd.append(String(pair[0]), String(pair[1]));
      }
    }
    return fd;
  }
  return arg;
}

/**
 * Política de acceso por módulo, aplicada ANTES de ejecutar la acción. Cada acción sigue
 * validando sus propios permisos (rol en el grupo, etc.); esto es una segunda barrera para que
 * una función exportada sin chequeo no quede pública por accidente.
 *  - "public": sin sesión (con rate limit).
 *  - "user": requiere sesión de jugador.
 *  - "legacy-admin": requiere la cookie del panel admin legacy.
 *  - "superadmin": requiere ser dueño de la plataforma.
 */
type Policy = "public" | "user" | "legacy-admin" | "superadmin";

const MODULE_POLICY: Record<string, Policy> = {
  app: "user",
  admin: "legacy-admin",
  grupos: "user",
  "group-admin": "user",
  login: "public",
  perfil: "user",
  superadmin: "superadmin",
};

/** Excepciones puntuales a la política del módulo. */
const FN_POLICY: Record<string, Policy> = {
  "admin.adminLogin": "public",
  "admin.adminLogout": "public",
  "perfil.actionSignOut": "public",
  // Sin sesión redirige al login; queda público con rate limit (además frena fuerza bruta de códigos).
  "grupos.actionRequestJoin": "public",
};

export class RpcAuthError extends Error {
  status: 401 | 403 | 429;
  constructor(message: string, status: 401 | 403 | 429) {
    super(message);
    this.status = status;
  }
}

async function enforcePolicy(policy: Policy, key: string, req: Request) {
  if (policy === "public") {
    if (!(await checkRateLimit("auth", `rpc-public:${clientIp(req)}`))) {
      throw new RpcAuthError("Demasiados intentos. Esperá un minuto y probá de nuevo.", 429);
    }
    return;
  }
  if (policy === "legacy-admin") {
    if (!(await isLegacyAdmin())) throw new RpcAuthError("No autorizado.", 403);
    return;
  }
  const user = await getSessionUser();
  if (!user) throw new RpcAuthError("Tenés que iniciar sesión.", 401);
  if (policy === "superadmin") {
    try {
      await requireSuperAdmin();
    } catch {
      throw new RpcAuthError("No autorizado.", 403);
    }
  }
  void key;
}

/**
 * Los errores que lanzamos a propósito traen mensajes para el usuario. Los de la base de datos
 * o de red pueden filtrar detalles internos (SQL, nombres de tablas, hosts): esos se ocultan.
 */
export function publicErrorMessage(err: unknown): string {
  const generic = "No se pudo completar la acción. Intentá de nuevo.";
  if (!(err instanceof Error)) return generic;
  if (err.name !== "Error") return generic;
  const msg = err.message || "";
  if (
    msg.length > 300 ||
    /failed query|syntax error|relation "|column "|violates|constraint|duplicate key|neon|postgres|ECONN|fetch failed|ETIMEDOUT|undefined is not|cannot read prop/i.test(
      msg
    )
  ) {
    return generic;
  }
  return msg;
}

export const rpcApp = new Hono();

rpcApp.post("/", async (c) => {
  try {
    const body = (await c.req.json()) as {
      module?: string;
      fn?: string;
      args?: unknown[];
    };

    const mod = body.module ? MODULES[body.module] : undefined;
    const action = mod && body.fn ? mod[body.fn] : undefined;

    if (typeof action !== "function") {
      return c.json(
        { ok: false, error: "Acción RPC desconocida." },
        400
      );
    }

    // Solo funciones propias del módulo (nunca heredadas del prototipo).
    if (!Object.prototype.hasOwnProperty.call(mod, body.fn as string)) {
      return c.json({ ok: false, error: "Acción RPC desconocida." }, 400);
    }

    const key = `${body.module}.${body.fn}`;
    const policy = FN_POLICY[key] ?? MODULE_POLICY[body.module as string] ?? "superadmin";
    await enforcePolicy(policy, key, c.req.raw);

    const args = Array.isArray(body.args) ? body.args.map(deserializeArg) : [];
    const data = await action(...args);
    return c.json({ ok: true, data: data ?? null });
  } catch (err) {
    if (err instanceof RpcRedirectError) {
      return c.json({ ok: true, __redirect: err.url });
    }
    if (err instanceof RpcAuthError) {
      return c.json({ ok: false, error: err.message }, err.status);
    }
    console.error("[RPC] Error:", err);
    return c.json({ ok: false, error: publicErrorMessage(err) }, 500);
  }
});
