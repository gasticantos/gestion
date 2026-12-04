"use client";

import { useEffect, useState } from "react";
import { formatearFechaHora, formatearMoneda } from "@/lib/formato";

type VentaTicket = {
  id: number;
  createdAt: string;
  closedAt: string | null;
  total: number;
  propina: number;
  descuentoPct: number;
  descuentoResponsable: string | null;
  responsableCuentaNombre: string | null;
  mesa: { nombre: string } | null;
  cliente: { nombre: string } | null;
  pagos: { id: number; metodo: string; monto: number }[];
  pedidos: { items: { id: number; cantidad: number; subtotal: number; notas: string | null; producto: { nombre: string } }[] }[];
};

const METODOS: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TARJETA: "Tarjeta",
  TRANSFERENCIA: "Transferencia",
  FIADO: "Cuenta corriente",
};

// Muestra en pantalla el ticket de una venta (lo que se consumió) y permite reimprimirlo en la Epson.
export default function TicketVentaModal({ ventaId, onCerrar }: { ventaId: number; onCerrar: () => void }) {
  const [venta, setVenta] = useState<VentaTicket | null>(null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [imprimiendo, setImprimiendo] = useState(false);

  useEffect(() => {
    fetch(`/api/ventas/${ventaId}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "No se pudo cargar la venta");
        setVenta(data);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "No se pudo cargar la venta"));
  }, [ventaId]);

  async function reimprimir() {
    setImprimiendo(true);
    setAviso("");
    try {
      const res = await fetch(`/api/ventas/${ventaId}/imprimir`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "No se pudo imprimir el ticket");
      setAviso("Ticket enviado a la impresora.");
    } catch (err) {
      setAviso(err instanceof Error ? err.message : "No se pudo imprimir el ticket");
    } finally {
      setImprimiendo(false);
    }
  }

  const items = venta?.pedidos.flatMap((p) => p.items) ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onCerrar}>
      <div
        className="flex max-h-[90vh] w-full max-w-sm flex-col gap-3 rounded-xl bg-white p-4 shadow-xl dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="font-semibold text-neutral-900 dark:text-neutral-50">Ticket venta #{ventaId}</div>
          <button type="button" onClick={onCerrar} className="text-sm text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200">
            Cerrar
          </button>
        </div>

        <div className="overflow-y-auto rounded border border-neutral-300 bg-white p-4 font-mono text-xs text-black">
          {error ? (
            <div className="text-red-600">{error}</div>
          ) : !venta ? (
            <div className="text-neutral-500">Cargando...</div>
          ) : (
            <>
              <div className="mb-2 text-center">
                <div className="text-sm font-bold">COMPROBANTE DE VENTA</div>
                <div>{formatearFechaHora(venta.closedAt || venta.createdAt)}</div>
                <div>Venta #{venta.id} · {venta.mesa ? venta.mesa.nombre : "Mostrador"}</div>
                {venta.responsableCuentaNombre && <div>Atendió: {venta.responsableCuentaNombre}</div>}
                {venta.cliente && <div>Cliente: {venta.cliente.nombre}</div>}
              </div>
              <div className="my-2 border-t border-dashed border-neutral-400" />
              {items.length === 0 && <div className="text-neutral-500">Sin productos</div>}
              {items.map((item) => (
                <div key={item.id}>
                  <div className="flex justify-between gap-2">
                    <span>{formatearMoneda(item.cantidad)} x {item.producto.nombre}</span>
                    <span className="whitespace-nowrap">${formatearMoneda(item.subtotal)}</span>
                  </div>
                  {item.notas && <div className="pl-3 text-neutral-500">{item.notas}</div>}
                </div>
              ))}
              <div className="my-2 border-t border-dashed border-neutral-400" />
              {venta.descuentoPct > 0 && (
                <div className="flex justify-between">
                  <span>Descuento {formatearMoneda(venta.descuentoPct)}%{venta.descuentoResponsable ? ` (${venta.descuentoResponsable})` : ""}</span>
                </div>
              )}
              {venta.propina > 0 && (
                <div className="flex justify-between">
                  <span>Propina</span>
                  <span>${formatearMoneda(venta.propina)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold">
                <span>TOTAL</span>
                <span>${formatearMoneda(venta.total + venta.propina)}</span>
              </div>
              {venta.pagos.length > 0 && <div className="my-2 border-t border-dashed border-neutral-400" />}
              {venta.pagos.map((p) => (
                <div key={p.id} className="flex justify-between">
                  <span>{METODOS[p.metodo] ?? p.metodo}</span>
                  <span>${formatearMoneda(p.monto)}</span>
                </div>
              ))}
            </>
          )}
        </div>

        {aviso && <div className="text-sm text-neutral-600 dark:text-neutral-300">{aviso}</div>}
        {venta && (
          <button
            type="button"
            onClick={reimprimir}
            disabled={imprimiendo}
            className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {imprimiendo ? "Imprimiendo..." : "Reimprimir en la Epson"}
          </button>
        )}
      </div>
    </div>
  );
}
