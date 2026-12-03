import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import QRCode from "qrcode";
import { formatearMoneda } from "@/lib/formato";
import { CONDICIONES_IVA, TIPOS_COMPROBANTE, urlQrComprobante, type IvaFactura, type LineaFactura } from "@/lib/arca";

type FacturaPdf = {
  cbteTipo: number;
  puntoVenta: number;
  numero: number;
  fecha: string;
  cae: string;
  caeVence: string;
  docTipo: number;
  docNro: string;
  receptorNombre: string;
  receptorDomicilio: string | null;
  condicionIvaReceptor: number;
  neto: number;
  iva: number;
  total: number;
  items: unknown;
  ivas: unknown;
  facturaAnulada?: { cbteTipo: number; puntoVenta: number; numero: number } | null;
};

type Emisor = {
  razonSocial: string;
  cuit: string;
  domicilio: string;
  ingresosBrutos: string;
  inicioActividades: string;
};

const CODIGOS: Record<number, string> = { 1: "01", 6: "06", 3: "03", 8: "08" };
const NOMBRE_DOC: Record<number, string> = { 80: "CUIT", 96: "DNI", 99: "Doc." };

const dd = (fecha: string) => fecha.split("-").reverse().join("/");
const numeroComprobante = (puntoVenta: number, numero: number) =>
  `${String(puntoVenta).padStart(5, "0")}-${String(numero).padStart(8, "0")}`;

export function nombreComprobante(f: { cbteTipo: number; puntoVenta: number; numero: number }) {
  return `${TIPOS_COMPROBANTE[f.cbteTipo]?.nombre ?? "Comprobante"} ${numeroComprobante(f.puntoVenta, f.numero)}`;
}

export async function generarPdfFactura(factura: FacturaPdf, emisor: Emisor): Promise<ArrayBuffer> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const ancho = doc.internal.pageSize.getWidth();
  const margen = 12;
  const util = ancho - margen * 2;
  const moneda = (valor: number) => `$ ${formatearMoneda(valor)}`;
  const tipo = TIPOS_COMPROBANTE[factura.cbteTipo];
  const esA = tipo?.letra === "A";
  const items = factura.items as LineaFactura[];
  const ivas = factura.ivas as IvaFactura[];

  // Encabezado
  doc.setDrawColor(0);
  doc.setLineWidth(0.3);
  doc.rect(margen, margen, util, 8);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("ORIGINAL", ancho / 2, margen + 5.7, { align: "center" });
  const yCab = margen + 8;
  doc.rect(margen, yCab, util, 42);
  doc.line(ancho / 2, yCab + 14, ancho / 2, yCab + 42);
  doc.rect(ancho / 2 - 8, yCab, 16, 14);
  doc.setFontSize(22);
  doc.text(tipo?.letra ?? "", ancho / 2, yCab + 8.5, { align: "center" });
  doc.setFontSize(7);
  doc.text(`COD. ${CODIGOS[factura.cbteTipo] ?? ""}`, ancho / 2, yCab + 12.5, { align: "center" });

  doc.setFontSize(14);
  doc.text(emisor.razonSocial, margen + util / 4, yCab + 9, { align: "center" });
  doc.setFontSize(9);
  let y = yCab + 22;
  const campo = (x: number, etiqueta: string, valor: string, maxAncho = util / 2 - 6) => {
    doc.setFont("helvetica", "bold");
    doc.text(`${etiqueta} `, x, y);
    const desplazamiento = doc.getTextWidth(`${etiqueta} `);
    doc.setFont("helvetica", "normal");
    const lineas = doc.splitTextToSize(valor, maxAncho - desplazamiento);
    doc.text(lineas, x + desplazamiento, y);
    y += 5 * lineas.length;
  };
  campo(margen + 3, "Razón Social:", emisor.razonSocial);
  campo(margen + 3, "Domicilio Comercial:", emisor.domicilio);
  campo(margen + 3, "Condición frente al IVA:", "IVA Responsable Inscripto");

  const xDer = ancho / 2 + 10;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(tipo?.notaCredito ? "NOTA DE CRÉDITO" : "FACTURA", xDer, yCab + 9);
  doc.setFontSize(9);
  y = yCab + 20;
  campo(xDer, "Punto de Venta:", String(factura.puntoVenta).padStart(5, "0") + "    Comp. Nro: " + String(factura.numero).padStart(8, "0"));
  campo(xDer, "Fecha de Emisión:", dd(factura.fecha));
  campo(xDer, "CUIT:", emisor.cuit);
  campo(xDer, "Ingresos Brutos:", emisor.ingresosBrutos);
  campo(xDer, "Fecha de Inicio de Actividades:", emisor.inicioActividades);

  // Receptor
  const yRec = yCab + 44;
  doc.rect(margen, yRec, util, factura.facturaAnulada ? 22 : 17);
  y = yRec + 6;
  const docTexto = factura.docTipo === 99 ? "-" : factura.docNro;
  campo(margen + 3, `${NOMBRE_DOC[factura.docTipo] ?? "Doc."}:`, docTexto, 60);
  y = yRec + 6;
  campo(margen + 70, "Apellido y Nombre / Razón Social:", factura.receptorNombre, util - 72);
  const yLinea2 = Math.max(y, yRec + 11);
  y = yLinea2;
  campo(margen + 3, "Condición frente al IVA:", CONDICIONES_IVA[factura.condicionIvaReceptor] ?? "-", 90);
  y = yLinea2;
  campo(margen + 95, "Domicilio:", factura.receptorDomicilio || "-", util - 97);
  if (factura.facturaAnulada) {
    y = yRec + 18.5;
    campo(margen + 3, "Comprobante asociado:", nombreComprobante(factura.facturaAnulada), util - 6);
  }

  // Detalle
  const cuerpo = items.map((item) => {
    const neto = item.total / (1 + item.alicuota / 100);
    return esA
      ? [
          item.descripcion,
          formatearMoneda(item.cantidad),
          formatearMoneda(neto / (item.cantidad || 1)),
          formatearMoneda(neto),
          `${item.alicuota}%`,
          formatearMoneda(item.total),
        ]
      : [item.descripcion, formatearMoneda(item.cantidad), formatearMoneda(item.total / (item.cantidad || 1)), formatearMoneda(item.total)];
  });
  autoTable(doc, {
    startY: yRec + (factura.facturaAnulada ? 26 : 21),
    margin: { left: margen, right: margen },
    head: [esA ? ["Producto / Servicio", "Cantidad", "Precio Unit.", "Subtotal", "Alícuota IVA", "Subtotal c/IVA"] : ["Producto / Servicio", "Cantidad", "Precio Unit.", "Subtotal"]],
    body: cuerpo,
    theme: "grid",
    styles: { fontSize: 8.5, cellPadding: 1.6, lineColor: [180, 180, 180], lineWidth: 0.1, textColor: 0 },
    headStyles: { fillColor: [225, 225, 225], textColor: 0, fontStyle: "bold" },
    columnStyles: esA
      ? { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "center" }, 5: { halign: "right" } }
      : { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" } },
  });
  const finTabla = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  // Totales
  const filasTotales: [string, string][] = esA
    ? [
        ["Importe Neto Gravado:", moneda(factura.neto)],
        ...ivas.map((iva): [string, string] => [`IVA ${iva.alicuota}%:`, moneda(iva.importe)]),
        ["Importe Otros Tributos:", moneda(0)],
        ["Importe Total:", moneda(factura.total)],
      ]
    : [
        ["Subtotal:", moneda(factura.total)],
        ["Importe Otros Tributos:", moneda(0)],
        ["Importe Total:", moneda(factura.total)],
      ];
  const altoTotales = filasTotales.length * 5.5 + 6;
  const yTot = Math.max(finTabla + 8, 200);
  doc.rect(margen, yTot, util, altoTotales + (esA ? 0 : 12));
  y = yTot + 6;
  doc.setFontSize(9.5);
  for (const [etiqueta, valor] of filasTotales) {
    doc.setFont("helvetica", "bold");
    doc.text(etiqueta, ancho - margen - 45, y, { align: "right" });
    doc.text(valor, ancho - margen - 3, y, { align: "right" });
    y += 5.5;
  }
  if (!esA) {
    // Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)
    doc.setFontSize(8);
    doc.setFont("helvetica", "bold");
    doc.text("Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)", margen + 3, y + 1);
    doc.setFont("helvetica", "normal");
    doc.text(`IVA Contenido: ${moneda(factura.iva)}`, margen + 3, y + 6);
  }

  // Pie: QR + CAE
  const yPie = yTot + altoTotales + (esA ? 0 : 12) + 5;
  const qr = await QRCode.toDataURL(urlQrComprobante({ ...factura }), { margin: 0, width: 240 });
  doc.addImage(qr, "PNG", margen, yPie, 30, 30);
  doc.setFont("helvetica", "bolditalic");
  doc.setFontSize(10);
  doc.text("Comprobante Autorizado", margen + 35, yPie + 14);
  doc.setFont("helvetica", "bold");
  doc.text("CAE N°:", ancho - margen - 45, yPie + 6, { align: "right" });
  doc.text("Fecha de Vto. de CAE:", ancho - margen - 45, yPie + 12, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.text(factura.cae, ancho - margen - 3, yPie + 6, { align: "right" });
  doc.text(dd(factura.caeVence), ancho - margen - 3, yPie + 12, { align: "right" });

  return doc.output("arraybuffer");
}
