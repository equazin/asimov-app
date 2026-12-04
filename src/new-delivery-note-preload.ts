import { contextBridge, ipcRenderer } from "electron";

const api = {
  openClientSelection: () => {
    ipcRenderer.send("shell:open-client-selection", { contextId: "remito-cliente" });
  },
  onClientSelected: (cb: (data: { client: any; contextId: string }) => void) => {
    ipcRenderer.on("shell:client-selected", (_evt, data) => cb(data));
  },
  openProductSelection: (rowId: string) => {
    ipcRenderer.send("shell:open-product-selection", { rowId });
  },
  onProductSelected: (cb: (data: { product: any; rowId: string }) => void) => {
    ipcRenderer.on("shell:product-selected", (_evt, data) => cb(data));
  },
  saveDeliveryNote: (delivery: any) => {
    ipcRenderer.send("shell:delivery-note-saved", { delivery });
  },
  // Documentos entrelazados: traer una factura de venta del cliente
  listInvoicesForDeliveryNote: (clientId: string) =>
    ipcRenderer.invoke("db:doc-links:invoices-for-delivery-note", clientId),
  getSourceItems: (type: string, id: string) =>
    ipcRenderer.invoke("db:doc-links:source-items", type, id),
  cancel: () => {
    ipcRenderer.send("shell:delivery-note-saved", { delivery: null });
  },
};

contextBridge.exposeInMainWorld("asimovNewDeliveryNote", api);

// Exportar el comprobante a PDF con nombre sugerido (ver comprobante-print.js).
contextBridge.exposeInMainWorld("asimovPrint", {
  savePdf: (name: string) =>
    ipcRenderer.invoke("print:save-pdf", name) as Promise<{ ok: boolean; filePath?: string; cancelled?: boolean; error?: string }>,
});
export type AsimovNewDeliveryNoteApi = typeof api;
