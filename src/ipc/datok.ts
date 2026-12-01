/**
 * Handlers IPC de Datok. `datok:save-key` requiere admin. `datok:ficha-empresa`
 * es público (misma semántica que `afip:padron`) para que cualquier usuario
 * pueda autocompletar un cliente nuevo desde el CUIT.
 */
import { ipcMain } from "electron";
import {
  getDatokConfig,
  saveDatokApiKey,
  fichaEmpresa,
  testDatokConnection,
} from "../datok-service";
import { DENY_ADMIN, makeIsAdmin, safeStr, type IpcDeps } from "./shared";

export function registerDatokIpc(deps: IpcDeps): void {
  const isAdmin = makeIsAdmin(deps);

  ipcMain.handle("datok:status", () => {
    try {
      return { ok: true, data: { ...getDatokConfig(), canConfigure: isAdmin() } };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("datok:save-key", (_event, raw: unknown) => {
    if (!isAdmin()) return DENY_ADMIN;
    try {
      const apiKey = safeStr(raw, 200);
      return saveDatokApiKey(apiKey);
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("datok:test", async () => {
    if (!isAdmin()) return DENY_ADMIN;
    try {
      return { ok: true, data: await testDatokConnection() };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("datok:ficha-empresa", async (_event, cuit: unknown) => {
    try {
      return { ok: true, data: await fichaEmpresa(safeStr(cuit, 20)) };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}
