"use client";

import { useState } from "react";
import BuscadorProducto, { type ProductoBusqueda } from "@/components/BuscadorProducto";
import TicketVentaModal from "@/components/TicketVentaModal";
import Button from "@/components/ui/Button";
import { input, label, th, td, trHover } from "@/components/ui/styles";
import { fechaReporteYMD, formatearFechaHora, formatearMoneda } from "@/lib/formato";

type Resultado = {
  producto: { id: number; nombre: string };
  total: { cantidad: number; importe: number; ventas: number };
  dias: { dia: string; cantidad: number; importe: number; ventas: number }[];
  ventas: {
    ventaId: number;
    fecha: string | null;
    dia: string;
    lugar: string;
    atendio: string | null;
    cliente: string | null;
    cantidad: number;
    importe: number;
  }[];
};

const ddmmaaaa = (ymd: string) => ymd.split("-").reverse().join("/");

function haceDias(n: number) {
  const hoy = new Date(`${fechaReporteYMD()}T12:00:00-03:00`);
  hoy.setDate(hoy.getDate() - n);
  return hoy.toISOString().slice(0, 10);
}

// Buscador de un artículo puntual vendido en días anteriores: cuánto se vendió por día
// y en qué ventas, con acceso al ticket de cada una.
export default function BuscarArticuloVendido() {
  const [producto, setProducto] = useState<ProductoBusqueda | null>(null);
  const [desde, setDesde] = useState(() => haceDias(7));
  const [hasta, setHasta] = useState(() => fechaReporteYMD());
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState("");
  const [ticketVentaId, setTicketVentaId] = useState<number | null>(null);

  async function buscar(elegido = producto) {
    if (!elegido) {
      setError("Elegí un artículo");
      return;
    }
    setBuscando(true);
    setError("");
    try {
      const consulta = new URLSearchParams({ productoId: String(elegido.id), desde, hasta });
      const res = await fetch(`/api/reportes/articulo?${consulta}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "No se pudo buscar");
      setResultado(data);
    } catch (err) {
      setResultado(null);
      setError(err instanceof Error ? err.message : "No se pudo buscar");
    } finally {
      setBuscando(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-neutral-500">
        Elegí un artículo y las fechas para ver cuánto se vendió cada día y en qué ventas. Cada día va de 07:00 a 07:00.
      </p>
      <div className="grid gap-3 md:grid-cols-[1fr_auto_auto_auto] md:items-end">
        <div>
          <label className={label}>Artículo</label>
          {producto ? (
            <div className="flex items-center gap-2">
              <div className={`${input} flex-1 font-medium`}>{producto.nombre}</div>
              <button
                type="button"
                className="text-sm text-blue-500 hover:text-blue-400"
                onClick={() => {
                  setProducto(null);
                  setResultado(null);
                }}
              >
                Cambiar
              </button>
            </div>
          ) : (
            <BuscadorProducto
              elegirPrecio={false}
              placeholder="Buscar artículo por nombre o código"
              onSeleccionar={(p) => {
                setProducto(p);
                void buscar(p);
              }}
            />
          )}
        </div>
        <div>
          <label className={label}>Desde</label>
          <input type="date" className={`${input} md:w-40`} value={desde} onChange={(e) => setDesde(e.target.value)} />
        </div>
        <div>
          <label className={label}>Hasta</label>
          <input type="date" className={`${input} md:w-40`} value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </div>
        <Button variant="primary" disabled={buscando || !producto} onClick={() => buscar()}>
          {buscando ? "Buscando..." : "Buscar"}
        </Button>
      </div>
      {error && <p className="text-sm text-red-500">{error}</p>}

      {resultado && (
        <div className="flex flex-col gap-4">
          <div className="rounded-lg bg-neutral-100 p-3 text-sm dark:bg-neutral-800/60">
            <b>{resultado.producto.nombre}</b> · del {ddmmaaaa(desde)} al {ddmmaaaa(hasta)}:{" "}
            <b>{formatearMoneda(resultado.total.cantidad)}</b> unidades en {resultado.total.ventas} venta(s) ·{" "}
            <b>${formatearMoneda(resultado.total.importe)}</b>
          </div>

          {resultado.ventas.length === 0 ? (
            <p className="text-sm text-neutral-500">No se vendió este artículo en esas fechas.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className={th}>Día</th>
                      <th className={th}>Cantidad</th>
                      <th className={th}>Ventas</th>
                      <th className={th}>Importe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resultado.dias.map((d) => (
                      <tr key={d.dia} className={trHover}>
                        <td className={td}>{ddmmaaaa(d.dia)}</td>
                        <td className={td}>{formatearMoneda(d.cantidad)}</td>
                        <td className={td}>{d.ventas}</td>
                        <td className={td}>${formatearMoneda(d.importe)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <div className="mb-1 text-sm font-medium">Detalle por venta</div>
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className={th}>Fecha y hora</th>
                      <th className={th}>Venta</th>
                      <th className={th}>Dónde</th>
                      <th className={th}>Cantidad</th>
                      <th className={th}>Importe</th>
                      <th className={th}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {resultado.ventas.map((v) => (
                      <tr key={v.ventaId} className={trHover}>
                        <td className={td}>{v.fecha ? formatearFechaHora(v.fecha) : "-"}</td>
                        <td className={td}>#{v.ventaId}</td>
                        <td className={td}>
                          <div>{v.lugar}</div>
                          {(v.atendio || v.cliente) && (
                            <div className="text-xs text-neutral-500">
                              {[v.atendio, v.cliente && `Cliente: ${v.cliente}`].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </td>
                        <td className={td}>{formatearMoneda(v.cantidad)}</td>
                        <td className={td}>${formatearMoneda(v.importe)}</td>
                        <td className={`${td} text-right`}>
                          <button
                            type="button"
                            onClick={() => setTicketVentaId(v.ventaId)}
                            className="rounded-md border border-neutral-300 px-2 py-0.5 text-xs font-medium text-blue-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-blue-400 dark:hover:bg-neutral-800"
                          >
                            Ver ticket
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {ticketVentaId != null && <TicketVentaModal ventaId={ticketVentaId} onCerrar={() => setTicketVentaId(null)} />}
    </div>
  );
}
