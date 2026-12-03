import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sesionActual } from "@/lib/sesionServidor";
import { arcaConfigurado } from "@/lib/arca";

// Historial de facturas y notas de crédito electrónicas (las últimas 300).
export async function GET() {
  const sesion = await sesionActual();
  if (!sesion || sesion.rol === "MOZO") return NextResponse.json({ error: "No tenés permiso" }, { status: 403 });
  const facturas = await prisma.facturaElectronica.findMany({
    where: { negocioId: sesion.negocioId },
    orderBy: { id: "desc" },
    take: 300,
    select: {
      id: true,
      ventaId: true,
      cbteTipo: true,
      puntoVenta: true,
      numero: true,
      fecha: true,
      cae: true,
      docTipo: true,
      docNro: true,
      receptorNombre: true,
      total: true,
      usuarioNombre: true,
      createdAt: true,
      facturaAnuladaId: true,
      notaCredito: { select: { id: true, puntoVenta: true, numero: true } },
    },
  });
  return NextResponse.json({ configurado: arcaConfigurado(), facturas });
}
