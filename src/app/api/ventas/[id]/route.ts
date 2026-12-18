import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sesionActual } from "@/lib/sesionServidor";
import { descontarStock, esYaPagado } from "@/lib/stockCombo";
import { obtenerUsuarioIdDesdeRequest, registrarAuditoria } from "@/lib/auditoria";

const METODOS = ["EFECTIVO", "TARJETA", "TRANSFERENCIA", "FIADO"] as const;
type MetodoPago = (typeof METODOS)[number];
const TIPOS_TARJETA = ["QR", "DEBITO", "CREDITO"] as const;
type TipoTarjeta = (typeof TIPOS_TARJETA)[number];

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const venta = await prisma.venta.findUnique({
    where: { id: Number(id) },
    include: {
      mesa: true,
      cliente: true,
      pagos: true,
      pedidos: { include: { items: { include: { producto: true } } }, orderBy: { createdAt: "asc" } },
    },
  });

  if (!venta) {
    return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });
  }
  return NextResponse.json(venta);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const { id } = await params;
  const ventaId = Number(id);
  const body = await req.json().catch(() => null);
  const pagos = body?.pagos as { id: number; metodo: MetodoPago; tipoTarjeta?: TipoTarjeta | null }[] | undefined;

  if (!Number.isInteger(ventaId) || !Array.isArray(pagos) || pagos.length === 0) {
    return NextResponse.json({ error: "Datos de pago inválidos" }, { status: 400 });
  }
  if (pagos.some((p) => !Number.isInteger(Number(p.id)) || !METODOS.includes(p.metodo))) {
    return NextResponse.json({ error: "Método de pago inválido" }, { status: 400 });
  }
  if (pagos.some((p) => p.metodo === "TARJETA" && p.tipoTarjeta && !TIPOS_TARJETA.includes(p.tipoTarjeta))) {
    return NextResponse.json({ error: "Tipo de tarjeta inválido" }, { status: 400 });
  }

  const venta = await prisma.venta.findFirst({
    where: { id: ventaId, negocioId: sesion.negocioId, estado: "CERRADA" },
    include: { pagos: { orderBy: { id: "asc" } } },
  });
  if (!venta) return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });

  const idsRecibidos = new Set(pagos.map((p) => Number(p.id)));
  if (idsRecibidos.size !== venta.pagos.length || venta.pagos.some((p) => !idsRecibidos.has(p.id))) {
    return NextResponse.json({ error: "Los pagos de la venta no coinciden" }, { status: 400 });
  }

  const metodoPorId = new Map(pagos.map((p) => [Number(p.id), p.metodo]));
  const tipoTarjetaPorId = new Map(pagos.map((p) => [Number(p.id), p.metodo === "TARJETA" ? p.tipoTarjeta || "QR" : null]));
  const fiadoAnterior = venta.pagos
    .filter((p) => p.metodo === "FIADO")
    .reduce((total, p) => total + p.monto, 0);
  const fiadoNuevo = venta.pagos
    .filter((p) => metodoPorId.get(p.id) === "FIADO")
    .reduce((total, p) => total + p.monto, 0);
  const deltaFiado = fiadoNuevo - fiadoAnterior;

  if (fiadoNuevo > 0 && !venta.clienteId) {
    return NextResponse.json({ error: "Esta venta no tiene un cliente asignado para usar cuenta corriente" }, { status: 400 });
  }

  await prisma.$transaction(async (tx) => {
    for (const pago of venta.pagos) {
      await tx.pago.update({
        where: { id: pago.id },
        data: { metodo: metodoPorId.get(pago.id)!, tipoTarjeta: tipoTarjetaPorId.get(pago.id) },
      });
    }

    if (venta.clienteId && Math.abs(deltaFiado) > 0.001) {
      await tx.movimientoCuentaCorriente.deleteMany({ where: { ventaId: venta.id, tipo: "CARGO" } });
      if (fiadoNuevo > 0) {
        await tx.movimientoCuentaCorriente.create({
          data: { clienteId: venta.clienteId, tipo: "CARGO", monto: fiadoNuevo, ventaId: venta.id },
        });
      }
      await tx.cliente.update({
        where: { id: venta.clienteId },
        data: { saldo: { increment: deltaFiado } },
      });
    }
  });

  const antes = venta.pagos.map((p) => p.metodo).join(" + ");
  const despues = venta.pagos.map((p) => metodoPorId.get(p.id)).join(" + ");
  const usuarioId = await obtenerUsuarioIdDesdeRequest(req);
  await registrarAuditoria(usuarioId, "editar_pago_venta", `Venta #${venta.id}: ${antes} -> ${despues}`);

  const actualizada = await prisma.venta.findUnique({
    where: { id: venta.id },
    select: { pagos: { select: { id: true, metodo: true, monto: true, tipoTarjeta: true }, orderBy: { id: "asc" } } },
  });
  return NextResponse.json(actualizada);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (sesion.rol === "MOZO") {
    return NextResponse.json({ error: "No tenés permiso para eliminar ventas" }, { status: 403 });
  }

  const { id } = await params;
  const ventaId = Number(id);
  if (!Number.isInteger(ventaId)) {
    return NextResponse.json({ error: "Venta inválida" }, { status: 400 });
  }

  const venta = await prisma.venta.findFirst({
    where: { id: ventaId, negocioId: sesion.negocioId, estado: "CERRADA" },
    include: {
      pagos: true,
      movimientosCC: true,
      pedidos: { include: { items: true } },
    },
  });
  if (!venta) return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });
  const facturada = await prisma.facturaElectronica.findFirst({
    where: { ventaId, cbteTipo: { in: [1, 6] }, notaCredito: { is: null } },
    select: { id: true },
  });
  if (facturada) {
    return NextResponse.json({ error: "La venta tiene una factura electrónica. Anulala (nota de crédito) antes de eliminarla." }, { status: 409 });
  }

  const cargoCuentaCorriente = venta.movimientosCC
    .filter((movimiento) => movimiento.tipo === "CARGO")
    .reduce((total, movimiento) => total + movimiento.monto, 0);

  await prisma.$transaction(async (tx) => {
    for (const item of venta.pedidos.flatMap((pedido) => pedido.items)) {
      if (esYaPagado(item)) continue;
      await descontarStock(tx, item.productoId, -item.cantidad);
    }
    if (venta.clienteId && cargoCuentaCorriente > 0) {
      await tx.cliente.update({
        where: { id: venta.clienteId },
        data: { saldo: { decrement: cargoCuentaCorriente } },
      });
    }
    await tx.movimientoCuentaCorriente.deleteMany({ where: { ventaId: venta.id } });
    await tx.venta.delete({ where: { id: venta.id } });
  });

  const usuarioId = await obtenerUsuarioIdDesdeRequest(req);
  await registrarAuditoria(
    usuarioId,
    "eliminar_venta",
    `Venta #${venta.id} eliminada · Total: $${venta.total} · Stock restaurado`
  );
  return NextResponse.json({ success: true });
}
