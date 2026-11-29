"use client";

import { useEffect, useMemo, useRef, useState, FormEvent } from "react";
import dynamic from "next/dynamic";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Badge from "@/components/ui/Badge";
import Plegable from "@/components/ui/Plegable";
import { input, label, trHover } from "@/components/ui/styles";
import { formatearMoneda } from "@/lib/formato";
import { redondearPrecio } from "@/lib/precio";
import { listarImpresorasLocales } from "@/lib/imprimir";
import BuscadorProducto, { ProductoBusqueda } from "@/components/BuscadorProducto";

// Versiones más angostas de th/td, solo para esta tabla: tiene muchas columnas y el
// objetivo es que entre la fila completa en pantalla sin scroll horizontal.
const thC = "text-left text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-500 px-2 py-1.5";
const tdC = "px-2 py-1.5 text-sm text-neutral-700 dark:text-neutral-200";

const ImportarProductos = dynamic(() => import("@/components/ImportarProductos"), {
  loading: () => <div className="h-48 bg-neutral-200 dark:bg-neutral-800 rounded-lg animate-pulse" />
});

type Categoria = { id: number; nombre: string; activo: boolean };

type Proveedor = {
  id: number;
  nombre: string;
};

type Producto = {
  id: number;
  nombre: string;
  codigoBarras: string | null;
  codigoInterno: string | null;
  marca: string | null;
  categoriaId: number | null;
  categoria: Categoria | null;
  precioVenta: number;
  precioVentaMesa: number;
  precioVentaMesaManual: boolean;
  precioCosto: number;
  stock: number;
  unidad: string;
  impresora: string | null;
  requiereConfirmacion: boolean;
  activo: boolean;
  proveedorId: number | null;
  proveedor: Proveedor | null;
  updatedAt: string;
  componentesCombo: { productoId: number; cantidad: number; producto: { nombre: string; stock: number } }[];
};

type ComponenteForm = { productoId: number; nombre: string; cantidad: string };

// Cuántos combos se pueden armar con el stock actual de sus artículos.
function stockCombo(p: Producto) {
  return Math.max(
    0,
    Math.min(...p.componentesCombo.map((c) => Math.floor(c.producto.stock / c.cantidad)))
  );
}

function componentesAForm(p: Producto): ComponenteForm[] {
  return p.componentesCombo.map((c) => ({
    productoId: c.productoId,
    nombre: c.producto.nombre,
    cantidad: String(c.cantidad),
  }));
}

function componentesAEnviar(lista: ComponenteForm[]) {
  return lista.map((c) => ({ productoId: c.productoId, cantidad: Number(c.cantidad) }));
}

function componentesValidos(lista: ComponenteForm[]) {
  return lista.length > 0 && lista.every((c) => Number(c.cantidad) > 0);
}

// Elegir los artículos que forman un combo y cuántas unidades de cada uno lleva.
function EditorCombo({
  productos,
  value,
  onChange,
  excluirId,
}: {
  productos: Producto[];
  value: ComponenteForm[];
  onChange: (v: ComponenteForm[]) => void;
  excluirId?: number;
}) {
  const disponibles = productos.filter(
    (p) => p.activo && p.componentesCombo.length === 0 && p.id !== excluirId
  );

  function agregar(p: ProductoBusqueda) {
    const existe = value.find((c) => c.productoId === p.id);
    if (existe) {
      onChange(
        value.map((c) => (c === existe ? { ...c, cantidad: String((Number(c.cantidad) || 0) + 1) } : c))
      );
      return;
    }
    onChange([...value, { productoId: p.id, nombre: p.nombre, cantidad: "1" }]);
  }

  return (
    <div className="flex flex-col gap-2">
      <BuscadorProducto
        productos={disponibles}
        onSeleccionar={agregar}
        elegirPrecio={false}
        placeholder="Buscá un artículo para sumar al combo..."
      />
      {value.length === 0 ? (
        <p className="text-xs text-neutral-500">Todavía no agregaste artículos al combo.</p>
      ) : (
        <table className="w-full max-w-xl">
          <thead>
            <tr>
              <th className={thC}>Artículo</th>
              <th className={`${thC} w-32`}>Cantidad por combo</th>
              <th className={`${thC} w-10`}></th>
            </tr>
          </thead>
          <tbody>
            {value.map((c) => (
              <tr key={c.productoId} className="border-t border-neutral-200 dark:border-neutral-800">
                <td className={tdC}>{c.nombre}</td>
                <td className={tdC}>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className={input}
                    value={c.cantidad}
                    onChange={(e) =>
                      onChange(value.map((x) => (x === c ? { ...x, cantidad: e.target.value } : x)))
                    }
                    aria-label={`Cantidad de ${c.nombre} por combo`}
                  />
                </td>
                <td className={`${tdC} text-right`}>
                  <button
                    type="button"
                    title="Quitar del combo"
                    className="text-red-400 hover:text-red-300"
                    onClick={() => onChange(value.filter((x) => x !== c))}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const emptyForm = {
  nombre: "",
  codigoBarras: "",
  categoriaId: "",
  precioVenta: "",
  precioVentaMesa: "",
  precioCosto: "",
  stock: "",
  unidad: "unidad",
  impresora: "",
  requiereConfirmacion: false,
  proveedorId: "",
};

type EditForm = typeof emptyForm & { precioVentaMesaManual: boolean };

function calcularVentaSugerida(costo: string, margenVentaBasePct: number) {
  const num = Number(costo);
  return num > 0 ? String(redondearPrecio(num * (1 + margenVentaBasePct / 100))) : "";
}

// El precio de mesa sugerido = precio de venta normal + el % de recargo de mesa (Configuración)
// calculado sobre el costo. Ej: costo 100, venta 130 (+30%), recargo mesa 30% -> mesa 160 (+60% sobre costo).
function calcularVentaMesaSugerida(venta: string, costo: string, recargoMesaPct: number) {
  const ventaNum = Number(venta);
  const costoNum = Number(costo);
  if (!ventaNum) return "";
  return String(redondearPrecio(ventaNum + costoNum * (recargoMesaPct / 100)));
}

function margenPct(costo: number, venta: number): number | null {
  if (!costo || costo <= 0) return null;
  return ((venta - costo) / costo) * 100;
}

function MargenBadge({
  costo,
  venta,
  sugerido,
  small,
  compacto,
}: {
  costo: number;
  venta: number;
  sugerido?: boolean;
  small?: boolean;
  /** true: solo "(+30%)" para celdas de tabla. false: "(+30% margen sugerido)" para labels de formulario. */
  compacto?: boolean;
}) {
  const m = margenPct(costo, venta);
  if (m === null) return null;
  const color =
    m < 0
      ? "text-red-600/70 dark:text-red-400/70"
      : m < 15
        ? "text-amber-600/70 dark:text-amber-400/70"
        : "text-emerald-600/70 dark:text-emerald-400/70";
  return (
    <span className={`${small ? "text-xs" : ""} font-normal ${color}`}>
      ({m > 0 ? "+" : ""}
      {m.toFixed(0)}%{compacto ? "" : ` margen${sugerido ? " sugerido" : ""}`})
    </span>
  );
}

const OTRA_IMPRESORA = "__otra__";

// Select para elegir la impresora de un producto. Siempre muestra "Predeterminada" y
// "No imprimir" como opciones visibles (antes eran un input de texto libre con
// autocompletado, y "No imprimir" quedaba escondido si no sabías que existía). Para una
// impresora nueva que todavía no está en la lista, "Otra impresora..." abre un campo de texto.
function SelectorImpresora({
  value,
  onChange,
  opciones,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  opciones: string[];
  className?: string;
}) {
  const esConocida = value === "" || value === "No imprimir" || opciones.includes(value);
  const [modoLibre, setModoLibre] = useState(!esConocida);

  if (modoLibre) {
    return (
      <div className="flex items-center gap-1">
        <input
          className={`${input} min-w-[140px] ${className || ""}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Nombre de la impresora"
          autoFocus
        />
        <button
          type="button"
          title="Elegir de la lista"
          className="text-xs text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
          onClick={() => {
            onChange("");
            setModoLibre(false);
          }}
        >
          ✕
        </button>
      </div>
    );
  }

  return (
    <select
      className={`${input} ${className || ""}`}
      value={value}
      onChange={(e) => {
        if (e.target.value === OTRA_IMPRESORA) {
          onChange("");
          setModoLibre(true);
          return;
        }
        onChange(e.target.value);
      }}
    >
      <option value="">Predeterminada</option>
      <option value="No imprimir">No imprimir</option>
      {opciones.map((nombre) => (
        <option key={nombre} value={nombre}>
          {nombre}
        </option>
      ))}
      <option value={OTRA_IMPRESORA}>Otra impresora...</option>
    </select>
  );
}

// Columnas de la planilla con ancho ajustable: se arrastra el borde derecho del título.
// Doble clic sobre el borde vuelve al ancho automático. Los anchos se guardan en este
// navegador (localStorage), así cada computadora queda como la dejó su usuario.
const CLAVE_ANCHOS = "productos.anchosColumnas";
const ANCHO_MINIMO = 50;

function leerAnchosGuardados(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const datos = JSON.parse(window.localStorage.getItem(CLAVE_ANCHOS) || "{}");
    return datos && typeof datos === "object" ? datos : {};
  } catch {
    return {};
  }
}

function ThAjustable({
  columna,
  anchos,
  onCambiar,
  children,
}: {
  columna: string;
  anchos: Record<string, number>;
  onCambiar: (columna: string, ancho: number | null) => void;
  children: React.ReactNode;
}) {
  const ancho = anchos[columna];
  const estilo = ancho ? { width: ancho, minWidth: ancho, maxWidth: ancho } : undefined;
  return (
    <th className={`${thC} relative`} style={estilo}>
      <div className="truncate pr-2">{children}</div>
      <span
        role="separator"
        aria-orientation="vertical"
        title="Arrastrá para cambiar el ancho · doble clic para volver al automático"
        className="absolute right-0 top-0 h-full w-2 cursor-col-resize select-none touch-none border-r-2 border-transparent hover:border-blue-500"
        onDoubleClick={() => onCambiar(columna, null)}
        onPointerDown={(e) => {
          e.preventDefault();
          const th = e.currentTarget.parentElement as HTMLElement;
          const inicioX = e.clientX;
          const anchoInicial = th.getBoundingClientRect().width;
          const mover = (ev: PointerEvent) =>
            onCambiar(columna, Math.max(ANCHO_MINIMO, Math.round(anchoInicial + ev.clientX - inicioX)));
          const soltar = () => {
            window.removeEventListener("pointermove", mover);
            window.removeEventListener("pointerup", soltar);
          };
          window.addEventListener("pointermove", mover);
          window.addEventListener("pointerup", soltar);
        }}
      />
    </th>
  );
}

export default function ProductosPage() {
  const [anchosColumnas, setAnchosColumnas] = useState<Record<string, number>>(leerAnchosGuardados);
  // Si el usuario achicó una columna, sus celdas recortan el texto con "…" en vez de ensancharla.
  const estiloColumna = (columna: string): React.CSSProperties | undefined =>
    anchosColumnas[columna]
      ? { maxWidth: anchosColumnas[columna], overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
      : undefined;
  function cambiarAnchoColumna(columna: string, ancho: number | null) {
    setAnchosColumnas((prev) => {
      const nuevo = { ...prev };
      if (ancho === null) delete nuevo[columna];
      else nuevo[columna] = ancho;
      try {
        window.localStorage.setItem(CLAVE_ANCHOS, JSON.stringify(nuevo));
      } catch {}
      return nuevo;
    });
  }
  const [productos, setProductos] = useState<Producto[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [ventaManual, setVentaManual] = useState(false);
  const [ventaMesaManual, setVentaMesaManual] = useState(false);
  const [margenVentaBasePct, setMargenVentaBasePct] = useState(30);
  const [precioMesaActivo, setPrecioMesaActivo] = useState(true);
  const [recargoMesaPct, setRecargoMesaPct] = useState(0);
  const [impresorasLocales, setImpresorasLocales] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [mostrarInactivos, setMostrarInactivos] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [filtroCategoria, setFiltroCategoria] = useState("");
  const [ediciones, setEdiciones] = useState<Record<number, EditForm>>({});
  const [errorFila, setErrorFila] = useState("");
  const [seleccionados, setSeleccionados] = useState<Set<number>>(new Set());
  const [guardandoEdiciones, setGuardandoEdiciones] = useState(false);
  const [impresoraMasiva, setImpresoraMasiva] = useState("");
  const [esCombo, setEsCombo] = useState(false);
  const [componentesNuevo, setComponentesNuevo] = useState<ComponenteForm[]>([]);
  const [comboEditando, setComboEditando] = useState<{ producto: Producto; componentes: ComponenteForm[] } | null>(null);
  const [errorCombo, setErrorCombo] = useState("");
  const [guardandoCombo, setGuardandoCombo] = useState(false);
  const seleccionarTodosRef = useRef<HTMLInputElement>(null);
  const editorComboRef = useRef<HTMLDivElement>(null);

  async function cargar() {
    setLoading(true);
    const [prodRes, provRes, catRes, configRes] = await Promise.all([
      fetch("/api/productos"),
      fetch("/api/proveedores"),
      fetch("/api/categorias"),
      fetch("/api/configuracion"),
    ]);
    setProductos(await prodRes.json());
    setProveedores(await provRes.json());
    setCategorias(await catRes.json());
    const config = await configRes.json();
    setMargenVentaBasePct(config.margenVentaBasePct ?? 30);
    setPrecioMesaActivo(config.precioMesaActivo !== false);
    setRecargoMesaPct(config.recargoMesaPct);
    setLoading(false);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de datos al montar la página
    cargar();
    listarImpresorasLocales()
      .then((lista) => setImpresorasLocales(lista.map((p) => p.nombre)))
      .catch(() => setImpresorasLocales([]));
  }, []);

  async function agregar(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (esCombo && !componentesValidos(componentesNuevo)) {
      setError("Agregá al menos un artículo al combo, con cantidad mayor a 0");
      return;
    }

    const res = await fetch("/api/productos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nombre: form.nombre,
        codigoBarras: form.codigoBarras || null,
        categoriaId: form.categoriaId || null,
        precioVenta: form.precioVenta,
        precioVentaMesa: form.precioVentaMesa,
        precioVentaMesaManual: ventaMesaManual,
        precioCosto: form.precioCosto,
        stock: form.stock,
        unidad: form.unidad,
        impresora: form.impresora || null,
        requiereConfirmacion: form.requiereConfirmacion,
        proveedorId: form.proveedorId || null,
        combo: esCombo ? componentesAEnviar(componentesNuevo) : [],
      }),
    });

    if (!res.ok) {
      const data = await res.json();
      setError(data.error || "Ocurrió un error");
      return;
    }

    setForm(emptyForm);
    setVentaManual(false);
    setVentaMesaManual(false);
    setEsCombo(false);
    setComponentesNuevo([]);
    await cargar();
  }

  function abrirEditorCombo(p: Producto) {
    setErrorCombo("");
    setComboEditando({ producto: p, componentes: componentesAForm(p) });
    setTimeout(() => editorComboRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  }

  async function guardarCombo(componentes: ComponenteForm[]) {
    if (!comboEditando) return;
    setErrorCombo("");
    if (componentes.some((c) => !(Number(c.cantidad) > 0))) {
      setErrorCombo("Todas las cantidades tienen que ser mayores a 0");
      return;
    }
    setGuardandoCombo(true);
    const res = await fetch(`/api/productos/${comboEditando.producto.id}/combo`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ combo: componentesAEnviar(componentes) }),
    });
    setGuardandoCombo(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setErrorCombo(data.error || "No se pudo guardar el combo");
      return;
    }
    setComboEditando(null);
    await cargar();
  }

  function cambiarCostoNuevo(valor: string) {
    setForm((f) => {
      const precioVenta = ventaManual ? f.precioVenta : calcularVentaSugerida(valor, margenVentaBasePct);
      const precioVentaMesa = ventaMesaManual ? f.precioVentaMesa : calcularVentaMesaSugerida(precioVenta, valor, recargoMesaPct);
      return { ...f, precioCosto: valor, precioVenta, precioVentaMesa };
    });
  }

  function cambiarVentaNuevo(valor: string) {
    setVentaManual(true);
    setForm((f) => ({
      ...f,
      precioVenta: valor,
      precioVentaMesa: ventaMesaManual ? f.precioVentaMesa : calcularVentaMesaSugerida(valor, f.precioCosto, recargoMesaPct),
    }));
  }

  function cambiarVentaMesaNuevo(valor: string) {
    setVentaMesaManual(true);
    setForm((f) => ({ ...f, precioVentaMesa: valor }));
  }

  function productoAEditForm(p: Producto): EditForm {
    return {
      nombre: p.nombre,
      codigoBarras: p.codigoBarras || "",
      categoriaId: p.categoriaId ? String(p.categoriaId) : "",
      precioVenta: String(p.precioVenta),
      precioVentaMesa: String(p.precioVentaMesa),
      precioVentaMesaManual: p.precioVentaMesaManual,
      precioCosto: String(p.precioCosto),
      stock: String(p.stock),
      unidad: p.unidad,
      impresora: p.impresora || "",
      requiereConfirmacion: p.requiereConfirmacion,
      proveedorId: p.proveedorId ? String(p.proveedorId) : "",
    };
  }

  function iniciarEdicion(p: Producto) {
    setErrorFila("");
    setEdiciones({ [p.id]: productoAEditForm(p) });
  }

  // Tildar "Es comida" directo desde la fila, sin entrar al modo edición completo.
  async function toggleComida(p: Producto) {
    const nuevoValor = !p.requiereConfirmacion;
    setProductos((actuales) =>
      actuales.map((x) => (x.id === p.id ? { ...x, requiereConfirmacion: nuevoValor } : x))
    );
    try {
      const res = await fetch("/api/productos", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actualizaciones: [
            {
              id: p.id,
              nombre: p.nombre,
              codigoBarras: p.codigoBarras,
              categoriaId: p.categoriaId,
              precioCosto: p.precioCosto,
              precioVenta: p.precioVenta,
              precioVentaMesa: p.precioVentaMesa,
              precioVentaMesaManual: p.precioVentaMesaManual,
              stock: p.stock,
              unidad: p.unidad,
              impresora: p.impresora,
              requiereConfirmacion: nuevoValor,
              proveedorId: p.proveedorId,
            },
          ],
        }),
      });
      if (!res.ok) await cargar();
    } catch {
      await cargar();
    }
  }

  function actualizarEdicion(id: number, cambios: Partial<EditForm>) {
    setEdiciones((actuales) => ({
      ...actuales,
      [id]: { ...actuales[id], ...cambios },
    }));
  }

  function cambiarCostoEdit(id: number, valor: string) {
    const f = ediciones[id];
    actualizarEdicion(id, {
      precioCosto: valor,
      precioVentaMesa: f.precioVentaMesaManual ? f.precioVentaMesa : calcularVentaMesaSugerida(f.precioVenta, valor, recargoMesaPct),
    });
  }

  function cambiarVentaEdit(id: number, valor: string) {
    const f = ediciones[id];
    actualizarEdicion(id, {
      precioVenta: valor,
      precioVentaMesa: f.precioVentaMesaManual ? f.precioVentaMesa : calcularVentaMesaSugerida(valor, f.precioCosto, recargoMesaPct),
    });
  }

  function cambiarVentaMesaEdit(id: number, valor: string) {
    actualizarEdicion(id, { precioVentaMesa: valor, precioVentaMesaManual: true });
  }

  function cancelarEdiciones() {
    setEdiciones({});
    setImpresoraMasiva("");
    setErrorFila("");
  }

  async function guardarEdiciones() {
    setErrorFila("");
    const actualizaciones = Object.entries(ediciones).map(([id, edit]) => ({
      id: Number(id),
      nombre: edit.nombre,
      codigoBarras: edit.codigoBarras || null,
      categoriaId: edit.categoriaId || null,
      precioVenta: edit.precioVenta,
      precioVentaMesa: edit.precioVentaMesa,
      precioVentaMesaManual: edit.precioVentaMesaManual,
      precioCosto: edit.precioCosto,
      stock: edit.stock,
      unidad: edit.unidad,
      impresora: edit.impresora || null,
      requiereConfirmacion: edit.requiereConfirmacion,
      proveedorId: edit.proveedorId || null,
    }));
    if (actualizaciones.length === 0) return;

    setGuardandoEdiciones(true);
    const res = await fetch("/api/productos", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actualizaciones }),
    });
    setGuardandoEdiciones(false);

    if (!res.ok) {
      const data = await res.json();
      setErrorFila(data.error || "Ocurrió un error");
      return;
    }

    setEdiciones({});
    setImpresoraMasiva("");
    setSeleccionados(new Set());
    await cargar();
  }

  async function darDeBaja(id: number) {
    if (!confirm("¿Dar de baja este producto?")) return;
    await fetch(`/api/productos/${id}`, { method: "DELETE" });
    await cargar();
  }

  const listado = useMemo(() => {
    const terminos = busqueda.trim().toLocaleLowerCase("es").split(/\s+/).filter(Boolean);
    return productos.filter((p) => {
      if (!mostrarInactivos && !p.activo) return false;
      if (filtroCategoria && String(p.categoriaId) !== filtroCategoria) return false;
      if (terminos.length === 0) return true;

      const campos = [p.nombre, p.marca, p.codigoBarras, p.codigoInterno]
        .filter((campo): campo is string => Boolean(campo))
        .map((campo) => campo.toLocaleLowerCase("es"));

      return terminos.every((termino) => campos.some((campo) => campo.includes(termino)));
    });
  }, [productos, mostrarInactivos, filtroCategoria, busqueda]);

  const idsVisibles = useMemo(() => listado.map((p) => p.id), [listado]);
  const seleccionadosVisibles = idsVisibles.filter((id) => seleccionados.has(id)).length;
  const todosVisiblesSeleccionados = idsVisibles.length > 0 && seleccionadosVisibles === idsVisibles.length;

  useEffect(() => {
    if (seleccionarTodosRef.current) {
      seleccionarTodosRef.current.indeterminate =
        seleccionadosVisibles > 0 && !todosVisiblesSeleccionados;
    }
  }, [seleccionadosVisibles, todosVisiblesSeleccionados]);

  function alternarSeleccion(id: number) {
    setSeleccionados((actuales) => {
      const siguientes = new Set(actuales);
      if (siguientes.has(id)) siguientes.delete(id);
      else siguientes.add(id);
      return siguientes;
    });
  }

  function alternarVisibles() {
    setSeleccionados((actuales) => {
      const siguientes = new Set(actuales);
      if (todosVisiblesSeleccionados) idsVisibles.forEach((id) => siguientes.delete(id));
      else idsVisibles.forEach((id) => siguientes.add(id));
      return siguientes;
    });
  }

  function editarSeleccion() {
    setErrorFila("");
    const nuevas: Record<number, EditForm> = {};
    productos.forEach((p) => {
      if (seleccionados.has(p.id)) nuevas[p.id] = productoAEditForm(p);
    });
    setEdiciones(nuevas);
  }

  const hayEdiciones = Object.keys(ediciones).length > 0;
  const opcionesImpresora = Array.from(
    new Set([
      ...impresorasLocales,
      ...productos.map((p) => p.impresora).filter((nombre): nombre is string => Boolean(nombre)),
    ])
  ).sort((a, b) => a.localeCompare(b));

  function aplicarImpresoraMasiva() {
    setEdiciones((actuales) =>
      Object.fromEntries(
        Object.entries(actuales).map(([id, edicion]) => [
          id,
          {
            ...edicion,
            impresora: impresoraMasiva === "__predeterminada__" ? "" : impresoraMasiva,
          },
        ])
      )
    );
  }

  function aplicarComidaMasiva(valor: boolean) {
    setEdiciones((actuales) =>
      Object.fromEntries(
        Object.entries(actuales).map(([id, edicion]) => [id, { ...edicion, requiereConfirmacion: valor }])
      )
    );
  }

  return (
    <div className="max-w-[1400px] mx-auto flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">Productos</h1>

      <ImportarProductos onImportado={cargar} />

      <Plegable titulo="Agregar producto">
        <form onSubmit={agregar} className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="col-span-2">
            <label className={label}>Nombre *</label>
            <input
              className={input}
              value={form.nombre}
              onChange={(e) => setForm({ ...form, nombre: e.target.value })}
              required
            />
          </div>
          <div>
            <label className={label}>Código de barras</label>
            <input
              className={input}
              value={form.codigoBarras}
              onChange={(e) => setForm({ ...form, codigoBarras: e.target.value })}
            />
          </div>
          <div>
            <label className={label}>Categoría</label>
            <select
              className={input}
              value={form.categoriaId}
              onChange={(e) => setForm({ ...form, categoriaId: e.target.value })}
            >
              <option value="">-</option>
              {categorias
                .filter((c) => c.activo)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className={label}>Precio de costo</label>
            <input
              type="number"
              step="0.01"
              className={input}
              value={form.precioCosto}
              onChange={(e) => cambiarCostoNuevo(e.target.value)}
            />
          </div>
          <div>
            <label className={label}>
              Precio de venta *{" "}
              <MargenBadge costo={Number(form.precioCosto)} venta={Number(form.precioVenta)} sugerido={!ventaManual} />
            </label>
            <input
              type="number"
              step="0.01"
              className={input}
              value={form.precioVenta}
              onChange={(e) => cambiarVentaNuevo(e.target.value)}
              required
            />
          </div>
          {precioMesaActivo && (
            <div>
              <label className={label}>
                Precio de venta mesa{" "}
                <MargenBadge costo={Number(form.precioCosto)} venta={Number(form.precioVentaMesa)} sugerido={!ventaMesaManual} />
              </label>
              <input
                type="number"
                step="0.01"
                className={input}
                value={form.precioVentaMesa}
                onChange={(e) => cambiarVentaMesaNuevo(e.target.value)}
              />
            </div>
          )}
          {!esCombo && (
            <div>
              <label className={label}>Stock</label>
              <input
                type="number"
                step="0.01"
                className={input}
                value={form.stock}
                onChange={(e) => setForm({ ...form, stock: e.target.value })}
              />
            </div>
          )}
          <div>
            <label className={label}>Unidad</label>
            <input
              className={input}
              value={form.unidad}
              onChange={(e) => setForm({ ...form, unidad: e.target.value })}
              placeholder="unidad, botella, kg..."
            />
          </div>
          <div>
            <label className={label}>Proveedor</label>
            <select
              className={input}
              value={form.proveedorId}
              onChange={(e) => setForm({ ...form, proveedorId: e.target.value })}
            >
              <option value="">-</option>
              {proveedores.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={label}>Impresora de comanda</label>
            <SelectorImpresora
              value={form.impresora}
              onChange={(v) => setForm({ ...form, impresora: v })}
              opciones={opcionesImpresora}
            />
          </div>
          <div className="flex items-end pb-2">
            <label
              className="flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-400"
              title="Se agrupa como pendiente en la mesa hasta enviar a cocina, en vez de imprimir al instante"
            >
              <input
                type="checkbox"
                checked={form.requiereConfirmacion}
                onChange={(e) => setForm({ ...form, requiereConfirmacion: e.target.checked })}
              />
              Es comida
            </label>
          </div>

          <div className="col-span-2 md:col-span-4 flex flex-col gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 p-3">
            <label className="flex items-center gap-2 text-sm font-medium text-neutral-800 dark:text-neutral-200">
              <input type="checkbox" checked={esCombo} onChange={(e) => setEsCombo(e.target.checked)} />
              Es un combo
            </label>
            <p className="text-xs text-neutral-500">
              Al vender el combo se descuenta del stock cada artículo que lo forma, según la cantidad que pongas.
            </p>
            {esCombo && (
              <EditorCombo productos={productos} value={componentesNuevo} onChange={setComponentesNuevo} />
            )}
          </div>

          <div className="col-span-2 md:col-span-4 flex items-center gap-3 pt-1">
            <Button type="submit" variant="primary">
              Agregar producto
            </Button>
            {error && <span className="text-sm text-red-400">{error}</span>}
          </div>
        </form>
      </Plegable>

      {comboEditando && (
        <div ref={editorComboRef}>
          <Card>
            <div className="flex flex-col gap-3 p-4">
              <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
                Artículos del combo: {comboEditando.producto.nombre}
              </h2>
              <p className="text-xs text-neutral-500">
                Cada vez que se venda 1 de este producto se descuenta del stock la cantidad indicada de cada artículo.
              </p>
              <EditorCombo
                productos={productos}
                value={comboEditando.componentes}
                onChange={(componentes) => setComboEditando({ ...comboEditando, componentes })}
                excluirId={comboEditando.producto.id}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="primary"
                  disabled={guardandoCombo || comboEditando.componentes.length === 0}
                  onClick={() => guardarCombo(comboEditando.componentes)}
                >
                  {guardandoCombo ? "Guardando..." : "Guardar combo"}
                </Button>
                {comboEditando.producto.componentesCombo.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={guardandoCombo}
                    onClick={() => {
                      if (confirm("¿Dejar de usar este producto como combo? Va a descontar su propio stock otra vez.")) {
                        guardarCombo([]);
                      }
                    }}
                  >
                    Dejar de ser combo
                  </Button>
                )}
                <Button type="button" variant="ghost" disabled={guardandoCombo} onClick={() => setComboEditando(null)}>
                  Cancelar
                </Button>
                {errorCombo && <span className="text-sm text-red-400">{errorCombo}</span>}
              </div>
            </div>
          </Card>
        </div>
      )}

      <Card>
        <div className="flex flex-col gap-3 p-3 border-b border-neutral-200 dark:border-neutral-800">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              className={`${input} flex-1`}
              placeholder="Buscar por nombre, marca o código..."
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
            <select
              className={`${input} sm:max-w-[200px]`}
              value={filtroCategoria}
              onChange={(e) => setFiltroCategoria(e.target.value)}
            >
              <option value="">Todas las categorías</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-sm text-neutral-500 dark:text-neutral-400">{listado.length} producto(s)</span>
              {seleccionados.size > 0 && !hayEdiciones && (
                <>
                  <Badge variant="neutral">{seleccionados.size} seleccionado(s)</Badge>
                  <Button type="button" size="sm" variant="primary" onClick={editarSeleccion}>
                    Editar selección
                  </Button>
                  <button
                    type="button"
                    className="text-xs text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                    onClick={() => setSeleccionados(new Set())}
                  >
                    Limpiar
                  </button>
                </>
              )}
              {hayEdiciones && (
                <>
                  <Badge variant="neutral">{Object.keys(ediciones).length} fila(s) en edición</Badge>
                  <select
                    className={`${input} !w-auto min-w-[190px]`}
                    value={impresoraMasiva}
                    onChange={(e) => setImpresoraMasiva(e.target.value)}
                    aria-label="Impresora para toda la selección"
                  >
                    <option value="">Asignar impresora...</option>
                    <option value="__predeterminada__">Predeterminada</option>
                    <option value="No imprimir">No imprimir</option>
                    {opcionesImpresora.map((nombre) => (
                      <option key={nombre} value={nombre}>
                        {nombre}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    onClick={aplicarImpresoraMasiva}
                    disabled={!impresoraMasiva || guardandoEdiciones}
                  >
                    Aplicar a selección
                  </Button>
                  <Button type="button" size="sm" onClick={() => aplicarComidaMasiva(true)} disabled={guardandoEdiciones}>
                    Marcar como comida
                  </Button>
                  <Button type="button" size="sm" onClick={() => aplicarComidaMasiva(false)} disabled={guardandoEdiciones}>
                    Quitar marca de comida
                  </Button>
                  <Button type="button" size="sm" variant="primary" onClick={guardarEdiciones} disabled={guardandoEdiciones}>
                    {guardandoEdiciones ? "Guardando..." : "Guardar todo"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={cancelarEdiciones} disabled={guardandoEdiciones}>
                    Cancelar
                  </Button>
                </>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm text-neutral-500 dark:text-neutral-400">
              <input
                type="checkbox"
                checked={mostrarInactivos}
                onChange={(e) => setMostrarInactivos(e.target.checked)}
              />
              Mostrar dados de baja
            </label>
          </div>
          {errorFila && <span className="text-sm text-red-400">{errorFila}</span>}
        </div>
        {loading ? (
          <div className="p-4 text-sm text-neutral-500">Cargando...</div>
        ) : (
          <div className="overflow-auto max-h-[70vh]">
            <table className="w-full">
              <thead className="sticky top-0 z-10 bg-white dark:bg-neutral-900 border-b border-neutral-200 dark:border-neutral-800">
                <tr>
                  <th className={`${thC} w-10`}>
                    <input
                      ref={seleccionarTodosRef}
                      type="checkbox"
                      aria-label="Seleccionar todos los productos visibles"
                      checked={todosVisiblesSeleccionados}
                      onChange={alternarVisibles}
                    />
                  </th>
                  <ThAjustable columna="nombre" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Nombre</ThAjustable>
                  <ThAjustable columna="costo" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Costo</ThAjustable>
                  <ThAjustable columna="precioVenta" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Precio venta</ThAjustable>
                  {precioMesaActivo && <ThAjustable columna="precioMesa" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Precio venta mesa</ThAjustable>}
                  <ThAjustable columna="stock" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Stock</ThAjustable>
                  <ThAjustable columna="codigo" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Código</ThAjustable>
                  <ThAjustable columna="proveedor" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Proveedor</ThAjustable>
                  <ThAjustable columna="comida" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Comida</ThAjustable>
                  <ThAjustable columna="modificacion" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Última modificación</ThAjustable>
                  <ThAjustable columna="impresora" anchos={anchosColumnas} onCambiar={cambiarAnchoColumna}>Impresora</ThAjustable>
                  <th className={`${thC} w-40 sticky right-0 bg-white dark:bg-neutral-900 border-l border-neutral-200 dark:border-neutral-800`}></th>
                </tr>
              </thead>
              <tbody>
                {listado.map((p) => {
                  const edicion = ediciones[p.id];
                  return edicion ? (
                    <tr key={p.id} className={trHover}>
                      <td className={tdC}>
                        <input type="checkbox" checked={seleccionados.has(p.id)} onChange={() => alternarSeleccion(p.id)} aria-label={`Seleccionar ${p.nombre}`} />
                      </td>
                      <td className={tdC}>
                        <input
                          className={`${input} min-w-[220px]`}
                          value={edicion.nombre}
                          onChange={(e) => actualizarEdicion(p.id, { nombre: e.target.value })}
                        />
                      </td>
                      <td className={tdC}>
                        <input
                          type="number"
                          step="0.01"
                          className={`${input} min-w-[80px]`}
                          value={edicion.precioCosto}
                          onChange={(e) => cambiarCostoEdit(p.id, e.target.value)}
                        />
                      </td>
                      <td className={tdC}>
                        <input
                          type="number"
                          step="0.01"
                          className={`${input} min-w-[80px]`}
                          value={edicion.precioVenta}
                          onChange={(e) => cambiarVentaEdit(p.id, e.target.value)}
                        />
                        <div className="mt-0.5">
                          <MargenBadge costo={Number(edicion.precioCosto)} venta={Number(edicion.precioVenta)} small />
                        </div>
                      </td>
                      {precioMesaActivo && (
                        <td className={tdC}>
                          <input
                            type="number"
                            step="0.01"
                            className={`${input} min-w-[80px]`}
                            value={edicion.precioVentaMesa}
                            onChange={(e) => cambiarVentaMesaEdit(p.id, e.target.value)}
                          />
                        </td>
                      )}
                      <td className={tdC}>
                        <input
                          type="number"
                          step="0.01"
                          className={`${input} min-w-[80px]`}
                          value={edicion.stock}
                          onChange={(e) => actualizarEdicion(p.id, { stock: e.target.value })}
                        />
                      </td>
                      <td className={tdC}>
                        <input
                          className={input}
                          value={edicion.codigoBarras}
                          onChange={(e) => actualizarEdicion(p.id, { codigoBarras: e.target.value })}
                        />
                      </td>
                      <td className={tdC}>
                        <select
                          className={input}
                          value={edicion.proveedorId}
                          onChange={(e) => actualizarEdicion(p.id, { proveedorId: e.target.value })}
                        >
                          <option value="">-</option>
                          {proveedores.map((pr) => (
                            <option key={pr.id} value={pr.id}>
                              {pr.nombre}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={`${tdC} text-center`}>
                        <input
                          type="checkbox"
                          checked={edicion.requiereConfirmacion}
                          onChange={(e) => actualizarEdicion(p.id, { requiereConfirmacion: e.target.checked })}
                          aria-label={`Es comida - ${p.nombre}`}
                        />
                      </td>
                      <td className={`${tdC} text-xs text-neutral-500`}>
                        {new Date(p.updatedAt).toLocaleString("es-AR")}
                      </td>
                      <td className={tdC}>
                        <SelectorImpresora
                          value={edicion.impresora}
                          onChange={(v) => actualizarEdicion(p.id, { impresora: v })}
                          opciones={opcionesImpresora}
                          className="min-w-[150px]"
                        />
                      </td>
                      <td
                        className={`${tdC} text-right whitespace-nowrap gap-3 sticky right-0 bg-white dark:bg-neutral-900 border-l border-neutral-200 dark:border-neutral-800`}
                      >
                        <span className="text-xs text-blue-500">En edición</span>
                      </td>
                    </tr>
                  ) : (
                    <tr key={p.id} className={`${trHover} ${!p.activo ? "opacity-40" : ""}`}>
                      <td className={tdC}>
                        <input type="checkbox" checked={seleccionados.has(p.id)} onChange={() => alternarSeleccion(p.id)} aria-label={`Seleccionar ${p.nombre}`} />
                      </td>
                      <td
                        className={`${tdC} text-neutral-900 dark:text-neutral-50 font-medium truncate`}
                        style={{ maxWidth: anchosColumnas.nombre ?? 220 }}
                        title={p.nombre}
                      >
                        {p.nombre}
                        {p.componentesCombo.length > 0 && (
                          <div
                            className="text-xs font-normal text-neutral-500 truncate"
                            title={p.componentesCombo.map((c) => `${c.cantidad} × ${c.producto.nombre}`).join(", ")}
                          >
                            <Badge variant="accent" className="mr-1">Combo</Badge>
                            {p.componentesCombo.map((c) => `${c.cantidad} × ${c.producto.nombre}`).join(", ")}
                          </div>
                        )}
                      </td>
                      <td className={`${tdC} text-neutral-500 dark:text-neutral-400`} style={estiloColumna("costo")}>${formatearMoneda(p.precioCosto)}</td>
                      <td className={`${tdC} text-emerald-400 font-medium`} style={estiloColumna("precioVenta")}>
                        ${formatearMoneda(p.precioVenta)}{" "}
                        <MargenBadge costo={p.precioCosto} venta={p.precioVenta} compacto small />
                      </td>
                      {precioMesaActivo && (
                        <td className={`${tdC} text-blue-400 font-medium`} style={estiloColumna("precioMesa")}>
                          ${formatearMoneda(p.precioVentaMesa)}{" "}
                          <MargenBadge costo={p.precioCosto} venta={p.precioVentaMesa} compacto small />
                        </td>
                      )}
                      {p.componentesCombo.length > 0 ? (
                        <td style={estiloColumna("stock")}
                          className={`${tdC} font-medium ${stockCombo(p) <= 0 ? "text-red-400" : "text-neutral-700 dark:text-neutral-200"}`}
                          title="Combos que se pueden armar con el stock de sus artículos"
                        >
                          {stockCombo(p)}
                        </td>
                      ) : (
                        <td style={estiloColumna("stock")}
                          className={`${tdC} font-medium ${
                            p.stock <= 0 ? "text-red-400" : p.stock <= 5 ? "text-blue-500" : "text-neutral-700 dark:text-neutral-200"
                          }`}
                        >
                          {p.stock}
                        </td>
                      )}
                      <td className={`${tdC} font-mono text-xs text-neutral-500`} style={estiloColumna("codigo")}>{p.codigoBarras || "-"}</td>
                      <td className={`${tdC} text-neutral-500 dark:text-neutral-400`} style={estiloColumna("proveedor")} title={p.proveedor?.nombre}>{p.proveedor?.nombre || "-"}</td>
                      <td className={`${tdC} text-center`} style={estiloColumna("comida")}>
                        <input
                          type="checkbox"
                          checked={p.requiereConfirmacion}
                          onChange={() => toggleComida(p)}
                          title="Es comida: agrupar antes de enviar a cocina"
                          aria-label={`Es comida - ${p.nombre}`}
                        />
                      </td>
                      <td className={`${tdC} text-xs text-neutral-500 whitespace-nowrap`} style={estiloColumna("modificacion")}>
                        {new Date(p.updatedAt).toLocaleString("es-AR")}
                      </td>
                      <td className={`${tdC} text-neutral-500 dark:text-neutral-400 whitespace-nowrap`} style={estiloColumna("impresora")}>
                        {p.impresora || "Predeterminada"}
                      </td>
                      <td
                        className={`${tdC} text-right whitespace-nowrap sticky right-0 bg-white dark:bg-neutral-900 border-l border-neutral-200 dark:border-neutral-800`}
                      >
                        <button
                          className="text-blue-500 hover:text-blue-400 mr-3"
                          onClick={() => iniciarEdicion(p)}
                        >
                          Editar
                        </button>
                        <button
                          className="text-blue-500 hover:text-blue-400 mr-3"
                          onClick={() => abrirEditorCombo(p)}
                          title="Elegir qué artículos forman este combo"
                        >
                          Combo
                        </button>
                        {p.activo ? (
                          <button className="text-red-400 hover:text-red-300" onClick={() => darDeBaja(p.id)}>
                            Dar de baja
                          </button>
                        ) : (
                          <Badge variant="neutral">Baja</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
