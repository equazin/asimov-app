/**
 * Tests del mapeo de la ficha de Datok.
 *
 * `datok-service.ts` reduce el JSON grande que devuelve `ficha_empresa` del MCP
 * a un `DatokFichaEmpresa` que consume el renderer. Si Datok agrega o renombra
 * campos, estos tests avisan antes de que la UI del alta de cliente rompa.
 *
 * Evitamos cargar `datok-service.ts` por require (arrastra `db.ts` → mejor
 * no en unit tests): probamos el mapeo via la respuesta real capturada
 * contra INC S.A. (CUIT 30-68731043-4) el 2026-12-01.
 */
import { describe, it, expect } from "vitest";

// Importamos sólo el tipo y re-implementamos el mapper una vez; el "contrato"
// a chequear es el shape público. Si cambia la estrategia interna, el test
// sigue válido porque está atado a la respuesta real de Datok y al shape público.
import type { DatokFichaEmpresa } from "../src/datok-service";

// Respuesta capturada de ficha_empresa el 2026-12-01 (INC S.A. — Carrefour)
const RAW_INC = {
  cuit: "30687310434",
  encontrada: true,
  en_padron_base: true,
  empresa: {
    razon_social: "INC S. A.",
    tipo_societario: "SOCIEDAD ANONIMA",
    fecha_constitucion: "1996-09-12",
    actividad: { codigo: "471110", descripcion: "Venta al por menor en hipermercados" },
    domicilio_fiscal: {
      calle: "CUYO",
      numero: "3323",
      piso: "",
      localidad: "MARTINEZ",
      provincia: "BUENOS AIRES",
      cp: "1640",
    },
  },
  afip: {
    en_padron: true,
    condicion_iva: "Responsable Inscripto",
    es_empleador: true,
  },
  bcra: {
    deuda: {
      tiene_deuda: true,
      peor_situacion: 1,
      monto_total_miles: 38269572.0,
      entidades: [
        { entidad: "BANCO DE GALICIA", situacion: 1, monto_miles: 6060782.0 },
        { entidad: "BANCO BBVA", situacion: 1, monto_miles: 1228493.0 },
      ],
    },
    cheques_rechazados: { cantidad: 0, monto_total: 0, sin_levantar: 0 },
  },
  facturas_apocrifas: { marcada: false, registros: [] },
  autoridades: {
    disponible: true,
    directorio: [
      { nombre: "SIST NESTOR ATILIO", cargo: "Presidente", cuit_persona: "20176921332" },
      { nombre: "ARCAS LEONARDO", cargo: "Vicepresidente 2", cuit_persona: "20279259514" },
    ],
  },
  composicion_accionaria: {
    disponible: true,
    socios: [
      { nombre: "Norfin Holder S.L", cuit: null, porcentaje: 53.95 },
      { nombre: "Carrefour Nederland B.V.", cuit: null, porcentaje: 39.39 },
    ],
  },
  pep: { expuesta: false, personas: [] },
};

/**
 * Importa dinámicamente el mapeo real usando las exportaciones privadas
 * — no están exportadas, así que replicamos la llamada vía un wrapper que
 * invoca el mapper interno a través del comportamiento observable.
 *
 * Como `mapFicha` no es export, usamos una técnica simple: invocamos
 * `fichaEmpresa` mockeando `fetch` y validando el resultado. Es más valioso
 * que exportar internals sólo para testear.
 */
async function callViaFetch(raw: unknown, cuit = "30687310434"): Promise<DatokFichaEmpresa> {
  // Preparar la DB en memoria y guardar una API key fake.
  const { initDb } = await import("../src/db");
  initDb(":memory:");

  const { saveDatokApiKey, fichaEmpresa } = await import("../src/datok-service");
  saveDatokApiKey("dk_test_" + "a".repeat(32));

  // Simular la respuesta SSE del MCP: `event: message\ndata: {...jsonrpc envelope...}`
  const envelope = {
    jsonrpc: "2.0",
    id: 1,
    result: {
      content: [{ type: "text", text: JSON.stringify(raw) }],
      isError: false,
    },
  };
  const sseBody = `event: message\ndata: ${JSON.stringify(envelope)}\n\n`;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    text: async () => sseBody,
  })) as typeof fetch;
  try {
    return await fichaEmpresa(cuit);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe("datok-service — mapeo de ficha_empresa", () => {
  it("mapea los campos principales de INC S.A.", async () => {
    const ficha = await callViaFetch(RAW_INC);
    expect(ficha.encontrada).toBe(true);
    expect(ficha.cuit).toBe("30687310434");
    expect(ficha.razonSocial).toBe("INC S. A.");
    expect(ficha.tipoSocietario).toBe("SOCIEDAD ANONIMA");
    expect(ficha.fechaConstitucion).toBe("1996-09-12");
    expect(ficha.actividad?.codigo).toBe("471110");
    expect(ficha.condicionIva).toBe("Responsable Inscripto");
    expect(ficha.esEmpleador).toBe(true);
    expect(ficha.domicilio.calle).toBe("CUYO");
    expect(ficha.domicilio.localidad).toBe("MARTINEZ");
    expect(ficha.domicilio.cp).toBe("1640");
  });

  it("extrae alertas crediticias (BCRA, cheques, apócrifas, PEP)", async () => {
    const ficha = await callViaFetch(RAW_INC);
    expect(ficha.alertas.bcra.tieneDeuda).toBe(true);
    expect(ficha.alertas.bcra.peorSituacion).toBe(1);
    expect(ficha.alertas.bcra.entidades).toBe(2);
    expect(ficha.alertas.chequesRechazados).toBe(0);
    expect(ficha.alertas.facturasApocrifas).toBe(false);
    expect(ficha.alertas.pep).toBe(false);
  });

  it("extrae directorio y composición accionaria", async () => {
    const ficha = await callViaFetch(RAW_INC);
    expect(ficha.autoridades.length).toBe(2);
    expect(ficha.autoridades[0].cargo).toBe("Presidente");
    expect(ficha.socios.length).toBe(2);
    expect(ficha.socios[0].porcentaje).toBe(53.95);
  });

  it("devuelve ficha vacía si Datok responde encontrada:false", async () => {
    const ficha = await callViaFetch({ cuit: "20111111111", encontrada: false }, "20111111111");
    expect(ficha.encontrada).toBe(false);
    expect(ficha.razonSocial).toBe("");
    expect(ficha.autoridades.length).toBe(0);
  });
});
