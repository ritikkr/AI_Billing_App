import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { getCompany } from '../../api/companies';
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
type LetterheadDesign = 'classic' | 'modern';

function designStyle(element: LetterheadElement, design: LetterheadDesign): { fontSize: number; color: string } {
  if (design === 'modern') {
    return {
      fontSize: (element.fontSize || 14) * 0.95,
      color: element.color === '#dc2626' ? '#243c64' : (element.color || '#111827'),
    };
  }
  return { fontSize: element.fontSize || 14, color: element.color || '#111827' };
}

const HEADER_ELEMENT_PREFIX = 'header-';
function isHeaderElement(element: LetterheadElement) {
  return element.id.startsWith(HEADER_ELEMENT_PREFIX);
}

function newElement(): LetterheadElement {
  return {
    id: crypto.randomUUID(),
    text: 'New text',
    x: 40,
    y: 220,
    width: 60,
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

export function LetterheadsTab() {
  const { companyId } = useCompany();
  const { notify } = useToast();
  const [templates, setTemplates] = useState<LetterheadTemplate[]>([]);
  const [template, setTemplate] = useState<LetterheadTemplate>(blankTemplate());
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [previewDesign, setPreviewDesign] = useState<LetterheadDesign>('classic');
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const resizeRef = useRef<{ id: string; startX: number; startY: number; width: number; height: number } | null>(null);
  const autoPrefillRef = useRef(false);
  const companyCacheRef = useRef<Awaited<ReturnType<typeof getCompany>> | null>(null);

  async function refresh() {
    if (!companyId) return;
    setTemplates(await listLetterheads(companyId));
  }

  useEffect(() => {
    void refresh();
    if (companyId && !autoPrefillRef.current) {
      autoPrefillRef.current = true;
      setTemplate(blankTemplate());
      void prefillCompanyHeader();
    }
  }, [companyId]);

  function load(item: LetterheadTemplate) {
    setTemplate(item);
    setTemplateId(item.id);
    setSelectedElementId(null);
  }

  function newTemplate() {
    setTemplate(blankTemplate());
    setTemplateId(null);
    setSelectedElementId(null);
    void prefillCompanyHeader();
  }

  async function prefillCompanyHeader() {
    if (!companyId) return;
    try {
      const company = companyCacheRef.current || await getCompany(companyId);
      companyCacheRef.current = company;
      const address = [company.addressLine1, company.addressLine2, [company.city, company.state, company.pincode].filter(Boolean).join(', ')].filter(Boolean).join(', ');
      const phone = [company.phone, company.email].filter(Boolean).join('  |  ');
      const today = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());
      const elements: LetterheadElement[] = [
        { id: `${HEADER_ELEMENT_PREFIX}company`, kind: 'text', text: company.name, x: 150, y: 30, width: 395, fontSize: 28, color: '#dc2626', bold: true, align: 'center' },
        { id: `${HEADER_ELEMENT_PREFIX}tagline`, kind: 'text', text: 'Deals in : All Type of Pest Control', x: 150, y: 68, width: 395, fontSize: 11, color: '#1d4ed8', bold: true, align: 'center' },
        { id: `${HEADER_ELEMENT_PREFIX}address`, kind: 'text', text: address || 'Company address', x: 150, y: 88, width: 395, fontSize: 9, color: '#111827', align: 'center' },
        { id: `${HEADER_ELEMENT_PREFIX}contact`, kind: 'text', text: phone, x: 150, y: 105, width: 395, fontSize: 9, color: '#1d4ed8', align: 'center' },
        { id: `${HEADER_ELEMENT_PREFIX}ref`, kind: 'text', text: 'Ref. No. __________________', x: 35, y: 135, width: 220, fontSize: 10, color: '#111827', bold: true },
        { id: `${HEADER_ELEMENT_PREFIX}date`, kind: 'text', text: `Dated ${today} __________________`, x: 355, y: 135, width: 205, fontSize: 10, color: '#111827', bold: true, align: 'right' },
      ];
      if (company.logoUrl) {
        elements.unshift({
          id: `${HEADER_ELEMENT_PREFIX}logo`, kind: 'image', src: company.logoUrl, x: 55, y: 25, width: 80, height: 80,
        });
      }
      setTemplate((v) => ({
        ...v,
        name: v.name === 'Untitled letterhead' ? `${company.name} Letterhead` : v.name,
        elements: [...v.elements.filter((element) => !isHeaderElement(element)), ...elements],
      }));
      setSelectedElementId(null);
      notify('Company header pre-filled');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not load company header', 'error');
    }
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
      const saved = templateId
        ? await updateLetterhead(companyId, templateId, input)
        : await createLetterhead(companyId, input);
      setTemplate(saved);
      setTemplateId(saved.id);
      await refresh();
      notify('Letterhead saved');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save letterhead', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!companyId || !templateId) return;
    await deleteLetterhead(companyId, templateId);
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
    reader.onload = async () => {
      const data = String(reader.result);
      const type = file.type === 'application/pdf' ? 'pdf' : file.type.startsWith('image/') ? 'image' : null;
      if (!type) {
        notify('Choose a PDF or image file', 'error');
        return;
      }
      if (type === 'pdf') {
        try {
          const pdf = await PDFDocument.load(dataUriBytes(data));
          const page = pdf.getPage(template.backgroundPage);
          const { width, height } = page.getSize();
          setTemplate((v) => ({ ...v, backgroundType: type, backgroundData: data, backgroundName: file.name, pageWidth: width, pageHeight: height }));
          notify(`PDF attached (${Math.round(width)} × ${Math.round(height)} pt)`);
          return;
        } catch {
          notify('Could not read PDF page dimensions', 'error');
        }
      }
      setTemplate((v) => ({ ...v, backgroundType: type, backgroundData: data, backgroundName: file.name }));
    };
    reader.readAsDataURL(file);
  }

  async function applyReferenceStyle() {
    if (!companyId) return;
    try {
      const company = companyCacheRef.current || await getCompany(companyId);
      companyCacheRef.current = company;
      const address = [company.addressLine1, company.addressLine2, [company.city, company.state, company.pincode].filter(Boolean).join(', ')].filter(Boolean).join(', ');
      const today = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());
      const elements: LetterheadElement[] = [
        { id: `${HEADER_ELEMENT_PREFIX}company`, kind: 'text', text: company.name, x: 210, y: 24, width: 360, fontSize: 25, color: '#243c64', bold: true, align: 'right' },
        { id: `${HEADER_ELEMENT_PREFIX}subname`, kind: 'text', text: 'PEST CONTROL', x: 410, y: 53, width: 160, fontSize: 14, color: '#243c64', bold: true, align: 'right' },
        { id: `${HEADER_ELEMENT_PREFIX}contact`, kind: 'text', text: [company.phone, company.phone ? '' : company.email].filter(Boolean).join(' / '), x: 410, y: 72, width: 160, fontSize: 9, color: '#475569', align: 'right' },
        { id: `${HEADER_ELEMENT_PREFIX}tagline`, kind: 'text', text: 'Deals in: All Type of Pest Control like-', x: 330, y: 92, width: 240, fontSize: 9, color: '#475569', align: 'right' },
        { id: `${HEADER_ELEMENT_PREFIX}services`, kind: 'text', text: 'Cockroach, Termite, Mosquitoes, Lizard, Housefly etc.', x: 330, y: 108, width: 240, fontSize: 9, color: '#475569', align: 'right' },
        { id: `${HEADER_ELEMENT_PREFIX}address`, kind: 'text', text: address || 'Company address', x: 330, y: 126, width: 240, fontSize: 9, color: '#475569', align: 'right' },
        { id: `${HEADER_ELEMENT_PREFIX}license`, kind: 'text', text: `License No: ${company.licenseNo || '__________'}`, x: 75, y: 145, width: 220, fontSize: 10, color: '#243c64', bold: true },
        { id: `${HEADER_ELEMENT_PREFIX}iso`, kind: 'text', text: `ISO 9001:2015 ${company.isoNumber || ''}`.trim(), x: 75, y: 170, width: 220, fontSize: 10, color: '#243c64', bold: true },
        { id: `${HEADER_ELEMENT_PREFIX}date`, kind: 'text', text: `Dated: ${today}`, x: 430, y: 145, width: 140, fontSize: 10, color: '#243c64', bold: true, align: 'right' },
      ];
      setTemplate((v) => ({ ...v, elements: [...v.elements.filter((element) => !isHeaderElement(element)), ...elements] }));
      setSelectedElementId(null);
      notify('Reference letterhead layout applied');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not apply reference layout', 'error');
    }
  }

  function addText() {
    const element = newElement();
    setTemplate((v) => ({ ...v, elements: [...v.elements, element] }));
    setSelectedElementId(element.id);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-letterhead-id="${element.id}"]`)?.focus());
  }

  function updateElement(id: string, patch: Partial<LetterheadElement>) {
    setTemplate((v) => ({ ...v, elements: v.elements.map((e) => e.id === id ? { ...e, ...patch } : e) }));
  }

  function startDrag(e: ReactPointerEvent, element: LetterheadElement) {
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
    if (!dragRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const drag = dragRef.current;
    updateElement(drag.id, {
      x: Math.max(0, Math.min(PAGE_WIDTH - 20, (e.clientX - rect.left - drag.offsetX) / SCALE)),
      y: Math.max(0, Math.min(PAGE_HEIGHT - 20, (e.clientY - rect.top - drag.offsetY) / SCALE)),
    });
  }

  function startResize(e: ReactPointerEvent, element: LetterheadElement) {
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
    if (!resizeRef.current) return;
    const resize = resizeRef.current;
    updateElement(resize.id, {
      width: Math.max(20, resize.width + (e.clientX - resize.startX) / SCALE),
      height: Math.max(20, resize.height + (e.clientY - resize.startY) / SCALE),
    });
  }

  function endDrag() {
    dragRef.current = null;
    resizeRef.current = null;
  }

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
        if (element.kind === 'image' && element.src) {
          try {
            const bytes = dataUriBytes(element.src);
            const image = element.src.includes('image/png') ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
            page.drawImage(image, {
              x: element.x * sx,
              y: pageHeight - (element.y + (element.height || 80)) * sy,
              width: element.width * sx,
              height: (element.height || 80) * sy,
            });
          } catch {
            // Skip logos that cannot be embedded in the PDF.
          }
          continue;
        }
        const align = element.align || 'left';
        const styled = designStyle(element, previewDesign);
        const fontSize = styled.fontSize * sy;
        const color = styled.color;
        const lines = wrapText(element.text || '', font, fontSize, element.width * sx);
        lines.forEach((line, lineIndex) => {
          const textWidth = font.widthOfTextAtSize(line, fontSize);
          const x = element.x * sx + (align === 'center' ? (element.width * sx - textWidth) / 2 : align === 'right' ? element.width * sx - textWidth : 0);
          page.drawText(line, {
            x,
            y: pageHeight - (element.y + (styled.fontSize || element.fontSize || 14) + lineIndex * (styled.fontSize || element.fontSize || 14) * 1.2) * sy,
            size: fontSize,
            font: element.bold ? boldFont : font,
            color: rgb(
              parseInt(color.slice(1, 3), 16) / 255,
              parseInt(color.slice(3, 5), 16) / 255,
              parseInt(color.slice(5, 7), 16) / 255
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

  const selected = template.elements.find((e) => e.id === selectedElementId) || template.elements.find((e) => e.id === (dragRef.current?.id));

  function chooseDesign(design: LetterheadDesign) {
    setPreviewDesign(design);
    if (design === 'modern') void applyReferenceStyle();
    else void prefillCompanyHeader();
  }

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
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Design</span>
            {(['classic', 'modern'] as LetterheadDesign[]).map((design) => (
              <Button key={design} size="sm" variant={previewDesign === design ? 'primary' : 'outline'} onClick={() => void chooseDesign(design)}>
                {design[0].toUpperCase() + design.slice(1)}
              </Button>
            ))}
          </div>
          <p className="mb-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Company header zone: top 220 pt. MCP/custom elements should begin at y ≥ 220 (recommended y = 240).
          </p>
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
              onPointerMoveCapture={(e) => moveResize(e)}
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
                (() => {
                  const styled = designStyle(element, previewDesign);
                  return (
                <div
                  key={element.id}
                  data-letterhead-id={element.id}
                  onPointerDown={(e) => {
                    if (selectedElementId === element.id) return;
                    setSelectedElementId(element.id);
                    startDrag(e, element);
                  }}
                  contentEditable={selectedElementId === element.id && element.kind !== 'image'}
                  suppressContentEditableWarning
                  onBlur={(e) => {
                    if (element.kind !== 'image') updateElement(element.id, { text: e.currentTarget.innerText });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') e.currentTarget.blur();
                  }}
                  className={`absolute cursor-move whitespace-pre-wrap border px-1 outline-none ${selectedElementId === element.id ? 'border-indigo-500' : 'border-transparent hover:border-slate-300'}`}
                  style={{
                    left: element.x * SCALE,
                    top: element.y * SCALE,
                    width: element.width * SCALE,
                    fontSize: styled.fontSize * SCALE,
                    color: styled.color,
                    fontWeight: element.bold ? 700 : 400,
                    textAlign: element.align,
                    lineHeight: 1.2,
                    fontFamily: 'Helvetica, Arial, sans-serif',
                    height: element.kind === 'image' ? (element.height || 80) * SCALE : element.height ? element.height * SCALE : undefined,
                    overflow: element.height ? 'hidden' : undefined,
                  }}
                >
                  {element.kind === 'image' && element.src
                    ? <img src={element.src} alt="" className="h-full w-full object-contain" />
                    : element.text}
                  {selectedElementId === element.id && element.kind !== 'image' && (
                    <span
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedElementId(element.id);
                        startDrag(e, element);
                      }}
                      className="absolute -left-2 -top-2 h-4 w-4 cursor-move rounded-full border border-indigo-600 bg-white"
                      title="Drag text box"
                    />
                  )}
                  {selectedElementId === element.id && element.kind !== 'image' && (
                    <span
                      onPointerDown={(e) => { e.stopPropagation(); startResize(e, element); }}
                      className="absolute -bottom-2 -right-2 h-4 w-4 cursor-se-resize rounded-full border border-indigo-600 bg-white"
                      title="Resize text box"
                    />
                  )}
                </div>
                  );
                })()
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
              {selected.kind !== 'image' && (
                <>
                  <label className="text-xs font-medium">Text<textarea className="mt-1 w-full rounded border p-2 text-sm" rows={4} value={selected.text || ''} onChange={(e) => updateElement(selected.id, { text: e.target.value })} /></label>
                  <Input type="number" value={selected.fontSize || 14} onChange={(e) => updateElement(selected.id, { fontSize: Number(e.target.value) })} />
                  <Input type="color" value={selected.color || '#111827'} onChange={(e) => updateElement(selected.id, { color: e.target.value })} />
                </>
              )}
              <Select value={selected.align || 'left'} onChange={(e) => updateElement(selected.id, { align: e.target.value as LetterheadElement['align'] })}>
                <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
              </Select>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!selected.bold} onChange={(e) => updateElement(selected.id, { bold: e.target.checked })} /> Bold</label>
              <div className="grid grid-cols-2 gap-2">
                <Input type="number" value={Math.round(selected.x)} onChange={(e) => updateElement(selected.id, { x: Number(e.target.value) })} />
                <Input type="number" value={Math.round(selected.y)} onChange={(e) => updateElement(selected.id, { y: Number(e.target.value) })} />
              </div>
              <Input type="number" value={selected.width} onChange={(e) => updateElement(selected.id, { width: Number(e.target.value) })} />
              <Input type="number" value={selected.height || ''} placeholder="Auto height" onChange={(e) => updateElement(selected.id, { height: e.target.value ? Number(e.target.value) : undefined })} />
              <Input type="number" value={selected.page || 0} onChange={(e) => updateElement(selected.id, { page: Number(e.target.value) })} />
              <Button size="sm" variant="danger" onClick={() => setTemplate((v) => ({ ...v, elements: v.elements.filter((e) => e.id !== selected.id) }))}>Delete text box</Button>
            </>
          )}
          {templateId && <Button size="sm" variant="outline" className="w-full" onClick={remove}>Delete template</Button>}
        </CardBody>
      </Card>
    </div>
  );
}
