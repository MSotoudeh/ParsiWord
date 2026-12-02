import { prepareExportImages, type ExportImageReader, type ExportImageResolver } from '../export-images';
import { flowingText, type MarkdownContext } from '../markdown';
import { isMarkdownLink } from '../markdown-link';
import { renderMath } from '../math';
import { mathLanguage } from '../rich-content';
import { isTikzLanguage } from '../tikz-language';
import type { ExportSettings } from '../document-model';
import type { Diagram } from '../diagrams';

type HtmlNode = {
  type: string;
  value?: string;
  children?: HtmlNode[];
  url?: string;
  title?: string | null;
  alt?: string | null;
  identifier?: string;
  ordered?: boolean | null;
  start?: number | null;
  checked?: boolean | null;
  depth?: number;
  lang?: string | null;
  align?: ('left' | 'right' | 'center' | null)[] | null;
};

function escape(text: string) {
  return text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

function pngUrl(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return 'data:image/png;base64,' + btoa(binary);
}

function equation(value: string, block: boolean) {
  try { return renderMath(value, block, 'mathml'); }
  catch { return `<code dir="ltr">${escape(value)}</code>`; }
}

export async function exportPreparedHtml(context: MarkdownContext, settings: ExportSettings, locale: 'fa' | 'en',
  resolveImage?: ExportImageResolver, readImage?: ExportImageReader): Promise<Uint8Array> {
  const images = await prepareExportImages(context, resolveImage, readImage);
  const definitions = context.definitions;
  const notes: HtmlNode[] = [];
  const noteIds = new Map<string, number>();
  const noteReferences = new Map<string, number>();
  const collectNotes = (node: HtmlNode) => {
    if (node.type === 'footnoteDefinition' && node.identifier && !noteIds.has(node.identifier)) {
      notes.push(node);
      noteIds.set(node.identifier, notes.length);
    }
    node.children?.forEach(collectNotes);
  };
  collectNotes(context.root as HtmlNode);
  const children = async (node: HtmlNode) => (await Promise.all((node.children ?? []).map(render))).join('');
  const image = (source: string, alt: string, title?: string | null) => {
    const prepared = images.get(source);
    return prepared ? `<img src="${pngUrl(prepared.png)}" alt="${escape(alt)}"${title ? ` title="${escape(title)}"` : ''}>` : escape(alt);
  };
  async function render(node: HtmlNode): Promise<string> {
    switch (node.type) {
      case 'root': return children(node);
      case 'text': return escape(flowingText(node.value ?? ''));
      case 'paragraph': return `<p dir="${settings.direction}">${await children(node)}</p>`;
      case 'heading': {
        const depth = Math.max(1, Math.min(node.depth ?? 1, 6));
        return `<h${depth} dir="${settings.direction}">${await children(node)}</h${depth}>`;
      }
      case 'strong': return `<strong>${await children(node)}</strong>`;
      case 'emphasis': return `<em>${await children(node)}</em>`;
      case 'delete': return `<del>${await children(node)}</del>`;
      case 'blockquote': return `<blockquote>${await children(node)}</blockquote>`;
      case 'inlineCode': return `<code dir="ltr">${escape(node.value ?? '')}</code>`;
      case 'break': return '<br>';
      case 'thematicBreak': return '<hr>';
      case 'list': return node.ordered
        ? `<ol${typeof node.start === 'number' && node.start !== 1 ? ` start="${node.start}"` : ''}>${await children(node)}</ol>`
        : `<ul>${await children(node)}</ul>`;
      case 'listItem': return `<li>${typeof node.checked === 'boolean' ? `<input type="checkbox" disabled${node.checked ? ' checked' : ''}> ` : ''}${await children(node)}</li>`;
      case 'link':
      case 'linkReference': {
        const label = await children(node);
        const url = node.type === 'link' ? node.url : definitions.get(node.identifier ?? '')?.url;
        return isMarkdownLink(url) ? `<a href="${escape(url)}" rel="noreferrer">${label}</a>` : label;
      }
      case 'image':
      case 'imageReference': {
        const resource = node.type === 'image' ? node : definitions.get(node.identifier ?? '');
        return image(resource?.url ?? '', node.alt ?? '', resource?.title);
      }
      case 'table': {
        const rows = await Promise.all((node.children ?? []).map(async (row, index) => {
          const tag = index === 0 ? 'th' : 'td';
          const cells = await Promise.all((row.children ?? []).map(async (cell, column) => {
            const align = node.align?.[column];
            return `<${tag}${align ? ` style="text-align:${align}"` : ''} dir="${settings.direction}">${await children(cell)}</${tag}>`;
          }));
          return `<tr>${cells.join('')}</tr>`;
        }));
        return `<div class="table"><table><thead>${rows[0] ?? ''}</thead><tbody>${rows.slice(1).join('')}</tbody></table></div>`;
      }
      case 'math': return equation(node.value ?? '', true);
      case 'inlineMath': return equation(node.value ?? '', false);
      case 'code': {
        const source = node.value ?? '';
        const language = node.lang?.toLowerCase();
        try {
          let diagram: Diagram | undefined;
          if (language === 'mermaid') diagram = await (await import('../diagrams')).renderMermaid(source);
          else if (isTikzLanguage(language, source)) diagram = await (await import('../tikz')).renderTikz(source);
          else if (language === 'xelatex' || language === 'latex-document' || mathLanguage(language) && /\\documentclass\b/.test(source))
            diagram = await (await import('../xetex')).renderXeLatex(source);
          else if (mathLanguage(language)) return equation(source, true);
          if (diagram) return (diagram.pages ?? [diagram]).map(page => `<figure><img src="${pngUrl(page.png)}" alt="${escape(language ?? 'Diagram')}"></figure>`).join('');
        } catch { /* Keep the source readable when the diagram cannot render. */ }
        return `<pre dir="ltr"><code>${escape(source)}</code></pre>`;
      }
      case 'footnoteReference': {
        const key = node.identifier ?? '';
        const id = noteIds.get(key);
        if (!id) return escape(`[^${key}]`);
        const index = (noteReferences.get(key) ?? 0) + 1;
        noteReferences.set(key, index);
        return `<sup id="reference-${id}-${index}"><a href="#note-${id}">${id}</a></sup>`;
      }
      case 'footnoteDefinition':
      case 'definition': return '';
      case 'html': return /^<br\s*\/?>$/i.test(node.value ?? '') ? '<br>' : escape(node.value ?? '');
      default: return children(node);
    }
  }
  const content = await render(context.root as HtmlNode);
  const footnotes = await Promise.all(notes.map(async (note, index) => {
    const id = index + 1;
    const rendered = await children(note);
    const count = noteReferences.get(note.identifier ?? '') ?? 0;
    const label = locale === 'fa' ? 'بازگشت به ارجاع' : 'Back to reference';
    const links = Array.from({ length: count }, (_, ref) => `<a href="#reference-${id}-${ref + 1}" aria-label="${label} ${ref + 1}">↩</a>`).join(' ');
    return `<li id="note-${id}">${rendered} ${links}</li>`;
  }));
  const lang = locale === 'fa' ? 'fa' : 'en';
  const css = 'body{max-width:72ch;margin:2rem auto;padding:0 1rem;font:1rem/1.8 system-ui,sans-serif;color:#17252a}pre,.table{overflow:auto}pre{padding:1rem;background:#f2f5f4}code{unicode-bidi:isolate}table{border-collapse:collapse}th,td{padding:.4em .7em;border:1px solid #687572}th{text-align:start}blockquote{margin-inline:0;padding-inline-start:1rem;border-inline-start:3px solid #687572}img{max-width:100%;height:auto}figure{margin-inline:0}math{margin-block:.3em}@media print{body{max-width:none}a{color:inherit}}';
  return new TextEncoder().encode(`<!doctype html><html lang="${lang}" dir="${settings.direction}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(settings.title)}</title><style>${css}</style></head><body><article>${content}${notes.length ? `<hr><ol>${footnotes.join('')}</ol>` : ''}</article></body></html>`);
}
