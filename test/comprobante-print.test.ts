import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/comprobante-print.css"), "utf8");
const js = readFileSync(resolve(process.cwd(), "src/comprobante-print.js"), "utf8");

function renderDocument(type: string, itemCount: number) {
  const area = { className: "", innerHTML: "" };
  const window: Record<string, unknown> = {};
  runInNewContext(js, {
    window,
    document: { getElementById: () => area },
    Intl,
    Number,
    String,
    isFinite,
    setTimeout,
  });
  const renderComprobante = window.renderComprobante as (type: string, data: unknown) => void;
  renderComprobante(type, {
    items: Array.from({ length: itemCount }, (_, index) => ({
      code: String(index + 1), description: `Servicio ${index + 1}`, qty: 1,
      unit: "UN", unitPrice: 10, ivaPct: 21, lineTotal: 10,
    })),
    total: itemCount * 10,
    totals: { subtotal: itemCount * 10, iva: itemCount * 2.1, total: itemCount * 12.1 },
    cae: type === "factura" ? "123" : "",
    qrDataUrl: type === "factura" ? "data:image/png;base64,qr" : "",
  });
  return area;
}

describe("impresión monocroma de comprobantes", () => {
  it("aísla el comprobante del esquema oscuro del shell", () => {
    expect(css).toMatch(/#print-area\.cbt,\r?\n\s+#print-area\.cbt \*/);
    expect(css).toContain("color-scheme: light !important");
  });

  it("imprime papel blanco y texto negro sin fondos decorativos", () => {
    expect(css).toContain("color: #000 !important");
    expect(css).toContain("background-color: #fff !important");
    expect(css).toContain("background-image: none !important");
    expect(css).toContain(".band-right::before { display: none !important; }");
  });

  it("ancla el resumen y el pie de todos los comprobantes al final de la hoja", () => {
    expect(css).toContain("min-height: calc(100vh - 27mm)");
    expect(css).toContain("html, body { margin: 0 !important; padding: 0 !important;");
    expect(css).toContain("#print-area.cbt.document-end-pinned .document-end");
    expect(css).toContain("margin-top: auto");
    expect(css).toContain("break-inside: avoid");
    expect(js).toContain('<div class="document-end">');
    expect(js).toContain('(data.items || []).length <= 16');
    expect(js).toMatch(/var documentEnd =[\s\S]*documentSummaryBlock\(type, data\)[\s\S]*footBlock\(\)/);

    for (const type of ["factura", "remito", "pedido", "presupuesto", "recibo"]) {
      const singlePage = renderDocument(type, 1);
      expect(singlePage.className).toContain("document-end-pinned");
      expect(singlePage.innerHTML).toMatch(/document-end[\s\S]*class="foot"/);
    }

    for (const type of ["factura", "remito", "pedido", "presupuesto", "recibo"]) {
      const multiplePages = renderDocument(type, 17);
      expect(multiplePages.className).not.toContain("document-end-pinned");
    }
  });

  it("ubica cada total en el resumen inferior y conserva el QR solo en la factura", () => {
    const invoice = renderDocument("factura", 1);
    expect(invoice.innerHTML).toMatch(
      /class="document-summary with-authorization"[\s\S]*class="fiscal-authorization"[\s\S]*class="afip-cae"[\s\S]*class="totals"/,
    );
    expect(invoice.innerHTML.indexOf('class="totals"')).toBeGreaterThan(invoice.innerHTML.indexOf('class="afip-cae"'));

    for (const type of ["pedido", "presupuesto"]) {
      const document = renderDocument(type, 1);
      expect(document.innerHTML).toMatch(/document-end[\s\S]*document-summary totals-only[\s\S]*class="totals"/);
      expect(document.innerHTML).not.toContain('class="afip-cae"');
    }

    const receipt = renderDocument("recibo", 1);
    expect(receipt.innerHTML).toMatch(/document-summary totals-only[\s\S]*TOTAL RECIBIDO/);
    expect(receipt.innerHTML).not.toContain('class="amount"');

    const deliveryNote = renderDocument("remito", 1);
    expect(deliveryNote.innerHTML).not.toContain('class="document-summary');
    expect(deliveryNote.innerHTML).not.toContain('class="totals"');

    expect(css).toContain("grid-template-columns: minmax(0, 1fr) minmax(260px, .65fr)");
    expect(css).toContain(".cbt .document-summary.totals-only");
  });

  it("imprime la cotización USD → ARS y los componentes de kit como sub-líneas sin precio", () => {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, {
      window,
      document: { getElementById: () => area },
      Intl, Number, String, isFinite, setTimeout,
    });
    const renderComprobante = window.renderComprobante as (type: string, data: unknown) => void;

    renderComprobante("factura", {
      letter: "A", number: "0001-00058140", date: "2026-07-14",
      party: { name: "Cliente Demo", iva: "Responsable Inscripto" },
      notes: "",
      usdRate: 1510,
      items: [
        {
          code: "40174", description: "PC BARTHO SERIES RYZEN 5",
          qty: 1, unit: "UN", unitPrice: 497741.30, ivaPct: 10.5, lineTotal: 497741.30,
          components: [
            { code: "YD3400", description: "CPU AMD RYZEN 5 3400G", qty: 1 },
            { code: "A520M-A", description: "MB MSI AM4 A520M-A", qty: 1 },
          ],
        },
      ],
      totals: { subtotal: 497741.30, iva: 52262.84, total: 550004.14 },
    });

    // Cotización aparece en el bloque de notas del pie.
    expect(area.innerHTML).toContain('class="cotizacion"');
    expect(area.innerHTML).toContain("Cotización:");
    expect(area.innerHTML).toContain("1.510,00");

    // Cada componente sale como sub-línea con clase distintiva y sin celdas de precio.
    expect(area.innerHTML).toContain('class="kit-component"');
    expect(area.innerHTML).toContain("CPU AMD RYZEN 5 3400G");
    expect(area.innerHTML).toContain("MB MSI AM4 A520M-A");
    // El colspan agrupa las 3 columnas de precio (P.Unit, %IVA, Importe) para
    // que la sub-línea no muestre importe individual.
    expect(area.innerHTML).toMatch(/kit-component[\s\S]*colspan="3"/);
    // La línea principal del kit conserva su precio total (Intl.NumberFormat
    // usa NBSP U+00A0 entre el símbolo y el número).
    expect(area.innerHTML).toContain("$ 497.741,30");
  });

  it("consolida productos sueltos en un solo renglón valorizado y conserva el detalle sin precios", () => {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, {
      window,
      document: { getElementById: () => area },
      Intl, Number, String, isFinite, setTimeout,
    });
    const renderComprobante = window.renderComprobante as (type: string, data: unknown) => void;

    renderComprobante("factura", {
      letter: "A",
      party: { iva: "Responsable Inscripto" },
      consolidated: true,
      consolidatedLabel: "PC gaming completa",
      items: [
        { code: "CPU-1", description: "Procesador Ryzen", qty: 1, unitPrice: 199.12, ivaPct: 21 },
        { code: "MB-1", description: "Motherboard", qty: 1, unitPrice: 83.45, ivaPct: 21 },
      ],
      totals: { subtotal: 282.57, iva: 59.34, total: 341.91 },
    });

    const itemsTable = area.innerHTML.match(/<table class="items">[\s\S]*?<\/table>/)?.[0] || "";
    expect(itemsTable).toContain("PC gaming completa");
    expect(itemsTable).toContain("Procesador Ryzen");
    expect(itemsTable).toContain("Motherboard");
    expect(itemsTable.match(/class="kit-component"/g)).toHaveLength(2);
    expect(itemsTable.match(/282,57/g)).toHaveLength(2);
    expect(itemsTable).not.toContain("199,12");
    expect(itemsTable).not.toContain("83,45");
    expect(itemsTable).toMatch(/kit-component[\s\S]*colspan="3"/);
  });

  it("no discrimina IVA en facturas B ni en pedidos/presupuestos a clientes IVA exento", () => {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, {
      window,
      document: { getElementById: () => area },
      Intl, Number, String, isFinite, setTimeout,
    });
    const renderComprobante = window.renderComprobante as (type: string, data: unknown) => void;

    // Factura B a cliente Exento: ni la columna %IVA en los items ni las
    // filas Subtotal/IVA en los totales se muestran; el precio unitario y
    // el importe de cada renglón incluyen IVA.
    renderComprobante("factura", {
      letter: "B",
      number: "0001-00058140",
      date: "2026-10-14",
      party: { name: "Universidad Nacional del Comahue", iva: "Exento" },
      items: [
        { code: "A", description: "Item 21", qty: 1, unit: "UN", unitPrice: 100, ivaPct: 21, lineTotal: 100 },
      ],
      totals: { subtotal: 100, iva: 21, total: 121 },
    });

    const facturaTotals = area.innerHTML.match(/<div class="totals">[\s\S]*?<\/div>/)?.[0] || "";
    expect(facturaTotals).toContain("TOTAL");
    expect(facturaTotals).not.toContain("Subtotal");
    expect(facturaTotals).not.toContain(">IVA<");

    const itemsTable = area.innerHTML.match(/<table class="items">[\s\S]*?<\/table>/)?.[0] || "";
    expect(itemsTable).not.toContain("%IVA");
    expect(itemsTable).toContain("$ 121,00");

    // Pedido sin letra fiscal: el renderer decide por la condición IVA
    // del cliente y aplica el mismo criterio que para Factura B.
    const pedidoArea = { className: "", innerHTML: "" };
    const pedidoWindow: Record<string, unknown> = {};
    runInNewContext(js, {
      window: pedidoWindow,
      document: { getElementById: () => pedidoArea },
      Intl, Number, String, isFinite, setTimeout,
    });
    const renderPedido = pedidoWindow.renderComprobante as (type: string, data: unknown) => void;
    renderPedido("pedido", {
      number: "PED-00001", date: "2026-10-14",
      party: { name: "Cliente Exento SA", iva: "Exento" },
      items: [
        { code: "A", description: "Item 21", qty: 1, unit: "UN", unitPrice: 100, ivaPct: 21, lineTotal: 100 },
      ],
      totals: { subtotal: 100, iva: 21, total: 121 },
    });
    const pedidoTotals = pedidoArea.innerHTML.match(/<div class="totals">[\s\S]*?<\/div>/)?.[0] || "";
    expect(pedidoTotals).not.toContain("Subtotal");
    expect(pedidoTotals).not.toContain(">IVA<");
    expect(pedidoTotals).toContain("TOTAL");
    expect(pedidoArea.innerHTML).toContain("$ 121,00");
  });

  it("titula correctamente las notas de crédito y débito", () => {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, {
      window,
      document: { getElementById: () => area },
      Intl, Number, String, isFinite, setTimeout,
    });
    const renderComprobante = window.renderComprobante as (type: string, data: unknown) => void;
    renderComprobante("factura", {
      letter: "A", documentName: "NOTA DE CRÉDITO", number: "00001-00000002",
      items: [{ code: "AJ", description: "Anulación", qty: 1, unitPrice: 100, ivaPct: 21 }],
      totals: { subtotal: 100, iva: 21, total: 121 },
    });
    expect(area.innerHTML).toContain("NOTA DE CRÉDITO");
    expect(area.innerHTML).toContain('<span class="l">A</span>');
    expect(area.innerHTML).not.toContain('<div class="doc-name">FACTURA</div>');
  });

  it("imprime la nota de comisión con detalle costo/precio/diferencia y total de comisión", () => {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, {
      window,
      document: { getElementById: () => area },
      Intl, Number, String, isFinite, setTimeout,
    });
    const renderComprobante = window.renderComprobante as (type: string, data: unknown) => void;
    renderComprobante("comision", {
      number: "COM-00000001", date: "2026-07-17", invoiceNumber: "0001-00000002",
      party: { name: "Intermediario SA" }, ratePct: 10.5, baseAmount: 100, total: 10.5,
      items: [{ code: "A", description: "Uno", qty: 1, unitCost: 100, unitPrice: 200, diff: 100, commission: 10.5 }],
    });
    expect(area.innerHTML).toContain("NOTA DE COMISIÓN");
    expect(area.innerHTML).toContain("DOCUMENTO NO VÁLIDO COMO FACTURA");
    expect(area.innerHTML).toContain("Diferencia");
    expect(area.innerHTML).toContain("TOTAL COMISIÓN");
    expect(area.innerHTML).toContain("10,5%");
    expect(area.innerHTML).not.toContain('class="afip-cae"');
  });
});

describe("descripción larga por renglón", () => {
  function render(description: string) {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, { window, document: { getElementById: () => area }, Intl, Number, String, isFinite, setTimeout });
    (window.renderComprobante as (t: string, d: unknown) => void)("factura", {
      letter: "B",
      items: [{ code: "P16", description, qty: 1, unit: "UN", unitPrice: 100, ivaPct: 10.5, lineTotal: 100 }],
      totals: { subtotal: 100, iva: 10.5, total: 110.5 },
    });
    return area.innerHTML;
  }

  it("imprime la primera línea como producto y el resto como detalle", () => {
    const html = render("Notebook Lenovo ThinkPad P16 Gen 3\n- Procesador: Core Ultra 9\n- RAM: 96 GB <DDR5>");
    expect(html).toContain("Notebook Lenovo ThinkPad P16 Gen 3<div class=\"item-detail\">- Procesador: Core Ultra 9\n- RAM: 96 GB &lt;DDR5&gt;</div>");
  });

  it("sin detalle no agrega el bloque", () => {
    expect(render("Mouse óptico")).not.toContain("item-detail");
  });

  it("el detalle se imprime chico y respetando los saltos de línea", () => {
    expect(css).toMatch(/\.item-detail \{[^}]*white-space: pre-line/);
  });
});

describe("datos del receptor y cotización", () => {
  function render(data: Record<string, unknown>) {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, { window, document: { getElementById: () => area }, Intl, Number, String, isFinite, setTimeout });
    (window.renderComprobante as (t: string, d: unknown) => void)("factura", {
      letter: "B",
      items: [{ code: "1", description: "X", qty: 1, unit: "UN", unitPrice: 100, ivaPct: 10.5, lineTotal: 100 }],
      totals: { subtotal: 100, iva: 10.5, total: 110.5 },
      ...data,
    });
    return area.innerHTML;
  }

  it("imprime la condición de IVA legible aunque venga como fiscal_type crudo", () => {
    expect(render({ party: { name: "Cli", iva: "final" } })).toContain("Consumidor Final");
    expect(render({ party: { name: "Cli", iva: "exento" } })).toContain("Exento");
  });

  it("no imprime la cotización si no viene usdRate", () => {
    expect(render({ party: { name: "Cli" }, usdRate: 0 })).not.toContain("Cotización:");
  });
});

describe("nombre de archivo al exportar a PDF", () => {
  function load() {
    const area = { className: "", innerHTML: "" };
    const listeners: Record<string, () => void> = {};
    const window: Record<string, unknown> = {
      addEventListener: (name: string, fn: () => void) => { listeners[name] = fn; },
      removeEventListener: (name: string) => { delete listeners[name]; },
    };
    const document = { title: "Asimov - Factura", getElementById: () => area };
    runInNewContext(js, { window, document, Intl, Number, String, isFinite, setTimeout });
    return {
      document,
      listeners,
      fileName: window.comprobanteFileName as (t: string, d: unknown) => string,
      render: window.renderComprobante as (t: string, d: unknown) => void,
    };
  }

  it("arma tipo + letra + número + cliente + CUIT", () => {
    const { fileName } = load();
    expect(fileName("factura", {
      letter: "A", number: "0002-00000123",
      party: { name: "TRANSCLOR S A", cuit: "30-63769533-5" },
    })).toBe("Factura A 0002-00000123 - TRANSCLOR S A - 30637695335");
    expect(fileName("factura", {
      letter: "B", documentName: "NOTA DE CRÉDITO", number: "0001-00000002", party: { name: "Cli" },
    })).toBe("Nota de crédito B 0001-00000002 - Cli");
    expect(fileName("remito", { number: "R-0001", party: { name: "Cli", cuit: "20111111112" } }))
      .toBe("Remito R-0001 - Cli - 20111111112");
  });

  it("quita caracteres inválidos para nombres de archivo de Windows", () => {
    const { fileName } = load();
    const name = fileName("presupuesto", { number: "P/0001", party: { name: 'ACME: "Sur" <S.R.L.>' } });
    expect(name).not.toMatch(/[\/:*?"<>|]/);
    expect(name).toBe("Presupuesto P 0001 - ACME Sur S.R.L");
  });

  it("pone el nombre como título al imprimir y lo restaura al terminar", () => {
    const { document, listeners, render } = load();
    render("factura", {
      letter: "A", number: "0002-00000123", party: { name: "TRANSCLOR S A", cuit: "30637695335" },
      items: [{ code: "1", description: "X", qty: 1, unitPrice: 100, ivaPct: 21 }],
      totals: { subtotal: 100, iva: 21, total: 121 },
    });
    expect(document.title).toBe("Factura A 0002-00000123 - TRANSCLOR S A - 30637695335");
    listeners.afterprint();
    expect(document.title).toBe("Asimov - Factura");
  });
});

describe("salida del comprobante: impresora o PDF", () => {
  it("sin puente de PDF usa el diálogo de impresión del sistema", () => {
    let printed = 0;
    const window: Record<string, unknown> = { print: () => { printed += 1; } };
    runInNewContext(js, { window, document: { getElementById: () => null }, Intl, Number, String, isFinite, setTimeout });
    (window.outputComprobante as () => void)();
    expect(printed).toBe(1);
  });

  it("los formularios y el listado pasan por el selector en vez de window.print()", () => {
    for (const file of ["new-invoice.html", "new-quote.html", "new-sale-order.html", "shell.html"]) {
      const html = readFileSync(resolve(process.cwd(), "src", file), "utf8");
      expect(html).toContain("window.outputComprobante()");
    }
    for (const file of ["preload.ts", "new-invoice-preload.ts", "new-quote-preload.ts", "new-sale-order-preload.ts", "new-delivery-note-preload.ts", "new-receipt-preload.ts"]) {
      const src = readFileSync(resolve(process.cwd(), "src", file), "utf8");
      expect(src).toContain('ipcRenderer.invoke("print:save-pdf", name)');
    }
  });
});

describe("recibo: detalle de lo cobrado", () => {
  function renderRecibo(data: Record<string, unknown>) {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, { window, document: { getElementById: () => area }, Intl, Number, String, Math, isFinite, setTimeout });
    (window.renderComprobante as (type: string, data: unknown) => void)("recibo", data);
    return { area, window };
  }
  const data = {
    number: "REC-1", date: "10/12/2026", total: 1500.5,
    party: { name: "TRANSCLOR S A", cuit: "30-63769533-5" },
    invoices: [{ number: "A 0002-00000001", date: "2026-12-01", original: 2000, paid: 1500.5 }],
    payments: [
      { metodo: "transferencia", importe: 1000 },
      { metodo: "cheque", importe: 500.5, banco: "Banco Nación", referencia: "123", tipo: "Diferido", fecha: "2027-01-15" },
    ],
  };

  it("imprime el importe en letras, los comprobantes cancelados y los medios de pago", () => {
    const html = renderRecibo(data).area.innerHTML;
    expect(html).toContain("Pesos mil quinientos con 50/100");
    expect(html).toContain("CUIT:</span> 30-63769533-5");
    expect(html).toMatch(/Comprobantes cancelados[\s\S]*A 0002-00000001[\s\S]*01\/12\/2026/);
    expect(html).toMatch(/Forma de pago[\s\S]*Transferencia bancaria[\s\S]*Banco Nación · Nº 123 · Diferido · Vto\. 15\/01\/2027/);
    expect(html).toMatch(/TOTAL RECIBIDO[\s\S]*class="rc-sign"[\s\S]*class="foot"/);
  });

  it("escribe los importes en letras como en un recibo argentino", () => {
    const enLetras = renderRecibo(data).window.importeEnLetras as (n: number) => string;
    expect(enLetras(21)).toBe("Pesos veintiuno con 00/100");
    expect(enLetras(21000)).toBe("Pesos veintiún mil con 00/100");
    expect(enLetras(2000000)).toBe("Dos millones de pesos con 00/100");
    expect(enLetras(247940186.58)).toBe(
      "Pesos doscientos cuarenta y siete millones novecientos cuarenta mil ciento ochenta y seis con 58/100",
    );
  });

  it("el lienzo de impresión es claro aunque la ventana use el tema oscuro", () => {
    expect(css).toContain(":root { color-scheme: light !important; background: #fff !important; }");
  });
});

describe("recibo: correcciones de salida", () => {
  it("imputa el total a las facturas cuando el recibo guardado no trae lo cobrado por comprobante", () => {
    const area = { className: "", innerHTML: "" };
    const window: Record<string, unknown> = {};
    runInNewContext(js, { window, document: { getElementById: () => area }, Intl, Number, String, Math, isFinite, setTimeout });
    (window.renderComprobante as (type: string, data: unknown) => void)("recibo", {
      number: "REC-1", total: 1500, party: { name: "Cli" },
      invoices: [{ number: "A-1", original: 1000, paid: 0 }, { number: "A-2", original: 800, paid: 0 }],
    });
    const cells = area.innerHTML.replace(/ /g, " ");
    expect(cells).toMatch(/A-1[\s\S]*?\$ 1\.000,00<\/td><td class="r">\$ 1\.000,00<\/td><td class="r">\$ 0,00/);
    expect(cells).toMatch(/A-2[\s\S]*?\$ 800,00<\/td><td class="r">\$ 500,00<\/td><td class="r">\$ 300,00/);
  });

  it("exporta el PDF con la ventana en blanco para que los márgenes no salgan oscuros", () => {
    const src = readFileSync(resolve(process.cwd(), "src/ipc/app.ts"), "utf8");
    expect(src).toMatch(/setBackgroundColor\("#ffffff"\);\s*const pdf = await event\.sender\.printToPDF/);
    expect(src).toContain("window.setBackgroundColor(previousBackground)");
  });
});
