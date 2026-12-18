"use client";

import { useEffect, useMemo, useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Plegable from "@/components/ui/Plegable";
import BuscarArticuloVendido from "@/components/BuscarArticuloVendido";
import { input, th, td, trHover } from "@/components/ui/styles";
import TrendArea from "@/components/charts/TrendArea";
import CategoricalBarChart, { BarDatum } from "@/components/charts/CategoricalBarChart";
import { formatearMoneda, formatearFechaHora, fechaReporteYMD } from "@/lib/formato";

type Metodo = "EFECTIVO" | "TARJETA" | "TRANSFERENCIA" | "FIADO";
type DesgloseTarjeta = Record<"QR" | "DEBITO" | "CREDITO", number>;

type ReporteVentas = {
  caja: { id: number; fechaJornada: string; createdAt: string; cerradoAt: string | null } | null;
  desde: string;
  hasta: string;
  cantidadVentas: number;
  porCanal: Record<"MOSTRADOR" | "MESA", { total: number; propina: number; pagos: Record<Metodo, number>; tarjetas: DesgloseTarjeta }>;
  combinado: { total: number; propina: number; pagos: Record<Metodo, number>; tarjetas: DesgloseTarjeta };
  cobrosCuentaCorriente: { cantidad: number; total: number; porMetodo: Record<"EFECTIVO" | "TARJETA" | "TRANSFERENCIA", number> };
  categorias: { categoria: string; cantidad: number; importe: number }[];
  productos: { nombre: string; cantidad: number; importe: number; comida?: boolean }[];
  porTipo?: Record<"comida" | "otros", { cantidad: number; importe: number }>;
  porTipoAbiertas?: Record<"comida" | "otros", { cantidad: number; importe: number }>;
  serieDiaria: { fecha: string; total: number }[];
};

type CierreHistorico = {
  id: number;
  codigo: string;
  fecha: string;
  cantidadVentas: number;
  total: number;
  operador: { nombre: string; rol: string };
  estadoImpresion: string;
  creadoEn: string;
  impresoEn: string | null;
  error: string | null;
  cobrosCuentaCorriente: { cantidad: number; total: number; porMetodo: Record<"EFECTIVO" | "TARJETA" | "TRANSFERENCIA", number> };
};

const METODO_LABEL: Record<Metodo, string> = {
  EFECTIVO: "Efectivo",
  TARJETA: "Tarjeta",
  TRANSFERENCIA: "Transferencia",
  FIADO: "Cuenta corriente",
};

// Paleta categórica validada (CVD-safe) para 4 series, evitando los hues de estado (verde/rojo).
const METODO_COLOR: Record<Metodo, string> = {
  EFECTIVO: "#3987e5",
  TARJETA: "#c98500",
  TRANSFERENCIA: "#d55181",
  FIADO: "#9085e9",
};

// Mismos 4 hues validados; se asignan por orden ya que las categorías son gestionables por el usuario.
const PALETA_CATEGORIAS = ["#3987e5", "#c98500", "#d55181", "#9085e9"];

function toYMD(d: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Cordoba",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function sumarDias(d: Date, n: number) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

type Preset = "caja" | "hoy" | "ayer" | "semana" | "mes" | "mesAnterior" | "custom";

function rangoPreset(preset: Preset): { desde: string; hasta: string } {
  const ahora = new Date();
  const fechaArgentina = fechaReporteYMD(ahora);
  const hoy = new Date(`${fechaArgentina}T12:00:00-03:00`);
  switch (preset) {
    case "hoy":
      return { desde: toYMD(hoy), hasta: toYMD(hoy) };
    case "ayer": {
      const ayer = sumarDias(hoy, -1);
      return { desde: toYMD(ayer), hasta: toYMD(ayer) };
    }
    case "semana":
      return { desde: toYMD(sumarDias(hoy, -6)), hasta: toYMD(hoy) };
    case "mes": {
      const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
      return { desde: toYMD(inicio), hasta: toYMD(hoy) };
    }
    case "mesAnterior": {
      const inicio = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
      const fin = new Date(hoy.getFullYear(), hoy.getMonth(), 0);
      return { desde: toYMD(inicio), hasta: toYMD(fin) };
    }
    default:
      return { desde: toYMD(hoy), hasta: toYMD(hoy) };
  }
}

const PRESETS: { value: Preset; label: string }[] = [
  { value: "caja", label: "Caja actual" },
  { value: "hoy", label: "Hoy (07 a 07 h)" },
  { value: "ayer", label: "Ayer" },
  { value: "semana", label: "Últimos 7 días" },
  { value: "mes", label: "Este mes" },
  { value: "mesAnterior", label: "Mes anterior" },
  { value: "custom", label: "Personalizado" },
];

export default function ReportesPage() {
  const [preset, setPreset] = useState<Preset>("caja");
  const [rango, setRango] = useState(() => rangoPreset("hoy"));
  const [reporte, setReporte] = useState<ReporteVentas | null>(null);
  const [loading, setLoading] = useState(true);
  const [cierres, setCierres] = useState<CierreHistorico[]>([]);
  const [enviandoCierreId, setEnviandoCierreId] = useState<number | null>(null);
  const [reimprimiendoCierreId, setReimprimiendoCierreId] = useState<number | null>(null);
  const [estadoHistorial, setEstadoHistorial] = useState("");
  // null mientras carga: así el cajero nunca ve por un instante las opciones de admin.
  const [esAdmin, setEsAdmin] = useState<boolean | null>(null);

  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const consulta = preset === "caja" ? "modo=caja" : new URLSearchParams(rango).toString();

  useEffect(() => {
    const controller = new AbortController();
    async function cargar() {
      setLoading(true);
      setError("");
      setReporte(null);
      try {
        const res = await fetch(`/api/reportes?${consulta}`, { cache: "no-store", signal: controller.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "No se pudo cargar el reporte");
        if (!controller.signal.aborted) setReporte(data);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "No se pudo cargar el reporte");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    cargar();
    return () => controller.abort();
  }, [consulta, revision]);

  async function cargarCierres() {
    const res = await fetch("/api/reportes/cierres", { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (res.ok && Array.isArray(data)) setCierres(data);
  }

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((usuario) => {
        const admin = usuario?.rol === "ADMIN";
        setEsAdmin(admin);
        // El historial de cierres es solo para ADMIN.
        if (admin) cargarCierres();
      })
      .catch(() => setEsAdmin(false));
  }, []);

  function elegirPreset(p: Preset) {
    setPreset(p);
    if (p !== "custom" && p !== "caja") {
      setRango(rangoPreset(p));
    }
    setRevision(v => v + 1);
  }

  async function enviarCierreTelegram(id: number) {
    setEnviandoCierreId(id);
    setEstadoHistorial("");
    try {
      const res = await fetch(`/api/reportes/cierres/${id}/pdf`, { method: "POST" });
      const data = await res.json().catch(() => null);
      setEstadoHistorial(res.ok ? "PDF enviado correctamente a Telegram" : data?.error || "No se pudo enviar el PDF");
    } catch {
      setEstadoHistorial("No se pudo conectar con Telegram");
    } finally {
      setEnviandoCierreId(null);
    }
  }

  async function reimprimirCierre(cierre: CierreHistorico) {
    if (!window.confirm(`¿Reimprimir el cierre ${cierre.codigo}?`)) return;
    setReimprimiendoCierreId(cierre.id);
    setEstadoHistorial("");
    try {
      const res = await fetch(`/api/reportes/cierres/${cierre.id}/reimprimir`, { method: "POST" });
      const data = await res.json().catch(() => null);
      setEstadoHistorial(
        res.ok
          ? `El cierre ${cierre.codigo} se agregó a la cola de impresión`
          : data?.error || "No se pudo reimprimir el cierre"
      );
    } catch {
      setEstadoHistorial("No se pudo conectar con la cola de impresión");
    } finally {
      setReimprimiendoCierreId(null);
    }
  }

  const pagosChart: BarDatum[] = useMemo(() => {
    if (!reporte) return [];
    return (Object.keys(METODO_LABEL) as Metodo[])
      .map((m) => ({ name: METODO_LABEL[m], value: reporte.combinado.pagos[m], color: METODO_COLOR[m] }))
      .filter((d) => d.value > 0);
  }, [reporte]);

  const categoriasChart: BarDatum[] = useMemo(() => {
    if (!reporte) return [];
    return reporte.categorias.map((c, idx) => ({
      name: c.categoria,
      value: c.importe,
      color: PALETA_CATEGORIAS[idx % PALETA_CATEGORIAS.length],
    }));
  }, [reporte]);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">Reportes de ventas</h1>
        <a href={`/api/reportes/pdf?${consulta}`} download>
          <Button variant="primary" disabled={!reporte || loading}>Descargar PDF</Button>
        </a>
      </div>

      <Card className="p-4 flex flex-col gap-3">
        <p className="text-xs text-neutral-500">
          {preset === "caja"
            ? "Ventas de la caja abierta, desde su apertura manual. Sin caja abierta, el reporte muestra cero. Los turnos cerrados están en el historial de cierres."
            : "Cada día va de las 07:00 hasta las 07:00 del día siguiente (hora Argentina). Las ventas de madrugada pertenecen al día anterior. Incluye cajas cerradas."}
        </p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.filter((p) => esAdmin || p.value === "caja").map((p) => (
            <button
              key={p.value}
              onClick={() => elegirPreset(p.value)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
                preset === p.value
                  ? "bg-blue-600 border-blue-600 text-neutral-950"
                  : "border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:border-neutral-500"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === "caja" && reporte?.caja && (
          <p className="text-sm font-medium">
            Caja #{reporte.caja.id} · {reporte.caja.cerradoAt ? "Cerrada" : "Abierta"} · Apertura: {formatearFechaHora(reporte.caja.createdAt)}
          </p>
        )}
        {preset === "caja" && reporte && !reporte.caja && <p className="text-sm font-medium">Sin caja abierta · Sin ventas en caja actual</p>}
        {preset !== "caja" && <p className="text-sm">Desde {rango.desde} 07:00 hasta las 07:00 del día siguiente a {rango.hasta} · Argentina</p>}
        <Button variant="secondary" disabled={loading} onClick={() => setRevision(v => v + 1)}>Actualizar reporte</Button>
        {error && <p className="text-sm text-red-500">{error}</p>}
        {preset === "custom" && (
          <div className="flex items-center gap-2">
            <input
              type="date"
              className={`${input} max-w-[160px]`}
              value={rango.desde}
              onChange={(e) => setRango((r) => ({ ...r, desde: e.target.value }))}
            />
            <span className="text-neutral-500 text-sm">hasta</span>
            <input
              type="date"
              className={`${input} max-w-[160px]`}
              value={rango.hasta}
              onChange={(e) => setRango((r) => ({ ...r, hasta: e.target.value }))}
            />
          </div>
        )}
      </Card>

      {esAdmin && (
        <Plegable titulo="Buscar artículo vendido">
          <BuscarArticuloVendido />
        </Plegable>
      )}

      {esAdmin && (
      <Plegable titulo={`Historial de cierres de caja (${cierres.length})`}>
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-neutral-500">Cierres registrados, impresión y copias en PDF.</p>
          <Button variant="secondary" onClick={cargarCierres}>Actualizar</Button>
        </div>
        {estadoHistorial && (
          <div className="rounded-lg border border-blue-600/30 bg-blue-600/10 px-3 py-2 text-sm text-blue-500">
            {estadoHistorial}
          </div>
        )}
        {cierres.length === 0 ? (
          <div className="text-sm text-neutral-500">Todavía no hay cierres registrados.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Código</th>
                  <th className={th}>Jornada</th>
                  <th className={th}>Responsable</th>
                  <th className={th}>Ventas</th>
                  <th className={th}>Total</th>
                  <th className={th}>Cobros CC</th>
                  <th className={th}>Impresión</th>
                  <th className={th}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {cierres.map((cierre) => (
                  <tr key={cierre.id} className={trHover}>
                    <td className={`${td} whitespace-nowrap font-mono font-semibold`}>{cierre.codigo}</td>
                    <td className={td}>
                      <div className="font-medium">{cierre.fecha}</div>
                      <div className="text-xs text-neutral-500">
                        {new Date(cierre.creadoEn).toLocaleString("es-AR")}
                      </div>
                    </td>
                    <td className={td}>
                      <div>{cierre.operador.nombre}</div>
                      <div className="text-xs text-neutral-500">{cierre.operador.rol}</div>
                    </td>
                    <td className={td}>{cierre.cantidadVentas}</td>
                    <td className={`${td} font-semibold`}>${formatearMoneda(cierre.total)}</td>
                    <td className={`${td} font-semibold`}>${formatearMoneda(cierre.cobrosCuentaCorriente.total)}</td>
                    <td className={td}>
                      <span className={cierre.estadoImpresion === "IMPRESO" ? "text-emerald-600" : "text-amber-600"}>
                        {cierre.estadoImpresion}
                      </span>
                      {cierre.error && <div className="max-w-48 text-xs text-red-500">{cierre.error}</div>}
                    </td>
                    <td className={td}>
                      <div className="flex flex-nowrap items-center gap-1.5 whitespace-nowrap">
                        <a
                          href={`/api/reportes/cierres/${cierre.id}/pdf`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                        >
                          Ver PDF
                        </a>
                        <button
                          type="button"
                          disabled={enviandoCierreId !== null || reimprimiendoCierreId !== null}
                          onClick={() => enviarCierreTelegram(cierre.id)}
                          className="rounded-md bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                          {enviandoCierreId === cierre.id ? "Enviando..." : "Telegram"}
                        </button>
                        <button
                          type="button"
                          disabled={enviandoCierreId !== null || reimprimiendoCierreId !== null}
                          onClick={() => reimprimirCierre(cierre)}
                          className="rounded-md bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                        >
                          {reimprimiendoCierreId === cierre.id ? "Encolando..." : "Reimprimir"}
                        </button>
                        <a
                          href={`/reportes/cierres/${cierre.id}`}
                          className="rounded-md border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300 dark:hover:bg-blue-900"
                        >
                          Ver detalle
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Plegable>
      )}

      {error ? null : loading || !reporte ? (
        <div className="text-sm text-neutral-500">Cargando...</div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card className="p-4">
              <div className="text-xs text-neutral-500">Total combinado</div>
              <div className="text-2xl font-semibold text-neutral-900 dark:text-neutral-50 mt-1">
                ${formatearMoneda(reporte.combinado.total)}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-neutral-500">Mostrador</div>
              <div className="text-2xl font-semibold text-neutral-900 dark:text-neutral-50 mt-1">
                ${formatearMoneda(reporte.porCanal.MOSTRADOR.total)}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-neutral-500">Mesas</div>
              <div className="text-2xl font-semibold text-neutral-900 dark:text-neutral-50 mt-1">
                ${formatearMoneda(reporte.porCanal.MESA.total)}
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-neutral-500">Cantidad de ventas</div>
              <div className="text-2xl font-semibold text-neutral-900 dark:text-neutral-50 mt-1">{reporte.cantidadVentas}</div>
            </Card>
          </div>

          {reporte.porTipo && (
            <Card className="p-4">
              <div className="mb-2 text-sm font-medium text-neutral-700 dark:text-neutral-200">Comida y resto</div>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ["Comida", reporte.porTipo.comida, "text-orange-600 dark:text-orange-400", reporte.porTipoAbiertas?.comida],
                    ["Resto (bebidas y otros)", reporte.porTipo.otros, "text-sky-600 dark:text-sky-400", reporte.porTipoAbiertas?.otros],
                  ] as const
                ).map(([titulo, datos, color, abiertas]) => {
                  const totalProductos = reporte.porTipo!.comida.importe + reporte.porTipo!.otros.importe;
                  const porcentaje = totalProductos > 0 ? Math.round((datos.importe / totalProductos) * 100) : 0;
                  return (
                    <div key={titulo} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
                      <div className="text-xs text-neutral-500">{titulo}</div>
                      <div className={`mt-1 text-2xl font-semibold ${color}`}>${formatearMoneda(datos.importe)}</div>
                      <div className="text-xs text-neutral-500">{datos.cantidad} unidades · {porcentaje}% de lo vendido</div>
                      {abiertas && (
                        <div className="mt-2 border-t border-neutral-200 pt-2 text-xs text-amber-600 dark:border-neutral-800 dark:text-amber-400">
                          En mesas abiertas (sin cobrar): ${formatearMoneda(abiertas.importe)} · {abiertas.cantidad} unidades
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-neutral-500">
                Es comida lo que tiene marcada la casilla &quot;Comida&quot; en Productos. Importes antes de descuentos.
              </p>
            </Card>
          )}

          <Card className="p-4">
            <div className="mb-2 text-sm font-medium text-neutral-700 dark:text-neutral-200">
              Cobros de cuenta corriente ({reporte.cobrosCuentaCorriente.cantidad})
            </div>
            <div className="grid gap-2 text-sm sm:grid-cols-4">
              {(["EFECTIVO", "TARJETA", "TRANSFERENCIA"] as const).map((metodo) => (
                <div key={metodo} className="flex justify-between gap-3 sm:block">
                  <span className="text-neutral-500">{METODO_LABEL[metodo]}</span>
                  <div className="font-medium">${formatearMoneda(reporte.cobrosCuentaCorriente.porMetodo[metodo])}</div>
                </div>
              ))}
              <div className="flex justify-between gap-3 border-t pt-2 font-semibold sm:block sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0 dark:border-neutral-800">
                <span>Total cobrado</span>
                <div>${formatearMoneda(reporte.cobrosCuentaCorriente.total)}</div>
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                ["Mostrador", reporte.porCanal.MOSTRADOR],
                ["Mesas", reporte.porCanal.MESA],
                ["Combinado", reporte.combinado],
              ] as const
            ).map(([titulo, datos]) => (
              <Card key={titulo} className="p-4">
                <div className="text-sm font-medium text-neutral-700 dark:text-neutral-200 mb-2">{titulo}</div>
                <div className="flex flex-col gap-1.5">
                  {(Object.keys(METODO_LABEL) as Metodo[]).map((m) => (
                    <div key={m}>
                      <div className="flex justify-between text-sm">
                        <span className="text-neutral-500 dark:text-neutral-400">{METODO_LABEL[m]}</span>
                        <span className="text-neutral-800 dark:text-neutral-100">${formatearMoneda(datos.pagos[m])}</span>
                      </div>
                      {m === "TARJETA" && datos.pagos.TARJETA > 0 && (
                        <div className="ml-3 mt-1 space-y-1 text-xs text-neutral-500">
                          <div className="flex justify-between"><span>QR</span><span>${formatearMoneda(datos.tarjetas.QR)}</span></div>
                          <div className="flex justify-between"><span>Débito</span><span>${formatearMoneda(datos.tarjetas.DEBITO)}</span></div>
                          <div className="flex justify-between"><span>Crédito</span><span>${formatearMoneda(datos.tarjetas.CREDITO)}</span></div>
                        </div>
                      )}
                    </div>
                  ))}
                  <div className="flex justify-between text-sm text-violet-700 dark:text-violet-300">
                    <span>Propina</span>
                    <span>${formatearMoneda(datos.propina)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-semibold border-t border-neutral-200 dark:border-neutral-800 pt-1.5 mt-1">
                    <span className="text-neutral-700 dark:text-neutral-300">Total</span>
                    <span className="text-neutral-900 dark:text-neutral-50">${formatearMoneda(datos.total)}</span>
                  </div>
                </div>
              </Card>
            ))}
          </div>

          {reporte.serieDiaria.length > 1 && (
            <Card className="p-4">
              <div className="text-sm font-medium text-neutral-700 dark:text-neutral-200 mb-2">Evolución de ventas</div>
              <TrendArea data={reporte.serieDiaria} />
            </Card>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Card className="p-4">
              <div className="text-sm font-medium text-neutral-700 dark:text-neutral-200 mb-2">Métodos de pago</div>
              {pagosChart.length === 0 ? (
                <div className="text-sm text-neutral-500">Sin datos en el período</div>
              ) : (
                <CategoricalBarChart data={pagosChart} />
              )}
            </Card>
            <Card className="p-4">
              <div className="text-sm font-medium text-neutral-700 dark:text-neutral-200 mb-2">Más vendido por categoría</div>
              {categoriasChart.length === 0 ? (
                <div className="text-sm text-neutral-500">Sin datos en el período</div>
              ) : (
                <CategoricalBarChart data={categoriasChart} />
              )}
            </Card>
          </div>
          {(
            reporte.porTipo
              ? ([["Productos · Comida", true], ["Productos · Resto (bebidas y otros)", false]] as const)
              : ([["Top productos", null]] as const)
          ).map(([titulo, esComida]) => {
            const lista = esComida === null ? reporte.productos : reporte.productos.filter((p) => Boolean(p.comida) === esComida);
            return (
              <Card key={titulo}>
                <div className="p-3 border-b border-neutral-200 dark:border-neutral-800 text-sm text-neutral-500 dark:text-neutral-400">{titulo}</div>
                {lista.length === 0 ? (
                  <div className="p-4 text-sm text-neutral-500">Sin datos en el período</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr>
                          <th className={th}>Producto</th>
                          <th className={th}>Cantidad</th>
                          <th className={th}>Importe</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lista.map((p) => (
                          <tr key={p.nombre} className={trHover}>
                            <td className={td}>{p.nombre}</td>
                            <td className={td}>{p.cantidad}</td>
                            <td className={td}>${formatearMoneda(p.importe)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}
