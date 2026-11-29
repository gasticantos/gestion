import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { redondearPrecio } from "@/lib/precio";
import { sesionActual } from "@/lib/sesionServidor";

// Decide los precios de venta sugeridos de una factura.
// Body opcional: { aceptar?: number[]; rechazar?: number[] } con ids de ítems de la factura.
// Sin body (o sin listas) se aceptan todos los pendientes, como antes.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (sesion.rol === "MOZO") return NextResponse.json({ error: "No tenés permiso" }, { status: 403 });
  const { id } = await params;
  const facturaId = Number(id);
  const body = await req.json().catch(() => ({}));
  const listaIds = (valor: unknown) =>
    Array.isArray(valor) ? new Set(valor.map(Number).filter((n) => Number.isInteger(n))) : null;
  const aceptar = listaIds(body?.aceptar);
  const rechazar = listaIds(body?.rechazar);
  const aceptarTodos = !aceptar && !rechazar;

  const factura = await prisma.facturaProveedor.findFirst({
    where: { id: facturaId, negocioId: sesion.negocioId },
    include: { items: { where: { requiereAumento: true, precioActualizado: false, precioRechazado: false } } },
  });
  if (!factura) return NextResponse.json({ error: "Factura inexistente" }, { status: 404 });

  const itemsAceptar = factura.items.filter((item) => aceptarTodos || aceptar?.has(item.id));
  const itemsRechazar = factura.items.filter((item) => rechazar?.has(item.id) && !aceptar?.has(item.id));
  let actualizados = 0;

  await prisma.$transaction(async (tx) => {
    for (const item of itemsAceptar) {
      if (!item.precioVentaSugerido) continue;
      const producto = await tx.producto.findFirst({ where: { id: item.productoId, negocioId: sesion.negocioId } });
      if (!producto) continue;
      const nuevoPrecio = redondearPrecio(item.precioVentaSugerido);
      const proporcionMesa = producto.precioVenta > 0 ? producto.precioVentaMesa / producto.precioVenta : 1;
      await tx.producto.update({
        where: { id: producto.id },
        data: {
          precioVenta: nuevoPrecio,
          ...(!producto.precioVentaMesaManual ? { precioVentaMesa: redondearPrecio(nuevoPrecio * proporcionMesa) } : {}),
        },
      });
      await tx.facturaProveedorItem.update({ where: { id: item.id }, data: { precioActualizado: true } });
      actualizados++;
    }
    if (itemsRechazar.length > 0) {
      await tx.facturaProveedorItem.updateMany({
        where: { id: { in: itemsRechazar.map((item) => item.id) } },
        data: { precioRechazado: true },
      });
    }
  });
  return NextResponse.json({ actualizados, rechazados: itemsRechazar.length });
}
