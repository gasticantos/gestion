import { NextRequest, NextResponse } from "next/server";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { consultarReporte } from "@/lib/consultaReportes";
import { sesionActual } from "@/lib/sesionServidor";
import { reporteSoloCaja } from "@/lib/permisos";
import { formatearMoneda } from "@/lib/formato";

const METODO_LABEL = {
  EFECTIVO: "Efectivo",
  TARJETA: "Tarjeta",
  TRANSFERENCIA: "Transferencia",
  FIADO: "Cuenta corriente",
} as const;

export async function GET(req: NextRequest) {
  const sesion = await sesionActual();
  if (!sesion) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  // El cajero solo puede ver la caja abierta: se ignora cualquier período que pida.
  const params = reporteSoloCaja(sesion.rol) ? new URLSearchParams("modo=caja") : new URL(req.url).searchParams;
  const reporte = await consultarReporte(params, sesion.negocioId);
  if (!reporte) return NextResponse.json({ error: "Período inválido" }, { status: 400 });

  const doc = new jsPDF();
  const moneda = (valor: number) => `$${formatearMoneda(valor)}`;
  const periodoBase =
    reporte.caja ? `Caja #${reporte.caja.id} · ${reporte.caja.cerradoAt ? "Cerrada" : "Abierta"}`
      : reporte.modoCaja ? "Caja actual - Sin caja abierta" : reporte.desde === reporte.hasta ? reporte.desde : `${reporte.desde} al ${reporte.hasta}`;
  const periodo = periodoBase + (reporte.modoCaja ? "" : " (07 a 07 h Argentina)");
  const obtenerY = () =>
    ((doc as typeof doc & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 20) + 9;

  doc.setFontSize(18);
  doc.text("Reporte completo de ventas", 14, 16);
  doc.setFontSize(10);
  doc.text(`Periodo: ${periodo}`, 14, 23);

  autoTable(doc, {
    startY: 29,
    head: [["Resumen", "Valor"]],
    body: [
      ["Total combinado", moneda(reporte.combinado.total)],
      ["Mostrador", moneda(reporte.porCanal.MOSTRADOR.total)],
      ["Mesas", moneda(reporte.porCanal.MESA.total)],
      ["Cantidad de ventas", String(reporte.cantidadVentas)],
      ["Propinas", moneda(reporte.combinado.propina)],
      ["Cobros de cuenta corriente", moneda(reporte.cobrosCuentaCorriente.total)],
    ],
    theme: "grid",
  });

  autoTable(doc, {
    startY: obtenerY(),
    head: [["Cobros de cuenta corriente", "Importe"]],
    body: [
      ["Efectivo", moneda(reporte.cobrosCuentaCorriente.porMetodo.EFECTIVO)],
      ["Tarjeta", moneda(reporte.cobrosCuentaCorriente.porMetodo.TARJETA)],
      ["Transferencia", moneda(reporte.cobrosCuentaCorriente.porMetodo.TRANSFERENCIA)],
      ["Total cobrado", moneda(reporte.cobrosCuentaCorriente.total)],
    ],
    theme: "grid",
  });

  const canales = [
    ["Mostrador", reporte.porCanal.MOSTRADOR],
    ["Mesas", reporte.porCanal.MESA],
    ["Combinado", reporte.combinado],
  ] as const;
  for (const [titulo, datos] of canales) {
    autoTable(doc, {
      startY: obtenerY(),
      head: [[titulo, "Importe"]],
      body: (Object.keys(METODO_LABEL) as (keyof typeof METODO_LABEL)[])
        .map((metodo) => [METODO_LABEL[metodo], moneda(datos.pagos[metodo])])
        .concat([
          ["  Tarjeta QR", moneda(datos.tarjetas.QR)],
          ["  Tarjeta Debito", moneda(datos.tarjetas.DEBITO)],
          ["  Tarjeta Credito", moneda(datos.tarjetas.CREDITO)],
          ["Propina", moneda(datos.propina)],
          ["Total ventas", moneda(datos.total)],
        ]),
      theme: "grid",
    });
  }

  if (reporte.serieDiaria.length > 0) {
    autoTable(doc, {
      startY: obtenerY(),
      head: [["Evolucion diaria", "Total"]],
      body: reporte.serieDiaria.map((dia) => [dia.fecha, moneda(dia.total)]),
      theme: "grid",
    });
  }

  if (reporte.categorias.length > 0) {
    autoTable(doc, {
      startY: obtenerY(),
      head: [["Categoria", "Cantidad", "Importe"]],
      body: reporte.categorias.map((categoria) => [
        categoria.categoria,
        String(categoria.cantidad),
        moneda(categoria.importe),
      ]),
      theme: "grid",
    });
  }

  autoTable(doc, {
    startY: obtenerY(),
    head: [["Tipo", "Cantidad", "Importe"]],
    body: [
      ["Comida", String(reporte.porTipo.comida.cantidad), moneda(reporte.porTipo.comida.importe)],
      ["Resto (bebidas y otros)", String(reporte.porTipo.otros.cantidad), moneda(reporte.porTipo.otros.importe)],
    ],
    theme: "grid",
  });

  for (const [titulo, esComida] of [["Productos - Comida", true], ["Productos - Resto (bebidas y otros)", false]] as const) {
    const lista = reporte.productos.filter((producto) => producto.comida === esComida);
    autoTable(doc, {
      startY: obtenerY(),
      head: [[titulo, "Cantidad", "Importe"]],
      body:
        lista.length > 0
          ? lista.map((producto) => [producto.nombre, String(producto.cantidad), moneda(producto.importe)])
          : [["Sin ventas en el periodo", "", ""]],
      theme: "grid",
    });
  }

  const pdf = doc.output("arraybuffer");
  const nombre = `reporte-ventas-${reporte.desde}-${reporte.hasta}.pdf`;
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nombre}"`,
      "Cache-Control": "no-store",
    },
  });
}
