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
