import { Router } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod/v4';
import { db } from '../db/connection.js';
import { newId } from '../utils/id.js';
import { verifyToken } from '../utils/jwt.js';
import { validateGSTIN, computeLineTax, aggregateTotals } from '../services/gst.service.js';
import { nextDocumentNumber } from '../services/numbering.service.js';
import PDFDocument from 'pdfkit';
import crypto from 'node:crypto';

export const mcpRouter = Router();

function jsonResult(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}

async function createInvoicePdf(invoiceId: string, companyId: string): Promise<Buffer> {
  const invoice = await db.prepare(
    `SELECT * FROM invoices WHERE id = ? AND company_id = ?`
  ).get(invoiceId, companyId) as any;
  if (!invoice) throw new Error('Invoice not found');

  const company = await db.prepare(`SELECT * FROM companies WHERE id = ?`).get(companyId) as any;
  const customer = await db.prepare(`SELECT * FROM customers WHERE id = ?`).get(invoice.customer_id) as any;
  const lineItems = await db.prepare(
    `SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order`
  ).all(invoiceId) as any[];

  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(20).text(company?.name || 'Invoice', { align: 'right' });
    doc.moveDown(0.5);
    doc.fontSize(10).text([
      company?.address_line1,
      company?.address_line2,
      [company?.city, company?.state, company?.pincode].filter(Boolean).join(', '),
      company?.gstin ? `GSTIN: ${company.gstin}` : null,
    ].filter(Boolean).join('\n'), { align: 'right' });

    doc.moveDown();
    doc.fontSize(18).text('TAX INVOICE');
    doc.moveDown(0.5);
    doc.fontSize(10)
      .text(`Invoice No: ${invoice.invoice_number}`)
      .text(`Invoice Date: ${invoice.invoice_date}`)
      .text(`Due Date: ${invoice.due_date || '-'}`)
      .text(`Status: ${invoice.status}`);

    doc.moveDown();
    doc.fontSize(12).text('Bill To');
    doc.fontSize(10).text(customer?.name || '-');
    if (customer?.billing_address) doc.text(customer.billing_address);
    if (customer?.gstin) doc.text(`GSTIN: ${customer.gstin}`);

    doc.moveDown();
    const tableTop = doc.y;
    doc.fontSize(9)
      .text('Description', 50, tableTop, { width: 220 })
      .text('Qty', 270, tableTop, { width: 35 })
      .text('Rate', 305, tableTop, { width: 60 })
      .text('GST', 365, tableTop, { width: 45 })
      .text('Amount', 410, tableTop, { width: 135, align: 'right' });
    doc.moveTo(50, tableTop + 16).lineTo(545, tableTop + 16).stroke();

    let y = tableTop + 24;
    for (const item of lineItems) {
      doc.fontSize(9)
        .text(item.description || '-', 50, y, { width: 220 })
        .text(String(item.qty), 270, y, { width: 35 })
        .text(Number(item.rate).toFixed(2), 305, y, { width: 60 })
        .text(`${Number(item.gst_rate).toFixed(2)}%`, 365, y, { width: 45 })
        .text(Number(item.line_total).toFixed(2), 410, y, { width: 135, align: 'right' });
      y += 24;
    }

    doc.moveDown();
    doc.moveTo(50, y + 8).lineTo(545, y + 8).stroke();
    doc.fontSize(10)
      .text(`Taxable Value: ${Number(invoice.taxable_value).toFixed(2)}`, 350, y + 18, { width: 195, align: 'right' })
      .text(`CGST: ${Number(invoice.total_cgst).toFixed(2)}`, 350, y + 34, { width: 195, align: 'right' })
      .text(`SGST: ${Number(invoice.total_sgst).toFixed(2)}`, 350, y + 50, { width: 195, align: 'right' })
      .text(`IGST: ${Number(invoice.total_igst).toFixed(2)}`, 350, y + 66, { width: 195, align: 'right' })
      .text(`Grand Total: ${Number(invoice.grand_total).toFixed(2)}`, 350, y + 86, { width: 195, align: 'right' });

    if (invoice.notes) {
      doc.moveDown(6).fontSize(9).text(`Notes: ${invoice.notes}`);
    }
    doc.end();
  });
}

type McpRole = 'admin' | 'accountant' | 'viewer';

function assertWriteRole(role: McpRole) {
  if (role === 'viewer') throw new Error('This action requires admin or accountant role');
}

function createMcpServer(companyId: string, role: McpRole) {
  const server = new McpServer({ name: 'billing-app-mcp', version: '1.0.0' });

  server.registerTool('list_customers', {
    description: 'List customers for the configured company',
    inputSchema: { search: z.string().optional().describe('Name, GSTIN, email, or group search') },
  }, async ({ search }) => {
    const term = search ? `%${search}%` : '%';
    const rows = await db.prepare(
      `SELECT * FROM customers WHERE company_id = ? AND (name LIKE ? OR gstin LIKE ? OR email LIKE ? OR customer_group LIKE ?) ORDER BY name`
    ).all(companyId, term, term, term, term);
    return jsonResult(rows);
  });

  server.registerTool('create_customer', {
    description: 'Create a customer for the configured company',
    inputSchema: {
      name: z.string().min(1),
      group: z.string().optional(),
      gstin: z.string().optional(),
      pan: z.string().optional(),
      email: z.string().email().optional().or(z.literal('')),
      phone: z.string().optional(),
      billingAddress: z.string().optional(),
      shippingAddress: z.string().optional(),
      creditLimit: z.number().optional(),
      notes: z.string().optional(),
    },
  }, async (body) => {
    assertWriteRole(role);
    if (body.gstin) {
      const validation = validateGSTIN(body.gstin);
      if (!validation.valid) throw new Error(`Invalid GSTIN: ${validation.reason}`);
    }
    const id = newId();
    await db.prepare(
      `INSERT INTO customers (
        id, company_id, name, customer_group, gstin, pan, email, phone,
        billing_address, shipping_address, credit_limit, opening_balance,
        receivable_balance, payable_balance, notes
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id, companyId, body.name, body.group || null, body.gstin || null, body.pan || null,
      body.email || null, body.phone || null, body.billingAddress || null,
      body.shippingAddress || null, body.creditLimit || 0, 0, 0, 0, body.notes || null
    );
    return jsonResult(await db.prepare(`SELECT * FROM customers WHERE id = ?`).get(id));
  });

  server.registerTool('list_items', {
    description: 'List items for the configured company',
    inputSchema: { search: z.string().optional().describe('Item name or HSN/SAC search') },
  }, async ({ search }) => {
    const term = search ? `%${search}%` : '%';
    const rows = await db.prepare(
      `SELECT * FROM items WHERE company_id = ? AND (name LIKE ? OR hsn_sac_code LIKE ?) ORDER BY name`
    ).all(companyId, term, term);
    return jsonResult(rows);
  });

  server.registerTool('create_item', {
    description: 'Create an item or service for the configured company',
    inputSchema: {
      name: z.string().min(1),
      description: z.string().optional(),
      hsnSacCode: z.string().optional(),
      itemType: z.enum(['goods', 'service']).optional(),
      unit: z.string().optional(),
      salePrice: z.number().min(0),
      purchasePrice: z.number().min(0).optional(),
      gstRate: z.number().min(0).max(100),
      stockQty: z.number().optional(),
      trackInventory: z.boolean().optional(),
    },
  }, async (body) => {
    assertWriteRole(role);
    const id = newId();
    await db.prepare(
      `INSERT INTO items (
        id, company_id, name, description, hsn_sac_code, item_type, unit,
        sale_price, purchase_price, gst_rate, stock_qty, track_inventory
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id, companyId, body.name, body.description || null, body.hsnSacCode || null,
      body.itemType || 'goods', body.unit || 'NOS', body.salePrice, body.purchasePrice ?? null,
      body.gstRate, body.stockQty ?? null, body.trackInventory ? 1 : 0
    );
    return jsonResult(await db.prepare(`SELECT * FROM items WHERE id = ?`).get(id));
  });

  server.registerTool('list_invoices', {
    description: 'List invoices for the configured company',
    inputSchema: {
      status: z.enum(['draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled']).optional(),
      customerId: z.string().optional(),
    },
  }, async ({ status, customerId }) => {
    const clauses = ['i.company_id = ?'];
    const params: unknown[] = [companyId];
    if (status) { clauses.push('i.status = ?'); params.push(status); }
    if (customerId) { clauses.push('i.customer_id = ?'); params.push(customerId); }
    const rows = await db.prepare(
      `SELECT i.*, c.name AS customer_name FROM invoices i
       JOIN customers c ON c.id = i.customer_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY i.invoice_date DESC, i.created_at DESC`
    ).all(...params);
    return jsonResult(rows);
  });

  server.registerTool('get_invoice_pdf', {
    description: 'Return an invoice as an embedded application/pdf MCP resource',
    inputSchema: {
      invoiceId: z.string().min(1).describe('Invoice UUID'),
    },
  }, async ({ invoiceId }) => {
    const pdf = await createInvoicePdf(invoiceId, companyId);
    return {
      content: [
        {
          type: 'text',
          text: `Invoice PDF generated (${pdf.length} bytes).`,
        },
        {
          type: 'resource',
          resource: {
            uri: `billing://invoices/${invoiceId}.pdf`,
            mimeType: 'application/pdf',
            blob: pdf.toString('base64'),
          },
        },
      ],
    };
  });

  server.registerTool('open_invoice_pdf', {
    description: 'Return a link to the app invoice page, where the exact billing PDF design can be downloaded',
    inputSchema: {
      invoiceId: z.string().min(1).describe('Invoice UUID'),
      design: z.enum(['classic', 'modern', 'minimal', 'vyapar']).optional(),
    },
  }, async ({ invoiceId, design }) => {
    const invoice = await db.prepare(
      `SELECT invoice_number FROM invoices WHERE id = ? AND company_id = ?`
    ).get(invoiceId, companyId) as { invoice_number: string } | undefined;
    if (!invoice) throw new Error('Invoice not found');

    const frontendUrl = (process.env.FRONTEND_URL || 'https://billgst-app.pages.dev').replace(/\/$/, '');
    const url = new URL(`${frontendUrl}/serve/invoice/${encodeURIComponent(invoiceId)}`);
    url.searchParams.set('design', design || 'classic');

    return {
      content: [
        {
          type: 'text',
          text: `Open the Billing App invoice page for ${invoice.invoice_number}: ${url.toString()}. Sign in if prompted, select the matching company, and use Download PDF for the exact billing design.`,
        },
        {
          type: 'resource_link',
          uri: url.toString(),
          name: `${invoice.invoice_number}.pdf`,
          mimeType: 'text/html',
          description: 'Billing App page using the configured invoice PDF design',
        },
      ],
    };
  });

  server.registerTool('open_letterhead_editor', {
    description:
      'Create a short-lived public letterhead draft. The letterhead has exactly two designs: design="classic" (standard centered company header) or design="modern" (reference-style right-aligned company header). IMPORTANT LAYOUT CONTRACT: A4 canvas is 595pt wide by 842pt tall. Both designs use a fixed company header occupying y=0 through y=220. The header already uses the top 220pt, including company name/logo, contact, license/ISO/date, and the Modern address/services lines. Never place body content in y<220. Start custom/body elements at y=240 or later. The server auto-places supplied elements in reading order below the header and below earlier supplied elements. Recommended body x=40-75, width=220-520, fontSize=10-12. Equal-margin rule: the server limits each supplied text box width to pageWidth - 2*x, so left and right margins remain equal. With A4 width 595 and x=75, maximum width is 445pt, right edge is 520pt, and both left/right margins are 75pt; width=520 is automatically clamped to 445. With x=40, maximum width is 515pt and right edge is 555pt, with 40pt margins on both sides. For estimate/certificate content presets choose template="estimate" or "certificate" and omit elements to receive the built-in preset. When elements is supplied, those supplied elements are authoritative and built-in estimate/certificate preset elements are not added, preventing overlap. For arbitrary content choose template="fresh" and supply text elements in reading order. The MCP agent may choose classic or modern and supply x/y/width/fontSize/alignment/bold/color for body text boxes. The server enforces y>=220, equal left/right margins, and safe reading-order placement.',
    inputSchema: {
      name: z.string().min(1).optional().describe('Draft name shown to the client'),
      backgroundType: z.enum(['blank', 'pdf', 'image']).optional().describe('Usually blank; pdf/image is for a fixed uploaded background'),
      backgroundData: z.string().optional(),
      backgroundName: z.string().optional(),
      pageWidth: z.number().positive().optional(),
      pageHeight: z.number().positive().optional(),
      backgroundPage: z.number().int().min(0).optional(),
      template: z.enum(['fresh', 'estimate', 'certificate']).optional().describe('Content preset: fresh for arbitrary supplied elements, estimate/certificate for preset document fields'),
      design: z.enum(['classic', 'modern']).optional().describe('Letterhead design. classic is the standard centered header; modern is the reference-style right-aligned header'),
      elements: z.array(z.object({
        id: z.string().optional(),
        kind: z.enum(['text', 'image']).optional(),
        text: z.string().optional().describe('Text content in document reading order'),
        src: z.string().optional(),
        x: z.number().describe('Horizontal body start in A4 pt. Recommended 40-75. Server preserves equal left/right margins by limiting width to pageWidth - 2*x'),
        y: z.number().describe('Requested vertical position in A4 pt. Server enforces y >= 220 and will auto-place reading-order elements below the header'),
        width: z.number().positive().describe('Requested text box width in pt. Server clamps it to pageWidth - 2*x for equal margins; with A4 width 595 and x=75, max width is 445'),
        height: z.number().positive().optional(),
        fontSize: z.number().positive().max(72).optional().describe('10-12pt recommended for body text'),
        color: z.string().optional(),
        bold: z.boolean().optional(),
        align: z.enum(['left', 'center', 'right']).optional(),
        page: z.number().int().min(0).optional(),
      }).describe('Document body element. Send content and approximate reading position; the server moves it below the fixed 220pt header and in reading order')).optional(),
    },
  }, async (input) => {
    const company = await db.prepare(`SELECT * FROM companies WHERE id = ?`).get(companyId) as any;
    const address = [
      company?.address_line1,
      company?.address_line2,
      [company?.city, company?.state, company?.pincode].filter(Boolean).join(', '),
    ].filter(Boolean).join(', ');
    const today = new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date());
    const headerElements: any[] = input.design === 'modern' ? [
      ...(company?.logo_url ? [{ id: crypto.randomUUID(), kind: 'image', src: company.logo_url, x: 55, y: 25, width: 80, height: 80, page: 0 }] : []),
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
      { id: crypto.randomUUID(), kind: 'text', text: company?.name || 'Company', x: 150, y: 28, width: 395, fontSize: 28, color: '#dc2626', bold: true, align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'Deals in : All Type of Pest Control', x: 150, y: 68, width: 395, fontSize: 11, color: '#1d4ed8', bold: true, align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: address || 'Company address', x: 150, y: 88, width: 395, fontSize: 9, color: '#111827', align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: [company?.phone, company?.email].filter(Boolean).join('  |  '), x: 150, y: 105, width: 395, fontSize: 9, color: '#1d4ed8', align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `License No: ${company?.license_no || '__________'}`, x: 35, y: 135, width: 220, fontSize: 10, color: '#111827', bold: true, page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `ISO: ${company?.iso_number || '__________'}  Dated ${today}`, x: 355, y: 135, width: 205, fontSize: 10, color: '#111827', bold: true, align: 'right', page: 0 },
    ];
    if (input.design !== 'modern' && company?.logo_url) {
      headerElements.unshift({ id: crypto.randomUUID(), kind: 'image', src: company.logo_url, x: 55, y: 25, width: 80, height: 80, page: 0 } as any);
    }
    const requestedElements = input.elements || [];
    const pageWidth = input.pageWidth || 595;
    const templateElements: any[] = requestedElements.length === 0 && input.template === 'estimate' ? [
      { id: crypto.randomUUID(), kind: 'text', text: `License No: ${company?.license_no || '__________'}${company?.iso_number ? `  |  ISO: ${company.iso_number}` : ''}`, x: 75, y: 240, width: 495, fontSize: 10, color: '#243c64', bold: true, page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `Dated: ${today}`, x: 430, y: 240, width: 140, fontSize: 10, color: '#243c64', bold: true, align: 'right', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'Estimate', x: 75, y: 285, width: 220, fontSize: 18, color: '#243c64', bold: true, page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'Estimate For:', x: 75, y: 335, width: 495, fontSize: 11, color: '#475569', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'Charges (Monthly): __________', x: 75, y: 410, width: 230, fontSize: 11, color: '#475569', bold: true, page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'GST: GST extra as applicable', x: 330, y: 410, width: 240, fontSize: 11, color: '#475569', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `Service Address: ${address || '________________'}`, x: 75, y: 475, width: 495, fontSize: 10, color: '#475569', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'Bank Details:', x: 75, y: 550, width: 220, fontSize: 16, color: '#243c64', bold: true, page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `Bank Name: ${company?.bank_name || '________'}`, x: 75, y: 590, width: 240, fontSize: 10, color: '#475569', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `Account Holder: ${company?.name || ''}`, x: 330, y: 590, width: 240, fontSize: 10, color: '#475569', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `Account No: ${company?.bank_account_no || '________'}`, x: 75, y: 615, width: 240, fontSize: 10, color: '#475569', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `IFSC Code: ${company?.bank_ifsc || '________'}`, x: 330, y: 615, width: 240, fontSize: 10, color: '#475569', page: 0 },
    ] : requestedElements.length === 0 && input.template === 'certificate' ? [
      { id: crypto.randomUUID(), kind: 'text', text: 'Certificate', x: 95, y: 240, width: 405, fontSize: 28, color: '#111827', bold: true, align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'This is to certify that', x: 95, y: 285, width: 405, fontSize: 12, color: '#475569', align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: '________________________________', x: 95, y: 325, width: 405, fontSize: 16, color: '#111827', bold: true, align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: 'has completed the treatment/service described herein.', x: 95, y: 375, width: 405, fontSize: 12, color: '#475569', align: 'center', page: 0 },
      { id: crypto.randomUUID(), kind: 'text', text: `Date: ${today}`, x: 95, y: 610, width: 160, fontSize: 11, color: '#475569', page: 0 },
    ] : [];
    let nextBodyY = 240;
    const suppliedElements = requestedElements.map((element) => {
      const requestedY = Number(element.y);
      const fontSize = element.fontSize || 11;
      const charsPerLine = Math.max(1, Math.floor(element.width / (fontSize * 0.55)));
      const lineCount = (element.text || '').split('\n').reduce((count, line) => count + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
      const estimatedHeight = Math.max(element.height || 0, lineCount * fontSize * 1.35);
      const safeY = requestedY >= 220 ? Math.max(requestedY, nextBodyY) : nextBodyY;
      const safeX = Math.max(0, Math.min(element.x, pageWidth / 2 - 10));
      const maxEqualMarginWidth = Math.max(20, pageWidth - 2 * safeX);
      const safeWidth = Math.max(20, Math.min(element.width, maxEqualMarginWidth));
      nextBodyY = safeY + estimatedHeight + 10;
      return {
        ...element,
        id: element.id || crypto.randomUUID(),
        x: safeX,
        y: safeY,
        width: safeWidth,
        align: element.align || 'left',
        bold: element.bold || false,
        page: element.page || 0,
      };
    });
    const elements = [...headerElements, ...templateElements, ...suppliedElements];
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await db.prepare(
      `INSERT INTO letterhead_drafts (
        id, token, company_id, name, background_type, background_data, background_name,
        page_width, page_height, background_page, elements, expires_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      crypto.randomUUID(), token, companyId, input.name || 'Letterhead',
      input.backgroundType || 'blank', input.backgroundData || null, input.backgroundName || null,
      pageWidth, input.pageHeight || 842, input.backgroundPage || 0,
      JSON.stringify(elements), expiresAt
    );
    const frontendUrl = (process.env.FRONTEND_URL || 'https://billgst-app.pages.dev').replace(/\/$/, '');
    const url = `${frontendUrl}/letterheads/${encodeURIComponent(token)}`;
    return {
      content: [
        { type: 'text', text: `Open the shared Letterhead editor: ${url}` },
        {
          type: 'resource_link',
          uri: url,
          name: `${input.name || 'Letterhead'}.pdf`,
          mimeType: 'text/html',
          description: 'Public, editable letterhead draft',
        },
      ],
    };
  });

  server.registerTool('create_invoice', {
    description: 'Create a draft or sent invoice for the configured company',
    inputSchema: {
      customerId: z.string().min(1),
      invoiceDate: z.string().min(1),
      dueDate: z.string().optional(),
      placeOfSupplyStateCode: z.string().length(2).optional(),
      reverseCharge: z.boolean().optional(),
      status: z.enum(['draft', 'sent']).optional(),
      notes: z.string().optional(),
      terms: z.string().optional(),
      lineItems: z.array(z.object({
        itemId: z.string().optional(),
        description: z.string().min(1),
        hsnSacCode: z.string().optional(),
        qty: z.number().positive(),
        unit: z.string().optional(),
        rate: z.number().min(0),
        discountPercent: z.number().min(0).max(100).optional(),
        gstRate: z.number().min(0).max(100),
      })).min(1),
    },
  }, async (body) => {
    assertWriteRole(role);
    const company = await db.prepare(`SELECT * FROM companies WHERE id = ?`).get(companyId);
    if (!company) throw new Error('Configured MCP company not found');
    const customer = await db.prepare(
      `SELECT * FROM customers WHERE id = ? AND company_id = ?`
    ).get(body.customerId, companyId);
    if (!customer) throw new Error('Customer not found');

    const placeOfSupply = body.placeOfSupplyStateCode || company.state_code;
    const isInterstate = placeOfSupply !== company.state_code;
    const taxedLines = body.lineItems.map((line) => computeLineTax({
      qty: line.qty,
      rate: line.rate,
      discountPercent: line.discountPercent,
      gstRate: line.gstRate,
    }, isInterstate));
    const totals = aggregateTotals(
      body.lineItems.map((line) => ({
        qty: line.qty,
        rate: line.rate,
        discountPercent: line.discountPercent,
        gstRate: line.gstRate,
      })),
      taxedLines
    );

    const invoiceId = await db.transaction(async (tx) => {
      const id = newId();
      const invoiceDate = new Date(body.invoiceDate);
      if (Number.isNaN(invoiceDate.getTime())) throw new Error('Invalid invoiceDate');
      const invoiceNumber = await nextDocumentNumber(companyId, 'invoice', invoiceDate, tx);
      const fyRows = await tx.prepare(
        `SELECT financial_year_start_month FROM companies WHERE id = ?`
      ).get(companyId) as any;
      const { financialYearLabel } = await import('../services/gst.service.js');
      const financialYear = financialYearLabel(invoiceDate, fyRows.financial_year_start_month || 4);

      await tx.prepare(
        `INSERT INTO invoices (
          id, company_id, invoice_number, financial_year, invoice_date, due_date, customer_id,
          place_of_supply_state_code, is_interstate, subtotal, total_discount, taxable_value,
          total_cgst, total_sgst, total_igst, round_off, grand_total, amount_paid, status,
          notes, terms, reverse_charge
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)`
      ).run(
        id, companyId, invoiceNumber, financialYear, body.invoiceDate, body.dueDate || null,
        body.customerId, placeOfSupply, isInterstate ? 1 : 0, totals.subtotal,
        totals.totalDiscount, totals.taxableValue, totals.totalCgst, totals.totalSgst,
        totals.totalIgst, totals.roundOff, totals.grandTotal, body.status || 'draft',
        body.notes || null, body.terms || null, body.reverseCharge ? 1 : 0
      );

      for (const [index, line] of body.lineItems.entries()) {
        const taxed = taxedLines[index];
        await tx.prepare(
          `INSERT INTO invoice_items (
            id, invoice_id, item_id, description, hsn_sac_code, qty, unit, rate, discount_percent,
            taxable_value, gst_rate, cgst_amount, sgst_amount, igst_amount, line_total, sort_order
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).run(
          newId(), id, line.itemId || null, line.description, line.hsnSacCode || null,
          line.qty, line.unit || 'NOS', line.rate, line.discountPercent || 0,
          taxed.taxableValue, line.gstRate, taxed.cgstAmount, taxed.sgstAmount,
          taxed.igstAmount, taxed.lineTotal, index
        );
      }
      return id;
    });

    return jsonResult({
      id: invoiceId,
      ...(await db.prepare(`SELECT * FROM invoices WHERE id = ?`).get(invoiceId)),
    });
  });

  return server;
}

mcpRouter.post('/', async (req, res) => {
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith('Bearer ')) {
    const origin = process.env.PUBLIC_API_URL?.replace(/\/$/, '') ||
      `${(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim()}://${(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim()}`;
    res.set('WWW-Authenticate', `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`);
    res.status(401).json({ error: 'Missing or invalid Authorization header' });
    return;
  }

  const token = authorization.slice(7);
  let userId: string;
  let oauthCompanyId: string | undefined;
  try {
    const payload = verifyToken(token) as any;
    userId = payload.userId;
    if (payload.purpose === 'mcp_oauth') oauthCompanyId = payload.companyId;
  } catch (error) {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }

  const user = await db.prepare(`SELECT id, is_active FROM users WHERE id = ?`).get(userId) as
    | { id: string; is_active: number }
    | undefined;
  if (!user || !user.is_active) {
    res.status(401).json({ error: 'User not found or inactive' });
    return;
  }

  const headerCompanyId = req.header('X-Company-Id');
  const companyId = oauthCompanyId || headerCompanyId;
  if (oauthCompanyId && headerCompanyId && oauthCompanyId !== headerCompanyId) {
    res.status(403).json({ error: 'X-Company-Id does not match the OAuth grant' });
    return;
  }
  if (!companyId) {
    res.status(400).json({ error: 'X-Company-Id header is required for app JWT tokens' });
    return;
  }
  const membership = await db.prepare(
    `SELECT role FROM user_company_roles WHERE user_id = ? AND company_id = ?`
  ).get(userId, companyId) as { role: McpRole } | undefined;
  if (!membership) {
    res.status(403).json({ error: 'You do not have access to this company' });
    return;
  }

  const server = createMcpServer(companyId, membership.role);
  try {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ error: 'MCP request failed' });
    }
  }
});
