import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sesionActual } from "@/lib/sesionServidor";
import { reporteSoloCaja } from "@/lib/permisos";
import { fechaReporteYMD, limitesRangoReporte } from "@/lib/formato";

// Busca en qué ventas cobradas (y en qué días) se vendió un artículo puntual.
// Cada día va de 07:00 a 07:00, igual que el resto de los reportes.
export async function GET(req: NextRequest) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (reporteSoloCaja(sesion.rol)) {
    return NextResponse.json({ error: "Solo un administrador puede buscar ventas de días anteriores" }, { status: 403 });
  }
  const params = new URL(req.url).searchParams;
  const productoId = Number(params.get("productoId"));
  const desdeStr = params.get("desde") || "";
  const hastaStr = params.get("hasta") || "";
  if (!Number.isInteger(productoId) || productoId <= 0) {
    return NextResponse.json({ error: "Elegí un artículo" }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desdeStr) || !/^\d{4}-\d{2}-\d{2}$/.test(hastaStr) || desdeStr > hastaStr) {
    return NextResponse.json({ error: "Revisá las fechas" }, { status: 400 });
  }
  const { desde, hasta } = limitesRangoReporte(desdeStr, hastaStr);

  const producto = await prisma.producto.findFirst({
    where: { id: productoId, negocioId: sesion.negocioId },
    select: { id: true, nombre: true },
  });
  if (!producto) return NextResponse.json({ error: "Artículo no encontrado" }, { status: 404 });

  // Se consulta desde Venta: el filtro automático por negocio de PedidoItem pisa las
  // condiciones sobre la relación "pedido".
  const ventas = await prisma.venta.findMany({
    where: {
      negocioId: sesion.negocioId,
      estado: "CERRADA",
      closedAt: { gte: desde, lte: hasta },
      pedidos: { some: { items: { some: { productoId } } } },
    },
    select: {
      id: true,
      closedAt: true,
      tipo: true,
      responsableCuentaNombre: true,
      mesa: { select: { nombre: true, apodo: true } },
      cliente: { select: { nombre: true } },
      pedidos: { select: { items: { where: { productoId }, select: { cantidad: true, subtotal: true } } } },
    },
    orderBy: { closedAt: "desc" },
    take: 2000,
  });

  const filas = ventas.map((venta) => {
    const items = venta.pedidos.flatMap((pedido) => pedido.items);
    return {
      ventaId: venta.id,
      fecha: venta.closedAt,
      dia: fechaReporteYMD(venta.closedAt ?? new Date()),
      lugar: venta.mesa ? venta.mesa.apodo || venta.mesa.nombre : "Mostrador",
      atendio: venta.responsableCuentaNombre,
      cliente: venta.cliente?.nombre ?? null,
      cantidad: items.reduce((total, item) => total + item.cantidad, 0),
      importe: items.reduce((total, item) => total + item.subtotal, 0),
    };
  });

  const porDia = new Map<string, { dia: string; cantidad: number; importe: number; ventas: number }>();
  for (const fila of filas) {
    const dia = porDia.get(fila.dia) ?? { dia: fila.dia, cantidad: 0, importe: 0, ventas: 0 };
    dia.cantidad += fila.cantidad;
    dia.importe += fila.importe;
    dia.ventas += 1;
    porDia.set(fila.dia, dia);
  }

  return NextResponse.json(
    {
      producto,
      total: {
        cantidad: filas.reduce((total, fila) => total + fila.cantidad, 0),
        importe: filas.reduce((total, fila) => total + fila.importe, 0),
        ventas: filas.length,
      },
      dias: [...porDia.values()],
      ventas: filas,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
