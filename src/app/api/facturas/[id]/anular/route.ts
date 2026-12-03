import { NextRequest, NextResponse } from "next/server";
import { sesionActual } from "@/lib/sesionServidor";
import { ErrorArca } from "@/lib/arca";
import { anularFactura } from "@/lib/facturacion";
import { nombreComprobante } from "@/lib/pdfFactura";
import { obtenerUsuarioIdDesdeRequest, registrarAuditoria } from "@/lib/auditoria";
import { formatearMoneda } from "@/lib/formato";
import { encolarTicketFactura } from "@/lib/ticketFactura";

// Anula una factura emitiendo su nota de crédito. Solo administrador.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion || sesion.rol !== "ADMIN") {
    return NextResponse.json({ error: "Solo un administrador puede anular facturas" }, { status: 403 });
  }
  const { id } = await params;
  try {
    const nota = await anularFactura(sesion.negocioId, Number(id), sesion.nombre);
    await registrarAuditoria(
      await obtenerUsuarioIdDesdeRequest(req),
      "nota_credito_electronica",
      `${nombreComprobante(nota)} · anula factura #${id} · $${formatearMoneda(nota.total)} · CAE ${nota.cae}`
    );
    await encolarTicketFactura(sesion.negocioId, nota.id).catch((error) => console.error("No se pudo encolar el ticket de la nota de crédito", error));
    return NextResponse.json(nota);
  } catch (error) {
    if (error instanceof ErrorArca) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Error al anular factura", error);
    return NextResponse.json({ error: "No se pudo emitir la nota de crédito" }, { status: 500 });
  }
}
