import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sesionActual } from "@/lib/sesionServidor";
import { generarPdfFactura, nombreComprobante } from "@/lib/pdfFactura";
import { cuitEmisor } from "@/lib/arca";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion || sesion.rol === "MOZO") return NextResponse.json({ error: "No tenés permiso" }, { status: 403 });
  const { id } = await params;
  const factura = await prisma.facturaElectronica.findFirst({
    where: { id: Number(id), negocioId: sesion.negocioId },
    include: { facturaAnulada: { select: { cbteTipo: true, puntoVenta: true, numero: true } } },
  });
  if (!factura) return NextResponse.json({ error: "Factura no encontrada" }, { status: 404 });
  const conf = await prisma.configuracion.findUnique({ where: { negocioId: sesion.negocioId } });
  const pdf = await generarPdfFactura(factura, {
    razonSocial: conf?.razonSocial || conf?.nombrePrograma || "",
    cuit: conf?.cuit || cuitEmisor(),
    domicilio: conf?.domicilioFiscal || "",
    ingresosBrutos: conf?.ingresosBrutos || "",
    inicioActividades: conf?.inicioActividades || "",
  });
  const nombre = nombreComprobante(factura).replace(/\s+/g, "-");
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${nombre}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
