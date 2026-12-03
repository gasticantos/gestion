import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";
import { formatearMoneda } from "@/lib/formato";
import { notificarNuevaImpresion } from "@/lib/notificarImpresion";
import { CONDICIONES_IVA, TIPOS_COMPROBANTE, cuitEmisor, urlQrComprobante, type IvaFactura, type LineaFactura } from "@/lib/arca";

const CODIGOS: Record<number, string> = { 1: "01", 6: "06", 3: "03", 8: "08" };
const NOMBRE_DOC: Record<number, string> = { 80: "CUIT", 96: "DNI" };
const dd = (fecha: string) => fecha.split("-").reverse().join("/");
const nro = (puntoVenta: number, numero: number) => `${String(puntoVenta).padStart(5, "0")}-${String(numero).padStart(8, "0")}`;
const dinero = (valor: number) => `$${formatearMoneda(valor)}`;
// Anchos en caracteres para que cada fila entre en una sola línea del papel de 80 mm.
const fila = (etiqueta: string, valor: number, ancho = 30) => `${etiqueta}${dinero(valor).padStart(Math.max(1, ancho - etiqueta.length))}`;
const detalle = (cantidad: number, unitario: number, total: number) => {
  const izquierda = `${formatearMoneda(cantidad)} x ${dinero(unitario)}`;
  return `${izquierda}${dinero(total).padStart(Math.max(1, 36 - izquierda.length))}`;
};

// Arma el ticket (con las marcas del agente de impresión) de una factura o nota de crédito,
// con el código QR de ARCA.
export async function generarTicketFactura(negocioId: number, facturaId: number) {
  const factura = await prisma.facturaElectronica.findFirst({
    where: { id: facturaId, negocioId },
    include: { facturaAnulada: { select: { cbteTipo: true, puntoVenta: true, numero: true } } },
  });
  if (!factura) throw new Error("Factura no encontrada");
  const conf = await prisma.configuracion.findUnique({ where: { negocioId } });
  const tipo = TIPOS_COMPROBANTE[factura.cbteTipo];
  const esA = tipo?.letra === "A";
  const items = factura.items as unknown as LineaFactura[];
  const ivas = factura.ivas as unknown as IvaFactura[];

  const lineas: string[] = [
    `[[TITLE]] ${conf?.razonSocial || conf?.nombrePrograma || ""}`,
    `[[CENTER]] CUIT ${conf?.cuit || cuitEmisor()} - IVA Responsable Inscripto`,
    `[[CENTER]] ${conf?.domicilioFiscal || ""}`,
    `[[CENTER]] IIBB ${conf?.ingresosBrutos || "-"} - Inicio act. ${conf?.inicioActividades || "-"}`,
    "[[HR]]",
    `[[SUBTITLE]] ${(tipo?.nombre || "Comprobante").toUpperCase()} (COD. ${CODIGOS[factura.cbteTipo] ?? ""})`,
    `[[CENTER]] Nro ${nro(factura.puntoVenta, factura.numero)}`,
    `[[CENTER]] Fecha ${dd(factura.fecha)}`,
    "[[HR]]",
    `[[CENTER]] Cliente: ${factura.receptorNombre}`,
  ];
  if (factura.docTipo !== 99) lineas.push(`[[CENTER]] ${NOMBRE_DOC[factura.docTipo] ?? "Doc."} ${factura.docNro}`);
  lineas.push(`[[CENTER]] ${CONDICIONES_IVA[factura.condicionIvaReceptor] ?? ""}`);
  if (factura.receptorDomicilio) lineas.push(`[[CENTER]] ${factura.receptorDomicilio}`);
  if (factura.facturaAnulada) {
    const anulada = factura.facturaAnulada;
    lineas.push(`[[CENTER]] Anula: ${TIPOS_COMPROBANTE[anulada.cbteTipo]?.nombre ?? ""} ${nro(anulada.puntoVenta, anulada.numero)}`);
  }
  lineas.push("[[HR]]");

  for (const item of items) {
    const total = esA ? item.total / (1 + item.alicuota / 100) : item.total;
    lineas.push(`[[RECEIPT_ITEM]] ${item.descripcion}${esA ? ` (IVA ${item.alicuota}%)` : ""}`);
    lineas.push(`[[DETAIL]] ${detalle(item.cantidad, total / (item.cantidad || 1), total)}`);
  }
  lineas.push("[[HR]]");

  if (esA) {
    lineas.push(`[[ROW]] ${fila("NETO GRAVADO", factura.neto)}`);
    for (const iva of ivas) lineas.push(`[[ROW]] ${fila(`IVA ${iva.alicuota}%`, iva.importe)}`);
    lineas.push(`[[TOTAL]] ${fila("TOTAL", factura.total, 20)}`);
  } else {
    lineas.push(`[[TOTAL]] ${fila("TOTAL", factura.total, 20)}`);
    lineas.push("[[CENTER]] Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)");
    lineas.push(`[[ROW]] ${fila("IVA CONTENIDO", factura.iva)}`);
  }
  lineas.push("[[HR]]");

  const png = await QRCode.toBuffer(urlQrComprobante(factura), { type: "png", margin: 1, width: 264, errorCorrectionLevel: "M" });
  lineas.push(`[[QR]] ${png.toString("base64")}`);
  lineas.push(`[[CENTER]] CAE ${factura.cae}`);
  lineas.push(`[[CENTER]] Vto. CAE ${dd(factura.caeVence)}`);
  lineas.push("[[FOOTER]] Comprobante autorizado por ARCA");
  lineas.push("");
  return lineas.join("\n");
}

// Manda el ticket a la cola de impresión (Epson de la caja). Las PCs con el agente viejo
// lo imprimen sin el QR.
export async function encolarTicketFactura(negocioId: number, facturaId: number) {
  const contenido = await generarTicketFactura(negocioId, facturaId);
  await prisma.impresionTrabajo.create({
    data: { tipo: "TICKET", contenido, negocioId },
    select: { id: true },
  });
  await notificarNuevaImpresion();
}
