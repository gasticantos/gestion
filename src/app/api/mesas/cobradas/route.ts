import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { filtroVentasCajaActual } from "@/lib/cajaManual";
import { sesionActual } from "@/lib/sesionServidor";

// Total de mesas ya cobradas en el turno actual (desde el último cierre de caja).
// Incluye los cobros de productos sueltos. No suma la propina.
export async function GET() {
  const sesion = await sesionActual();
  if (!sesion || sesion.rol !== "ADMIN") {
    return NextResponse.json({ error: "No tenés permiso" }, { status: 403 });
  }
  const resumen = await prisma.venta.aggregate({
    where: { ...(await filtroVentasCajaActual(sesion.negocioId)), tipo: "MESA" },
    _sum: { total: true },
    _count: { _all: true },
  });
  return NextResponse.json({ total: resumen._sum.total ?? 0, cantidad: resumen._count._all });
}
