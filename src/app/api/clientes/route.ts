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

export async function GET() {
  const clientes = await prisma.cliente.findMany({
    orderBy: { nombre: "asc" },
  });
  return NextResponse.json(clientes);
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { nombre, telefono } = body;
  const cuit = leerCuit(body.cuit);
  if (cuit.error) return NextResponse.json({ error: cuit.error }, { status: 400 });

  if (!nombre || typeof nombre !== "string") {
    return NextResponse.json({ error: "El nombre es obligatorio" }, { status: 400 });
  }

  const cliente = await prisma.cliente.create({
    data: { nombre, telefono: telefono || null, cuit: cuit.cuit ?? null },
  });
  return NextResponse.json(cliente, { status: 201 });
}
