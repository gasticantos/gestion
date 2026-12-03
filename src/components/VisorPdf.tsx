"use client";

import { useRef, useState } from "react";

// Muestra un PDF dentro de la misma pantalla (la app de Windows no abre pestañas nuevas),
// con botones para imprimir y descargar.
export default function VisorPdf({
  url,
  titulo,
  onCerrar,
  ticketUrl,
}: {
  url: string;
  titulo: string;
  onCerrar: () => void;
  // Si se pasa, aparece el botón para mandar el ticket a la Epson de la caja.
  ticketUrl?: string;
}) {
  const marco = useRef<HTMLIFrameElement>(null);
  const [estadoTicket, setEstadoTicket] = useState("");

  async function imprimirTicket() {
    if (!ticketUrl) return;
    setEstadoTicket("Enviando...");
    const res = await fetch(ticketUrl, { method: "POST" }).catch(() => null);
    setEstadoTicket(res?.ok ? "Enviado a la Epson" : "No se pudo enviar");
  }

  function imprimir() {
    try {
      marco.current?.contentWindow?.focus();
      marco.current?.contentWindow?.print();
    } catch {
      window.print();
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/70 p-2 sm:p-6" onClick={onCerrar}>
      <div
        className="mx-auto flex h-full w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-neutral-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 p-3 dark:border-neutral-800">
          <span className="mr-auto font-semibold text-neutral-800 dark:text-neutral-100">{titulo}</span>
          {estadoTicket && <span className="text-xs text-neutral-500">{estadoTicket}</span>}
          {ticketUrl && (
            <button
              type="button"
              onClick={imprimirTicket}
              className="rounded-lg border border-emerald-600 px-3 py-1.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-600/10 dark:text-emerald-400"
            >
              Ticket Epson
            </button>
          )}
          <button
            type="button"
            onClick={imprimir}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-500"
          >
            Imprimir hoja
          </button>
          <a
            href={url}
            download={`${titulo.replace(/\s+/g, "-")}.pdf`}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Descargar
          </a>
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            Cerrar
          </button>
        </div>
        <iframe ref={marco} src={url} title={titulo} className="w-full flex-1 bg-neutral-100" />
      </div>
    </div>
  );
}
