import { NextRequest, NextResponse } from "next/server";
import { sesionActual } from "@/lib/sesionServidor";
import { ErrorArca } from "@/lib/arca";
import { facturarVenta } from "@/lib/facturacion";
import { nombreComprobante } from "@/lib/pdfFactura";
import { obtenerUsuarioIdDesdeRequest, registrarAuditoria } from "@/lib/auditoria";
import { formatearMoneda } from "@/lib/formato";
import { encolarTicketFactura } from "@/lib/ticketFactura";

// Emite la factura electrónica (A o B) de una venta ya cobrada.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion || sesion.rol === "MOZO") return NextResponse.json({ error: "No tenés permiso para facturar" }, { status: 403 });
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (body.tipo !== "A" && body.tipo !== "B") return NextResponse.json({ error: "Elegí Factura A o B" }, { status: 400 });

  try {
    const factura = await facturarVenta(sesion.negocioId, Number(id), body, sesion.nombre);
    await registrarAuditoria(
      await obtenerUsuarioIdDesdeRequest(req),
      "factura_electronica",
      `${nombreComprobante(factura)} · ${factura.receptorNombre} · $${formatearMoneda(factura.total)} · Venta #${id} · CAE ${factura.cae}`
    );
    // El ticket con el QR sale solo por la impresora de la caja; si falla, la factura igual quedó hecha.
    await encolarTicketFactura(sesion.negocioId, factura.id).catch((error) => console.error("No se pudo encolar el ticket de factura", error));
    return NextResponse.json(factura);
  } catch (error) {
    if (error instanceof ErrorArca) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Error al facturar", error);
    return NextResponse.json({ error: "No se pudo emitir la factura" }, { status: 500 });
  }
}
