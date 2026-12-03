"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import { input } from "@/components/ui/styles";
import { formatearMoneda } from "@/lib/formato";
import VisorPdf from "@/components/VisorPdf";

export type FacturaResumen = { id: number; cbteTipo: number; puntoVenta: number; numero: number };
type ClienteFiscal = { nombre: string; cuit: string | null; condicionIva: string | null; domicilio: string | null } | null;

const LETRA: Record<number, string> = { 1: "A", 6: "B", 3: "A", 8: "B" };
export const numeroFactura = (f: FacturaResumen) =>
  `${String(f.puntoVenta).padStart(5, "0")}-${String(f.numero).padStart(8, "0")}`;

// Botón "Facturar" de una venta cobrada. Si ya tiene factura, muestra cuál es y el PDF.
export default function FacturarVenta({
  ventaId,
  total,
  cliente,
  facturas,
  onFacturada,
}: {
  ventaId: number;
  total: number;
  cliente?: ClienteFiscal;
  facturas?: FacturaResumen[];
  onFacturada: (factura: FacturaResumen) => void;
}) {
  const vigente = facturas?.[0];
  const [abierto, setAbierto] = useState(false);
  const [tipo, setTipo] = useState<"A" | "B">(cliente?.condicionIva === "1" ? "A" : "B");
  const [cuit, setCuit] = useState(cliente?.cuit ?? "");
  const [nombre, setNombre] = useState(cliente?.cuit ? cliente.nombre : "");
  const [domicilio, setDomicilio] = useState(cliente?.domicilio ?? "");
  const [condicionA, setCondicionA] = useState(cliente?.condicionIva === "6" ? "6" : "1");
  const [dni, setDni] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState("");
  const [viendo, setViendo] = useState(false);

  if (vigente) {
    const titulo = `Factura ${LETRA[vigente.cbteTipo]} ${numeroFactura(vigente)}`;
    return (
      <>
        <button
          type="button"
          onClick={() => setViendo(true)}
          className="rounded-md bg-emerald-600/10 px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-600/20 dark:text-emerald-400"
          title="Ver / imprimir la factura"
        >
          {titulo} · Ver / imprimir
        </button>
        {viendo && (
          <VisorPdf
            url={`/api/facturas/${vigente.id}/pdf`}
            ticketUrl={`/api/facturas/${vigente.id}/imprimir`}
            titulo={titulo}
            onCerrar={() => setViendo(false)}
          />
        )}
      </>
    );
  }

  async function emitir() {
    setError("");
    const resumen =
      tipo === "A"
        ? `Factura A a ${nombre || "?"} (CUIT ${cuit || "?"})`
        : `Factura B a ${nombre || "Consumidor Final"}${dni ? ` (DNI ${dni})` : ""}`;
    if (!confirm(`${resumen}\nTotal: $${formatearMoneda(total)}\n\nSe envía a ARCA y no se puede borrar (solo anular con nota de crédito). ¿Emitir?`)) return;
    setEnviando(true);
    try {
      const res = await fetch(`/api/ventas/${ventaId}/facturar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          tipo === "A"
            ? { tipo, cuit, nombre, domicilio, condicionIva: Number(condicionA) }
            : { tipo, dni, nombre, condicionIva: 5 }
        ),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "No se pudo emitir la factura");
      setAbierto(false);
      onFacturada(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo emitir la factura");
    } finally {
      setEnviando(false);
    }
  }

  if (!abierto) {
    return (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="px-1 py-1 text-sm font-medium text-emerald-600 transition-colors hover:text-emerald-500"
      >
        Facturar
      </button>
    );
  }

  return (
    <div className="flex w-full max-w-md flex-col gap-2 rounded-lg border border-emerald-300 bg-emerald-50/60 p-3 text-left text-sm dark:border-emerald-800 dark:bg-emerald-950/30">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-neutral-800 dark:text-neutral-100">Factura electrónica · ${formatearMoneda(total)}</span>
        <button type="button" onClick={() => setAbierto(false)} className="text-xs text-neutral-500 hover:text-neutral-700">Cancelar</button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["B", "A"] as const).map((opcion) => (
          <button
            key={opcion}
            type="button"
            onClick={() => setTipo(opcion)}
            className={`rounded-lg border px-3 py-2 text-xs font-semibold ${tipo === opcion ? "border-emerald-600 bg-emerald-600 text-white" : "border-neutral-300 dark:border-neutral-700"}`}
          >
            {opcion === "B" ? "Factura B · Consumidor final" : "Factura A · Con CUIT"}
          </button>
        ))}
      </div>
      {tipo === "A" ? (
        <>
          <input className={input} inputMode="numeric" placeholder="CUIT del cliente (11 números)" value={cuit} onChange={(e) => setCuit(e.target.value)} />
          <input className={input} placeholder="Razón social" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <input className={input} placeholder="Domicilio (opcional)" value={domicilio} onChange={(e) => setDomicilio(e.target.value)} />
          <select className={input} value={condicionA} onChange={(e) => setCondicionA(e.target.value)}>
            <option value="1">Responsable Inscripto</option>
            <option value="6">Monotributista</option>
          </select>
        </>
      ) : (
        <>
          <input className={input} placeholder="Nombre (opcional)" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <input className={input} inputMode="numeric" placeholder="DNI (opcional)" value={dni} onChange={(e) => setDni(e.target.value)} />
        </>
      )}
      {error && <div className="rounded-md bg-red-50 px-2 py-1.5 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">{error}</div>}
      <Button size="sm" variant="primary" onClick={emitir} disabled={enviando}>
        {enviando ? "Enviando a ARCA..." : `Emitir Factura ${tipo}`}
      </Button>
    </div>
  );
}
