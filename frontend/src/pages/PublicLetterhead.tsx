import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useParams } from 'react-router-dom';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { API_BASE_URL } from '../api/client';

interface Element {
  id: string;
  kind?: 'text' | 'image';
  text?: string;
  src?: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  fontSize?: number;
  color?: string;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  page?: number;
}

interface Draft {
  name: string;
  headerHeight?: number;
  backgroundType: 'blank' | 'pdf' | 'image';
  backgroundData: string | null;
  backgroundName: string | null;
  pageWidth: number;
  pageHeight: number;
  backgroundPage: number;
  elements: Element[];
  company?: {
    name?: string;
    address_line1?: string;
    address_line2?: string;
    city?: string;
    state?: string;
    pincode?: string;
    phone?: string;
    email?: string;
    license_no?: string;
    iso_number?: string;
    logo_url?: string;
  };
}

interface TemplateSummary {
  id: string;
  name: string;
  backgroundType: Draft['backgroundType'];
  backgroundData: string | null;
  backgroundName: string | null;
  pageWidth: number;
  pageHeight: number;
  backgroundPage: number;
  elements: Element[];
}

const CANVAS_WIDTH = 650;
const SCALE = CANVAS_WIDTH / 595;
type LetterheadDesign = 'classic' | 'modern';

function styleForDesign(element: Element, design: LetterheadDesign): Partial<Element> {
  if (design === 'classic') return {};
  if (design === 'modern') {
    return {
      color: element.color === '#dc2626' ? '#243c64' : element.color,
      fontSize: element.fontSize ? element.fontSize * 0.95 : undefined,
    };
  }
  return {};
}

function dataUriBytes(dataUri: string) {
  return Uint8Array.from(atob(dataUri.split(',')[1]), (c) => c.charCodeAt(0));
}

function wrapText(text: string, font: Awaited<ReturnType<PDFDocument['embedFont']>>, fontSize: number, width: number) {
  const lines: string[] = [];
  for (const sourceLine of text.replace(/\r/g, '').split('\n')) {
    if (!sourceLine) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const piece of sourceLine.split(/(\s+)/)) {
      if (font.widthOfTextAtSize(piece, fontSize) > width) {
        if (current) {
          lines.push(current.trimEnd());
          current = '';
        }
        let chunk = '';
        for (const char of piece) {
          if (chunk && font.widthOfTextAtSize(chunk + char, fontSize) > width) {
            lines.push(chunk);
            chunk = char;
          } else {
            chunk += char;
          }
        }
        current = chunk;
        continue;
      }
      const candidate = current + piece;
      if (current && font.widthOfTextAtSize(candidate, fontSize) > width) {
        lines.push(current.trimEnd());
        current = piece.trimStart();
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current.trimEnd());
  }
  return lines;
}

export default function PublicLetterhead() {
  const { token } = useParams();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [design, setDesign] = useState<LetterheadDesign>('classic');
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const resizeRef = useRef<{ id: string; startX: number; startY: number; width: number; height: number } | null>(null);

  useEffect(() => {
    fetch(`${API_BASE_URL}/public/letterheads/drafts/${encodeURIComponent(token || '')}`)
      .then(async (response) => {
        if (!response.ok) throw new Error((await response.json()).error || 'Draft unavailable');
        return response.json();
      })
      .then((data) => setDraft(data))
      .catch((e) => setError(e instanceof Error ? e.message : 'Draft unavailable'));
    fetch(`${API_BASE_URL}/public/letterheads/drafts/${encodeURIComponent(token || '')}/templates`)
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load templates');
        return response.json();
      })
      .then((data) => setTemplates(data))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load templates'));
  }, [token]);

  async function refreshTemplates() {
    const response = await fetch(`${API_BASE_URL}/public/letterheads/drafts/${encodeURIComponent(token || '')}/templates`);
    if (!response.ok) throw new Error('Could not load templates');
    setTemplates(await response.json());
  }

  function loadTemplate(item: TemplateSummary) {
    setDraft((current) => current ? {
      ...current,
      name: item.name,
      backgroundType: item.backgroundType,
      backgroundData: item.backgroundData,
      backgroundName: item.backgroundName,
      pageWidth: item.pageWidth,
      pageHeight: item.pageHeight,
      backgroundPage: item.backgroundPage,
      elements: item.elements,
    } : current);
    setTemplateId(item.id);
    setSelectedId(null);
  }

  async function saveTemplate() {
    if (!draft) return;
    setSavingTemplate(true);
    try {
      const response = await fetch(
        `${API_BASE_URL}/public/letterheads/drafts/${encodeURIComponent(token || '')}/templates${templateId ? `/${templateId}` : ''}`,
        {
          method: templateId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: draft.name,
            backgroundType: draft.backgroundType,
            backgroundData: draft.backgroundData,
            backgroundName: draft.backgroundName,
            pageWidth: draft.pageWidth,
            pageHeight: draft.pageHeight,
            backgroundPage: draft.backgroundPage,
            elements: draft.elements,
          }),
        }
      );
      if (!response.ok) throw new Error('Could not save template');
      const saved = await response.json();
      setTemplateId(saved.id);
      await refreshTemplates();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save template');
    } finally {
      setSavingTemplate(false);
    }
  }

  async function deleteTemplate() {
    if (!templateId) return;
    const response = await fetch(
      `${API_BASE_URL}/public/letterheads/drafts/${encodeURIComponent(token || '')}/templates/${templateId}`,
      { method: 'DELETE' }
    );
    if (!response.ok) {
      setError('Could not delete template');
      return;
    }
    setTemplateId(null);
    await refreshTemplates();
  }

  function update(id: string, patch: Partial<Element>) {
    setDraft((current) => current ? {
      ...current,
      elements: current.elements.map((element) => element.id === id ? { ...element, ...patch } : element),
    } : current);
  }

  function chooseDesign(nextDesign: LetterheadDesign) {
    setDesign(nextDesign);
    if (!draft) return;
    const company = draft.company;
    const address = [
      company?.address_line1,
      company?.address_line2,
      [company?.city, company?.state, company?.pincode].filter(Boolean).join(', '),
    ].filter(Boolean).join(', ');
    const today = new Intl.DateTimeFormat('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric',
    }).format(new Date());
    const header: Element[] = nextDesign === 'modern' ? [
      ...(company?.logo_url ? [{ id: crypto.randomUUID(), kind: 'image' as const, src: company.logo_url, x: 55, y: 25, width: 80, height: 80, page: 0 }] : []),
      { id: crypto.randomUUID(), kind: 'text', text: company?.name || 'Company', x: 210, y: 24, width: 360, fontSize: 25, color: '#243c64', bold: true, align: 'right', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'PEST CONTROL', x: 410, y: 53, width: 160, fontSize: 14, color: '#243c64', bold: true, align: 'right', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: [company?.phone, company?.phone ? '' : company?.email].filter(Boolean).join(' / '), x: 410, y: 72, width: 160, fontSize: 9, color: '#475569', align: 'right', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'Deals in: All Type of Pest Control like-', x: 330, y: 92, width: 240, fontSize: 9, color: '#475569', align: 'right', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'Cockroach, Termite, Mosquitoes, Lizard, Housefly etc.', x: 330, y: 108, width: 240, fontSize: 9, color: '#475569', align: 'right', page: 0 },

      { id: crypto.randomUUID(), kind: 'text', text: address || 'Company address', x: 330, y: 126, width: 240, fontSize: 9, color: '#475569', align: 'right', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `License No: ${company?.license_no || '__________'}`, x: 75, y: 145, width: 220, fontSize: 10, color: '#243c64', bold: true, page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `ISO 9001:2015 ${company?.iso_number || ''}`.trim(), x: 75, y: 170, width: 220, fontSize: 10, color: '#243c64', bold: true, page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `Dated: ${today}`, x: 430, y: 145, width: 140, fontSize: 10, color: '#243c64', bold: true, align: 'right', page: 0 },
    ] : [
      ...(company?.logo_url ? [{ id: crypto.randomUUID(), kind: 'image' as const, src: company.logo_url, x: 55, y: 25, width: 80, height: 80, page: 0 }] : []),
      { id: crypto.randomUUID(), kind: 'text', text: company?.name || 'Company', x: 150, y: 28, width: 395, fontSize: 28, color: '#dc2626', bold: true, align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'Deals in : All Type of Pest Control', x: 150, y: 68, width: 395, fontSize: 11, color: '#1d4ed8', bold: true, align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: address || 'Company address', x: 150, y: 88, width: 395, fontSize: 9, color: '#111827', align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: [company?.phone, company?.email].filter(Boolean).join('  |  '), x: 150, y: 105, width: 395, fontSize: 9, color: '#1d4ed8', align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `License No: ${company?.license_no || '__________'}`, x: 35, y: 135, width: 220, fontSize: 10, color: '#111827', bold: true, page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `ISO: ${company?.iso_number || '__________'}  Dated ${today}`, x: 355, y: 135, width: 205, fontSize: 10, color: '#111827', bold: true, align: 'right', page: 0 },
    ];
    setDraft((current) => current ? {
      ...current,
      elements: [...header, ...current.elements.filter((element) => element.y >= 220)],
    } : current);
  }

  function startDrag(e: ReactPointerEvent, element: Element) {
    const parent = e.currentTarget.parentElement!;
    const canvas = parent.classList.contains('relative')
      ? parent
      : parent.parentElement?.classList.contains('relative') ? parent.parentElement : parent;
    const rect = canvas.getBoundingClientRect();
    dragRef.current = {
      id: element.id,
      offsetX: e.clientX - rect.left - element.x * SCALE,
      offsetY: e.clientY - rect.top - element.y * SCALE,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function moveDrag(e: ReactPointerEvent) {
    if (!dragRef.current || !draft) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const drag = dragRef.current;
    update(drag.id, {
      x: Math.max(0, Math.min(draft.pageWidth - 20, (e.clientX - rect.left - drag.offsetX) / SCALE)),
      y: Math.max(0, Math.min(draft.pageHeight - 20, (e.clientY - rect.top - drag.offsetY) / SCALE)),
    });
  }

  function startResize(e: ReactPointerEvent, element: Element) {
    const box = e.currentTarget.parentElement!;
    resizeRef.current = {
      id: element.id,
      startX: e.clientX,
      startY: e.clientY,
      width: element.width,
      height: element.height || box.scrollHeight / SCALE,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function moveResize(e: ReactPointerEvent) {
    if (!resizeRef.current || !draft) return;
    const resize = resizeRef.current;
    update(resize.id, {
      width: Math.max(20, resize.width + (e.clientX - resize.startX) / SCALE),
      height: Math.max(20, resize.height + (e.clientY - resize.startY) / SCALE),
    });
  }

  async function download(preview = false) {
    if (!draft) return;
    const previewWindow = preview ? window.open('', '_blank') : null;
    let pdf: PDFDocument;
    if (draft.backgroundType === 'pdf' && draft.backgroundData) {
      pdf = await PDFDocument.load(dataUriBytes(draft.backgroundData));
    } else {
      pdf = await PDFDocument.create();
      const page = pdf.addPage([draft.pageWidth, draft.pageHeight]);
      if (draft.backgroundType === 'image' && draft.backgroundData) {
        const bytes = dataUriBytes(draft.backgroundData);
        const image = draft.backgroundData.includes('image/png') ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        page.drawImage(image, { x: 0, y: 0, width: draft.pageWidth, height: draft.pageHeight });
      }
    }
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    for (const element of draft.elements) {
      const page = pdf.getPage(Math.min(element.page || 0, pdf.getPageCount() - 1));
      const { width: pageWidth, height: pageHeight } = page.getSize();
      const sx = pageWidth / draft.pageWidth;
      const sy = pageHeight / draft.pageHeight;
      if (element.kind === 'image' && element.src) {
        try {
          const bytes = dataUriBytes(element.src);
          const image = element.src.includes('image/png') ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
          page.drawImage(image, { x: element.x * sx, y: pageHeight - (element.y + (element.height || 80)) * sy, width: element.width * sx, height: (element.height || 80) * sy });
        } catch {}
        continue;
      }
      const styled = styleForDesign(element, design);
      const fontSize = (styled.fontSize || element.fontSize || 14) * sy;
      const color = styled.color || element.color || '#111827';
      const lines = wrapText(element.text || '', font, fontSize, element.width * sx);
      lines.forEach((line, index) => {
        const textWidth = font.widthOfTextAtSize(line, fontSize);
        const align = element.align || 'left';
        const x = element.x * sx + (align === 'center' ? (element.width * sx - textWidth) / 2 : align === 'right' ? element.width * sx - textWidth : 0);
        page.drawText(line, {
          x,
          y: pageHeight - (element.y + (styled.fontSize || element.fontSize || 14) + index * (styled.fontSize || element.fontSize || 14) * 1.2) * sy,
          size: fontSize,
          font: element.bold ? bold : font,
          color: rgb(parseInt(color.slice(1, 3), 16) / 255, parseInt(color.slice(3, 5), 16) / 255, parseInt(color.slice(5, 7), 16) / 255),
        });
      });
    }
    const bytes = await pdf.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
    if (previewWindow) {
      previewWindow.location.href = url;
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = `${draft.name || 'letterhead'}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    }
  }

  if (error) return <div className="p-10 text-center text-red-600">{error}</div>;
  if (!draft) return <div className="p-10 text-center">Loading letterhead…</div>;
  const selected = draft.elements.find((element) => element.id === selectedId);
  const canvasHeight = draft.pageHeight * (CANVAS_WIDTH / draft.pageWidth);
  const headerHeight = draft.headerHeight || 220;

  return (
    <div className="mx-auto max-w-6xl p-4">
      <div className="mb-4 flex items-center justify-between">
        <input className="rounded border border-slate-300 px-3 py-2 text-xl font-semibold" value={draft.name} onChange={(e) => setDraft((current) => current ? { ...current, name: e.target.value } : current)} />
        <div className="flex items-center gap-2">
          {(['classic', 'modern'] as LetterheadDesign[]).map((option) => (
            <button key={option} onClick={() => chooseDesign(option)} className={`rounded border px-3 py-1.5 text-xs capitalize ${design === option ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-300 bg-white'}`}>{option}</button>
          ))}
          <button className="rounded border border-slate-300 bg-white px-3 py-2 text-sm" onClick={() => void download(true)}>Preview PDF</button>
          <button className="rounded bg-indigo-600 px-4 py-2 text-sm text-white" onClick={() => void download(false)}>Download PDF</button>
          <button className="rounded bg-emerald-600 px-4 py-2 text-sm text-white disabled:opacity-60" disabled={savingTemplate} onClick={() => void saveTemplate()}>{savingTemplate ? 'Saving…' : 'Save template'}</button>
        </div>
      </div>
      <p className="mb-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
        Company header area: top {headerHeight} pt. MCP/custom elements should begin at y &gt;= {headerHeight} (recommended y=240).
      </p>
      <div className="grid gap-4 md:grid-cols-[180px_1fr_260px]">
        <div className="space-y-2 rounded border p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Templates</span>
            <button className="rounded border px-2 py-1 text-xs" onClick={() => {
              setTemplateId(null);
              setDraft((current) => current ? { ...current, name: 'Untitled letterhead', elements: [] } : current);
            }}>New</button>
            {templateId && <button className="rounded border border-red-300 px-2 py-1 text-xs text-red-700" onClick={() => void deleteTemplate()}>Delete</button>}
          </div>
          {templates.map((item) => (
            <button key={item.id} onClick={() => loadTemplate(item)} className={`w-full rounded border px-2 py-2 text-left text-xs ${templateId === item.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200'}`}>
              <span className="block font-medium">{item.name}</span>
              <span className="text-slate-500">{item.backgroundType}</span>
            </button>
          ))}
        </div>
        <div className="overflow-auto bg-slate-100 p-4">
          <div
            className="relative mx-auto overflow-hidden bg-white shadow"
            style={{ width: CANVAS_WIDTH, height: canvasHeight }}
            onPointerMove={moveDrag}
            onPointerMoveCapture={(e) => moveResize(e)}
            onPointerUp={() => { dragRef.current = null; resizeRef.current = null; }}
          >
            {draft.backgroundType === 'pdf' && draft.backgroundData && (
              <iframe title="Letterhead" src={`${draft.backgroundData}#toolbar=0&navpanes=0`} className="pointer-events-none absolute inset-0 h-full w-full border-0" />
            )}
            {draft.backgroundType === 'image' && draft.backgroundData && (
              <img src={draft.backgroundData} alt="" className="absolute inset-0 h-full w-full object-fill" />
            )}
            {draft.elements.map((element) => {
              const styled = styleForDesign(element, design);
              return (
              <div
                key={element.id}
                data-letterhead-id={element.id}
                onPointerDown={(e) => {
                  if (selectedId === element.id) return;
                  setSelectedId(element.id);
                  startDrag(e, element);
                }}
                contentEditable={selectedId === element.id && element.kind !== 'image'}
                suppressContentEditableWarning
                onBlur={(e) => {
                  if (element.kind !== 'image') update(element.id, { text: e.currentTarget.innerText });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') e.currentTarget.blur();
                }}
                className={`absolute cursor-move border px-1 outline-none ${selectedId === element.id ? 'border-indigo-500' : 'border-transparent'}`}
                style={{
                  left: element.x * SCALE,
                  top: element.y * SCALE,
                  width: element.width * SCALE,
                  fontSize: (styled.fontSize || element.fontSize || 14) * SCALE,
                  color: styled.color || element.color || '#111827',
                  fontWeight: element.bold ? 700 : 400,
                  textAlign: element.align,
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.2,
                  fontFamily: 'Helvetica, Arial, sans-serif',
                  height: element.kind === 'image' ? (element.height || 80) * SCALE : element.height ? element.height * SCALE : undefined,
                  overflow: element.height ? 'hidden' : undefined,
                }}
              >
                {element.kind === 'image' && element.src
                ? <img src={element.src} alt="" className="h-full w-full object-contain" />
                : (element.text || '')}
                {selectedId === element.id && element.kind !== 'image' && (
                  <span
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedId(element.id);
                      startDrag(e, element);
                    }}
                    className="absolute -left-2 -top-2 h-4 w-4 cursor-move rounded-full border border-indigo-600 bg-white"
                    title="Drag text box"
                  />
                )}
                {selectedId === element.id && element.kind !== 'image' && (
                  <span
                    onPointerDown={(e) => { e.stopPropagation(); startResize(e, element); }}
                    className="absolute -bottom-2 -right-2 h-4 w-4 cursor-se-resize rounded-full border border-indigo-600 bg-white"
                    title="Resize text box"
                  />
                )}
              </div>
              );
            })}
          </div>
        </div>
        <div className="space-y-3 rounded border p-3">
          {selected ? (
            <>
              {selected.kind !== 'image' && (
                <>
                  <label className="block text-sm">Text<textarea className="mt-1 w-full rounded border p-2" rows={4} value={selected.text || ''} onChange={(e) => update(selected.id, { text: e.target.value })} /></label>
                  <label className="block text-sm">Font size<input className="mt-1 w-full rounded border p-2" type="number" value={selected.fontSize || 14} onChange={(e) => update(selected.id, { fontSize: Number(e.target.value) })} /></label>
                  <label className="block text-sm">Width<input className="mt-1 w-full rounded border p-2" type="number" value={selected.width} onChange={(e) => update(selected.id, { width: Number(e.target.value) })} /></label>
                  <label className="block text-sm">Height<input className="mt-1 w-full rounded border p-2" type="number" value={selected.height || ''} placeholder="Auto height" onChange={(e) => update(selected.id, { height: e.target.value ? Number(e.target.value) : undefined })} /></label>
                  <label className="block text-sm">Color<input className="mt-1 w-full" type="color" value={selected.color || '#111827'} onChange={(e) => update(selected.id, { color: e.target.value })} /></label>
                  <label className="block text-sm">Alignment<select className="mt-1 w-full rounded border p-2" value={selected.align || 'left'} onChange={(e) => update(selected.id, { align: e.target.value as Element['align'] })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!selected.bold} onChange={(e) => update(selected.id, { bold: e.target.checked })} /> Bold</label>
                  <button className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700" onClick={() => setDraft((current) => current ? { ...current, elements: current.elements.filter((element) => element.id !== selected.id) } : current)}>Delete text box</button>
                </>
              )}
            </>
          ) : <p className="text-sm text-slate-500">Select a text box to edit directly on the page.</p>}
          <button className="w-full rounded bg-indigo-600 px-3 py-2 text-sm text-white" onClick={() => {
            const id = crypto.randomUUID();
            setDraft((current) => current ? { ...current, elements: [...current.elements, { id, kind: 'text', text: 'New text', x: 40, y: 240, width: 60, fontSize: 14, color: '#111827', bold: false, align: 'left', page: 0 }] } : current);
            setSelectedId(id);
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-letterhead-id="${id}"]`)?.focus());
          }}>Add text box</button>
        </div>
      </div>
    </div>
  );
}
