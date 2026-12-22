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
}

const CANVAS_WIDTH = 650;
const SCALE = CANVAS_WIDTH / 595;
type LetterheadDesign = 'fresh' | 'classic' | 'modern' | 'minimal' | 'reference';

function styleForDesign(element: Element, design: LetterheadDesign): Partial<Element> {
  if (design === 'fresh' || design === 'classic' || design === 'reference') return {};
  if (design === 'modern') {
    return { color: element.color === '#dc2626' ? '#1e3a8a' : element.color, fontSize: element.fontSize ? element.fontSize * 0.95 : undefined };
  }
  return { fontSize: element.fontSize ? element.fontSize * 0.9 : undefined };
}

function dataUriBytes(dataUri: string) {
  return Uint8Array.from(atob(dataUri.split(',')[1]), (c) => c.charCodeAt(0));
}

export default function PublicLetterhead() {
  const { token } = useParams();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [design, setDesign] = useState<LetterheadDesign>('classic');
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);

  useEffect(() => {
    fetch(`${API_BASE_URL}/public/letterheads/drafts/${encodeURIComponent(token || '')}`)
      .then(async (response) => {
        if (!response.ok) throw new Error((await response.json()).error || 'Draft unavailable');
        return response.json();
      })
      .then((data) => setDraft(data))
      .catch((e) => setError(e instanceof Error ? e.message : 'Draft unavailable'));
  }, [token]);

  function update(id: string, patch: Partial<Element>) {
    setDraft((current) => current ? {
      ...current,
      elements: current.elements.map((element) => element.id === id ? { ...element, ...patch } : element),
    } : current);
  }

  function startDrag(e: ReactPointerEvent, element: Element) {
    const rect = e.currentTarget.parentElement!.getBoundingClientRect();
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

  async function download() {
    if (!draft) return;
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
      (element.text || '').split('\n').forEach((line, index) => {
        const textWidth = font.widthOfTextAtSize(line, fontSize);
        const align = element.align || 'left';
        const x = element.x * sx + (align === 'center' ? (element.width * sx - textWidth) / 2 : align === 'right' ? element.width * sx - textWidth : 0);
        page.drawText(line, {
          x,
          y: pageHeight - (element.y + (element.fontSize || 14) + index * (element.fontSize || 14) * 1.2) * sy,
          size: fontSize,
          font: element.bold ? bold : font,
          color: rgb(parseInt(color.slice(1, 3), 16) / 255, parseInt(color.slice(3, 5), 16) / 255, parseInt(color.slice(5, 7), 16) / 255),
        });
      });
    }
    const bytes = await pdf.save();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${draft.name || 'letterhead'}.pdf`;
    link.click();
  }

  if (error) return <div className="p-10 text-center text-red-600">{error}</div>;
  if (!draft) return <div className="p-10 text-center">Loading letterhead…</div>;
  const selected = draft.elements.find((element) => element.id === selectedId);
  const canvasHeight = draft.pageHeight * (CANVAS_WIDTH / draft.pageWidth);
  const headerHeight = draft.headerHeight || 220;

  return (
    <div className="mx-auto max-w-6xl p-4">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">{draft.name}</h1>
        <div className="flex items-center gap-2">
          {(['fresh', 'classic', 'modern', 'minimal', 'reference'] as LetterheadDesign[]).map((option) => (
            <button key={option} onClick={() => setDesign(option)} className={`rounded border px-3 py-1.5 text-xs capitalize ${design === option ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-300 bg-white'}`}>{option}</button>
          ))}
          <button className="rounded bg-indigo-600 px-4 py-2 text-sm text-white" onClick={() => void download()}>Download PDF</button>
        </div>
      </div>
      <p className="mb-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
        Company header area: top {headerHeight} pt. MCP/custom elements should begin at y &gt;= {headerHeight} (recommended y=240).
      </p>
      <div className="grid gap-4 md:grid-cols-[1fr_260px]">
        <div className="overflow-auto bg-slate-100 p-4">
          <div
            className="relative mx-auto overflow-hidden bg-white shadow"
            style={{ width: CANVAS_WIDTH, height: canvasHeight }}
            onPointerMove={moveDrag}
            onPointerUp={() => { dragRef.current = null; }}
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
                onPointerDown={(e) => { setSelectedId(element.id); startDrag(e, element); }}
                className={`absolute cursor-move border px-1 ${selectedId === element.id ? 'border-indigo-500' : 'border-transparent'}`}
                style={{
                  left: element.x * SCALE,
                  top: element.y * SCALE,
                  width: element.width * SCALE,
                  height: element.kind === 'image' ? (element.height || 80) * SCALE : undefined,
                  fontSize: (styled.fontSize || element.fontSize || 14) * SCALE,
                  color: styled.color || element.color || '#111827',
                  fontWeight: element.bold ? 700 : 400,
                  textAlign: element.align,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {element.kind === 'image' && element.src
                ? <img src={element.src} alt="" className="h-full w-full object-contain" />
                : (element.text || '')}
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
                  <label className="block text-sm">Color<input className="mt-1 w-full" type="color" value={selected.color || '#111827'} onChange={(e) => update(selected.id, { color: e.target.value })} /></label>
                </>
              )}
            </>
          ) : <p className="text-sm text-slate-500">Select a text box to edit.</p>}
        </div>
      </div>
    </div>
  );
}
