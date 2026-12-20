import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Input';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import {
  createLetterhead,
  deleteLetterhead,
  listLetterheads,
  updateLetterhead,
  type LetterheadElement,
  type LetterheadTemplate,
} from '../../api/letterheads';

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const CANVAS_WIDTH = 650;
const SCALE = CANVAS_WIDTH / PAGE_WIDTH;

function newElement(): LetterheadElement {
  return {
    id: crypto.randomUUID(),
    text: 'New text',
    x: 40,
    y: 220,
    width: 220,
    fontSize: 14,
    color: '#111827',
    bold: false,
    align: 'left',
    page: 0,
  };
}

function blankTemplate(): LetterheadTemplate {
  return {
    id: '',
    companyId: '',
    name: 'Untitled letterhead',
    backgroundType: 'blank',
    backgroundData: null,
    backgroundName: null,
    pageWidth: PAGE_WIDTH,
    pageHeight: PAGE_HEIGHT,
    backgroundPage: 0,
    elements: [],
  };
}

function dataUriBytes(dataUri: string) {
  return Uint8Array.from(atob(dataUri.split(',')[1]), (c) => c.charCodeAt(0));
}

export function LetterheadsTab() {
  const { companyId } = useCompany();
  const { notify } = useToast();
  const [templates, setTemplates] = useState<LetterheadTemplate[]>([]);
  const [template, setTemplate] = useState<LetterheadTemplate>(blankTemplate());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);

  async function refresh() {
    if (!companyId) return;
    setTemplates(await listLetterheads(companyId));
  }

  useEffect(() => { void refresh(); }, [companyId]);

  function load(item: LetterheadTemplate) {
    setTemplate(item);
    setSelectedId(item.id);
  }

  function newTemplate() {
    setTemplate(blankTemplate());
    setSelectedId(null);
  }

  async function save() {
    if (!companyId) return;
    setSaving(true);
    try {
      const input = {
        name: template.name,
        backgroundType: template.backgroundType,
        backgroundData: template.backgroundData,
        backgroundName: template.backgroundName,
        pageWidth: template.pageWidth,
        pageHeight: template.pageHeight,
        backgroundPage: template.backgroundPage,
        elements: template.elements,
      };
      const saved = selectedId
        ? await updateLetterhead(companyId, selectedId, input)
        : await createLetterhead(companyId, input);
      setTemplate(saved);
      setSelectedId(saved.id);
      await refresh();
      notify('Letterhead saved');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save letterhead', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!companyId || !selectedId) return;
    await deleteLetterhead(companyId, selectedId);
    newTemplate();
    await refresh();
    notify('Letterhead deleted');
  }

  async function attachFile(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      notify('File must be smaller than 10MB', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result);
      const type = file.type === 'application/pdf' ? 'pdf' : file.type.startsWith('image/') ? 'image' : null;
      if (!type) {
        notify('Choose a PDF or image file', 'error');
        return;
      }
      setTemplate((v) => ({ ...v, backgroundType: type, backgroundData: data, backgroundName: file.name }));
    };
    reader.readAsDataURL(file);
  }

  function addText() {
    setTemplate((v) => ({ ...v, elements: [...v.elements, newElement()] }));
  }

  function updateElement(id: string, patch: Partial<LetterheadElement>) {
    setTemplate((v) => ({ ...v, elements: v.elements.map((e) => e.id === id ? { ...e, ...patch } : e) }));
  }

  function startDrag(e: ReactPointerEvent, element: LetterheadElement) {
    const rect = e.currentTarget.parentElement!.getBoundingClientRect();
    dragRef.current = {
      id: element.id,
      offsetX: e.clientX - rect.left - element.x * SCALE,
      offsetY: e.clientY - rect.top - element.y * SCALE,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function moveDrag(e: ReactPointerEvent) {
    if (!dragRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const drag = dragRef.current;
    updateElement(drag.id, {
      x: Math.max(0, Math.min(PAGE_WIDTH - 20, (e.clientX - rect.left - drag.offsetX) / SCALE)),
      y: Math.max(0, Math.min(PAGE_HEIGHT - 20, (e.clientY - rect.top - drag.offsetY) / SCALE)),
    });
  }

  function endDrag() { dragRef.current = null; }

  async function download(preview = false) {
    if (!template.backgroundData && template.backgroundType !== 'blank') {
      notify('Attach a background first', 'error');
      return;
    }
    setExporting(true);
    const previewWindow = preview ? window.open('', '_blank') : null;
    try {
      let pdf: PDFDocument;
      if (template.backgroundType === 'pdf' && template.backgroundData) {
        pdf = await PDFDocument.load(dataUriBytes(template.backgroundData));
      } else {
        pdf = await PDFDocument.create();
        if (template.backgroundType === 'image' && template.backgroundData) {
          const page = pdf.addPage([template.pageWidth, template.pageHeight]);
          const bytes = dataUriBytes(template.backgroundData);
          const image = template.backgroundData.includes('image/png')
            ? await pdf.embedPng(bytes)
            : await pdf.embedJpg(bytes);
          page.drawImage(image, { x: 0, y: 0, width: template.pageWidth, height: template.pageHeight });
        } else {
          pdf.addPage([template.pageWidth, template.pageHeight]);
        }
      }

      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
      for (const element of template.elements) {
        const page = pdf.getPage(Math.min(element.page || 0, pdf.getPageCount() - 1));
        const { width: pageWidth, height: pageHeight } = page.getSize();
        const sx = pageWidth / PAGE_WIDTH;
        const sy = pageHeight / PAGE_HEIGHT;
        const align = element.align || 'left';
        element.text.split('\n').forEach((line, lineIndex) => {
          const textWidth = font.widthOfTextAtSize(line, element.fontSize * sy);
          const x = element.x * sx + (align === 'center' ? (element.width * sx - textWidth) / 2 : align === 'right' ? element.width * sx - textWidth : 0);
          page.drawText(line, {
            x,
            y: pageHeight - (element.y + element.fontSize + lineIndex * element.fontSize * 1.2) * sy,
            size: element.fontSize * sy,
            font: element.bold ? boldFont : font,
            color: rgb(
              parseInt(element.color.slice(1, 3), 16) / 255,
              parseInt(element.color.slice(3, 5), 16) / 255,
              parseInt(element.color.slice(5, 7), 16) / 255
            ),
          });
        });
      }
      const bytes = await pdf.save();
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const url = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
      if (previewWindow) {
        previewWindow.location.href = url;
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${template.name || 'letterhead'}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      previewWindow?.close();
      notify(e instanceof Error ? e.message : 'Could not export PDF', 'error');
    } finally {
      setExporting(false);
    }
  }

  const selected = template.elements.find((e) => e.id === selectedId) || template.elements.find((e) => e.id === (dragRef.current?.id));

  return (
    <div className="grid gap-4 xl:grid-cols-[220px_minmax(700px,1fr)_260px]">
      <Card>
        <CardHeader title="Templates" action={<Button size="sm" onClick={newTemplate}>New</Button>} />
        <CardBody className="space-y-2">
          {templates.map((item) => (
            <button key={item.id} onClick={() => load(item)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-slate-50">
              <div className="font-medium">{item.name}</div>
              <div className="text-xs text-slate-500">{item.backgroundType}</div>
            </button>
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Letterhead editor" action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={addText}>Add text</Button>
            <Button size="sm" variant="outline" onClick={() => void download(true)} loading={exporting}>Preview</Button>
            <Button size="sm" variant="outline" onClick={() => void download(false)} loading={exporting}>Download</Button>
            <Button size="sm" onClick={save} loading={saving}>Save</Button>
          </div>
        } />
        <CardBody>
          <div className="mb-3 grid gap-2 md:grid-cols-2">
            <Input value={template.name} onChange={(e) => setTemplate((v) => ({ ...v, name: e.target.value }))} placeholder="Template name" />
            <div className="flex gap-2">
              <input className="block w-full text-sm" type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => e.target.files?.[0] && void attachFile(e.target.files[0])} />
              {template.backgroundData && <Button size="sm" variant="outline" onClick={() => setTemplate((v) => ({ ...v, backgroundType: 'blank', backgroundData: null, backgroundName: null }))}>Clear</Button>}
            </div>
          </div>

          <div className="overflow-auto rounded border border-slate-300 bg-slate-100 p-4">
            <div
              className="relative mx-auto overflow-hidden bg-white shadow-lg"
              style={{ width: CANVAS_WIDTH, height: PAGE_HEIGHT * SCALE }}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              {template.backgroundType === 'pdf' && template.backgroundData && (
                <iframe title="Letterhead PDF" src={`${template.backgroundData}#toolbar=0&navpanes=0`} className="absolute inset-0 h-full w-full border-0 pointer-events-none" />
              )}
              {template.backgroundType === 'image' && template.backgroundData && (
                <img src={template.backgroundData} alt="Letterhead" className="absolute inset-0 h-full w-full object-fill" />
              )}
              {template.elements.map((element) => (
                <div
                  key={element.id}
                  onPointerDown={(e) => { setSelectedId(element.id); startDrag(e, element); }}
                  className={`absolute cursor-move whitespace-pre-wrap border px-1 ${selectedId === element.id ? 'border-indigo-500' : 'border-transparent hover:border-slate-300'}`}
                  style={{
                    left: element.x * SCALE,
                    top: element.y * SCALE,
                    width: element.width * SCALE,
                    fontSize: element.fontSize * SCALE,
                    color: element.color,
                    fontWeight: element.bold ? 700 : 400,
                    textAlign: element.align,
                  }}
                >
                  {element.text}
                </div>
              ))}
            </div>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Text properties" />
        <CardBody className="space-y-3">
          {!selected ? (
            <p className="text-sm text-slate-500">Select a text box to edit it.</p>
          ) : (
            <>
              <label className="text-xs font-medium">Text<textarea className="mt-1 w-full rounded border p-2 text-sm" rows={4} value={selected.text} onChange={(e) => updateElement(selected.id, { text: e.target.value })} /></label>
              <Input type="number" value={selected.fontSize} onChange={(e) => updateElement(selected.id, { fontSize: Number(e.target.value) })} />
              <Input type="color" value={selected.color} onChange={(e) => updateElement(selected.id, { color: e.target.value })} />
              <Select value={selected.align || 'left'} onChange={(e) => updateElement(selected.id, { align: e.target.value as LetterheadElement['align'] })}>
                <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
              </Select>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!selected.bold} onChange={(e) => updateElement(selected.id, { bold: e.target.checked })} /> Bold</label>
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" value={Math.round(selected.x)} onChange={(e) => updateElement(selected.id, { x: Number(e.target.value) })} />
                <Input type="number" value={Math.round(selected.y)} onChange={(e) => updateElement(selected.id, { y: Number(e.target.value) })} />
              </div>
              <Input type="number" value={selected.width} onChange={(e) => updateElement(selected.id, { width: Number(e.target.value) })} />
              <Input type="number" value={selected.page || 0} onChange={(e) => updateElement(selected.id, { page: Number(e.target.value) })} />
              <Button size="sm" variant="danger" onClick={() => setTemplate((v) => ({ ...v, elements: v.elements.filter((e) => e.id !== selected.id) }))}>Delete text box</Button>
            </>
          )}
          {selectedId && <Button size="sm" variant="outline" className="w-full" onClick={remove}>Delete template</Button>}
        </CardBody>
      </Card>
    </div>
  );
}
