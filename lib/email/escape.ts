/**
 * Helpers de saneamiento para valores que se insertan en el HTML de los correos.
 *
 * Son puros y no usan DOM, por lo que funcionan en el servidor (rutas API, Node).
 */
import { sanitizeHtml } from '@/lib/utils/sanitizeHtml';

/** Escapa un texto plano para insertarlo como contenido o atributo HTML. */
export function escaparTextoHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Valida y escapa una URL que se inserta en un `href` o como texto.
 * Solo se aceptan http(s) y mailto; cualquier otro esquema (javascript:, data:, ...) devuelve ''.
 */
export function sanitizarUrlCorreo(url: string): string {
  // Los navegadores ignoran espacios y caracteres de control dentro del esquema ("java\tscript:").
  const limpia = url.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!limpia) return '';
  if (!/^(https?:\/\/|mailto:)/i.test(limpia)) return '';
  return escaparTextoHtml(limpia);
}

/** Sanea HTML enriquecido (descripcion_clase, contenido_nota) con la lista blanca de `sanitizeHtml`. */
export function sanitizarHtmlCorreo(html: string): string {
  return sanitizeHtml(html);
}

// ─── Plantillas de correo personalizadas (email_plantillas.cuerpo_html) ───

const PLANTILLA_TAGS = new Set([
  'html', 'head', 'meta', 'title', 'body', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'div', 'p', 'span', 'strong', 'b', 'em', 'i', 'u', 'br', 'hr', 'a', 'img', 'ul', 'ol', 'li',
  'h1', 'h2', 'h3', 'h4', 'blockquote', 'center',
]);
const PLANTILLA_VOID = new Set(['meta', 'br', 'hr', 'img']);
const PLANTILLA_DROP = 'script|style|iframe|object|embed|form|input|button|link|base|svg|math|noscript|template';
const PLANTILLA_ATTRS = new Set([
  'style', 'align', 'valign', 'width', 'height', 'bgcolor', 'border', 'cellpadding', 'cellspacing',
  'colspan', 'rowspan', 'role', 'lang', 'alt', 'href', 'src', 'charset', 'name', 'content', 'http-equiv',
]);
const TOKEN_COMPLETO = /^\{[a-zA-Z0-9_]+\}$/;
/** Token de URL (enlace_*, app_url, url_*) al inicio de un href: puede ir seguido de ruta o query ({enlace_clase}?x=1). */
const TOKEN_URL_INICIAL = /^\{(enlace_[a-zA-Z0-9_]+|app_url|url_[a-zA-Z0-9_]+)\}/;
const META_HTTP_EQUIV_OK = /^(x-ua-compatible|content-type)$/i;

/** Decodifica entidades numericas y las nombradas relevantes, como hace el navegador en atributos. */
function decodificarEntidades(valor: string): string {
  return valor
    .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => safeFromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d: string) => safeFromCodePoint(parseInt(d, 10)))
    .replace(/&(colon|tab|newline|lpar|rpar);?/gi, (_, n: string) =>
      ({ colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')' })[n.toLowerCase()] ?? '')
    .replace(/&amp;/gi, '&');
}

function safeFromCodePoint(cp: number): string {
  return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
}

function valorLimpio(valor: string): string {
  return decodificarEntidades(valor).replace(/[\u0000-\u0020\u007f]/g, '');
}

function urlPlantillaSegura(valor: string, permitidos: RegExp): boolean {
  const limpio = valorLimpio(valor);
  if (!limpio) return false;
  return TOKEN_COMPLETO.test(limpio) || permitidos.test(limpio) || TOKEN_URL_INICIAL.test(limpio);
}

/** Separa declaraciones CSS por `;` ignorando los que van dentro de parentesis o comillas (p. ej. url(data:...;base64,...)). */
function dividirDeclaraciones(css: string): string[] {
  const partes: string[] = [];
  let actual = '';
  let profundidad = 0;
  let comilla = '';
  for (const c of css) {
    if (comilla) {
      if (c === comilla) comilla = '';
    } else if (c === '"' || c === "'") {
      comilla = c;
    } else if (c === '(') {
      profundidad++;
    } else if (c === ')') {
      profundidad = Math.max(0, profundidad - 1);
    } else if (c === ';' && profundidad === 0) {
      partes.push(actual);
      actual = '';
      continue;
    }
    actual += c;
  }
  partes.push(actual);
  return partes;
}

function estiloSeguro(valor: string): string {
  const decodificado = decodificarEntidades(valor).replace(/\/\*[\s\S]*?\*\//g, '');
  const peligro = /expression\s*\(|javascript:|vbscript:|@import|behavior|-moz-binding|\\|[<>]/i;
  return dividirDeclaraciones(decodificado)
    .map((d) => d.trim())
    .filter((d) => {
      if (!d) return false;
      if (peligro.test(d)) return false;
      const urls = d.match(/url\s*\(\s*['"]?\s*[^)]*/gi) ?? [];
      return urls.every((u) => /^url\s*\(\s*['"]?\s*https?:/i.test(u));
    })
    .join(';');
}

function atributoPlantilla(tag: string, nombre: string, valor: string): string | null {
  if (!PLANTILLA_ATTRS.has(nombre)) return null;
  if (nombre === 'href') {
    return urlPlantillaSegura(valor, /^(https?:|mailto:|tel:|#)/i) || valorLimpio(valor).startsWith('#')
      ? valor.trim()
      : null;
  }
  if (nombre === 'src') {
    return urlPlantillaSegura(valor, /^https?:/i) ? valor.trim() : null;
  }
  if (nombre === 'style') {
    const s = estiloSeguro(valor);
    return s || null;
  }
  if (tag === 'meta' && nombre === 'content' && /[<>]/.test(valor)) return null;
  return valor;
}

function etiquetaPlantilla(tag: string, attrs: string, autocierre: boolean): string | null {
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  const partes: string[] = [];
  let httpEquiv: string | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrs)) !== null) {
    const nombre = m[1].toLowerCase();
    const crudo = m[2] ?? m[3] ?? m[4] ?? '';
    if (nombre === 'http-equiv') httpEquiv = decodificarEntidades(crudo).trim();
    const valor = atributoPlantilla(tag, nombre, crudo);
    if (valor === null) continue;
    partes.push(`${nombre}="${valor.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`);
  }
  if (tag === 'meta' && httpEquiv !== null && !META_HTTP_EQUIV_OK.test(httpEquiv)) return null;
  return `<${tag}${partes.length ? ' ' + partes.join(' ') : ''}${autocierre || PLANTILLA_VOID.has(tag) ? ' /' : ''}>`;
}

/**
 * Sanea el HTML completo de una plantilla de correo personalizada (sin DOM).
 * Conserva tablas, estilos en linea seguros y tokens `{variable}`; elimina scripts,
 * manejadores on*, URLs peligrosas (javascript:, data:) y estilos con vectores conocidos.
 * Es distinto de `sanitizeHtml`, que es para texto enriquecido de la UI.
 */
export function sanitizarPlantillaCorreo(html: string): string {
  let entrada = html.replace(/<!--[\s\S]*?(-->|$)/g, '');
  const dropRe = new RegExp(`<(${PLANTILLA_DROP})\\b[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
  const dropAbierto = new RegExp(`<(${PLANTILLA_DROP})\\b[\\s\\S]*$`, 'i');
  for (let prev = ''; prev !== entrada; ) {
    prev = entrada;
    entrada = entrada.replace(dropRe, '');
  }
  entrada = entrada.replace(dropAbierto, '');

  const tagRe = /<(!doctype)\b[^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  const texto = (t: string) => t.replace(/</g, '&lt;');
  let out = '';
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(entrada)) !== null) {
    out += texto(entrada.slice(last, match.index));
    last = match.index + match[0].length;
    if (match[1]) {
      out += '<!DOCTYPE html>';
      continue;
    }
    const cierre = match[2] === '/';
    const tag = match[3].toLowerCase();
    if (!PLANTILLA_TAGS.has(tag)) continue;
    if (cierre) {
      if (!PLANTILLA_VOID.has(tag)) out += `</${tag}>`;
      continue;
    }
    const autocierre = /\/\s*$/.test(match[4]);
    const abierta = etiquetaPlantilla(tag, match[4].replace(/\/\s*$/, ''), autocierre);
    if (abierta) out += abierta;
  }
  out += texto(entrada.slice(last));
  return out;
}

const HREF_FINAL_OK = /^(https?:|mailto:|tel:|#)/i;
/**
 * Validacion posterior a la sustitucion de variables: quita todo href cuyo valor final no sea
 * http(s), mailto, tel o ancla. Cubre {enlace} vacio o invalido seguido de texto
 * (p. ej. {enlace_clase}javascript:... que quedaria como javascript:...).
 */
export function validarHrefsCorreo(html: string): string {
  return html.replace(/\s+href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (completo, a: string | undefined, b: string | undefined) => {
    const limpio = valorLimpio(a ?? b ?? '');
    return HREF_FINAL_OK.test(limpio) ? completo : '';
  });
}