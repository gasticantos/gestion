import https from "node:https";
import forge from "node-forge";
import { prisma } from "@/lib/prisma";
import { fechaArgentinaYMD } from "@/lib/formato";
import type { TransaccionCaja } from "@/lib/cajaManual";

// Facturación electrónica con ARCA (ex AFIP): WSAA para autenticarse y WSFEv1 para pedir el CAE.
// El certificado y la clave privada vienen de variables de entorno (nunca del repositorio).

const PRODUCCION = process.env.ARCA_PRODUCCION === "true";
const URL_WSAA = PRODUCCION
  ? "https://wsaa.afip.gov.ar/ws/services/LoginCms"
  : "https://wsaahomo.afip.gov.ar/ws/services/LoginCms";
const URL_WSFE = PRODUCCION
  ? "https://servicios1.afip.gov.ar/wsfev1/service.asmx"
  : "https://wswhomo.afip.gov.ar/wsfev1/service.asmx";

// El servidor de facturación de ARCA usa una clave Diffie-Hellman de 1024 bits que OpenSSL 3
// rechaza por defecto ("dh key too small"); se baja el nivel de seguridad solo para ARCA.
const agenteArca = new https.Agent({ ciphers: "DEFAULT@SECLEVEL=1", keepAlive: true });

export class ErrorArca extends Error {}

export const TIPOS_COMPROBANTE: Record<number, { letra: "A" | "B"; nombre: string; notaCredito: boolean }> = {
  1: { letra: "A", nombre: "Factura A", notaCredito: false },
  6: { letra: "B", nombre: "Factura B", notaCredito: false },
  3: { letra: "A", nombre: "Nota de crédito A", notaCredito: true },
  8: { letra: "B", nombre: "Nota de crédito B", notaCredito: true },
};

// Condición frente al IVA del receptor (obligatoria en WSFE).
export const CONDICIONES_IVA: Record<number, string> = {
  1: "IVA Responsable Inscripto",
  4: "IVA Sujeto Exento",
  5: "Consumidor Final",
  6: "Responsable Monotributo",
  13: "Monotributista Social",
  15: "IVA No Alcanzado",
  16: "Monotributo Trabajador Independiente Promovido",
};

const ID_ALICUOTA: Record<string, number> = { "0": 3, "2.5": 9, "5": 8, "10.5": 4, "21": 5, "27": 6 };
export const ALICUOTAS_IVA = [21, 10.5, 27, 5, 2.5, 0];

export function arcaConfigurado() {
  return Boolean(process.env.ARCA_CERT && process.env.ARCA_KEY && process.env.ARCA_CUIT);
}
export function puntoVentaArca() {
  return Number(process.env.ARCA_PUNTO_VENTA || 2);
}
export function cuitEmisor() {
  return String(process.env.ARCA_CUIT || "").replace(/\D/g, "");
}

export function cuitValido(cuit: string) {
  const digitos = cuit.replace(/\D/g, "");
  if (digitos.length !== 11) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((total, peso, i) => total + peso * Number(digitos[i]), 0);
  let verificador = 11 - (suma % 11);
  if (verificador === 11) verificador = 0;
  if (verificador === 10) return false;
  return verificador === Number(digitos[10]);
}

const redondear = (valor: number) => Math.round(valor * 100) / 100;
const pem = (valor: string | undefined) => String(valor || "").replace(/\\n/g, "\n").trim();
const desescapar = (texto: string) =>
  texto.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function etiqueta(xml: string, nombre: string) {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${nombre}>([\\s\\S]*?)</(?:\\w+:)?${nombre}>`));
  return m ? m[1] : null;
}
function etiquetas(xml: string, nombre: string) {
  return [...xml.matchAll(new RegExp(`<(?:\\w+:)?${nombre}>([\\s\\S]*?)</(?:\\w+:)?${nombre}>`, "g"))].map((m) => m[1]);
}

async function llamarSoap(url: string, accion: string, cuerpo: string) {
  const sobre =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ' +
    'xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov" xmlns:ar="http://ar.gov.afip.dif.FEV1/">' +
    `<soapenv:Header/><soapenv:Body>${cuerpo}</soapenv:Body></soapenv:Envelope>`;
  let respuesta: { status: number; texto: string };
  try {
    respuesta = await new Promise((resolve, reject) => {
      const pedido = https.request(
        url,
        {
          method: "POST",
          agent: agenteArca,
          timeout: 30000,
          headers: {
            "Content-Type": "text/xml; charset=utf-8",
            SOAPAction: `"${accion}"`,
            "Content-Length": Buffer.byteLength(sobre),
          },
        },
        (res) => {
          const partes: Buffer[] = [];
          res.on("data", (parte: Buffer) => partes.push(parte));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, texto: Buffer.concat(partes).toString("utf8") }));
          res.on("error", reject);
        }
      );
      pedido.on("timeout", () => pedido.destroy(new Error("timeout")));
      pedido.on("error", reject);
      pedido.end(sobre);
    });
  } catch (error) {
    console.error("Error de conexión con ARCA", error);
    throw new ErrorArca("No se pudo conectar con ARCA. Probá de nuevo en un momento.");
  }
  const falla = etiqueta(respuesta.texto, "faultstring");
  if (falla) throw new ErrorArca(`ARCA: ${desescapar(falla)}`);
  if (respuesta.status < 200 || respuesta.status >= 300) throw new ErrorArca(`ARCA respondió con error ${respuesta.status}`);
  return respuesta.texto;
}

function firmarPedidoAcceso() {
  const ahora = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const tra =
    '<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header>' +
    `<uniqueId>${Math.floor(ahora / 1000)}</uniqueId><generationTime>${iso(ahora - 600000)}</generationTime>` +
    `<expirationTime>${iso(ahora + 600000)}</expirationTime></header><service>wsfe</service></loginTicketRequest>`;
  const certificado = forge.pki.certificateFromPem(pem(process.env.ARCA_CERT));
  const clave = forge.pki.privateKeyFromPem(pem(process.env.ARCA_KEY));
  const firmado = forge.pkcs7.createSignedData();
  firmado.content = forge.util.createBuffer(tra, "utf8");
  firmado.addCertificate(certificado);
  firmado.addSigner({
    key: clave,
    certificate: certificado,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime },
    ],
  });
  firmado.sign();
  return forge.util.encode64(forge.asn1.toDer(firmado.toAsn1()).getBytes());
}

// Devuelve token y firma vigentes; los guarda en la base porque ARCA no da otro mientras dure el actual.
async function credenciales(negocioId: number) {
  const leer = () =>
    prisma.configuracion.findUnique({
      where: { negocioId },
      select: { arcaToken: true, arcaSign: true, arcaTokenVence: true },
    });
  const vigente = (conf: Awaited<ReturnType<typeof leer>>) =>
    conf?.arcaToken && conf.arcaSign && conf.arcaTokenVence && conf.arcaTokenVence.getTime() - Date.now() > 5 * 60000
      ? { token: conf.arcaToken, sign: conf.arcaSign }
      : null;

  const guardadas = vigente(await leer());
  if (guardadas) return guardadas;

  let respuesta: string;
  try {
    respuesta = await llamarSoap(
      URL_WSAA,
      "",
      `<wsaa:loginCms><wsaa:in0>${firmarPedidoAcceso()}</wsaa:in0></wsaa:loginCms>`
    );
  } catch (error) {
    // Otro pedido simultáneo pudo haber obtenido el acceso recién.
    const otra = vigente(await leer());
    if (otra) return otra;
    throw error;
  }
  const ticket = desescapar(etiqueta(respuesta, "loginCmsReturn") || "");
  const token = etiqueta(ticket, "token");
  const sign = etiqueta(ticket, "sign");
  const vence = etiqueta(ticket, "expirationTime");
  if (!token || !sign || !vence) throw new ErrorArca("ARCA no devolvió el acceso");
  await prisma.configuracion.update({
    where: { negocioId },
    data: { arcaToken: token, arcaSign: sign, arcaTokenVence: new Date(vence) },
  });
  return { token, sign };
}

async function llamarWsfe(negocioId: number, metodo: string, interior: string) {
  const { token, sign } = await credenciales(negocioId);
  const auth = `<ar:Auth><ar:Token>${token}</ar:Token><ar:Sign>${sign}</ar:Sign><ar:Cuit>${cuitEmisor()}</ar:Cuit></ar:Auth>`;
  const xml = await llamarSoap(URL_WSFE, `http://ar.gov.afip.dif.FEV1/${metodo}`, `<ar:${metodo}>${auth}${interior}</ar:${metodo}>`);
  const errores = etiquetas(xml, "Err").map((err) => ({
    codigo: Number(etiqueta(err, "Code")),
    mensaje: desescapar(etiqueta(err, "Msg") || ""),
  }));
  return { xml, errores };
}

export async function ultimoAutorizado(negocioId: number, cbteTipo: number) {
  const { xml, errores } = await llamarWsfe(
    negocioId,
    "FECompUltimoAutorizado",
    `<ar:PtoVta>${puntoVentaArca()}</ar:PtoVta><ar:CbteTipo>${cbteTipo}</ar:CbteTipo>`
  );
  const numero = etiqueta(xml, "CbteNro");
  if (numero == null) throw new ErrorArca(errores.map((e) => e.mensaje).join(" · ") || "ARCA no informó el último número");
  return Number(numero);
}

export type LineaFactura = { descripcion: string; cantidad: number; total: number; alicuota: number };
export type IvaFactura = { alicuota: number; base: number; importe: number };

export type SolicitudComprobante = {
  cbteTipo: number;
  docTipo: number;
  docNro: string;
  condicionIvaReceptor: number;
  lineas: LineaFactura[];
  asociado?: { cbteTipo: number; puntoVenta: number; numero: number; fecha: string };
};

export type ComprobanteAutorizado = {
  puntoVenta: number;
  numero: number;
  fecha: string;
  cae: string;
  caeVence: string;
  neto: number;
  iva: number;
  total: number;
  ivas: IvaFactura[];
};

// Totales por alícuota. Los importes de las líneas ya incluyen IVA.
export function calcularIva(lineas: LineaFactura[]) {
  const porAlicuota = new Map<number, number>();
  for (const linea of lineas) {
    porAlicuota.set(linea.alicuota, (porAlicuota.get(linea.alicuota) ?? 0) + linea.total);
  }
  const ivas: IvaFactura[] = [...porAlicuota.entries()].map(([alicuota, totalConIva]) => {
    const total = redondear(totalConIva);
    const base = redondear(total / (1 + alicuota / 100));
    return { alicuota, base, importe: redondear(total - base) };
  });
  const neto = redondear(ivas.reduce((s, i) => s + i.base, 0));
  const iva = redondear(ivas.reduce((s, i) => s + i.importe, 0));
  return { ivas, neto, iva, total: redondear(neto + iva) };
}

const ymd = (fecha: string) => fecha.replace(/-/g, "");
const fechaGuiones = (texto: string) => `${texto.slice(0, 4)}-${texto.slice(4, 6)}-${texto.slice(6, 8)}`;

// Pide el CAE a ARCA y ejecuta `guardar` dentro de la misma transacción, con un bloqueo para
// que dos facturas simultáneas no tomen el mismo número. `antes` corre ya bloqueado y antes de
// llamar a ARCA (para verificar, por ejemplo, que la venta no se haya facturado recién).
export async function emitirComprobante<T>(
  negocioId: number,
  solicitud: SolicitudComprobante,
  pasos: {
    antes?: (tx: TransaccionCaja) => Promise<void>;
    guardar: (tx: TransaccionCaja, comprobante: ComprobanteAutorizado) => Promise<T>;
  }
): Promise<T> {
  if (!arcaConfigurado()) throw new ErrorArca("La facturación electrónica no está configurada");
  for (const linea of solicitud.lineas) {
    if (ID_ALICUOTA[String(linea.alicuota)] == null) throw new ErrorArca(`Alícuota de IVA inválida: ${linea.alicuota}%`);
  }
  const { ivas, neto, iva, total } = calcularIva(solicitud.lineas);
  if (total <= 0) throw new ErrorArca("El comprobante no tiene importe");

  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS bloqueado FROM pg_advisory_xact_lock(918273, ${negocioId}::integer)`;
      if (pasos.antes) await pasos.antes(tx);
      const puntoVenta = puntoVentaArca();
      const fecha = fechaArgentinaYMD();
      for (let intento = 0; ; intento++) {
        const numero = (await ultimoAutorizado(negocioId, solicitud.cbteTipo)) + 1;
        const asociado = solicitud.asociado
          ? `<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>${solicitud.asociado.cbteTipo}</ar:Tipo><ar:PtoVta>${solicitud.asociado.puntoVenta}</ar:PtoVta>` +
            `<ar:Nro>${solicitud.asociado.numero}</ar:Nro><ar:Cuit>${cuitEmisor()}</ar:Cuit><ar:CbteFch>${ymd(solicitud.asociado.fecha)}</ar:CbteFch></ar:CbteAsoc></ar:CbtesAsoc>`
          : "";
        const alicuotas = ivas
          .map((i) => `<ar:AlicIva><ar:Id>${ID_ALICUOTA[String(i.alicuota)]}</ar:Id><ar:BaseImp>${i.base.toFixed(2)}</ar:BaseImp><ar:Importe>${i.importe.toFixed(2)}</ar:Importe></ar:AlicIva>`)
          .join("");
        const detalle =
          `<ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${puntoVenta}</ar:PtoVta><ar:CbteTipo>${solicitud.cbteTipo}</ar:CbteTipo></ar:FeCabReq>` +
          `<ar:FeDetReq><ar:FECAEDetRequest><ar:Concepto>1</ar:Concepto><ar:DocTipo>${solicitud.docTipo}</ar:DocTipo><ar:DocNro>${solicitud.docNro}</ar:DocNro>` +
          `<ar:CbteDesde>${numero}</ar:CbteDesde><ar:CbteHasta>${numero}</ar:CbteHasta><ar:CbteFch>${ymd(fecha)}</ar:CbteFch>` +
          `<ar:ImpTotal>${total.toFixed(2)}</ar:ImpTotal><ar:ImpTotConc>0</ar:ImpTotConc><ar:ImpNeto>${neto.toFixed(2)}</ar:ImpNeto>` +
          `<ar:ImpOpEx>0</ar:ImpOpEx><ar:ImpTrib>0</ar:ImpTrib><ar:ImpIVA>${iva.toFixed(2)}</ar:ImpIVA>` +
          `<ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz><ar:CondicionIVAReceptorId>${solicitud.condicionIvaReceptor}</ar:CondicionIVAReceptorId>` +
          `${asociado}<ar:Iva>${alicuotas}</ar:Iva></ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq>`;
        const { xml, errores } = await llamarWsfe(negocioId, "FECAESolicitar", detalle);
        const resultado = etiqueta(etiqueta(xml, "FECAEDetResponse") || "", "Resultado");
        const cae = etiqueta(xml, "CAE");
        if (resultado === "A" && cae) {
          const comprobante: ComprobanteAutorizado = {
            puntoVenta,
            numero,
            fecha,
            cae,
            caeVence: fechaGuiones(etiqueta(xml, "CAEFchVto") || ""),
            neto,
            iva,
            total,
            ivas,
          };
          return pasos.guardar(tx, comprobante);
        }
        // 10016: el número ya lo tomó otro sistema; se reintenta una vez con el siguiente.
        if (errores.some((e) => e.codigo === 10016) && intento === 0) continue;
        const observaciones = etiquetas(xml, "Obs").map((obs) => desescapar(etiqueta(obs, "Msg") || ""));
        const motivos = [...errores.map((e) => e.mensaje), ...observaciones].filter(Boolean);
        throw new ErrorArca(`ARCA rechazó el comprobante${motivos.length ? `: ${motivos.join(" · ")}` : ""}`);
      }
    },
    { maxWait: 20000, timeout: 90000 }
  );
}

// Dato que va en el código QR obligatorio (RG 4892).
export function urlQrComprobante(f: {
  fecha: string;
  puntoVenta: number;
  cbteTipo: number;
  numero: number;
  total: number;
  docTipo: number;
  docNro: string;
  cae: string;
}) {
  const datos = {
    ver: 1,
    fecha: f.fecha,
    cuit: Number(cuitEmisor()),
    ptoVta: f.puntoVenta,
    tipoCmp: f.cbteTipo,
    nroCmp: f.numero,
    importe: f.total,
    moneda: "PES",
    ctz: 1,
    tipoDocRec: f.docTipo,
    nroDocRec: Number(f.docNro) || 0,
    tipoCodAut: "E",
    codAut: Number(f.cae),
  };
  return `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(datos)).toString("base64")}`;
}
