import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { cuitValido } from "@/lib/arca";

// CUIT opcional: vacío = sin CUIT; si se carga, tiene que ser válido. undefined = no se tocó.
function leerCuit(valor: unknown): { cuit?: string | null; error?: string } {
  if (valor === undefined) return {};
  const digitos = String(valor ?? "").replace(/D/g, "");
  if (!digitos) return { cuit: null };
  if (!cuitValido(digitos)) return { error: "El CUIT no es válido (tienen que ser 11 números)" };
  return { cuit: digitos };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cliente = await prisma.cliente.findUnique({
    where: { id: Number(id) },
    include: { movimientos: { orderBy: { createdAt: "desc" } } },
  });
  if (!cliente) {
    return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
  }
  return NextResponse.json(cliente);
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json();
  const { nombre, telefono, activo } = body;
  const cuit = leerCuit(body.cuit);
  if (cuit.error) return NextResponse.json({ error: cuit.error }, { status: 400 });

  const cliente = await prisma.cliente.update({
    where: { id: Number(id) },
    // Solo se permite dar de alta; dar de baja no está permitido.
    data: { nombre, telefono: telefono || null, cuit: cuit.cuit, ...(activo === true ? { activo: true } : {}) },
  });
  return NextResponse.json(cliente);
}

// Los clientes no se dan de baja: pueden tener cuenta corriente con saldo o historial.
export async function DELETE() {
  return NextResponse.json({ error: "Los clientes no se pueden dar de baja" }, { status: 409 });
}
