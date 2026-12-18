import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sesionActual } from "@/lib/sesionServidor";
import { conBloqueoCaja } from "@/lib/cajaManual";
import { descontarStock } from "@/lib/stockCombo";

const METODOS = ["EFECTIVO", "TARJETA", "TRANSFERENCIA", "FIADO"] as const;
const TIPOS_TARJETA = ["QR", "DEBITO", "CREDITO"] as const;
type Metodo = (typeof METODOS)[number];
type TipoTarjeta = (typeof TIPOS_TARJETA)[number];

class ErrorAceptar extends Error {}

// Acepta un presupuesto y lo registra como venta de mostrador cobrada, con los precios
// congelados del presupuesto. Descuenta stock y, si es cuenta corriente, carga la deuda.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const metodo = body.metodo as Metodo;
  const tipoTarjeta = (body.tipoTarjeta || "QR") as TipoTarjeta;
  const clienteId = Number(body.clienteId) || null;
  if (!METODOS.includes(metodo)) return NextResponse.json({ error: "Elegí cómo se paga" }, { status: 400 });
  if (metodo === "TARJETA" && !TIPOS_TARJETA.includes(tipoTarjeta)) {
    return NextResponse.json({ error: "Elegí el tipo de tarjeta" }, { status: 400 });
  }
  if (metodo === "FIADO" && !clienteId) {
    return NextResponse.json({ error: "Elegí el cliente de la cuenta corriente" }, { status: 400 });
  }

  const presupuesto = await prisma.presupuesto.findFirst({
    where: { id: Number(id), negocioId: sesion.negocioId },
    include: { items: true },
  });
  if (!presupuesto) return NextResponse.json({ error: "Presupuesto no encontrado" }, { status: 404 });
  if (presupuesto.estado === "ACEPTADO") {
    return NextResponse.json({ error: "Este presupuesto ya fue aceptado" }, { status: 409 });
  }
  const libres = presupuesto.items.filter((item) => !item.productoId);
  if (libres.length) {
    return NextResponse.json(
      {
        error: `No se puede registrar la venta: "${libres.map((i) => i.nombre).join('", "')}" es un concepto libre y no un producto del sistema. Editá el presupuesto y cambialo por un producto.`,
      },
      { status: 400 }
    );
  }
  const productos = await prisma.producto.findMany({
    where: { id: { in: presupuesto.items.map((item) => item.productoId!) }, negocioId: sesion.negocioId },
    select: { id: true },
  });
  if (productos.length !== new Set(presupuesto.items.map((item) => item.productoId)).size) {
    return NextResponse.json({ error: "Algún producto del presupuesto ya no existe. Editá el presupuesto." }, { status: 400 });
  }
  if (clienteId && metodo === "FIADO") {
    const cliente = await prisma.cliente.findFirst({ where: { id: clienteId, negocioId: sesion.negocioId }, select: { id: true } });
    if (!cliente) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 400 });
  }

  const total = Math.round(presupuesto.total * 100) / 100;
  try {
    const venta = await conBloqueoCaja(sesion.negocioId, async (tx) => {
      // Marca aceptado primero: si dos personas lo aceptan a la vez, solo una registra la venta.
      const marcado = await tx.presupuesto.updateMany({
        where: { id: presupuesto.id, estado: { not: "ACEPTADO" } },
        data: { estado: "ACEPTADO" },
      });
      if (marcado.count === 0) throw new ErrorAceptar("Este presupuesto ya fue aceptado");

      const creada = await tx.venta.create({
        data: {
          tipo: "MOSTRADOR",
          estado: "CERRADA",
          closedAt: new Date(),
          clienteId: metodo === "FIADO" ? clienteId : null,
          tarifa: "PARTICULAR",
          total,
          descuentoPct: presupuesto.descuentoPct,
          descuentoResponsable: presupuesto.descuentoPct > 0 ? `Presupuesto #${presupuesto.id}` : null,
          propina: 0,
          pedidos: {
            create: {
              creadoPorId: Number(sesion.sub),
              comandaImpresa: true,
              items: {
                create: presupuesto.items.map((item) => ({
                  productoId: item.productoId!,
                  cantidad: item.cantidad,
                  precioUnitario: item.precioUnitario,
                  subtotal: item.subtotal,
                  notas: `Presupuesto #${presupuesto.id}`,
                })),
              },
            },
          },
          pagos: {
            create: { metodo, monto: total, tipoTarjeta: metodo === "TARJETA" ? tipoTarjeta : null },
          },
        },
        select: { id: true },
      });

      for (const item of presupuesto.items) {
        await descontarStock(tx, item.productoId!, item.cantidad);
      }

      if (metodo === "FIADO" && clienteId && total > 0) {
        await tx.movimientoCuentaCorriente.create({
          data: { clienteId, tipo: "CARGO", monto: total, ventaId: creada.id, notas: `Presupuesto #${presupuesto.id}` },
        });
        await tx.cliente.update({ where: { id: clienteId }, data: { saldo: { increment: total } } });
      }
      return creada;
    });
    return NextResponse.json({ ventaId: venta.id }, { status: 201 });
  } catch (error) {
    if (error instanceof ErrorAceptar) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
