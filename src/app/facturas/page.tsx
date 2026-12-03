"use client";

import { useCallback, useEffect, useState } from "react";
import Card from "@/components/ui/Card";
import VisorPdf from "@/components/VisorPdf";
import { th, td, trHover } from "@/components/ui/styles";
import { formatearFechaHora, formatearMoneda } from "@/lib/formato";

type Factura = {
  id: number;
  ventaId: number | null;
  cbteTipo: number;
  puntoVenta: number;
  numero: number;
  fecha: string;
  cae: string;
  docTipo: number;
  docNro: string;
  receptorNombre: string;
  total: number;
  usuarioNombre: string;
  createdAt: string;
  facturaAnuladaId: number | null;
  notaCredito: { id: number; puntoVenta: number; numero: number } | null;
};

const NOMBRES: Record<number, string> = { 1: "Factura A", 6: "Factura B", 3: "Nota de crédito A", 8: "Nota de crédito B" };
const numero = (puntoVenta: number, nro: number) => `${String(puntoVenta).padStart(5, "0")}-${String(nro).padStart(8, "0")}`;

export default function FacturasPage() {
  const [facturas, setFacturas] = useState<Factura[] | null>(null);
  const [configurado, setConfigurado] = useState(true);
  const [rol, setRol] = useState<string | null>(null);
  const [anulandoId, setAnulandoId] = useState<number | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [viendo, setViendo] = useState<{ id: number; titulo: string } | null>(null);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/facturas", { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setMensaje({ tipo: "error", texto: data?.error || "No se pudieron cargar las facturas" });
      setFacturas([]);
      return;
    }
    setFacturas(data.facturas);
    setConfigurado(data.configurado);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial del estado remoto
    cargar();
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setRol(data?.rol ?? null))
      .catch(() => setRol(null));
  }, [cargar]);

  async function anular(factura: Factura) {
    const nombre = `${NOMBRES[factura.cbteTipo]} ${numero(factura.puntoVenta, factura.numero)}`;
    if (!confirm(`¿Anular la ${nombre} de $${formatearMoneda(factura.total)}?\n\nSe emite en ARCA una nota de crédito por el mismo importe. No se puede deshacer.`)) return;
    setAnulandoId(factura.id);
    setMensaje(null);
    try {
      const res = await fetch(`/api/facturas/${factura.id}/anular`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "No se pudo anular la factura");
      setMensaje({ tipo: "ok", texto: `${nombre} anulada con la nota de crédito ${numero(data.puntoVenta, data.numero)}.` });
      await cargar();
    } catch (err) {
      setMensaje({ tipo: "error", texto: err instanceof Error ? err.message : "No se pudo anular la factura" });
    } finally {
      setAnulandoId(null);
    }
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">Facturas electrónicas</h1>
        <p className="mt-1 text-sm text-neutral-500">Para facturar una venta, andá a Ventas y tocá &quot;Facturar&quot; en la venta cobrada.</p>
      </div>

      {viendo && (
        <VisorPdf
          url={`/api/facturas/${viendo.id}/pdf`}
          ticketUrl={`/api/facturas/${viendo.id}/imprimir`}
          titulo={viendo.titulo}
          onCerrar={() => setViendo(null)}
        />
      )}

      {!configurado && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          La conexión con ARCA todavía no está configurada en el servidor.
        </div>
      )}
      {mensaje && (
        <div className={`rounded-lg border px-3 py-2 text-sm ${mensaje.tipo === "ok" ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-red-300 bg-red-50 text-red-700"}`}>
          {mensaje.texto}
        </div>
      )}

      <Card>
        {facturas == null ? (
          <div className="p-4 text-sm text-neutral-500">Cargando...</div>
        ) : facturas.length === 0 ? (
          <div className="p-4 text-sm text-neutral-500">Todavía no hay facturas emitidas.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Fecha</th>
                  <th className={th}>Comprobante</th>
                  <th className={th}>Cliente</th>
                  <th className={th}>Total</th>
                  <th className={th}>Emitió</th>
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {facturas.map((f) => {
                  const esNota = f.cbteTipo === 3 || f.cbteTipo === 8;
                  return (
                    <tr key={f.id} className={trHover}>
                      <td className={td}>{formatearFechaHora(f.createdAt)}</td>
                      <td className={td}>
                        <div className={`font-medium ${esNota ? "text-red-600" : ""}`}>{NOMBRES[f.cbteTipo]}</div>
                        <div className="text-xs text-neutral-500">{numero(f.puntoVenta, f.numero)}{f.ventaId ? ` · Venta #${f.ventaId}` : ""}</div>
                        {f.notaCredito && (
                          <div className="text-xs font-medium text-red-600">Anulada (NC {numero(f.notaCredito.puntoVenta, f.notaCredito.numero)})</div>
                        )}
                      </td>
                      <td className={td}>
                        <div>{f.receptorNombre}</div>
                        {f.docTipo !== 99 && <div className="text-xs text-neutral-500">{f.docTipo === 80 ? "CUIT" : "DNI"} {f.docNro}</div>}
                      </td>
                      <td className={`${td} font-semibold ${esNota ? "text-red-600" : ""}`}>{esNota ? "−" : ""}${formatearMoneda(f.total)}</td>
                      <td className={td}>{f.usuarioNombre}</td>
                      <td className={`${td} whitespace-nowrap text-right`}>
                        <button
                          type="button"
                          onClick={() => setViendo({ id: f.id, titulo: `${NOMBRES[f.cbteTipo]} ${numero(f.puntoVenta, f.numero)}` })}
                          className="rounded-md border border-neutral-300 px-2 py-1 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                        >
                          Ver / imprimir
                        </button>
                        {rol === "ADMIN" && !esNota && !f.notaCredito && (
                          <button
                            type="button"
                            onClick={() => anular(f)}
                            disabled={anulandoId === f.id}
                            className="ml-2 rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-50"
                          >
                            {anulandoId === f.id ? "Anulando..." : "Anular"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
