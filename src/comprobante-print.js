/*
 * Renderer de comprobantes para impresión. Cada formulario define
 * window.getPrintData() devolviendo datos normalizados; este script arma el
 * membrete + cuerpo en #print-area y dispara la impresión (window.print()).
 *
 * Datos del emisor (Bartez) — única fuente de verdad para todos los membretes.
 */
(function () {
  "use strict";

  var LOGO = "bartez-logo.png"; // logo reversado (claro), para membretes con banda de color
  var LOGO_FACTURA = "bartez-logo-negro.png"; // logo horizontal alta-res (oscuro), membrete claro de factura

  var EMISOR = {
    nombre: "BARTEZ",
    sub: "de Andrés Benitez",
    dir: "9 de Julio 3418 · CP 2000 · Rosario · Santa Fe",
    web: "ventas@bartez.com.ar · www.bartez.com.ar",
    iva: "Responsable Inscripto",
    cuit: "20-21774424-6",
    iibb: "021-356720-2",
    inicio: "01/2019",
  };

  // Código AFIP asociado a cada letra fiscal (RG 100/98).
  var LETTER_CODE = { A: "COD 01", B: "COD 06", C: "COD 11", M: "COD 51" };

  var fmt = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2 });
  function money(n) { var v = Number(n); return fmt.format(isFinite(v) ? v : 0); }
  function num3(n) { var v = Number(n); return (isFinite(v) ? v : 0).toLocaleString("es-AR", { maximumFractionDigits: 3 }); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  // Descripción de un renglón: la primera línea es el producto; las siguientes
  // (si las hay) son el detalle técnico y se imprimen debajo en letra chica.
  function descHtml(text) {
    var lines = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
    var title = esc(lines.shift());
    var detail = lines.join("\n").replace(/^\s+|\s+$/g, "");
    return detail ? title + '<div class="item-detail">' + esc(detail) + "</div>" : title;
  }

  // Condición de IVA legible (clients.fiscal_type puede venir como "final",
  // "exento", "Responsable Inscripto"...). Misma normalización que ARCA.
  function ivaLabel(v) {
    var c = String(v == null ? "" : v).toLowerCase();
    if (!c.trim()) return "";
    if (c.indexOf("inscript") >= 0) return "Responsable Inscripto";
    if (c.indexOf("monotribut") >= 0) return "Monotributista";
    if (c.indexOf("exent") >= 0) return "Exento";
    if (c.indexOf("no responsable") >= 0) return "No Responsable";
    return "Consumidor Final";
  }

  function d(v, def) { v = String(v == null ? "" : v).trim(); return v || (def || ""); }

  // ---------- Cabecera común (dos columnas) ----------
  function emisorFiscal() {
    return "<b>" + EMISOR.nombre + "</b> — " + EMISOR.sub + "<br/>" + EMISOR.dir + "<br/>" + EMISOR.web;
  }
  function fullFiscalLine() {
    return "IVA: <b>" + EMISOR.iva + "</b> · CUIT: <b>" + EMISOR.cuit + "</b><br/>" +
           "IIBB: <b>" + EMISOR.iibb + "</b> · Inicio act.: <b>" + EMISOR.inicio + "</b>";
  }
  function bandLeft() {
    return (
      '<div class="band-left">' +
        '<img class="logo" src="' + LOGO_FACTURA + '" alt="Bartez" />' +
        '<div class="addr">' + emisorFiscal() + "</div>" +
      "</div>"
    );
  }
  /*
   * bandRight(opts):
   *   letter      — letra fiscal (A/B/C/M/X). Si está, dibuja la caja con código.
   *   docName     — título del comprobante (FACTURA / REMITO / …).
   *   docSub      — subtítulo bajo el título (opcional).
   *   badge       — HTML opcional (usado por remito para el "no válido como factura").
   *   numRows     — array de { k, v } → filas "Nº / Fecha / Vendedor / …".
   *   fiscalLine  — HTML con los datos fiscales del emisor (opcional).
   */
  function bandRight(opts) {
    var letterBox = "";
    if (opts.letter) {
      var code = LETTER_CODE[opts.letter] || "";
      letterBox =
        '<div class="letter-box"><span class="l">' + esc(opts.letter) + "</span>" +
        (code ? '<span class="c">' + esc(code) + "</span>" : "") +
        "</div>";
    }
    var badge = opts.badge ? "<div>" + opts.badge + "</div>" : "";
    var numRows = (opts.numRows || []).map(function (r) {
      return '<div><span class="k">' + esc(r.k) + "</span> <b>" + esc(r.v) + "</b></div>";
    }).join("");
    var fiscal = opts.fiscalLine ? '<div class="fiscal-line">' + opts.fiscalLine + "</div>" : "";
    return (
      '<div class="band-right">' +
        '<div class="top-row">' +
          letterBox +
          '<div class="doc-info">' +
            '<div class="doc-name">' + esc(opts.docName) + "</div>" +
            (opts.docSub ? '<div class="doc-sub">' + esc(opts.docSub) + "</div>" : "") +
            badge +
            (numRows ? '<div class="num-block">' + numRows + "</div>" : "") +
          "</div>" +
        "</div>" +
        fiscal +
      "</div>"
    );
  }
  function band(opts) {
    return '<div class="band">' + bandLeft() + bandRight(opts) + "</div>";
  }

  // ---------- Membretes por tipo ----------
  function mbFactura(data) {
    return band({
      letter: d(data.letter, "X"),
      docName: d(data.documentName, "FACTURA"),
      numRows: [
        { k: "Nº", v: data.number },
        { k: "Fecha", v: data.date },
      ],
      fiscalLine: fullFiscalLine(),
    });
  }
  function mbPedido(data) {
    return band({
      docName: "PEDIDO",
      docSub: "Nota de venta",
      numRows: [
        { k: "Nº", v: data.number },
        { k: "Fecha", v: data.date },
        { k: "Vendedor", v: d(data.vendedor, "—") },
      ],
      fiscalLine: fullFiscalLine(),
    });
  }
  function mbPresupuesto(data) {
    return band({
      docName: "PRESUPUESTO",
      docSub: "Cotización",
      numRows: [
        { k: "Nº", v: data.number },
        { k: "Fecha", v: data.date },
        { k: "Validez", v: d(data.validez, "15 días") },
      ],
      fiscalLine: fullFiscalLine(),
    });
  }
  function mbRemito(data) {
    return band({
      docName: "REMITO",
      badge: '<span class="badge-nofac">DOCUMENTO NO VÁLIDO COMO FACTURA</span>',
      numRows: [
        { k: "Nº", v: data.number },
        { k: "Fecha", v: data.date },
        { k: "Transporte", v: d(data.transporte, "—") },
      ],
      fiscalLine: fullFiscalLine(),
    });
  }
  function mbRecibo(data) {
    return band({
      docName: "RECIBO",
      numRows: [
        { k: "Nº", v: data.number },
        { k: "Fecha", v: data.date },
      ],
      fiscalLine: fullFiscalLine(),
    });
  }
  function mbComision(data) {
    return band({
      docName: "NOTA DE COMISIÓN",
      docSub: "Documento no fiscal",
      badge: '<span class="badge-nofac">DOCUMENTO NO VÁLIDO COMO FACTURA</span>',
      numRows: [
        { k: "Nº", v: data.number },
        { k: "Fecha", v: data.date },
        { k: "Factura", v: d(data.invoiceNumber, "—") },
      ],
      fiscalLine: fullFiscalLine(),
    });
  }

  // ---------- Destinatario ----------
  function partyBlock(data) {
    var p = data.party || {};
    if (!p.name) return "";
    return (
      '<div class="party">' +
        '<div class="full"><span class="k">Sr./es:</span> <b>' + esc(p.name) + "</b></div>" +
        (p.address ? '<div><span class="k">Domicilio:</span> ' + esc(p.address) + "</div>" : "<div></div>") +
        (p.cuit ? '<div><span class="k">CUIT:</span> ' + esc(p.cuit) + "</div>" : "<div></div>") +
        (p.iva ? '<div><span class="k">IVA:</span> ' + esc(ivaLabel(p.iva)) + "</div>" : "<div></div>") +
        (data.condVenta ? '<div><span class="k">Cond. venta:</span> ' + esc(data.condVenta) + "</div>" : "<div></div>") +
      "</div>"
    );
  }

  // ---------- Tabla de ítems: nota de comisión ----------
  // Detalle del cálculo por línea: costo, precio, diferencia y comisión. La
  // comisión de cada línea es tasa% × (precio − costo) × cantidad.
  function comisionItemsTable(data) {
    var items = data.items || [];
    if (!items.length) return "";
    var head =
      "<thead><tr>" +
      "<th>Código</th><th>Descripción</th><th class=\"c\">Cant.</th>" +
      "<th class=\"r\">Costo</th><th class=\"r\">Precio</th><th class=\"r\">Diferencia</th><th class=\"r\">Comisión</th>" +
      "</tr></thead>";
    var body = items.map(function (it) {
      return (
        "<tr>" +
        "<td>" + esc(it.code || "") + "</td>" +
        "<td>" + esc(it.description || "") + "</td>" +
        '<td class="c">' + num3(it.qty) + "</td>" +
        '<td class="r">' + money(it.unitCost) + "</td>" +
        '<td class="r">' + money(it.unitPrice) + "</td>" +
        '<td class="r">' + money(it.diff) + "</td>" +
        '<td class="r">' + money(it.commission) + "</td>" +
        "</tr>"
      );
    }).join("");
    return '<table class="items">' + head + "<tbody>" + body + "</tbody></table>";
  }

  // ---------- Discriminación de IVA ----------
  // En Argentina la Factura A discrimina IVA (precios netos + IVA aparte);
  // la Factura B/C no (precios con IVA incluido en cada renglón, sin fila de
  // IVA en los totales). Para pedidos y presupuestos — que no tienen letra —
  // decidimos por la condición IVA del cliente: sólo "Responsable Inscripto"
  // discrimina; Exento, Monotributo, Consumidor Final o No Responsable no.
  function shouldDiscriminateIva(data) {
    if (data && data.letter) {
      var L = String(data.letter).toUpperCase();
      return L === "A" || L === "M";
    }
    var iva = String((data && data.party && data.party.iva) || "").toLowerCase();
    if (!iva) return false;
    if (iva.indexOf("no inscripto") >= 0 || iva.indexOf("no responsable") >= 0) return false;
    if (iva.indexOf("exento") >= 0 || iva.indexOf("monotrib") >= 0 || iva.indexOf("consumidor") >= 0) return false;
    if (iva.indexOf("inscripto") >= 0) return true;
    return false;
  }
  function round2(n) { var v = Number(n); return isFinite(v) ? Math.round(v * 100) / 100 : 0; }

  // ---------- Tabla de ítems ----------
  function itemsTable(type, data) {
    if (type === "comision") return comisionItemsTable(data);
    var items = data.items || [];
    if (!items.length) return "";
    var withPrices = type !== "remito";
    var discrimina = withPrices ? shouldDiscriminateIva(data) : true;
    var head =
      "<thead><tr>" +
      "<th>Código</th><th>Descripción</th><th class=\"c\">Cant.</th>" +
      (withPrices
        ? ("<th class=\"r\">P. Unit.</th>" + (discrimina ? "<th class=\"c\">%IVA</th>" : "") + "<th class=\"r\">Importe</th>")
        : "<th class=\"c\">U.M.</th>") +
      "</tr></thead>";

    // Modo consolidado: un solo renglón principal con la descripción provista y
    // el importe único (neto si discrimina, con IVA incluido si no), y todos
    // los ítems reales como sub-líneas informativas sin precio individual.
    if (withPrices && data.consolidated && items.length > 0) {
      var t = data.totals || {};
      var mainAmount;
      if (discrimina) {
        mainAmount = Number(t.subtotal != null ? t.subtotal : items.reduce(function (acc, it) {
          return acc + Number(it.qty || 0) * Number(it.unitPrice || 0);
        }, 0));
      } else {
        mainAmount = Number(t.total != null ? t.total : items.reduce(function (acc, it) {
          var pct = Number(it.ivaPct) || 0;
          return acc + Number(it.qty || 0) * Number(it.unitPrice || 0) * (1 + pct / 100);
        }, 0));
      }
      var label = String(data.consolidatedLabel || "Equipo armado");
      var mainRow =
        "<tr>" +
        "<td>—</td>" +
        "<td>" + esc(label) + "</td>" +
        '<td class="c">1</td>' +
        '<td class="r">' + money(mainAmount) + "</td>" +
        (discrimina ? '<td class="c">—</td>' : "") +
        '<td class="r">' + money(mainAmount) + "</td>" +
        "</tr>";
      var consolidatedCols = discrimina ? 3 : 2;
      var subRows = items.map(function (it) {
        return (
          '<tr class="kit-component">' +
          '<td class="kit-comp-code">' + esc(it.code || "") + "</td>" +
          '<td class="kit-comp-desc">' + descHtml(it.description) + "</td>" +
          '<td class="c">' + num3(it.qty) + "</td>" +
          '<td colspan="' + consolidatedCols + '"></td>' +
          "</tr>"
        );
      }).join("");
      return '<table class="items">' + head + "<tbody>" + mainRow + subRows + "</tbody></table>";
    }

    var body = items.map(function (it) {
      var ivaPct = Number(it.ivaPct) || 0;
      var ivaMul = discrimina ? 1 : (1 + ivaPct / 100);
      var unitPriceShown = withPrices ? round2(Number(it.unitPrice) * ivaMul) : 0;
      var lineBase = withPrices ? (it.lineTotal != null ? Number(it.lineTotal) : (Number(it.qty) * Number(it.unitPrice))) : 0;
      var lineShown = round2(lineBase * ivaMul);
      var mainRow =
        "<tr>" +
        "<td>" + esc(it.code) + "</td>" +
        "<td>" + descHtml(it.description) + "</td>" +
        '<td class="c">' + num3(it.qty) + "</td>" +
        (withPrices
          ? ('<td class="r">' + money(unitPriceShown) + "</td>" +
             (discrimina ? '<td class="c">' + esc(it.ivaPct) + "</td>" : "") +
             '<td class="r">' + money(lineShown) + "</td>")
          : '<td class="c">' + esc(d(it.unit, "UN")) + "</td>") +
        "</tr>";
      // Sub-líneas informativas de un kit: cantidad + descripción del componente
      // con el resto de las columnas vacías (sin precio unitario, sin importe).
      var subRows = "";
      if (Array.isArray(it.components) && it.components.length > 0) {
        var extraCols = withPrices ? (discrimina ? 3 : 2) : 1;
        subRows = it.components.map(function (c) {
          return (
            '<tr class="kit-component">' +
            '<td class="kit-comp-code">' + esc(c.code || "") + "</td>" +
            '<td class="kit-comp-desc">' + esc(c.description || "") + "</td>" +
            '<td class="c">' + num3(c.qty) + "</td>" +
            '<td colspan="' + extraCols + '"></td>' +
            "</tr>"
          );
        }).join("");
      }
      return mainRow + subRows;
    }).join("");
    return '<table class="items">' + head + "<tbody>" + body + "</tbody></table>";
  }

  // ---------- Totales ----------
  function totalsBlock(type, data) {
    if (type === "remito") return "";
    if (type === "recibo") {
      return '<div class="totals"><table>' +
        '<tr class="grand"><td class="k">TOTAL RECIBIDO</td><td class="v">' + money(data.total) + "</td></tr>" +
        "</table></div>";
    }
    if (type === "comision") {
      var rate = Number(data.ratePct);
      var rateHtml = isFinite(rate) && rate > 0
        ? '<tr><td class="k">Tasa aplicada</td><td class="v">' + rate.toLocaleString("es-AR", { maximumFractionDigits: 2 }) + "%</td></tr>"
        : "";
      return '<div class="totals"><table>' +
        (data.baseAmount != null ? '<tr><td class="k">Base (precio − costo)</td><td class="v">' + money(data.baseAmount) + "</td></tr>" : "") +
        rateHtml +
        '<tr class="grand"><td class="k">TOTAL COMISIÓN</td><td class="v">' + money(data.total) + "</td></tr>" +
        "</table></div>";
    }
    var t = data.totals || {};
    var discrimina = shouldDiscriminateIva(data);
    var rows = "";
    if (discrimina) {
      if (t.subtotal != null) rows += '<tr><td class="k">Subtotal</td><td class="v">' + money(t.subtotal) + "</td></tr>";
      if (t.iva != null) rows += '<tr><td class="k">IVA</td><td class="v">' + money(t.iva) + "</td></tr>";
    }
    if (t.perc) rows += '<tr><td class="k">Percep. IIBB</td><td class="v">' + money(t.perc) + "</td></tr>";
    rows += '<tr class="grand"><td class="k">TOTAL</td><td class="v">' + money(t.total) + "</td></tr>";
    return '<div class="totals"><table>' + rows + "</table></div>";
  }

  function notesBlock(data) {
    var cotiz = Number(data.usdRate);
    var cotizHtml = isFinite(cotiz) && cotiz > 0
      ? '<div class="cotizacion"><b>Cotización:</b> ' + cotiz.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "</div>"
      : "";
    var obs = data.notes ? "Observaciones: " + esc(data.notes) : "";
    return '<div class="notes">' + cotizHtml + obs + "</div>";
  }
  function footBlock() {
    return '<div class="foot"><span>' + EMISOR.nombre + " — " + EMISOR.sub + "</span><span>Impreso por Asimov ERP</span></div>";
  }

  // Bloque CAE + QR de AFIP (RG 4892). Solo se muestra si la factura fue autorizada.
  function caeBlock(data) {
    if (!data || !data.cae) return "";
    var qr = data.qrDataUrl
      ? '<img class="afip-qr" src="' + esc(data.qrDataUrl) + '" alt="QR AFIP" />'
      : "";
    return '<div class="afip-cae">' +
      qr +
      '<div class="afip-data">' +
      '<div><strong>CAE N°:</strong> ' + esc(data.cae) + "</div>" +
      '<div><strong>Vencimiento CAE:</strong> ' + esc(data.caeExpiration || "") + "</div>" +
      '<div class="afip-status">Comprobante autorizado por AFIP/ARCA</div>' +
      "</div></div>";
  }

  // ---------- Recibo: importe en letras, comprobantes cancelados y medios de pago ----------
  var UNIDADES = ["", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez",
    "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte",
    "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
  var DECENAS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
  var CENTENAS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];
  function hastaMil(n) {
    if (n === 100) return "cien";
    var c = Math.floor(n / 100), r = n % 100, out = [];
    if (c) out.push(CENTENAS[c]);
    if (r < 30) { if (r) out.push(UNIDADES[r]); }
    else { var u = r % 10; out.push(DECENAS[Math.floor(r / 10)] + (u ? " y " + UNIDADES[u] : "")); }
    return out.join(" ");
  }
  // "uno" se apocopa delante de "mil" y "millones": "veintiún mil", "un millón".
  function apocopar(t) { return t.replace(/veintiuno$/, "veintiún").replace(/uno$/, "un"); }
  function enteroEnLetras(n) {
    if (n === 0) return "cero";
    var millones = Math.floor(n / 1e6), miles = Math.floor((n % 1e6) / 1000), resto = n % 1000, out = [];
    if (millones) out.push(millones === 1 ? "un millón" : apocopar(enteroEnLetras(millones)) + " millones");
    if (miles) out.push(miles === 1 ? "mil" : apocopar(hastaMil(miles)) + " mil");
    if (resto) out.push(hastaMil(resto));
    return out.join(" ");
  }
  /**
   * @param {number} amount importe en pesos
   * @returns {string} p. ej. "Pesos un mil doscientos con 50/100"
   */
  window.importeEnLetras = function (amount) {
    var v = Math.round(Math.abs(Number(amount) || 0) * 100);
    var entero = Math.floor(v / 100), cent = v % 100;
    var texto = enteroEnLetras(entero);
    // "un millón de pesos": los millones redondos llevan "de".
    var de = entero >= 1e6 && entero % 1e6 === 0 ? " de pesos" : "";
    return (de ? capitalize(texto) + de : "Pesos " + texto) + " con " + (cent < 10 ? "0" : "") + cent + "/100";
  };

  var METODO_LABEL = { efectivo: "Efectivo", transferencia: "Transferencia bancaria", cheque: "Cheque", tarjeta: "Tarjeta", otros: "Otros" };
  function shortDate(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ""));
    return m ? m[3] + "/" + m[2] + "/" + m[1] : String(v || "");
  }
  function paymentDetail(p) {
    var parts = [];
    if (p.banco) parts.push(p.banco);
    if (p.referencia) parts.push("Nº " + p.referencia);
    if (p.tipo) parts.push(p.tipo);
    if (p.fecha) parts.push((p.metodo === "cheque" ? "Vto. " : "") + shortDate(p.fecha));
    return parts.join(" · ");
  }
  function reciboRows(data) { return (data.invoices || []).length + (data.payments || []).length; }
  // Recibos guardados sin el importe cobrado por factura (quedó en 0): se
  // imputa el total recibido a los comprobantes en orden, hasta su importe.
  function reciboInvoices(data) {
    var invoices = data.invoices || [];
    var total = Number(data.total) || 0;
    var cobrado = invoices.reduce(function (acc, f) { return acc + (Number(f.paid) || 0); }, 0);
    if (!invoices.length || cobrado > 0 || total <= 0) return invoices;
    var resto = total;
    return invoices.map(function (f, i) {
      var original = Number(f.original) || 0;
      var ultimo = i === invoices.length - 1;
      var paid = round2(original > 0 && !ultimo ? Math.min(original, resto) : resto);
      resto = round2(resto - paid);
      return { number: f.number, date: f.date, original: original, paid: paid };
    });
  }
  function reciboBody(data) {
    var p = data.party || {};
    var invoices = reciboInvoices(data);
    var payments = data.payments || [];
    var concepto = d(data.notes, "cancelación de los comprobantes detallados");
    var html =
      '<div class="rc-statement">' +
        "Recibimos de <b>" + esc(d(p.name, "—")) + "</b> la suma de <b>" + esc(window.importeEnLetras(data.total)) + "</b> " +
        "(" + money(data.total) + "), en concepto de: " + esc(concepto.replace(/^En concepto de:?\s*/i, "")) +
      "</div>";
    if (invoices.length) {
      var saldoTotal = 0;
      var invRows = invoices.map(function (f) {
        var original = Number(f.original) || 0, paid = Number(f.paid) || 0;
        var saldo = Math.max(0, round2(original - paid));
        saldoTotal += saldo;
        return "<tr><td>" + esc(d(f.number, "—")) + "</td>" +
          '<td class="c">' + esc(f.date ? shortDate(f.date) : "—") + "</td>" +
          '<td class="r">' + (original ? money(original) : "—") + "</td>" +
          '<td class="r">' + money(paid) + "</td>" +
          '<td class="r">' + (original ? money(saldo) : "—") + "</td></tr>";
      }).join("");
      html += '<div class="rc-section">Comprobantes cancelados</div>' +
        '<table class="items"><thead><tr><th>Comprobante</th><th class="c">Fecha</th><th class="r">Importe</th>' +
        '<th class="r">Cobrado</th><th class="r">Saldo</th></tr></thead><tbody>' + invRows + "</tbody></table>";
    }
    if (payments.length) {
      var payRows = payments.map(function (m) {
        return "<tr><td>" + esc(METODO_LABEL[m.metodo] || d(m.metodo, "—")) + "</td>" +
          "<td>" + esc(paymentDetail(m)) + "</td>" +
          '<td class="r">' + money(m.importe) + "</td></tr>";
      }).join("");
      html += '<div class="rc-section">Forma de pago</div>' +
        '<table class="items"><thead><tr><th>Medio</th><th>Detalle</th><th class="r">Importe</th></tr></thead>' +
        "<tbody>" + payRows + "</tbody></table>";
    }
    return html;
  }
  function signatureBlock() {
    return '<div class="rc-sign"><div><span>Firma</span></div><div><span>Aclaración</span></div></div>';
  }

  function documentSummaryBlock(type, data) {
    var authorization = type === "factura" ? caeBlock(data) : "";
    var totals = totalsBlock(type, data);
    if (!authorization && !totals) return "";
    return '<div class="document-summary ' + (authorization ? "with-authorization" : "totals-only") + '">' +
      (authorization ? '<div class="fiscal-authorization">' + authorization + "</div>" : "") +
      totals +
      "</div>";
  }

  var MEMBRETE = { factura: mbFactura, pedido: mbPedido, presupuesto: mbPresupuesto, remito: mbRemito, recibo: mbRecibo, comision: mbComision };

  // ---------- Nombre del archivo al exportar a PDF ----------
  // El diálogo de impresión ("Microsoft Print to PDF" / "Guardar como PDF")
  // propone como nombre de archivo el título de la página. Lo armamos con
  // tipo + número + cliente + CUIT, p. ej.
  //   "Factura A 0002-00000123 - TRANSCLOR S A - 30637695335"
  var FILE_DOC_NAME = { pedido: "Pedido", presupuesto: "Presupuesto", remito: "Remito", recibo: "Recibo", comision: "Nota de comision" };
  var MAX_FILE_PARTY = 60;

  function fileSafe(s) {
    return String(s == null ? "" : s)
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s.]+|[\s.]+$/g, "");
  }
  function capitalize(s) {
    s = String(s || "").toLowerCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /**
   * @param {string} type  factura | pedido | presupuesto | remito | recibo | comision
   * @param {{ number?: string, letter?: string, documentName?: string, party?: { name?: string, cuit?: string } }} data
   * @returns {string} nombre de archivo sugerido, sin extensión
   */
  window.comprobanteFileName = function (type, data) {
    data = data || {};
    var party = data.party || {};
    var docName = type === "factura" || !FILE_DOC_NAME[type]
      ? capitalize(d(data.documentName, "FACTURA")) + (data.letter ? " " + String(data.letter).toUpperCase() : "")
      : FILE_DOC_NAME[type];
    var head = fileSafe(docName + " " + d(data.number));
    var name = fileSafe(party.name).slice(0, MAX_FILE_PARTY).replace(/\s+$/, "");
    var cuit = String(party.cuit == null ? "" : party.cuit).replace(/\D/g, "");
    return [head, name, cuit].filter(function (part) { return !!part; }).join(" - ");
  };

  // Pone el nombre sugerido como título mientras dura la impresión y restaura
  // el título original al cerrar el diálogo.
  var originalTitle = null;
  function restorePrintTitle() {
    if (originalTitle === null) return;
    document.title = originalTitle;
    originalTitle = null;
    if (typeof window.removeEventListener === "function") window.removeEventListener("afterprint", restorePrintTitle);
  }
  function applyPrintTitle(type, data) {
    var name = window.comprobanteFileName(type, data);
    if (!name) return;
    if (originalTitle === null) {
      originalTitle = document.title;
      if (typeof window.addEventListener === "function") window.addEventListener("afterprint", restorePrintTitle);
    }
    document.title = name;
  }

  window.renderComprobante = function (type, data) {
    var area = document.getElementById("print-area");
    if (!area) return;
    applyPrintTitle(type, data);
    var mb = MEMBRETE[type] || mbFactura;
    var isRecibo = type === "recibo";
    var documentEnd =
      '<div class="document-end">' +
        documentSummaryBlock(type, data) +
        // El recibo ya dice el concepto en el cuerpo; cierra con firma y aclaración.
        (isRecibo ? signatureBlock() : notesBlock(data)) +
        footBlock() +
      "</div>";
    // En comprobantes de una hoja, el resumen y el pie quedan anclados al margen
    // inferior. A partir de 17 renglones se conserva el flujo multipágina para
    // no superponer el cierre ni recortar contenido cuando una fila ocupa más alto.
    var pinDocumentEnd = (data.items || []).length <= 16 && (!isRecibo || reciboRows(data) <= 16);
    area.className = "cbt mb-" + type + (pinDocumentEnd ? " document-end-pinned" : "");
    area.innerHTML =
      mb(data) +
      partyBlock(data) +
      (isRecibo ? reciboBody(data) : itemsTable(type, data)) +
      documentEnd;
  };

  window.printComprobante = function (type) {
    if (typeof window.getPrintData !== "function") {
      alert("Impresión no disponible en este documento.");
      return;
    }
    var data = window.getPrintData();
    if (!data) return; // getPrintData ya avisó qué falta
    window.renderComprobante(type, data);
    setTimeout(function () { window.outputComprobante(); }, 40);
  };

  // ---------- Salida: impresora o PDF ----------
  // El diálogo de "Microsoft Print to PDF" no deja prefijar el nombre del
  // archivo, así que el PDF lo genera el proceso principal (print:save-pdf)
  // con su propio "Guardar como" y el nombre de comprobanteFileName().
  var CHOOSER_ID = "cbt-output-chooser";

  function closeChooser() {
    var el = document.getElementById(CHOOSER_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
    document.removeEventListener("keydown", onChooserKey, true);
  }
  function onChooserKey(e) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelOutput(); }
  }
  function cancelOutput() { closeChooser(); restorePrintTitle(); }
  function savePdf() {
    closeChooser();
    window.asimovPrint.savePdf(document.title).then(function (res) {
      restorePrintTitle();
      if (res && !res.ok && !res.cancelled) alert(res.error || "No se pudo generar el PDF.");
    }).catch(function (err) {
      restorePrintTitle();
      alert((err && err.message) || "No se pudo generar el PDF.");
    });
  }
  function chooserButton(label, primary, onClick) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText =
      "padding:10px 18px;border-radius:6px;font:600 13px system-ui,sans-serif;cursor:pointer;" +
      (primary
        ? "background:#2f7fe0;color:#fff;border:1px solid #2f7fe0;"
        : "background:transparent;color:#e6e9ef;border:1px solid #4a5160;");
    b.addEventListener("click", onClick);
    return b;
  }

  window.outputComprobante = function () {
    // Sin puente al proceso principal (ventana sin preload de impresión) se
    // conserva el comportamiento anterior: diálogo de impresión del sistema.
    if (!window.asimovPrint || typeof window.asimovPrint.savePdf !== "function") {
      window.print();
      return;
    }
    closeChooser();
    var overlay = document.createElement("div");
    overlay.id = CHOOSER_ID;
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);";
    var box = document.createElement("div");
    box.style.cssText =
      "background:#1b1f27;border:1px solid #333a47;border-radius:10px;padding:20px 22px;min-width:320px;" +
      "max-width:520px;color:#e6e9ef;font:13px system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.5);";
    var title = document.createElement("div");
    title.textContent = "¿Cómo querés sacar el comprobante?";
    title.style.cssText = "font-weight:700;font-size:14px;margin-bottom:6px;";
    var name = document.createElement("div");
    name.textContent = document.title + ".pdf";
    name.style.cssText = "color:#9aa3b2;font-size:12px;margin-bottom:16px;word-break:break-word;";
    var row = document.createElement("div");
    row.style.cssText = "display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;";
    var btnCancel = chooserButton("Cancelar", false, cancelOutput);
    var btnPrint = chooserButton("Imprimir", false, function () { closeChooser(); window.print(); });
    var btnPdf = chooserButton("Guardar PDF", true, savePdf);
    row.appendChild(btnCancel);
    row.appendChild(btnPrint);
    row.appendChild(btnPdf);
    box.appendChild(title);
    box.appendChild(name);
    box.appendChild(row);
    overlay.appendChild(box);
    overlay.addEventListener("click", function (e) { if (e.target === overlay) cancelOutput(); });
    document.body.appendChild(overlay);
    document.addEventListener("keydown", onChooserKey, true);
    btnPdf.focus();
  };
})();
