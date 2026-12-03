import { NextRequest, NextResponse } from "next/server";
import { sesionActual } from "@/lib/sesionServidor";
import { encolarTicketFactura } from "@/lib/ticketFactura";

// Reimprime en la Epson de la caja el ticket de una factura o nota de crédito (con su QR).
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion || sesion.rol === "MOZO") return NextResponse.json({ error: "No tenés permiso" }, { status: 403 });
  const { id } = await params;
  try {
    await encolarTicketFactura(sesion.negocioId, Number(id));
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error al reimprimir factura", error);
    return NextResponse.json({ error: "No se pudo mandar el ticket a imprimir" }, { status: 500 });
  }
}
