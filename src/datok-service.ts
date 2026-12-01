/**
 * Datok (datok.com.ar) — enriquecimiento de ficha de empresa por CUIT.
 *
 * Datok complementa al padrón de AFIP con datos que AFIP no publica:
 * actividad económica detallada, tipo societario, directorio/autoridades,
 * composición accionaria y alertas crediticias (deuda BCRA, cheques
 * rechazados, facturas apócrifas, PEP).
 *
 * Se consume vía el MCP oficial de Datok (JSON-RPC sobre HTTP POST con
 * Accept: text/event-stream). La API key se guarda cifrada con safeStorage,
 * mismo patrón que AFIP. Cada llamada a `ficha_empresa` consume 1 consulta
 * del plan; mantenemos un cache en memoria por CUIT durante la vida del
 * proceso para no gastar consultas al reclickear.
 */
import { dbAll, dbRun } from "./db";
import { decryptSecret, encryptSecret } from "./secrets";

const MCP_BASE = "https://datok.com.ar/mcp/";

export interface DatokConfig {
  enabled: boolean;
  hasKey: boolean;
}

export interface DatokDomicilio {
  calle: string;
  numero: string;
  piso: string;
  localidad: string;
  provincia: string;
  cp: string;
}

export interface DatokAutoridad {
  nombre: string;
  cargo: string;
  cuitPersona: string | null;
}

export interface DatokSocio {
  nombre: string;
  cuit: string | null;
  porcentaje: number | null;
}

export interface DatokAlertas {
  bcra: {
    tieneDeuda: boolean;
    peorSituacion: number | null;
    montoTotalMiles: number;
    entidades: number;
  };
  chequesRechazados: number;
  facturasApocrifas: boolean;
  pep: boolean;
}

export interface DatokFichaEmpresa {
  cuit: string;
  encontrada: boolean;
  razonSocial: string;
  tipoSocietario: string;
  fechaConstitucion: string | null; // yyyy-mm-dd
  actividad: { codigo: string; descripcion: string } | null;
  condicionIva: string; // "Responsable Inscripto" / "Monotributista" / "Exento" / ""
  esEmpleador: boolean;
  domicilio: DatokDomicilio;
  autoridades: DatokAutoridad[];
  socios: DatokSocio[];
  alertas: DatokAlertas;
}

function readConfigMap(): Record<string, string> {
  const rows = dbAll<{ key: string; value: string }>(
    "SELECT key, value FROM system_config WHERE key LIKE 'datok_%'",
  );
  const cfg: Record<string, string> = {};
  for (const r of rows) cfg[r.key] = r.value;
  return cfg;
}

function setConfigValue(key: string, value: string, secret = false): void {
  dbRun(
    "INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)",
    [key, secret ? encryptSecret(value) : value],
  );
}

function getApiKey(): string {
  const cfg = readConfigMap();
  return cfg.datok_api_key ? decryptSecret(cfg.datok_api_key) : "";
}

/** Estado público (no expone la API key). */
export function getDatokConfig(): DatokConfig {
  const key = getApiKey();
  return { enabled: !!key, hasKey: !!key };
}

/** Guarda la API key cifrada. Cadena vacía borra la credencial. */
export function saveDatokApiKey(apiKey: string): { ok: true } {
  const trimmed = String(apiKey ?? "").trim();
  if (trimmed && !/^dk_(live|test)_[A-Za-z0-9]+$/.test(trimmed)) {
    throw new Error("La API key de Datok debe empezar con 'dk_live_' o 'dk_test_'.");
  }
  setConfigValue("datok_api_key", trimmed, true);
  return { ok: true };
}

// ─── Cliente MCP ──────────────────────────────────────────────────────────

interface McpResult {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

/**
 * Llama a una tool del MCP de Datok. La respuesta es SSE con un único
 * `event: message` cuyo `data:` trae el JSON-RPC envelope.
 */
async function callMcpTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error("Datok no está configurado. Cargá tu API key en Configuración → Datok.");

  const body = {
    jsonrpc: "2.0",
    id: Date.now(),
    method: "tools/call",
    params: { name: toolName, arguments: args },
  };

  let res: Response;
  try {
    res = await fetch(MCP_BASE + apiKey, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
      },
      body: JSON.stringify(body),
    });
  } catch (err: unknown) {
    throw new Error(`No se pudo contactar a Datok: ${err instanceof Error ? err.message : String(err)}`);
  }

  const text = await res.text();
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error("API key de Datok inválida o sin acceso.");
    }
    if (res.status === 402 || res.status === 429) {
      throw new Error("Se agotaron las consultas del plan de Datok o se superó el rate limit.");
    }
    throw new Error(`Datok devolvió HTTP ${res.status}: ${text.slice(0, 200)}`);
  }

  // Parsear SSE: buscar la línea `data: {...}` del event `message`.
  const dataLine = text.split("\n").find((l) => l.startsWith("data:"));
  if (!dataLine) throw new Error("Respuesta vacía de Datok.");
  const envelope = JSON.parse(dataLine.slice(5).trim()) as {
    error?: { message: string };
    result?: McpResult;
  };
  if (envelope.error) throw new Error(`Datok: ${envelope.error.message}`);
  const result = envelope.result;
  if (!result || result.isError) {
    const msg = result?.content?.[0]?.text ?? "error desconocido";
    throw new Error(`Datok: ${msg}`);
  }
  const first = result.content?.[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") {
    throw new Error("Datok devolvió un contenido inesperado.");
  }
  return JSON.parse(first.text);
}

// ─── Mapeo de la ficha ────────────────────────────────────────────────────

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}
function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
function bool(v: unknown): boolean {
  return v === true;
}

function mapFicha(raw: unknown, cuit: string): DatokFichaEmpresa {
  const empty: DatokFichaEmpresa = {
    cuit,
    encontrada: false,
    razonSocial: "",
    tipoSocietario: "",
    fechaConstitucion: null,
    actividad: null,
    condicionIva: "",
    esEmpleador: false,
    domicilio: { calle: "", numero: "", piso: "", localidad: "", provincia: "", cp: "" },
    autoridades: [],
    socios: [],
    alertas: {
      bcra: { tieneDeuda: false, peorSituacion: null, montoTotalMiles: 0, entidades: 0 },
      chequesRechazados: 0,
      facturasApocrifas: false,
      pep: false,
    },
  };
  if (!raw || typeof raw !== "object") return empty;
  const r = raw as Record<string, unknown>;
  if (r.encontrada === false) return empty;

  const empresa = (r.empresa ?? {}) as Record<string, unknown>;
  const dom = (empresa.domicilio_fiscal ?? {}) as Record<string, unknown>;
  const actividad = empresa.actividad as Record<string, unknown> | undefined;
  const afip = (r.afip ?? {}) as Record<string, unknown>;
  const bcra = ((r.bcra ?? {}) as Record<string, unknown>).deuda as Record<string, unknown> | undefined;
  const cheques = ((r.bcra ?? {}) as Record<string, unknown>).cheques_rechazados as Record<string, unknown> | undefined;
  const apocrifas = r.facturas_apocrifas as Record<string, unknown> | undefined;
  const pep = r.pep as Record<string, unknown> | undefined;
  const autoridades = ((r.autoridades ?? {}) as Record<string, unknown>).directorio;
  const composicion = ((r.composicion_accionaria ?? {}) as Record<string, unknown>).socios;

  return {
    cuit,
    encontrada: true,
    razonSocial: str(empresa.razon_social),
    tipoSocietario: str(empresa.tipo_societario),
    fechaConstitucion: str(empresa.fecha_constitucion) || null,
    actividad: actividad && (actividad.codigo || actividad.descripcion)
      ? { codigo: str(actividad.codigo), descripcion: str(actividad.descripcion) }
      : null,
    condicionIva: str(afip.condicion_iva),
    esEmpleador: bool(afip.es_empleador),
    domicilio: {
      calle: str(dom.calle),
      numero: str(dom.numero),
      piso: str(dom.piso),
      localidad: str(dom.localidad),
      provincia: str(dom.provincia),
      cp: str(dom.cp),
    },
    autoridades: Array.isArray(autoridades)
      ? autoridades.slice(0, 20).map((a) => {
          const x = a as Record<string, unknown>;
          return { nombre: str(x.nombre), cargo: str(x.cargo), cuitPersona: str(x.cuit_persona) || null };
        })
      : [],
    socios: Array.isArray(composicion)
      ? composicion.slice(0, 20).map((s) => {
          const x = s as Record<string, unknown>;
          return {
            nombre: str(x.nombre),
            cuit: str(x.cuit) || null,
            porcentaje: typeof x.porcentaje === "number" ? x.porcentaje : null,
          };
        })
      : [],
    alertas: {
      bcra: {
        tieneDeuda: bool(bcra?.tiene_deuda),
        peorSituacion: typeof bcra?.peor_situacion === "number" ? (bcra.peor_situacion as number) : null,
        montoTotalMiles: num(bcra?.monto_total_miles),
        entidades: Array.isArray(bcra?.entidades) ? (bcra!.entidades as unknown[]).length : 0,
      },
      chequesRechazados: num(cheques?.cantidad),
      facturasApocrifas: bool(apocrifas?.marcada),
      pep: bool(pep?.expuesta),
    },
  };
}

// ─── Cache en memoria por sesión ──────────────────────────────────────────

const cache = new Map<string, { at: number; ficha: DatokFichaEmpresa }>();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1h

/** Consulta la ficha de una empresa por CUIT. Usa cache por proceso. */
export async function fichaEmpresa(cuitRaw: string): Promise<DatokFichaEmpresa> {
  const cuit = String(cuitRaw ?? "").replace(/\D/g, "");
  if (!/^\d{11}$/.test(cuit)) throw new Error("CUIT inválido: deben ser 11 dígitos.");
  const hit = cache.get(cuit);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.ficha;

  const raw = await callMcpTool("ficha_empresa", { cuit });
  const ficha = mapFicha(raw, cuit);
  cache.set(cuit, { at: Date.now(), ficha });
  return ficha;
}

/** Test de conexión: lista las tools del MCP para validar que la key sirve. */
export async function testDatokConnection(): Promise<{ ok: true; toolCount: number }> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error("No hay API key cargada.");
  const res = await fetch(MCP_BASE + apiKey, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error("API key inválida o sin acceso.");
    throw new Error(`Datok devolvió HTTP ${res.status}.`);
  }
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data:"));
  if (!dataLine) throw new Error("Respuesta vacía.");
  const envelope = JSON.parse(dataLine.slice(5).trim()) as { result?: { tools?: unknown[] } };
  const count = Array.isArray(envelope.result?.tools) ? envelope.result!.tools!.length : 0;
  return { ok: true, toolCount: count };
}
