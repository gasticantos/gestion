import { prisma } from "@/lib/prisma";
import { emitirComprobante, ErrorArca, cuitValido, type LineaFactura } from "@/lib/arca";

export type DatosReceptor = {
  tipo: "A" | "B";
  cuit?: string;
  dni?: string;
  nombre?: string;
  domicilio?: string;
  condicionIva?: number;
};

const redondear = (valor: number) => Math.round(valor * 100) / 100;
const CONDICIONES_FACTURA_A = [1, 6, 13, 16];
const CONDICIONES_FACTURA_B = [4, 5, 6, 13, 15, 16];

// Una factura "vigente" es una factura (no nota de crédito) que todavía no fue anulada.
const filtroFacturaVigente = { cbteTipo: { in: [1, 6] }, notaCredito: { is: null } };

function receptorValidado(datos: DatosReceptor) {
  const cuit = String(datos.cuit || "").replace(/\D/g, "");
  const dni = String(datos.dni || "").replace(/\D/g, "");
  const nombre = String(datos.nombre || "").trim().slice(0, 120);
  const domicilio = String(datos.domicilio || "").trim().slice(0, 200) || null;
  const condicion = Number(datos.condicionIva);

  if (datos.tipo === "A") {
    if (!cuitValido(cuit)) throw new ErrorArca("El CUIT del cliente no es válido");
    if (!nombre) throw new ErrorArca("Falta la razón social del cliente");
    if (!CONDICIONES_FACTURA_A.includes(condicion)) {
      throw new ErrorArca("La Factura A es para responsables inscriptos o monotributistas");
    }
    return { cbteTipo: 1, docTipo: 80, docNro: cuit, nombre, domicilio, condicion, cuit };
  }

  const condicionB = Number.isInteger(condicion) && condicion > 0 ? condicion : 5;
  if (!CONDICIONES_FACTURA_B.includes(condicionB)) {
    throw new ErrorArca("A un responsable inscripto se le hace Factura A");
  }
  if (cuit) {
    if (!cuitValido(cuit)) throw new ErrorArca("El CUIT no es válido");
    return { cbteTipo: 6, docTipo: 80, docNro: cuit, nombre: nombre || "Consumidor Final", domicilio, condicion: condicionB, cuit };
  }
  if (dni) {
    if (dni.length < 7 || dni.length > 8) throw new ErrorArca("El DNI no es válido");
    return { cbteTipo: 6, docTipo: 96, docNro: dni, nombre: nombre || "Consumidor Final", domicilio, condicion: condicionB, cuit: null };
  }
  return { cbteTipo: 6, docTipo: 99, docNro: "0", nombre: nombre || "Consumidor Final", domicilio, condicion: condicionB, cuit: null };
}

// Arma las líneas de la factura con los productos de la venta. El descuento (y lo que no
// sea producto, como la propina) no va: se reparte el total cobrado entre los productos.
function lineasDeVenta(venta: {
  total: number;
  pedidos: { items: { productoId: number; cantidad: number; precioUnitario: number; subtotal: number; producto: { nombre: string; alicuotaIva: number } }[] }[];
}): LineaFactura[] {
  const agrupadas = new Map<string, LineaFactura & { subtotal: number }>();
  for (const item of venta.pedidos.flatMap((pedido) => pedido.items)) {
    const clave = `${item.productoId}:${item.precioUnitario}`;
    const actual = agrupadas.get(clave);
    if (actual) {
      actual.cantidad += item.cantidad;
      actual.subtotal += item.subtotal;
    } else {
      agrupadas.set(clave, {
        descripcion: item.producto.nombre,
        cantidad: item.cantidad,
        subtotal: item.subtotal,
        total: 0,
        alicuota: item.producto.alicuotaIva,
      });
    }
  }
  const lineas = [...agrupadas.values()].filter((linea) => linea.subtotal > 0);
  const suma = lineas.reduce((total, linea) => total + linea.subtotal, 0);
  if (suma <= 0 || venta.total <= 0) throw new ErrorArca("La venta no tiene importe para facturar");
  const factor = venta.total / suma;
  for (const linea of lineas) linea.total = redondear(linea.subtotal * factor);
  // Ajuste de centavos para que la suma dé exactamente el total cobrado.
  const diferencia = redondear(venta.total - lineas.reduce((total, linea) => total + linea.total, 0));
  if (diferencia !== 0) {
    const mayor = lineas.reduce((a, b) => (b.total > a.total ? b : a));
    mayor.total = redondear(mayor.total + diferencia);
  }
  return lineas.map(({ descripcion, cantidad, total, alicuota }) => ({ descripcion, cantidad: redondear(cantidad), total, alicuota }));
}

export async function facturarVenta(negocioId: number, ventaId: number, datos: DatosReceptor, usuarioNombre: string) {
  const venta = await prisma.venta.findFirst({
    where: { id: ventaId, negocioId },
    include: {
      cliente: true,
      pedidos: { include: { items: { include: { producto: { select: { nombre: true, alicuotaIva: true } } } } } },
    },
  });
  if (!venta) throw new ErrorArca("Venta no encontrada");
  if (venta.estado !== "CERRADA") throw new ErrorArca("Solo se pueden facturar ventas cobradas");

  const receptor = receptorValidado(datos);
  const lineas = lineasDeVenta(venta);

  const factura = await emitirComprobante(
    negocioId,
    { cbteTipo: receptor.cbteTipo, docTipo: receptor.docTipo, docNro: receptor.docNro, condicionIvaReceptor: receptor.condicion, lineas },
    {
      antes: async (tx) => {
        const yaFacturada = await tx.facturaElectronica.findFirst({ where: { ventaId, ...filtroFacturaVigente } });
        if (yaFacturada) throw new ErrorArca("Esta venta ya tiene una factura. Anulala antes de hacer otra.");
      },
      guardar: (tx, comprobante) =>
        tx.facturaElectronica.create({
          data: {
            negocioId,
            ventaId,
            cbteTipo: receptor.cbteTipo,
            puntoVenta: comprobante.puntoVenta,
            numero: comprobante.numero,
            fecha: comprobante.fecha,
            cae: comprobante.cae,
            caeVence: comprobante.caeVence,
            docTipo: receptor.docTipo,
            docNro: receptor.docNro,
            receptorNombre: receptor.nombre,
            receptorDomicilio: receptor.domicilio,
            condicionIvaReceptor: receptor.condicion,
            neto: comprobante.neto,
            iva: comprobante.iva,
            total: comprobante.total,
            items: lineas,
            ivas: comprobante.ivas,
            usuarioNombre,
          },
        }),
    }
  );

  // Si la venta tiene cliente, guardarle los datos fiscales para la próxima vez.
  if (venta.clienteId && receptor.cuit) {
    await prisma.cliente
      .update({
        where: { id: venta.clienteId },
        data: { cuit: receptor.cuit, condicionIva: String(receptor.condicion), domicilio: receptor.domicilio ?? venta.cliente?.domicilio ?? null },
      })
      .catch(() => {});
  }
  return factura;
}

// Anula una factura emitiendo la nota de crédito por el mismo importe.
export async function anularFactura(negocioId: number, facturaId: number, usuarioNombre: string) {
  const factura = await prisma.facturaElectronica.findFirst({
    where: { id: facturaId, negocioId },
    include: { notaCredito: { select: { id: true } } },
  });
  if (!factura) throw new ErrorArca("Factura no encontrada");
  if (factura.cbteTipo !== 1 && factura.cbteTipo !== 6) throw new ErrorArca("Solo se pueden anular facturas");
  if (factura.notaCredito) throw new ErrorArca("Esta factura ya fue anulada");

  const cbteTipo = factura.cbteTipo === 1 ? 3 : 8;
  const lineas = factura.items as unknown as LineaFactura[];
  return emitirComprobante(
    negocioId,
    {
      cbteTipo,
      docTipo: factura.docTipo,
      docNro: factura.docNro,
      condicionIvaReceptor: factura.condicionIvaReceptor,
      lineas,
      asociado: { cbteTipo: factura.cbteTipo, puntoVenta: factura.puntoVenta, numero: factura.numero, fecha: factura.fecha },
    },
    {
      antes: async (tx) => {
        const yaAnulada = await tx.facturaElectronica.findFirst({ where: { facturaAnuladaId: factura.id } });
        if (yaAnulada) throw new ErrorArca("Esta factura ya fue anulada");
      },
      guardar: (tx, comprobante) =>
        tx.facturaElectronica.create({
          data: {
            negocioId,
            ventaId: factura.ventaId,
            cbteTipo,
            puntoVenta: comprobante.puntoVenta,
            numero: comprobante.numero,
            fecha: comprobante.fecha,
            cae: comprobante.cae,
            caeVence: comprobante.caeVence,
            docTipo: factura.docTipo,
            docNro: factura.docNro,
            receptorNombre: factura.receptorNombre,
            receptorDomicilio: factura.receptorDomicilio,
            condicionIvaReceptor: factura.condicionIvaReceptor,
            neto: comprobante.neto,
            iva: comprobante.iva,
            total: comprobante.total,
            items: lineas,
            ivas: comprobante.ivas,
            facturaAnuladaId: factura.id,
            usuarioNombre,
          },
        }),
    }
  );
}
