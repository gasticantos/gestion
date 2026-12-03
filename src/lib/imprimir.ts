import { isTauri } from "@tauri-apps/api/core";

// Puerto donde escucha el agente local de impresión (ver /print-agent en la raíz del repo).
// Corre en la PC de la caja y manda el ticket directo a la impresora por USB, sin pasar por
// el navegador: así no aparece ningún diálogo de confirmación de impresión.
function agentesImpresionUrls() {
  // 9851 pertenece al agente nuevo. Se conserva 9850 solo como compatibilidad:
  // algunas instalaciones dejaron un agente 1.1.0 huérfano en ese puerto.
  return isTauri()
    ? ["http://127.0.0.1:9851", "http://127.0.0.1:9850"]
    : ["http://127.0.0.1:9847"];
}
const CLAVE_IMPRESORA = "gestion_impresora_seleccionada";
// Se guarda solo mientras el usuario decidió cambiar la impresora a propósito.
// Así, cualquier instalación que ya tenía una impresora elegida queda fija
// (bloqueada) de entrada, sin depender de que alguien la vuelva a elegir.
const CLAVE_DESBLOQUEADA = "gestion_impresora_desbloqueada";
let ultimoErrorImpresion = "";
let urlAgenteActiva = "";
let versionAgente = "";

function agenteSoportaQr(version: string) {
  const [mayor = 0, menor = 0] = version.split(".").map(Number);
  return mayor > 1 || (mayor === 1 && menor >= 4);
}

export type ImpresoraLocal = {
  nombre: string;
  predeterminada: boolean;
  desconectada: boolean;
  estado: string;
};

export type EstadoAgenteImpresion = {
  ok: boolean;
  agente: string;
};

export const ERROR_IMPRESION_LOCAL =
  "No se pudo imprimir automáticamente. Elegí una impresora en Configuración y verificá que el agente esté iniciado. No se abrió el diálogo del navegador.";

async function resolverAgenteImpresionUrl(): Promise<string> {
  if (urlAgenteActiva) return urlAgenteActiva;
  await obtenerEstadoAgenteImpresion();
  if (!urlAgenteActiva) throw new Error("No se encontró un agente de impresión");
  return urlAgenteActiva;
}

// Intenta imprimir a través del agente local. Devuelve true si lo logró; false si el agente
// no está corriendo en esta máquina (por ejemplo, un celular o una PC sin el agente instalado).
// Nunca llama a window.print(): la aplicación debe imprimir sin confirmaciones.
export async function imprimirLocal(contenido: string, impresoraDestino?: string | null): Promise<boolean> {
  ultimoErrorImpresion = "";
  const inicio = performance.now();
  try {
    const impresora = impresoraDestino?.trim() || localStorage.getItem(CLAVE_IMPRESORA);
    if (!impresora) {
      ultimoErrorImpresion = "No hay una impresora seleccionada en este dispositivo.";
      console.warn("No hay una impresora seleccionada en este dispositivo.");
      return false;
    }
    const controller = new AbortController();
    // El spooler de Windows puede tardar varios segundos si la impresora estaba en reposo.
    // No cortar prematuramente: el agente podría estar procesando correctamente el trabajo.
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const agenteUrl = await resolverAgenteImpresionUrl();
    // El QR de las facturas ([[QR]] + imagen) lo entiende el agente 1.4.0 en adelante; uno
    // viejo lo imprimiría como texto, así que se lo saca y el ticket sale sin el código.
    if (/^\[\[QR\]\]/m.test(contenido) && !agenteSoportaQr(versionAgente)) {
      contenido = contenido.replace(/^\[\[QR\]\].*$/gm, "[[CENTER]] (QR en la factura PDF)");
    }
    const res = await fetch(`${agenteUrl}/imprimir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Usar siempre el controlador de Windows. Enviar una imagen ESC/POS en RAW no es
      // confiable: el spooler puede aceptar el trabajo aunque la impresora no entienda ese
      // dialecto y termine imprimiendo los bytes de la imagen como símbolos.
      body: JSON.stringify({ contenido, impresora, modo: "windows" }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      ultimoErrorImpresion = data?.error || `Windows respondió con error ${res.status}`;
      console.warn("Agente de impresión local respondió con error:", data?.error || res.status);
      return false;
    }
    console.info(
      `[Impresión] agente=${Math.round(performance.now() - inicio)}ms modo=${data?.modo || "windows"}`
    );
    return true;
  } catch (err) {
    ultimoErrorImpresion = err instanceof Error ? err.message : "No se pudo contactar al agente local";
    console.warn("No se pudo contactar al agente de impresión local:", err);
    return false;
  }
}

export function obtenerUltimoErrorImpresion(): string {
  return ultimoErrorImpresion;
}

export function obtenerImpresoraSeleccionada(): string {
  return typeof window === "undefined" ? "" : localStorage.getItem(CLAVE_IMPRESORA) || "";
}

// Bloqueada = hay una impresora guardada y nadie pidió desbloquearla a propósito.
// Por defecto queda fija (inclusive las instalaciones que ya tenían una elegida
// antes de este cambio); para tocarla hay que desbloquear primero.
export function impresoraBloqueada(): boolean {
  return typeof window === "undefined"
    ? false
    : Boolean(localStorage.getItem(CLAVE_IMPRESORA)) && localStorage.getItem(CLAVE_DESBLOQUEADA) !== "1";
}

export function desbloquearImpresora() {
  localStorage.setItem(CLAVE_DESBLOQUEADA, "1");
}

// Guarda la impresora elegida y la bloquea de inmediato en este dispositivo, para que
// no se pueda pisar por error (por ejemplo, con el valor de otra computadora).
export function guardarImpresoraSeleccionada(nombre: string) {
  localStorage.setItem(CLAVE_IMPRESORA, nombre);
  localStorage.removeItem(CLAVE_DESBLOQUEADA);
  // Limpiar cache del agente para reconectar con la nueva impresora
  urlAgenteActiva = "";
}

export async function obtenerEstadoAgenteImpresion(): Promise<EstadoAgenteImpresion> {
  let ultimoError: unknown = new Error("No se encontró un agente de impresión");
  for (const url of agentesImpresionUrls()) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`${url}/health`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) throw new Error("El agente local no respondió correctamente");
      const data = await res.json();
      urlAgenteActiva = url;
      versionAgente = typeof data?.agente === "string" ? data.agente : "";
      return {
        ok: data?.ok === true,
        agente: typeof data?.agente === "string" ? data.agente : "",
      };
    } catch (error) {
      ultimoError = error;
    } finally {
      clearTimeout(timeout);
    }
  }
  urlAgenteActiva = "";
  throw ultimoError;
}

export async function listarImpresorasLocales(): Promise<ImpresoraLocal[]> {
  const agenteUrl = await resolverAgenteImpresionUrl();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${agenteUrl}/impresoras`, { signal: controller.signal });
    if (!res.ok) throw new Error("El agente no pudo consultar las impresoras");
    const data = await res.json();
    return Array.isArray(data.impresoras) ? data.impresoras : [];
  } finally {
    clearTimeout(timeout);
  }
}
