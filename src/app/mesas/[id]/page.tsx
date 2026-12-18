"use client";

import { Fragment, useEffect, useMemo, useRef, useState, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import BuscadorProducto, { ProductoBusqueda } from "@/components/BuscadorProducto";
import PagoSelector, {
  PagoLinea,
  ClienteOpcion,
  pagosCuadran,
  requiereCliente,
  resolvePagos,
} from "@/components/PagoSelector";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Badge from "@/components/ui/Badge";
import { trHover } from "@/components/ui/styles";
import { Tarifa, aplicarDescuento } from "@/lib/precio";
import { formatearMoneda } from "@/lib/formato";

// Versiones más angostas de th/td para la tabla de "Productos cargados": esta tarjeta
// vive en la mitad de la pantalla (junto al buscador/cobro), así que necesita que todo
// entre sin scroll horizontal.
const thM = "text-left text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-500 px-2 py-1.5";
const tdM = "px-2 py-1.5 text-sm text-neutral-700 dark:text-neutral-200";
const comparadorAlfabetico = new Intl.Collator("es", { sensitivity: "base", numeric: true });

type Producto = ProductoBusqueda & { stock: number };

// Momento actual en milisegundos, para registrar el último cambio local del pedido en curso
// (fuera del componente: solo se usa dentro de manejadores de eventos, nunca al dibujar).
const marcaDeTiempo = () => Date.now();

// Hora de la última carga de un producto y cuánto pasó, para saber cuándo ofrecer otra
// ronda. Desde los 20 minutos se resalta.
function UltimaCarga({ fecha, ahora }: { fecha: string; ahora: number }) {
  const momento = new Date(fecha);
  const minutos = Math.max(0, Math.floor((ahora - momento.getTime()) / 60_000));
  const hora = momento.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Cordoba" });
  const hace = minutos < 1 ? "recién" : minutos < 60 ? `hace ${minutos} min` : `hace ${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, "0")} min`;
  return (
    <div className={`text-[11px] leading-tight ${minutos >= 20 ? "font-medium text-amber-600 dark:text-amber-400" : "text-neutral-500"}`}>
      {hora} · {hace}
    </div>
  );
}

type PedidoItem = {
  id: number;
  productoId: number;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  producto: { nombre: string };
};

type Pedido = { id: number; createdAt: string; postPreticket: boolean; items: PedidoItem[] };

type PagoRegistrado = { id: number; metodo: PagoLinea["metodo"]; monto: number; tipoTarjeta?: PagoLinea["tipoTarjeta"]; createdAt: string };
type ErrorCuenta = {
  id: number;
  productoNombre: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  usuarioNombre: string;
  createdAt: string;
};
type Venta = {
  id: number;
  total: number;
  descuentoPct: number;
  propina: number;
  pagos: PagoRegistrado[];
  ajustesPreticket: ErrorCuenta[];
  pedidos: Pedido[];
  borradorRonda: ItemRonda[] | null;
  ticketImpreso: boolean;
  responsableCuentaId: number | null;
  responsableCuentaNombre: string | null;
};

type Moza = { id: number; nombre: string };

type Mesa = {
  id: number;
  nombre: string;
  apodo: string | null;
  estado: "LIBRE" | "OCUPADA";
  ventas: Venta[];
};

type ItemRonda = {
  productoId: number;
  nombre: string;
  tarifa: Tarifa;
  precioUnitario: number;
  cantidad: number;
  stockDisponible: number;
  notas?: string;
};

export default function MesaDetallePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [mesa, setMesa] = useState<Mesa | null>(null);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [clientes, setClientes] = useState<ClienteOpcion[]>([]);
  const [ronda, setRonda] = useState<ItemRonda[]>([]);
  const [pagos, setPagos] = useState<PagoLinea[]>([{ metodo: "EFECTIVO", monto: "0" }]);
  const [clienteId, setClienteId] = useState("");
  const [descuentoPct, setDescuentoPct] = useState("");
  const [descuentoResponsable, setDescuentoResponsable] = useState("");
  const [propina, setPropina] = useState("");
  const [montoParcial, setMontoParcial] = useState("");
  const [metodoParcial, setMetodoParcial] = useState<"EFECTIVO" | "TARJETA" | "TRANSFERENCIA">("EFECTIVO");
  const [tipoTarjetaParcial, setTipoTarjetaParcial] = useState<"QR" | "DEBITO" | "CREDITO">("QR");
  // Cobro de productos sueltos (ej. 2 de 4 cocas) sin cerrar la mesa.
  const [mostrarCobroItems, setMostrarCobroItems] = useState(false);
  const [cantidadesCobro, setCantidadesCobro] = useState<Map<string, number>>(new Map());
  const [metodoItems, setMetodoItems] = useState<"EFECTIVO" | "TARJETA" | "TRANSFERENCIA">("EFECTIVO");
  const [tipoTarjetaItems, setTipoTarjetaItems] = useState<"QR" | "DEBITO" | "CREDITO">("QR");
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [rol, setRol] = useState<string | null>(null);
  // El mozo elige cantidad y precio (mesa o venta) al cargar, pero no puede escribir otro
  // precio ni corregir cantidades o precios después. Mientras no se sabe el rol, se bloquea.
  const puedeCorregir = rol !== null && rol !== "MOZO";
  const [ticketImpreso, setTicketImpreso] = useState(false);
  // Reloj para el "hace X min" de cada producto cargado; se refresca cada 30 segundos.
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const intervalo = setInterval(() => setAhora(Date.now()), 30_000);
    return () => clearInterval(intervalo);
  }, []);
  // Los productos cargados se agrupan por producto+precio (ver itemsAgrupados): agregar el
  // mismo producto varias veces suma a un solo renglón en vez de listarlo duplicado. La edición
  // de un grupo se guarda como borrador local (edicionCantidad/edicionPrecio) hasta que el foco
  // sale de la fila, y ahí se aplica de una sola vez (ver guardarEdicionGrupo).
  const [editandoGrupos, setEditandoGrupos] = useState<Set<string>>(new Set());
  const [edicionCantidad, setEdicionCantidad] = useState<Map<string, number>>(new Map());
  const [edicionPrecio, setEdicionPrecio] = useState<Map<string, number>>(new Map());
  const [editandoApodo, setEditandoApodo] = useState(false);
  const [apodoInput, setApodoInput] = useState("");
  const [precioMesaActivo, setPrecioMesaActivo] = useState(true);
  const [mostrarMover, setMostrarMover] = useState(false);
  const [mesasLibres, setMesasLibres] = useState<{ id: number; nombre: string; apodo: string | null }[] | null>(null);
  const [moviendo, setMoviendo] = useState(false);
  const [mozas, setMozas] = useState<Moza[]>([]);
  const [mostrarResponsableCuenta, setMostrarResponsableCuenta] = useState(false);
  const [responsableCuentaId, setResponsableCuentaId] = useState("");

  async function cargar() {
    const mesaRes = await fetch(`/api/mesas/${id}`, { cache: "no-store" });
    if (mesaRes.ok) {
      const data: Mesa = await mesaRes.json();
      setMesa(data);
      if (data.ventas[0]?.pagos.length) setDescuentoPct(String(data.ventas[0].descuentoPct));
    }
  }

  useEffect(() => {
    let activo = true;
    fetch(`/api/mesas/${id}?inicial=1`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data) => {
        if (!activo) return;
        setMesa(data.mesa);
        if (data.mesa.ventas[0]?.pagos.length) {
          setDescuentoPct(String(data.mesa.ventas[0].descuentoPct));
        }
        setProductos(data.productos);
        setClientes(data.clientes);
        setPrecioMesaActivo(data.precioMesaActivo);
        setRol(data.rol);
        setMozas(data.mozas ?? []);
      })
      .catch(() => activo && setError("No se pudo cargar la mesa"));
    return () => {
      activo = false;
    };
  }, [id]);

  // El pedido en curso se guarda en Supabase (Venta.borradorRonda), no en el navegador: así se ve
  // en tiempo real desde cualquier dispositivo que tenga abierta la misma mesa.
  const ultimoCambioLocalRef = useRef(0);
  const ultimoSincronizadoRef = useRef("[]");

  useEffect(() => {
    const guardado = mesa?.ventas[0]?.borradorRonda ?? [];
    ultimoSincronizadoRef.current = JSON.stringify(guardado);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restaura el borrador compartido al abrir la mesa
    setRonda(guardado);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mesa?.ventas[0]?.id]);

  // Guarda el borrador en Supabase (con debounce) cada vez que se toca la ronda en este dispositivo.
  useEffect(() => {
    if (!mesa || mesa.estado !== "OCUPADA") return;
    const json = JSON.stringify(ronda);
    if (json === ultimoSincronizadoRef.current) return;
    const t = setTimeout(() => {
      ultimoSincronizadoRef.current = json;
      fetch(`/api/mesas/${id}/borrador`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ronda }),
      });
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ronda, id, mesa?.estado]);

  // Sondea la mesa cada pocos segundos para ver pedidos/borrador que hayan cargado otros dispositivos.
  useEffect(() => {
    const t = setInterval(async () => {
      const res = await fetch(`/api/mesas/${id}`);
      if (!res.ok) return;
      const data: Mesa = await res.json();
      setMesa(data);
      if (data.ventas[0]?.pagos.length) setDescuentoPct(String(data.ventas[0].descuentoPct));
      const remoto = data.ventas[0]?.borradorRonda ?? [];
      const json = JSON.stringify(remoto);
      const inactivoLocal = Date.now() - ultimoCambioLocalRef.current > 3000;
      if (inactivoLocal && json !== ultimoSincronizadoRef.current) {
        ultimoSincronizadoRef.current = json;
        setRonda(remoto);
      }
    }, 4000);
    return () => clearInterval(t);
  }, [id]);

  const venta = mesa?.ventas[0];
  const total = venta?.total ?? 0;
  const descuento = useMemo(() => aplicarDescuento(total, Number(descuentoPct)), [total, descuentoPct]);
  const totalFinal = descuento.total;
  const pagadoParcial = useMemo(
    () => (venta?.pagos ?? []).reduce((suma, pago) => suma + pago.monto, 0),
    [venta?.pagos]
  );
  const saldoPendiente = Math.max(0, Math.round((totalFinal - pagadoParcial) * 100) / 100);

  const totalRonda = useMemo(() => ronda.reduce((acc, i) => acc + i.precioUnitario * i.cantidad, 0), [ronda]);

  type GrupoItem = {
    clave: string;
    postPreticket: boolean;
    productoId: number;
    nombre: string;
    precioUnitario: number;
    cantidad: number;
    subtotal: number;
    itemIds: number[];
    /** Hora de la última vez que se cargó este producto en la mesa. */
    ultimaCarga: string;
  };

  // Agrupa los PedidoItem por producto+precio: agregar el mismo producto varias veces
  // (cada adición es un Pedido independiente, para que cada una imprima su comanda) suma
  // a un solo renglón en la cuenta en vez de listarlo como filas duplicadas.
  const itemsAgrupados = useMemo<GrupoItem[]>(() => {
    const grupos = new Map<string, GrupoItem>();
    for (const pedido of venta?.pedidos ?? []) {
      for (const item of pedido.items) {
        const clave = `${pedido.postPreticket ? "post" : "pre"}::${item.productoId}::${item.precioUnitario}`;
        const existente = grupos.get(clave);
        if (existente) {
          existente.cantidad += item.cantidad;
          existente.subtotal += item.subtotal;
          existente.itemIds.push(item.id);
          if (pedido.createdAt > existente.ultimaCarga) existente.ultimaCarga = pedido.createdAt;
        } else {
          grupos.set(clave, {
            clave,
            postPreticket: pedido.postPreticket,
            productoId: item.productoId,
            nombre: item.producto.nombre,
            precioUnitario: item.precioUnitario,
            cantidad: item.cantidad,
            subtotal: item.subtotal,
            itemIds: [item.id],
            ultimaCarga: pedido.createdAt,
          });
        }
      }
    }
    return [...grupos.values()].sort((a, b) => comparadorAlfabetico.compare(a.nombre, b.nombre));
  }, [venta?.pedidos]);

  const itemsComunes = useMemo(
    () => itemsAgrupados.filter((grupo) => !grupo.postPreticket),
    [itemsAgrupados]
  );
  const itemsPostPreticket = useMemo(
    () => itemsAgrupados.filter((grupo) => grupo.postPreticket),
    [itemsAgrupados]
  );
  const totalCobroItems = useMemo(
    () => Math.round(itemsAgrupados.reduce((suma, grupo) => suma + (cantidadesCobro.get(grupo.clave) ?? 0) * grupo.precioUnitario, 0) * 100) / 100,
    [itemsAgrupados, cantidadesCobro]
  );
  const subtotalComun = useMemo(
    () => itemsComunes.reduce((suma, grupo) => suma + grupo.subtotal, 0),
    [itemsComunes]
  );
  const subtotalPostPreticket = useMemo(
    () => itemsPostPreticket.reduce((suma, grupo) => suma + grupo.subtotal, 0),
    [itemsPostPreticket]
  );
  const erroresCuenta = useMemo(() => venta?.ajustesPreticket ?? [], [venta?.ajustesPreticket]);
  const totalErroresCuenta = useMemo(
    () => erroresCuenta.reduce((suma, errorCuenta) => suma + errorCuenta.subtotal, 0),
    [erroresCuenta]
  );

  const rondaOrdenada = useMemo(
    () => [...ronda].sort((a, b) => comparadorAlfabetico.compare(a.nombre, b.nombre)),
    [ronda]
  );

  // Sincronizar ticketImpreso desde la venta: una vez impreso el preticket queda marcado.
  // Se ajusta durante el render (patrón recomendado por React) en vez de con un efecto.
  if (venta?.ticketImpreso && !ticketImpreso) {
    setTicketImpreso(true);
  }

  function agregarARonda(
    p: ProductoBusqueda,
    tarifa: Tarifa,
    precioUnitario: number,
    cantidad = 1,
    notas = ""
  ) {
    const producto = productos.find((x) => x.id === p.id);
    if (!producto) return;
    ultimoCambioLocalRef.current = marcaDeTiempo();
    setError("");

    if (!producto.requiereConfirmacion) {
      // No es "comida": se agrega e imprime al instante, como antes.
      enviarItemInmediato(producto, tarifa, precioUnitario, cantidad, notas);
      return;
    }

    // Es "comida": solo se agrega al pedido en curso (local). No imprime ni se guarda en
    // el servidor hasta tocar "Enviar a cocina", así se puede cargar varios platos y
    // mandarlos todos juntos en una sola comanda.
    setRonda((prev) => {
      const existente = prev.find(
        (i) => i.productoId === p.id && i.tarifa === tarifa && i.precioUnitario === precioUnitario
      );
      if (existente) {
        return prev.map((i) =>
          i === existente ? { ...i, cantidad: i.cantidad + cantidad, notas: notas || i.notas } : i
        );
      }
      return [
        ...prev,
        {
          productoId: producto.id,
          nombre: producto.nombre,
          tarifa,
          precioUnitario,
          cantidad,
          stockDisponible: producto.stock,
          notas,
        },
      ];
    });
  }

  async function enviarItemInmediato(
    producto: Producto,
    tarifa: Tarifa,
    precioUnitario: number,
    cantidad: number,
    notas: string
  ) {
    setEnviando(true);
    try {
      const res = await fetch(`/api/mesas/${id}/pedido`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [
            {
              productoId: producto.id,
              cantidad,
              tarifa,
              notas,
              precioUnitario,
            },
          ],
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error || "Error al agregar producto");
        return;
      }

      const pedido = await res.json();
      setMesa((actual) => {
        if (!actual?.ventas[0]) return actual;
        return {
          ...actual,
          ventas: actual.ventas.map((ventaActual, index) =>
            index === 0
              ? {
                  ...ventaActual,
                  total: pedido.ventaTotal,
                  pedidos: [...ventaActual.pedidos, pedido],
                }
              : ventaActual
          ),
        };
      });
      setProductos((actuales) =>
        actuales.map((item) =>
          item.id === producto.id ? { ...item, stock: item.stock - cantidad } : item
        )
      );
    } finally {
      setEnviando(false);
    }
  }

  async function enviarRonda() {
    if (ronda.length === 0) return;
    setError("");
    setEnviando(true);
    try {
      const res = await fetch(`/api/mesas/${id}/pedido`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: ronda.map((i) => ({
            productoId: i.productoId,
            cantidad: i.cantidad,
            tarifa: i.tarifa,
            precioUnitario: i.precioUnitario,
            notas: i.notas,
          })),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error || "Error al enviar el pedido");
        return;
      }

      const pedido = await res.json();
      setMesa((actual) => {
        if (!actual?.ventas[0]) return actual;
        return {
          ...actual,
          ventas: actual.ventas.map((ventaActual, index) =>
            index === 0
              ? {
                  ...ventaActual,
                  total: pedido.ventaTotal,
                  pedidos: [...ventaActual.pedidos, pedido],
                  borradorRonda: null,
                }
              : ventaActual
          ),
        };
      });
      setProductos((actuales) =>
        actuales.map((item) => {
          const enRonda = ronda.find((r) => r.productoId === item.id);
          return enRonda ? { ...item, stock: item.stock - enRonda.cantidad } : item;
        })
      );
      ultimoCambioLocalRef.current = marcaDeTiempo();
      ultimoSincronizadoRef.current = "[]";
      setRonda([]);
    } finally {
      setEnviando(false);
    }
  }

  function cambiarCantidad(productoId: number, tarifa: Tarifa, cantidad: number) {
    ultimoCambioLocalRef.current = marcaDeTiempo();
    setRonda((prev) =>
      prev
        .map((i) => (i.productoId === productoId && i.tarifa === tarifa ? { ...i, cantidad: Math.max(0, cantidad) } : i))
        .filter((i) => i.cantidad > 0)
    );
  }

  function quitarDeRonda(productoId: number, tarifa: Tarifa) {
    const item = ronda.find((i) => i.productoId === productoId && i.tarifa === tarifa);
    if (item && !confirm(`¿Quitar ${item.cantidad} x ${item.nombre} del pedido?`)) return;
    ultimoCambioLocalRef.current = marcaDeTiempo();
    setRonda((prev) => prev.filter((i) => !(i.productoId === productoId && i.tarifa === tarifa)));
  }

  // Aplica una edición de cantidad/precio a un grupo (puede representar varios PedidoItem
  // del mismo producto+precio). El primer ítem absorbe el total editado y el resto se borra:
  // así el grupo queda como un solo renglón real a partir de ahora. Gracias a que tanto el
  // PUT como el DELETE ajustan el total por delta (no recalculan), hacerlos en secuencia da
  // el resultado correcto sin importar cuántos ítems tenía el grupo.
  async function guardarEdicionGrupo(grupo: GrupoItem, nuevaCantidad: number, nuevoPrecio: number) {
    if (nuevaCantidad <= 0) nuevaCantidad = grupo.cantidad;
    const [primero, ...resto] = grupo.itemIds;
    const nuevoSubtotal = nuevaCantidad * nuevoPrecio;

    setMesa((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        ventas: prev.ventas.map((v, index) => {
          if (index !== 0) return v;
          return {
            ...v,
            pedidos: v.pedidos.map((p) => ({
              ...p,
              items: p.items
                .filter((i) => !resto.includes(i.id))
                .map((i) =>
                  i.id === primero
                    ? { ...i, cantidad: nuevaCantidad, precioUnitario: nuevoPrecio, subtotal: nuevoSubtotal }
                    : i
                ),
            })),
            total: v.total - grupo.subtotal + nuevoSubtotal,
          };
        }),
      };
    });
    setEditandoGrupos((s) => { const n = new Set(s); n.delete(grupo.clave); return n; });

    try {
      await fetch(`/api/pedidos/item/${primero}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cantidad: nuevaCantidad, precioUnitario: nuevoPrecio }),
      });
      for (const itemId of resto) {
        await fetch(`/api/pedidos/item/${itemId}`, { method: "DELETE" });
      }
    } catch {
      cargar();
    }
  }

  async function eliminarGrupo(grupo: GrupoItem) {
    let cantidadAEliminar = grupo.cantidad;
    const esErrorCuenta = ticketImpreso && !grupo.postPreticket;
    if (esErrorCuenta) {
      const respuesta = prompt(
        `¿Cuántas unidades de ${grupo.nombre} querés marcar como error de cuenta?`,
        "1"
      );
      if (respuesta === null) return;
      cantidadAEliminar = Number(respuesta.replace(",", "."));
      if (!Number.isFinite(cantidadAEliminar) || cantidadAEliminar <= 0 || cantidadAEliminar > grupo.cantidad) {
        setError(`Ingresá una cantidad entre 1 y ${grupo.cantidad}`);
        return;
      }
    } else if (!confirm(`¿Quitar ${grupo.cantidad} x ${grupo.nombre} de la mesa?`)) {
      return;
    }
    setError("");
    let cantidadRestante = cantidadAEliminar;
    for (const itemId of grupo.itemIds) {
      if (cantidadRestante <= 0) break;
      const res = await fetch(`/api/pedidos/item/${itemId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: esErrorCuenta ? JSON.stringify({ cantidad: cantidadRestante }) : undefined,
      }).catch(() => null);
      if (!res?.ok) {
        const data = await res?.json().catch(() => ({}));
        setError(data?.error || "No se pudo registrar el error de cuenta");
        await cargar();
        return;
      }
      if (esErrorCuenta) {
        const data = await res.json();
        cantidadRestante -= Number(data.cantidadEliminada) || 0;
      }
    }
    await cargar();
  }

  async function abrirMesa() {
    setError("");
    const res = await fetch(`/api/mesas/${id}/abrir`, { method: "POST" });
    if (!res.ok) {
      const data = await res.json();
      setError(data.error || "Ocurrió un error");
      return;
    }
    await cargar();
  }

  async function cancelarMesa() {
    if (!confirm("¿Cancelar esta mesa? Se descartará la cuenta abierta.")) return;
    setError("");
    const res = await fetch(`/api/mesas/${id}/cancelar`, { method: "POST" });
    if (!res.ok) {
      const data = await res.json();
      setError(data.error || "Ocurrió un error");
      return;
    }
    router.push("/mesas");
  }

  async function guardarApodo() {
    const res = await fetch(`/api/mesas/${id}/apodo`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apodo: apodoInput }),
    });
    if (res.ok) {
      setEditandoApodo(false);
      await cargar();
    }
  }

  async function abrirMover() {
    setError("");
    setMostrarMover(true);
    setMesasLibres(null);
    const res = await fetch("/api/mesas");
    if (!res.ok) {
      setError("No se pudo cargar la lista de mesas");
      return;
    }
    const todas: { id: number; nombre: string; apodo: string | null; estado: "LIBRE" | "OCUPADA" }[] = await res.json();
    setMesasLibres(
      todas
        .filter((m) => m.estado === "LIBRE" && m.id !== Number(id))
        .map((m) => ({ id: m.id, nombre: m.nombre, apodo: m.apodo }))
    );
  }

  async function moverA(destinoId: number) {
    setError("");
    setMoviendo(true);
    const res = await fetch(`/api/mesas/${id}/mover`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ destinoId }),
    });
    setMoviendo(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error || "No se pudo mover la mesa");
      return;
    }
    router.push(`/mesas/${destinoId}`);
  }

  function imprimirTicket() {
    setError("");
    if (!venta) return;
    if (ronda.length > 0) {
      setError('Hay productos pendientes de enviar a cocina. Tocá "Enviar a cocina" antes de cobrar.');
      return;
    }
    if (descuento.pct > 0 && !descuentoResponsable.trim()) {
      setError("Escribí el nombre de quien aplica el descuento");
      return;
    }
    if (mozas.length === 0) {
      setError("No hay mozas activas. Creá o activá una usuaria con rol Moza/o antes de imprimir.");
      return;
    }
    const seleccionActual = venta.responsableCuentaId;
    setResponsableCuentaId(String(seleccionActual && mozas.some((moza) => moza.id === seleccionActual)
      ? seleccionActual
      : mozas[0].id));
    setMostrarResponsableCuenta(true);
  }

  async function confirmarImpresion() {
    if (!venta || !responsableCuentaId) return;
    setError("");
    setEnviando(true);
    try {
      const res = await fetch(`/api/ventas/${venta.id}/imprimir`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          descuentoPct: descuento.pct,
          descuentoResponsable: descuentoResponsable.trim() || null,
          responsableCuentaId: Number(responsableCuentaId),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error || "No se pudo enviar el ticket a la estación de impresión.");
        return;
      }
      setMostrarResponsableCuenta(false);
      // Recargar mesa para sincronizar ticketImpreso desde la BD.
      await cargar();
    } catch {
      setError("No se pudo conectar para enviar el ticket.");
    } finally {
      setEnviando(false);
    }
  }

  async function cerrarMesa() {
    setError("");
    if (saldoPendiente > 0.01 && !pagosCuadran(pagos, saldoPendiente)) {
      setError("El total pagado no coincide con el total de la cuenta");
      return;
    }
    if (saldoPendiente > 0.01 && requiereCliente(pagos) && !clienteId) {
      setError("Elegí un cliente para la parte fiada");
      return;
    }
    if (descuento.pct > 0 && !descuentoResponsable.trim()) {
      setError("Escribí el nombre de quien aplica el descuento");
      return;
    }
    const pagosFinales = saldoPendiente > 0.01 ? resolvePagos(pagos, saldoPendiente) : [];
    setEnviando(true);
    const res = await fetch(`/api/mesas/${id}/cerrar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pagos: pagosFinales.map((p) => ({ metodo: p.metodo, monto: Number(p.monto), tipoTarjeta: p.metodo === "TARJETA" ? p.tipoTarjeta || "QR" : null })),
        clienteId: pagosFinales.length && requiereCliente(pagosFinales) ? Number(clienteId) : null,
        descuentoPct: Number(descuentoPct) || 0,
        descuentoResponsable: descuentoResponsable.trim() || null,
        propina: Number(propina) || 0,
      }),
    });
    setEnviando(false);
    if (!res.ok) {
      const data = await res.json();
      setError(data.error || "Ocurrió un error");
      return;
    }
    const ventaCerrada = await res.json();
    const resImp = await fetch(`/api/ventas/${ventaCerrada.id}/imprimir`, { method: "POST" }).catch(() => null);
    if (!resImp?.ok) {
      setError("La mesa se cerró, pero no se pudo enviar el ticket a la estación de impresión.");
      return;
    }
    // Volver a mesas
    router.push("/mesas");
  }

  async function registrarPagoParcial() {
    const monto = Number(montoParcial);
    if (!Number.isFinite(monto) || monto <= 0) {
      setError("Ingresá un monto parcial válido");
      return;
    }
    setError("");
    setEnviando(true);
    try {
      const res = await fetch(`/api/mesas/${id}/pago-parcial`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ metodo: metodoParcial, monto, tipoTarjeta: metodoParcial === "TARJETA" ? tipoTarjetaParcial : null, descuentoPct: Number(descuentoPct) || 0 }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || "No se pudo registrar el pago parcial");
        return;
      }
      setMontoParcial("");
      await cargar();
    } catch {
      setError("No se pudo conectar para registrar el pago parcial");
    } finally {
      setEnviando(false);
    }
  }

  async function deshacerErrorCuenta(errorCuenta: ErrorCuenta) {
    if (!confirm(`¿Deshacer el error de ${errorCuenta.cantidad} x ${errorCuenta.productoNombre}? El producto vuelve a la cuenta de la mesa.`)) return;
    setError("");
    setEnviando(true);
    try {
      const res = await fetch(`/api/mesas/${id}/errores/${errorCuenta.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || "No se pudo deshacer el error de cuenta");
        return;
      }
      await cargar();
    } catch {
      setError("No se pudo conectar para deshacer el error de cuenta");
    } finally {
      setEnviando(false);
    }
  }

  async function cobrarItemsSueltos() {
    const grupos = itemsAgrupados
      .map((grupo) => ({ itemIds: grupo.itemIds, cantidad: cantidadesCobro.get(grupo.clave) ?? 0 }))
      .filter((grupo) => grupo.cantidad > 0);
    if (grupos.length === 0) {
      setError("Elegí al menos un producto para cobrar");
      return;
    }
    if (!confirm(`¿Cobrar $${formatearMoneda(totalCobroItems)} de productos sueltos? La mesa sigue abierta con el resto.`)) return;
    setError("");
    setEnviando(true);
    try {
      const res = await fetch(`/api/mesas/${id}/cobrar-items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grupos, metodo: metodoItems, tipoTarjeta: metodoItems === "TARJETA" ? tipoTarjetaItems : null }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || "No se pudieron cobrar los productos");
        return;
      }
      setMostrarCobroItems(false);
      setCantidadesCobro(new Map());
      await cargar();
      const resImp = await fetch(`/api/ventas/${data.id}/imprimir`, { method: "POST" }).catch(() => null);
      if (!resImp?.ok) setError("Se cobró, pero no se pudo enviar el ticket a la estación de impresión.");
    } catch {
      setError("No se pudo conectar para cobrar los productos");
    } finally {
      setEnviando(false);
    }
  }

  function filaGrupo(grupo: GrupoItem) {
    const editando = editandoGrupos.has(grupo.clave);
    const cantidadActual = edicionCantidad.get(grupo.clave) ?? grupo.cantidad;
    const precioActual = edicionPrecio.get(grupo.clave) ?? grupo.precioUnitario;
    return (
      <tr
        key={grupo.clave}
        className={trHover}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          guardarEdicionGrupo(grupo, cantidadActual, precioActual);
        }}
      >
        <td className={`${tdM} max-w-[130px]`} title={grupo.nombre}>
          <div className="truncate">{grupo.nombre}</div>
          <UltimaCarga fecha={grupo.ultimaCarga} ahora={ahora} />
        </td>
        <td className={tdM}>
          {editando && rol !== "MOZO" ? (
            <input
              type="number"
              autoFocus
              className="w-11 rounded border border-blue-600 bg-neutral-50 dark:bg-neutral-950 px-1 py-0.5 text-sm text-neutral-800 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-blue-600/50"
              value={cantidadActual}
              onChange={(e) => {
                const num = Number(e.target.value);
                setEdicionCantidad((prev) => new Map(prev).set(grupo.clave, isNaN(num) ? 0 : num));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
          ) : (
            <span className="text-sm font-medium">{cantidadActual}x</span>
          )}
        </td>
        <td className={tdM}>
          {editando ? (
            <input
              type="number"
              step="0.01"
              className="w-20 rounded border border-blue-600 bg-neutral-50 dark:bg-neutral-950 px-1 py-0.5 text-sm text-neutral-800 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-blue-600/50"
              value={precioActual}
              onChange={(e) =>
                setEdicionPrecio((prev) => new Map(prev).set(grupo.clave, Number(e.target.value) || 0))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
          ) : (
            <span>${formatearMoneda(precioActual)}</span>
          )}
        </td>
        <td className={tdM}>${formatearMoneda(precioActual * cantidadActual)}</td>
        <td className={`${tdM} text-right whitespace-nowrap`}>
          {puedeCorregir && (!ticketImpreso || grupo.postPreticket) && !editando && (
            <button
              className="text-xs px-1.5 py-0.5 rounded border border-blue-600/50 text-blue-400 hover:bg-blue-600/10 mr-1"
              onClick={() => {
                setEdicionCantidad((prev) => new Map(prev).set(grupo.clave, grupo.cantidad));
                setEdicionPrecio((prev) => new Map(prev).set(grupo.clave, grupo.precioUnitario));
                setEditandoGrupos((s) => new Set(s).add(grupo.clave));
              }}
            >
              Editar
            </button>
          )}
          {(!ticketImpreso || grupo.postPreticket || rol === "ADMIN") && (
            <button
              className="text-red-400 hover:text-red-300 text-xs px-1"
              onClick={() => eliminarGrupo(grupo)}
            >
              {ticketImpreso && !grupo.postPreticket ? "Marcar error" : "Quitar"}
            </button>
          )}
        </td>
      </tr>
    );
  }

  if (!mesa) {
    return <div className="text-sm text-neutral-500">Cargando...</div>;
  }

  return (
    <div className="max-w-5xl mx-auto flex flex-col gap-6">
      {mostrarResponsableCuenta && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="responsable-cuenta-titulo"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !enviando) setMostrarResponsableCuenta(false);
          }}
        >
          <div className="w-full max-w-sm rounded-xl border border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
            <h2 id="responsable-cuenta-titulo" className="text-lg font-semibold text-neutral-900 dark:text-neutral-50">
              ¿Quién lleva la cuenta?
            </h2>
            <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
              Esta persona quedará responsable de la cuenta de {mesa.apodo || mesa.nombre}.
            </p>
            <label className="mt-4 block text-sm font-medium text-neutral-700 dark:text-neutral-200">
              Moza/o responsable
              <select
                autoFocus
                value={responsableCuentaId}
                onChange={(e) => setResponsableCuentaId(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-blue-600/50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
              >
                {mozas.map((moza) => (
                  <option key={moza.id} value={moza.id}>{moza.nombre}</option>
                ))}
              </select>
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" onClick={() => setMostrarResponsableCuenta(false)} disabled={enviando}>
                Cancelar
              </Button>
              <Button type="button" variant="primary" onClick={confirmarImpresion} disabled={enviando || !responsableCuentaId}>
                {enviando ? "Enviando..." : "Confirmar e imprimir"}
              </Button>
            </div>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between">
        {editandoApodo ? (
          <div className="flex items-center gap-2">
            <input
              autoFocus
              className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50 bg-white dark:bg-neutral-900 border border-blue-600 rounded px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-blue-600/50"
              value={apodoInput}
              onChange={(e) => setApodoInput(e.target.value)}
              placeholder={mesa.nombre}
              onKeyDown={(e) => {
                if (e.key === "Enter") guardarApodo();
                if (e.key === "Escape") setEditandoApodo(false);
              }}
            />
            <button
              className="text-xs px-2 py-1 rounded border border-emerald-600/50 text-emerald-400 hover:bg-emerald-600/10"
              onClick={guardarApodo}
            >
              Guardar
            </button>
            <button
              className="text-xs px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              onClick={() => setEditandoApodo(false)}
            >
              Cancelar
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
              {mesa.apodo || mesa.nombre}
            </h1>
            <button
              className="text-xs px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              onClick={() => {
                setApodoInput(mesa.apodo || "");
                setEditandoApodo(true);
              }}
            >
              Editar apodo
            </button>
          </div>
        )}
        <div className="flex items-center gap-3">
          {mesa.estado === "OCUPADA" && rol !== "MOZO" && (
            <div className="relative">
              <button
                onClick={() => (mostrarMover ? setMostrarMover(false) : abrirMover())}
                className="text-xs px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Cambiar de mesa
              </button>
              {mostrarMover && (
                <div className="absolute right-0 top-full mt-1 z-10 w-56 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-lg p-2 flex flex-col gap-1">
                  <div className="text-xs text-neutral-500 px-1 pb-1">Mover esta cuenta a...</div>
                  {mesasLibres === null ? (
                    <div className="text-xs text-neutral-500 px-1 py-2">Cargando...</div>
                  ) : mesasLibres.length === 0 ? (
                    <div className="text-xs text-neutral-500 px-1 py-2">No hay mesas libres</div>
                  ) : (
                    mesasLibres.map((m) => (
                      <button
                        key={m.id}
                        disabled={moviendo}
                        onClick={() => moverA(m.id)}
                        className="text-left text-sm px-2 py-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50"
                      >
                        {m.apodo || m.nombre}
                      </button>
                    ))
                  )}
                  <button
                    onClick={() => setMostrarMover(false)}
                    className="text-left text-xs text-neutral-500 px-2 py-1 hover:text-neutral-700 dark:hover:text-neutral-300"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          )}
          <Link href="/mesas" className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200">
            Volver a mesas
          </Link>
        </div>
      </div>

      {error && <div className="text-sm text-red-400">{error}</div>}

      {mesa.estado === "LIBRE" ? (
        <Button onClick={abrirMesa} variant="primary" className="self-start">
          Abrir mesa
        </Button>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="flex flex-col gap-3">
            {(venta?.pedidos.reduce((acc, p) => acc + p.items.length, 0) ?? 0) === 0 && (
              <button
                onClick={cancelarMesa}
                className="self-start text-xs px-2 py-1 rounded border border-red-600/50 text-red-400 hover:bg-red-600/10"
              >
                Cancelar mesa (abierta por error)
              </button>
            )}
            <Card>
              <div className="p-3 border-b border-neutral-200 dark:border-neutral-800 text-sm text-neutral-500 dark:text-neutral-400">
                Productos cargados ({venta?.pedidos.reduce((acc, p) => acc + p.items.length, 0) ?? 0})
              </div>
              {ticketImpreso && (
                <div className="border-b border-blue-600/30 bg-blue-600/10 px-3 py-2 text-xs text-blue-600 dark:text-blue-300">
                  Preticket emitido: podés seguir agregando productos. Un administrador puede marcar cantidades incorrectas como errores de cuenta.
                </div>
              )}
              {!venta?.pedidos.length && ronda.length === 0 ? (
                <div className="p-4 text-sm text-neutral-500">Sin productos cargados todavía</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <th className={thM}>Producto</th>
                        <th className={`${thM} w-14`}>Cant.</th>
                        <th className={`${thM} w-16`}>Precio</th>
                        <th className={`${thM} w-16`}>Subtotal</th>
                        <th className={`${thM} w-24`}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {itemsComunes.map(filaGrupo)}
                      {(itemsPostPreticket.length > 0 || (ticketImpreso && rondaOrdenada.length > 0)) && (
                        <tr className="border-y border-amber-500/30 bg-amber-500/10">
                          <td colSpan={5} className="px-2 py-2 text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                            Productos post pre-ticket
                          </td>
                        </tr>
                      )}
                      {itemsPostPreticket.map(filaGrupo)}
                      {rondaOrdenada.map((i) => (
                        <tr key={`${i.productoId}-${i.tarifa}`} className={`${trHover} bg-blue-600/5`}>
                          <td className={`${tdM} max-w-[130px]`}>
                            <span className="truncate inline-block max-w-full align-bottom" title={i.nombre}>
                              {i.nombre}
                            </span>
                            <Badge variant="accent" className="ml-1">Pend.</Badge>
                            {precioMesaActivo && (
                              <Badge variant={i.tarifa === "MESA" ? "accent" : "neutral"} className="ml-1">
                                {i.tarifa === "MESA" ? "Mesa" : "Most."}
                              </Badge>
                            )}
                          </td>
                          <td className={`${tdM} text-center`}>
                            {!puedeCorregir ? (
                              <span className="text-sm font-medium">{i.cantidad}x</span>
                            ) : (
                            <div className="flex items-center justify-center gap-0.5">
                              <button
                                className="w-5 h-5 text-xs rounded border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                onClick={() => cambiarCantidad(i.productoId, i.tarifa, Math.max(1, i.cantidad - 1))}
                              >
                                −
                              </button>
                              <input
                                type="number"
                                inputMode="numeric"
                                className="w-9 text-center rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 px-0.5 py-0.5 text-sm text-neutral-800 dark:text-neutral-100 focus:outline-none focus:ring-1 focus:ring-blue-600/50"
                                value={i.cantidad}
                                onChange={(e) => cambiarCantidad(i.productoId, i.tarifa, Number(e.target.value) || 1)}
                              />
                              <button
                                className="w-5 h-5 text-xs rounded border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                onClick={() => cambiarCantidad(i.productoId, i.tarifa, i.cantidad + 1)}
                              >
                                +
                              </button>
                            </div>
                            )}
                          </td>
                          <td className={tdM}>${formatearMoneda(i.precioUnitario)}</td>
                          <td className={tdM}>${formatearMoneda(i.precioUnitario * i.cantidad)}</td>
                          <td className={`${tdM} text-right`}>
                            <button
                              className="text-red-400 hover:text-red-300 text-xs px-1"
                              onClick={() => quitarDeRonda(i.productoId, i.tarifa)}
                            >
                              Quitar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {ronda.length > 0 && (
                <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 flex justify-between items-center gap-3">
                  <div className="text-sm">
                    <span className="text-blue-500 font-medium">Pendiente de enviar: </span>
                    <span className="text-neutral-800 dark:text-neutral-100">${formatearMoneda(totalRonda)}</span>
                  </div>
                  <Button variant="primary" size="sm" onClick={enviarRonda} disabled={enviando}>
                    {enviando ? "Enviando..." : "Enviar a cocina"}
                  </Button>
                </div>
              )}
              <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-col gap-1 text-sm text-neutral-700 dark:text-neutral-300">
                <div className="flex justify-between">
                  <span>Subtotal común</span>
                  <span>${formatearMoneda(subtotalComun)}</span>
                </div>
                {ticketImpreso && (
                  <div className="flex justify-between font-medium text-amber-700 dark:text-amber-300">
                    <span>Subtotal productos post pre-ticket</span>
                    <span>${formatearMoneda(subtotalPostPreticket)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-neutral-200 pt-1 font-semibold text-neutral-900 dark:border-neutral-800 dark:text-neutral-100">
                  <span>Total</span>
                  <span>${formatearMoneda(total)}</span>
                </div>
              </div>
            </Card>

            <Card className="p-4 flex flex-col gap-3">
              <div className="text-sm text-neutral-500 dark:text-neutral-400">Agregar más productos</div>
              <BuscadorProducto
                productos={productos}
                onSeleccionar={agregarARonda}
                precioMesaActivo={precioMesaActivo}
                permitirPrecioLibre={puedeCorregir}
                permitirYaPagado={puedeCorregir}
                permitirNotas
                soloConfirmacionPendiente={ronda.length > 0}
              />
            </Card>
          </div>

          {rol !== "MOZO" && (
            <Card className="p-4 flex flex-col gap-3 self-start">
              <div className="flex justify-between items-baseline text-sm">
                <span className="text-neutral-500">Subtotal común</span>
                <span className="text-neutral-700 dark:text-neutral-300">${formatearMoneda(subtotalComun)}</span>
              </div>
              {ticketImpreso && (
                <div className="flex justify-between items-baseline text-sm text-amber-700 dark:text-amber-300">
                  <span>Subtotal productos post pre-ticket</span>
                  <span>${formatearMoneda(subtotalPostPreticket)}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <label className="text-xs text-neutral-500 flex items-center gap-1.5">
                    Descuento
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={descuentoPct}
                      disabled={pagadoParcial > 0}
                      onChange={(e) => setDescuentoPct(e.target.value)}
                      className="w-14 rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 px-1.5 py-0.5 text-xs text-neutral-700 dark:text-neutral-200 focus:outline-none focus:ring-2 focus:ring-blue-600/50"
                    />
                    %
                  </label>
                  {descuentoPct.trim() !== "" && (
                    <input
                      type="text"
                      maxLength={80}
                      value={descuentoResponsable}
                      onChange={(e) => setDescuentoResponsable(e.target.value)}
                      placeholder="Nombre de quien aplica"
                      className="min-w-44 flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-700 focus:outline-none focus:ring-2 focus:ring-blue-600/50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                    />
                  )}
                </div>
                {descuento.monto > 0 && (
                  <span className="text-xs font-medium text-red-400">-${formatearMoneda(descuento.monto)}</span>
                )}
              </div>
              <div className="flex justify-between items-baseline pt-1 border-t border-neutral-200 dark:border-neutral-800">
                <span className="text-neutral-500 dark:text-neutral-400">Total final</span>
                <span className="text-2xl font-semibold text-neutral-900 dark:text-neutral-50">${formatearMoneda(totalFinal + (Number(propina) || 0))}</span>
              </div>
              {itemsAgrupados.length > 0 && !mostrarCobroItems && (
                <Button type="button" size="sm" variant="secondary" onClick={() => { setCantidadesCobro(new Map()); setMostrarCobroItems(true); }} disabled={enviando}>
                  Cobrar productos sueltos
                </Button>
              )}
              {mostrarCobroItems && (
                <div className="flex flex-col gap-2 rounded-lg border border-blue-600/30 bg-blue-600/5 p-3">
                  <div className="text-sm font-medium text-neutral-700 dark:text-neutral-200">
                    Cobrar productos sueltos
                  </div>
                  <p className="text-xs text-neutral-500">
                    Elegí cuántos de cada producto se pagan ahora. La mesa sigue abierta con el resto.
                  </p>
                  <div className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
                    {itemsAgrupados.map((grupo) => {
                      const elegidos = cantidadesCobro.get(grupo.clave) ?? 0;
                      const cambiar = (valor: number) =>
                        setCantidadesCobro((prev) => {
                          const nuevo = new Map(prev);
                          nuevo.set(grupo.clave, Math.min(grupo.cantidad, Math.max(0, valor)));
                          return nuevo;
                        });
                      return (
                        <div key={grupo.clave} className="flex items-center gap-2 py-1.5 text-sm">
                          <span className="flex-1 truncate" title={grupo.nombre}>
                            {grupo.nombre}
                            <span className="text-xs text-neutral-500"> · hay {grupo.cantidad} · ${formatearMoneda(grupo.precioUnitario)} c/u</span>
                          </span>
                          <button type="button" className="h-7 w-7 rounded border border-neutral-300 dark:border-neutral-700" onClick={() => cambiar(elegidos - 1)} disabled={elegidos <= 0}>−</button>
                          <span className="w-6 text-center font-medium">{elegidos}</span>
                          <button type="button" className="h-7 w-7 rounded border border-neutral-300 dark:border-neutral-700" onClick={() => cambiar(elegidos + 1)} disabled={elegidos >= grupo.cantidad}>+</button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex justify-between border-t border-neutral-200 pt-2 font-semibold dark:border-neutral-800">
                    <span>A cobrar</span>
                    <span>${formatearMoneda(totalCobroItems)}</span>
                  </div>
                  <div className="flex gap-2">
                    <select
                      className="flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950"
                      value={metodoItems}
                      onChange={(e) => setMetodoItems(e.target.value as typeof metodoItems)}
                    >
                      <option value="EFECTIVO">Efectivo</option>
                      <option value="TARJETA">Tarjeta</option>
                      <option value="TRANSFERENCIA">Transferencia</option>
                    </select>
                    {metodoItems === "TARJETA" && (
                      <select
                        className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950"
                        value={tipoTarjetaItems}
                        onChange={(e) => setTipoTarjetaItems(e.target.value as typeof tipoTarjetaItems)}
                      >
                        <option value="QR">QR</option>
                        <option value="DEBITO">Débito</option>
                        <option value="CREDITO">Crédito</option>
                      </select>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" className="flex-1" onClick={cobrarItemsSueltos} disabled={enviando || totalCobroItems <= 0}>
                      Cobrar ${formatearMoneda(totalCobroItems)}
                    </Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setMostrarCobroItems(false)} disabled={enviando}>
                      Cancelar
                    </Button>
                  </div>
                </div>
              )}
              {!ticketImpreso ? (
                <Button
                  onClick={imprimirTicket}
                  disabled={enviando || totalFinal <= 0}
                  variant="primary"
                  className="w-full py-2.5"
                >
                  Imprimir ticket
                </Button>
              ) : (
                <>
                  <div className="text-sm text-blue-500 bg-blue-600/10 border border-blue-600/30 rounded-lg px-3 py-2">
                    ✓ Preticket impreso · Podés registrar pagos parciales o cobrar el saldo final
                  </div>
                  {pagadoParcial > 0 && (
                    <div className="rounded-lg border border-emerald-600/30 bg-emerald-600/10 p-3 text-sm">
                      <div className="mb-2 font-medium text-emerald-700 dark:text-emerald-300">Pagos parciales registrados</div>
                      {venta?.pagos.map((pago) => (
                        <div key={pago.id} className="flex justify-between py-0.5 text-neutral-600 dark:text-neutral-300">
                          <span>{pago.metodo === "EFECTIVO" ? "Efectivo" : pago.metodo === "TARJETA" ? `Tarjeta · ${pago.tipoTarjeta === "DEBITO" ? "Débito" : pago.tipoTarjeta === "CREDITO" ? "Crédito" : "QR"}` : pago.metodo === "TRANSFERENCIA" ? "Transferencia" : "Cuenta corriente"}</span>
                          <span>${formatearMoneda(pago.monto)}</span>
                        </div>
                      ))}
                      <div className="mt-2 flex justify-between border-t border-emerald-600/20 pt-2 font-semibold">
                        <span>Saldo pendiente</span>
                        <span>${formatearMoneda(saldoPendiente)}</span>
                      </div>
                      {metodoParcial === "TARJETA" && (
                        <select
                          className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950"
                          value={tipoTarjetaParcial}
                          onChange={(e) => setTipoTarjetaParcial(e.target.value as typeof tipoTarjetaParcial)}
                        >
                          <option value="QR">QR</option>
                          <option value="DEBITO">Débito</option>
                          <option value="CREDITO">Crédito</option>
                        </select>
                      )}
                    </div>
                  )}

                  {saldoPendiente > 0.01 && (
                    <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
                      <div className="text-sm font-medium text-neutral-700 dark:text-neutral-200">Registrar pago parcial</div>
                      <div className="grid grid-cols-[1fr_auto] gap-2">
                        <select
                          className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950"
                          value={metodoParcial}
                          onChange={(e) => setMetodoParcial(e.target.value as typeof metodoParcial)}
                        >
                          <option value="EFECTIVO">Efectivo</option>
                          <option value="TARJETA">Tarjeta</option>
                          <option value="TRANSFERENCIA">Transferencia</option>
                        </select>
                        <input
                          type="number"
                          min="0.01"
                          max={saldoPendiente}
                          step="0.01"
                          placeholder="Monto"
                          value={montoParcial}
                          onChange={(e) => setMontoParcial(e.target.value)}
                          className="w-32 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950"
                        />
                      </div>
                      <Button type="button" size="sm" onClick={registrarPagoParcial} disabled={enviando || !montoParcial}>
                        Guardar pago parcial
                      </Button>
                      {pagadoParcial > 0 && (
                        <p className="text-xs text-neutral-500">El descuento quedó fijado al registrar el primer pago.</p>
                      )}
                    </div>
                  )}

                  {saldoPendiente > 0.01 && (
                    <>
                      <div className="text-sm font-medium text-neutral-700 dark:text-neutral-200">
                        Cobro final del saldo: ${formatearMoneda(saldoPendiente)}
                      </div>
                      <PagoSelector
                        total={saldoPendiente}
                        pagos={pagos}
                        setPagos={setPagos}
                        clientes={clientes}
                        clienteId={clienteId}
                        setClienteId={setClienteId}
                        propina={propina}
                        setPropina={setPropina}
                      />
                    </>
                  )}
                  <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-sm">
                    <div className="font-medium text-red-700 dark:text-red-300">Errores de cuenta</div>
                    {erroresCuenta.length === 0 ? (
                      <p className="mt-1 text-xs text-neutral-500">
                        Los productos que marques como error después del pre-ticket aparecerán acá.
                      </p>
                    ) : (
                      <div className="mt-2 flex flex-col gap-1">
                        {erroresCuenta.map((errorCuenta) => (
                          <div key={errorCuenta.id} className="flex items-center justify-between gap-3 text-neutral-700 dark:text-neutral-300">
                            <span className="flex-1">{errorCuenta.cantidad} x {errorCuenta.productoNombre}</span>
                            <span>-${formatearMoneda(errorCuenta.subtotal)}</span>
                            {rol === "ADMIN" && (
                              <button
                                type="button"
                                className="text-xs font-semibold text-blue-600 hover:text-blue-500 disabled:opacity-40"
                                onClick={() => deshacerErrorCuenta(errorCuenta)}
                                disabled={enviando}
                                title="Se marcó por error: el producto vuelve a la cuenta de la mesa"
                              >
                                Deshacer
                              </button>
                            )}
                          </div>
                        ))}
                        <div className="mt-1 flex justify-between border-t border-red-500/20 pt-2 font-semibold text-red-700 dark:text-red-300">
                          <span>Total errores</span>
                          <span>-${formatearMoneda(totalErroresCuenta)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      onClick={imprimirTicket}
                      disabled={enviando}
                      variant="secondary"
                      className="flex-1"
                    >
                      {enviando ? "Enviando..." : "Reimprimir ticket"}
                    </Button>
                    <Button
                      onClick={cerrarMesa}
                      disabled={enviando || totalFinal <= 0 || (saldoPendiente > 0.01 && !pagosCuadran(pagos, saldoPendiente))}
                      variant="primary"
                      className="flex-1"
                    >
                      {saldoPendiente <= 0.01 ? "Cerrar mesa (pagada)" : "Cobrar saldo y cerrar"}
                    </Button>
                  </div>
                </>
              )}
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
