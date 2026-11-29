import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sesionActual } from "@/lib/sesionServidor";
import { descontarStock } from "@/lib/stockCombo";
import { obtenerUsuarioIdDesdeRequest, registrarAuditoria } from "@/lib/auditoria";
import { formatearMoneda } from "@/lib/formato";

// Deshace un "error de cuenta" marcado por confusión: borra la marca y el producto vuelve a
// la cuenta de la mesa (con su precio, el total de la venta y el stock como antes de marcarlo).
// No se imprime comanda: el producto ya había salido de cocina/barra.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; ajusteId: string }> }) {
  const sesion = await sesionActual();
  if (!sesion || sesion.rol !== "ADMIN") {
    return NextResponse.json({ error: "Solo un administrador puede deshacer errores de cuenta" }, { status: 403 });
  }
  const { id, ajusteId } = await params;

  const ajuste = await prisma.ajustePreticket.findUnique({
    where: { id: Number(ajusteId) },
    include: { venta: { select: { id: true, estado: true, negocioId: true, mesaId: true, mesa: { select: { nombre: true, apodo: true } } } } },
  });
  if (
    !ajuste ||
    ajuste.tipo !== "QUITADO" ||
    ajuste.venta.negocioId !== sesion.negocioId ||
    ajuste.venta.mesaId !== Number(id)
  ) {
    return NextResponse.json({ error: "Error de cuenta no encontrado" }, { status: 404 });
  }
  if (ajuste.venta.estado !== "ABIERTA") {
    return NextResponse.json({ error: "La cuenta ya fue cobrada" }, { status: 409 });
  }

  await prisma.$transaction(async (tx) => {
    const borrado = await tx.ajustePreticket.deleteMany({ where: { id: ajuste.id } });
    if (borrado.count === 0) return;
    await tx.pedido.create({
      data: {
        ventaId: ajuste.ventaId,
        creadoPorId: Number(sesion.sub),
        postPreticket: false,
        comandaImpresa: true,
        items: {
          create: {
            productoId: ajuste.productoId,
            cantidad: ajuste.cantidad,
            precioUnitario: ajuste.precioUnitario,
            subtotal: ajuste.subtotal,
          },
        },
      },
    });
    await tx.venta.update({ where: { id: ajuste.ventaId }, data: { total: { increment: ajuste.subtotal } } });
    await descontarStock(tx, ajuste.productoId, ajuste.cantidad);
  });

  const usuarioId = await obtenerUsuarioIdDesdeRequest(req);
  const mesa = ajuste.venta.mesa;
  await registrarAuditoria(
    usuarioId,
    "deshacer_error_cuenta",
    `${ajuste.cantidad} x ${ajuste.productoNombre} vuelto a ${mesa?.apodo || mesa?.nombre || "la mesa"} · $${formatearMoneda(ajuste.subtotal)} · Venta #${ajuste.ventaId}`
  );
  return NextResponse.json({ success: true });
}
