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
type LetterheadDesign = 'classic' | 'modern' | 'minimal';

function designStyle(element: LetterheadElement, design: LetterheadDesign): { fontSize: number; color: string } {
  if (design === 'modern') {
    return {
      fontSize: (element.fontSize || 14) * 0.95,
      color: element.color === '#dc2626' ? '#1e3a8a' : (element.color || '#111827'),
    };
  }
  if (design === 'minimal') return { fontSize: (element.fontSize || 14) * 0.9, color: element.color || '#111827' };
  return { fontSize: element.fontSize || 14, color: element.color || '#111827' };
}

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
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [startMode, setStartMode] = useState<'fresh' | 'estimate' | 'certificate' | 'reference'>('fresh');
  const [designMode, setDesignMode] = useState<'company-header' | 'background'>('company-header');
  const [previewDesign, setPreviewDesign] = useState<LetterheadDesign>('classic');
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const autoPrefillRef = useRef(false);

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
      const company = await getCompany(companyId);
      const address = [company.addressLine1, company.addressLine2, [company.city, company.state, company.pincode].filter(Boolean).join(', ')].filter(Boolean).join(', ');
      const phone = [company.phone, company.email].filter(Boolean).join('  |  ');
      const today = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());
      const elements: LetterheadElement[] = [
        { id: crypto.randomUUID(), kind: 'text', text: company.name, x: 150, y: 30, width: 395, fontSize: 28, color: '#dc2626', bold: true, align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Deals in : All Type of Pest Control', x: 150, y: 68, width: 395, fontSize: 11, color: '#1d4ed8', bold: true, align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: address || 'Company address', x: 150, y: 88, width: 395, fontSize: 9, color: '#111827', align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: phone, x: 150, y: 105, width: 395, fontSize: 9, color: '#1d4ed8', align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Ref. No. __________________', x: 35, y: 135, width: 220, fontSize: 10, color: '#111827', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: `Dated ${today} __________________`, x: 355, y: 135, width: 205, fontSize: 10, color: '#111827', bold: true, align: 'right' },
      ];
      if (company.logoUrl) {
        elements.unshift({
          id: crypto.randomUUID(), kind: 'image', src: company.logoUrl, x: 55, y: 25, width: 80, height: 80,
        });
      }
      setTemplate((v) => ({ ...v, name: v.name === 'Untitled letterhead' ? `${company.name} Letterhead` : v.name, elements }));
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

  async function applyEstimateStyle() {
    if (!companyId) return;
    try {
      const company = await getCompany(companyId);
      const address = [company.addressLine1, company.addressLine2, [company.city, company.state, company.pincode].filter(Boolean).join(', ')].filter(Boolean).join(', ');
      const today = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());
      const elements: LetterheadElement[] = [
        { id: crypto.randomUUID(), kind: 'text', text: company.name, x: 210, y: 24, width: 360, fontSize: 25, color: '#243c64', bold: true, align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: 'PEST CONTROL', x: 410, y: 53, width: 160, fontSize: 14, color: '#243c64', bold: true, align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: [company.phone, company.phone ? '' : company.email].filter(Boolean).join(' / '), x: 410, y: 72, width: 160, fontSize: 9, color: '#475569', align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Deals in: All Type of Pest Control like-', x: 330, y: 92, width: 240, fontSize: 9, color: '#475569', align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: address || 'Company address', x: 330, y: 108, width: 240, fontSize: 9, color: '#475569', align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: `License No: ${company.licenseNo || '__________'}${company.isoNumber ? `  |  ISO: ${company.isoNumber}` : ''}`, x: 75, y: 240, width: 495, fontSize: 10, color: '#243c64', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: `Dated: ${today}`, x: 430, y: 240, width: 140, fontSize: 10, color: '#243c64', bold: true, align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Estimate', x: 75, y: 285, width: 220, fontSize: 18, color: '#243c64', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: 'Estimate For:', x: 75, y: 335, width: 495, fontSize: 11, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Charges (Monthly): __________', x: 75, y: 410, width: 230, fontSize: 11, color: '#475569', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: 'GST: GST extra as applicable', x: 330, y: 410, width: 240, fontSize: 11, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: `Service Address: ${address || '________________'}`, x: 75, y: 475, width: 495, fontSize: 10, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Bank Details:', x: 75, y: 550, width: 220, fontSize: 16, color: '#243c64', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: `Bank Name: ${company.bankName || '________'}`, x: 75, y: 590, width: 240, fontSize: 10, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: `Account Holder: ${company.name}`, x: 330, y: 590, width: 240, fontSize: 10, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: `Account No: ${company.bankAccountNo || '________'}`, x: 75, y: 615, width: 240, fontSize: 10, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: `IFSC Code: ${company.bankIfsc || '________'}`, x: 330, y: 615, width: 240, fontSize: 10, color: '#475569' },
      ];
      setTemplate((v) => ({ ...v, elements: [...v.elements, ...elements] }));
      setSelectedElementId(null);
      notify('Estimate-style layout applied');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not apply estimate layout', 'error');
    }
  }

  async function applyCertificateStyle() {
    if (!companyId) return;
    try {
      const company = await getCompany(companyId);
      const today = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());
      const elements: LetterheadElement[] = [
        { id: crypto.randomUUID(), kind: 'text', text: company.name, x: 95, y: 55, width: 405, fontSize: 24, color: '#243c64', bold: true, align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Certificate', x: 95, y: 180, width: 405, fontSize: 28, color: '#111827', bold: true, align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: 'This is to certify that', x: 95, y: 245, width: 405, fontSize: 12, color: '#475569', align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: '________________________________', x: 95, y: 285, width: 405, fontSize: 16, color: '#111827', bold: true, align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: 'has completed the treatment/service described herein.', x: 95, y: 335, width: 405, fontSize: 12, color: '#475569', align: 'center' },
        { id: crypto.randomUUID(), kind: 'text', text: `Date: ${today}`, x: 95, y: 610, width: 160, fontSize: 11, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Authorized Signatory', x: 345, y: 610, width: 155, fontSize: 11, color: '#475569', align: 'right' },
      ];
      setTemplate((v) => ({ ...v, elements: [...v.elements, ...elements] }));
      setSelectedElementId(null);
      notify('Certificate-style layout applied');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not apply certificate layout', 'error');
    }
  }

  async function applyReferenceStyle() {
    if (!companyId) return;
    try {
      const company = await getCompany(companyId);
      const address = [company.addressLine1, company.addressLine2, [company.city, company.state, company.pincode].filter(Boolean).join(', ')].filter(Boolean).join(', ');
      const today = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());
      const elements: LetterheadElement[] = [
        { id: crypto.randomUUID(), kind: 'text', text: company.name, x: 210, y: 24, width: 360, fontSize: 25, color: '#243c64', bold: true, align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: 'PEST CONTROL', x: 410, y: 53, width: 160, fontSize: 14, color: '#243c64', bold: true, align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: [company.phone, company.phone ? '' : company.email].filter(Boolean).join(' / '), x: 410, y: 72, width: 160, fontSize: 9, color: '#475569', align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Deals in: All Type of Pest Control like-', x: 330, y: 92, width: 240, fontSize: 9, color: '#475569', align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: [address || 'Company address', 'Cockroach, Termite, Mosquitoes, Lizard, Housefly etc.'].join('\n'), x: 330, y: 108, width: 240, fontSize: 9, color: '#475569', align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: `License No: ${company.licenseNo || '__________'}`, x: 75, y: 240, width: 220, fontSize: 10, color: '#243c64', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: `ISO 9001:2015 ${company.isoNumber || ''}`.trim(), x: 75, y: 265, width: 220, fontSize: 10, color: '#243c64', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: `Dated: ${today}`, x: 430, y: 240, width: 140, fontSize: 10, color: '#243c64', bold: true, align: 'right' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Estimate', x: 75, y: 285, width: 220, fontSize: 18, color: '#243c64', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: 'Estimate For:', x: 75, y: 335, width: 495, fontSize: 11, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Charges (Monthly): __________', x: 75, y: 410, width: 230, fontSize: 11, color: '#475569', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: 'GST: GST extra as applicable', x: 330, y: 410, width: 240, fontSize: 11, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: `Service Address: ${address || '________________'}`, x: 75, y: 475, width: 495, fontSize: 10, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: 'Bank Details:', x: 75, y: 550, width: 220, fontSize: 16, color: '#243c64', bold: true },
        { id: crypto.randomUUID(), kind: 'text', text: `Bank Name: ${company.bankName || '________'}`, x: 75, y: 590, width: 240, fontSize: 10, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: `Account Holder: ${company.name}`, x: 330, y: 590, width: 240, fontSize: 10, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: `Account No: ${company.bankAccountNo || '________'}`, x: 75, y: 615, width: 240, fontSize: 10, color: '#475569' },
        { id: crypto.randomUUID(), kind: 'text', text: `IFSC Code: ${company.bankIfsc || '________'}`, x: 330, y: 615, width: 240, fontSize: 10, color: '#475569' },
      ];
      setTemplate((v) => ({ ...v, elements: [...v.elements, ...elements] }));
      setSelectedElementId(null);
      notify('Reference letterhead layout applied');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not apply reference layout', 'error');
    }
  }

  async function applyStartingTemplate(mode: 'fresh' | 'estimate' | 'certificate' | 'reference') {
    setTemplate((v) => ({ ...v, elements: [] }));
    await prefillCompanyHeader();
    if (mode === 'estimate') await applyEstimateStyle();
    else if (mode === 'certificate') await applyCertificateStyle();
    else if (mode === 'reference') await applyReferenceStyle();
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
        (element.text || '').split('\n').forEach((line, lineIndex) => {
          const textWidth = font.widthOfTextAtSize(line, fontSize);
          const x = element.x * sx + (align === 'center' ? (element.width * sx - textWidth) / 2 : align === 'right' ? element.width * sx - textWidth : 0);
          page.drawText(line, {
            x,
            y: pageHeight - (element.y + (element.fontSize || 14) + lineIndex * (element.fontSize || 14) * 1.2) * sy,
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
            <span className="text-xs font-medium text-slate-600">Preview design</span>
            {(['classic', 'modern', 'minimal'] as LetterheadDesign[]).map((design) => (
              <Button key={design} size="sm" variant={previewDesign === design ? 'primary' : 'outline'} onClick={() => setPreviewDesign(design)}>
                {design[0].toUpperCase() + design.slice(1)}
              </Button>
            ))}
          </div>
          <p className="mb-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Company header zone: top 220 pt. MCP/custom elements should begin at y ≥ 220 (recommended y = 240).
          </p>
          <div className="mb-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 md:grid-cols-3">
            <label className="text-xs font-medium">Start with
              <Select value={startMode} onChange={(e) => setStartMode(e.target.value as typeof startMode)}>
                <option value="fresh">Fresh letterhead</option>
                <option value="estimate">Estimate template</option>
                <option value="certificate">Certificate template</option>
                <option value="reference">Reference letterhead design</option>
              </Select>
            </label>
            <label className="text-xs font-medium">Design
              <Select value={designMode} onChange={(e) => setDesignMode(e.target.value as typeof designMode)}>
                <option value="company-header">Company header design</option>
                <option value="background">Uploaded PDF/image background</option>
              </Select>
            </label>
            <div className="flex items-end">
              <Button size="sm" onClick={() => void applyStartingTemplate(startMode)}>Apply starting point</Button>
            </div>
          </div>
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
                (() => {
                  const styled = designStyle(element, previewDesign);
                  return (
                <div
                  key={element.id}
                  onPointerDown={(e) => { setSelectedElementId(element.id); startDrag(e, element); }}
                  className={`absolute cursor-move whitespace-pre-wrap border px-1 ${selectedElementId === element.id ? 'border-indigo-500' : 'border-transparent hover:border-slate-300'}`}
                  style={{
                    left: element.x * SCALE,
                    top: element.y * SCALE,
                    width: element.width * SCALE,
                    height: element.kind === 'image' ? (element.height || 80) * SCALE : undefined,
                    fontSize: styled.fontSize * SCALE,
                    color: styled.color,
                    fontWeight: element.bold ? 700 : 400,
                    textAlign: element.align,
                  }}
                >
                  {element.kind === 'image' && element.src
                    ? <img src={element.src} alt="" className="h-full w-full object-contain" />
                    : element.text}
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
