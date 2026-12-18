import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sesionActual } from "@/lib/sesionServidor";
import { aplicarDescuento } from "@/lib/precio";
import { generarPdfPresupuesto } from "@/lib/pdfPresupuesto";
import { enviarDocumentoTelegram } from "@/lib/telegram";
import { formatearMoneda } from "@/lib/formato";

type ItemEntrada = { productoId?: number; nombre: string; cantidad: number; precioUnitario: number };

const estados = ["BORRADOR", "ACEPTADO", "CANCELADO"] as const;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const { id } = await params;
  const actual = await prisma.presupuesto.findFirst({ where: { id: Number(id), negocioId: sesion.negocioId } });
  if (!actual) return NextResponse.json({ error: "Presupuesto no encontrado" }, { status: 404 });
  const body = await req.json();
  if (!estados.includes(body.estado)) return NextResponse.json({ error: "Estado inválido" }, { status: 400 });
  // Un aceptado ya puede tener su venta registrada: no se reabre ni se cancela.
  if (actual.estado === "ACEPTADO") return NextResponse.json({ error: "Un presupuesto aceptado no se puede cambiar" }, { status: 409 });
  return NextResponse.json(await prisma.presupuesto.update({ where: { id: actual.id }, data: { estado: body.estado } }));
}

// Edita cliente, ítems y condiciones de un presupuesto. Los aceptados no se pueden tocar.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const { id } = await params;
  const actual = await prisma.presupuesto.findFirst({ where: { id: Number(id), negocioId: sesion.negocioId } });
  if (!actual) return NextResponse.json({ error: "Presupuesto no encontrado" }, { status: 404 });
  if (actual.estado === "ACEPTADO") {
    return NextResponse.json({ error: "Un presupuesto aceptado no se puede editar" }, { status: 409 });
  }
  const body = await req.json();
  const items = (Array.isArray(body.items) ? body.items : []) as ItemEntrada[];
  const validoHasta = new Date(body.validoHasta);
  if (!String(body.clienteNombre || "").trim() || items.length === 0 || isNaN(validoHasta.getTime())) {
    return NextResponse.json({ error: "Completá el cliente, la validez y al menos un ítem" }, { status: 400 });
  }
  if (items.some((i) => !String(i.nombre || "").trim() || Number(i.cantidad) <= 0 || Number(i.precioUnitario) < 0)) {
    return NextResponse.json({ error: "Revisá los ítems del presupuesto" }, { status: 400 });
  }
  const subtotal = items.reduce((s, i) => s + Number(i.cantidad) * Number(i.precioUnitario), 0);
  const descuento = aplicarDescuento(subtotal, Number(body.descuentoPct) || 0);
  // Si estaba vencido y se le dio una fecha nueva, vuelve a quedar pendiente.
  const estado = actual.estado === "VENCIDO" && validoHasta >= new Date() ? "BORRADOR" : actual.estado;
  const presupuesto = await prisma.$transaction(async (tx) => {
    await tx.presupuestoItem.deleteMany({ where: { presupuestoId: actual.id } });
    return tx.presupuesto.update({
      where: { id: actual.id },
      data: {
        clienteNombre: String(body.clienteNombre).trim(),
        clienteTelefono: body.clienteTelefono?.trim() || null,
        validoHasta,
        descuentoPct: descuento.pct,
        subtotal,
        total: descuento.total,
        notas: body.notas?.trim() || null,
        estado,
        items: { create: items.map((i) => ({
          productoId: i.productoId ? Number(i.productoId) : null, nombre: String(i.nombre).trim(),
          cantidad: Number(i.cantidad), precioUnitario: Number(i.precioUnitario),
          subtotal: Number(i.cantidad) * Number(i.precioUnitario),
        })) },
      },
      include: { items: true },
    });
  });
  // Se reenvía por Telegram el PDF con los cambios, igual que al crearlo.
  try {
    const pdf = generarPdfPresupuesto(presupuesto, sesion.negocioNombre, `${sesion.nombre} (${sesion.rol})`);
    await enviarDocumentoTelegram(
      pdf,
      `presupuesto-${presupuesto.id}.pdf`,
      `Presupuesto #${presupuesto.id} (EDITADO)\nCliente: ${presupuesto.clienteNombre}\nTotal: $${formatearMoneda(presupuesto.total)}`
    );
  } catch (error) {
    console.error("No se pudo generar o enviar el PDF del presupuesto editado:", error);
  }
  return NextResponse.json(presupuesto);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const { id } = await params;
  const actual = await prisma.presupuesto.findFirst({ where: { id: Number(id), negocioId: sesion.negocioId } });
  if (!actual) return NextResponse.json({ error: "Presupuesto no encontrado" }, { status: 404 });
  await prisma.presupuesto.delete({ where: { id: actual.id } });
  return NextResponse.json({ ok: true });
}
