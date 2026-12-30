import { Router } from 'express';
import { db } from '../db/connection.js';

export const publicLetterheadsRouter = Router();

async function getDraft(token: string) {
  const row = await db.prepare(
    `SELECT * FROM letterhead_drafts WHERE token=?`
  ).get(token) as any;
  if (!row) return { error: 'Letterhead draft not found', status: 404 } as const;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.prepare(`DELETE FROM letterhead_drafts WHERE id=?`).run(row.id);
    return { error: 'Letterhead draft has expired', status: 410 } as const;
  }
  return { row } as const;
}

publicLetterheadsRouter.get('/drafts/:token', async (req, res) => {
  const result = await getDraft(req.params.token);
  if ('error' in result) {
    res.status(result.status ?? 500).json({ error: result.error });
    return;
  }
  const row = result.row;

  let elements = [];
  try { elements = JSON.parse(row.elements || '[]'); } catch { elements = []; }
  const company = await db.prepare(
    `SELECT name, address_line1, address_line2, city, state, pincode, phone, email,
      license_no, iso_number, logo_url FROM companies WHERE id=?`
  ).get(row.company_id) as any;
  res.json({
    name: row.name,
    headerHeight: 220,
    backgroundType: row.background_type,
    backgroundData: row.background_data,
    backgroundName: row.background_name,
    pageWidth: row.page_width,
    pageHeight: row.page_height,
    backgroundPage: row.background_page,
    elements,
    company,
  });
});

publicLetterheadsRouter.get('/drafts/:token/templates', async (req, res) => {
    const result = await getDraft(req.params.token);
    if ('error' in result) {
      res.status(result.status ?? 500).json({ error: result.error });
      return;
    }
    const rows = await db.prepare(
      `SELECT * FROM letterhead_templates WHERE company_id=? ORDER BY updated_at DESC`
    ).all(result.row.company_id);
    res.json(rows.map((row: any) => ({
      id: row.id,
      companyId: row.company_id,
      name: row.name,
      backgroundType: row.background_type,
      backgroundData: row.background_data,
      backgroundName: row.background_name,
      pageWidth: row.page_width,
      pageHeight: row.page_height,
      backgroundPage: row.background_page,
      elements: JSON.parse(row.elements || '[]'),
    })));
  });

publicLetterheadsRouter.post('/drafts/:token/templates', async (req, res) => {
    const result = await getDraft(req.params.token);
    if ('error' in result) {
      res.status(result.status ?? 500).json({ error: result.error });
      return;
    }
    const body = req.body;
    const id = crypto.randomUUID();
    await db.prepare(
      `INSERT INTO letterhead_templates (
        id, company_id, name, background_type, background_data, background_name,
        page_width, page_height, background_page, elements, created_by
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id, result.row.company_id, body.name || 'Untitled letterhead',
      body.backgroundType || 'blank', body.backgroundData || null, body.backgroundName || null,
      body.pageWidth || 595, body.pageHeight || 842, body.backgroundPage || 0,
      JSON.stringify(body.elements || []), null
    );
    res.status(201).json({ id });
  });

publicLetterheadsRouter.put('/drafts/:token/templates/:id', async (req, res) => {
    const result = await getDraft(req.params.token);
    if ('error' in result) {
      res.status(result.status ?? 500).json({ error: result.error });
      return;
    }
    const body = req.body;
    const current = await db.prepare(
      `SELECT id FROM letterhead_templates WHERE id=? AND company_id=?`
    ).get(req.params.id, result.row.company_id);
    if (!current) {
      res.status(404).json({ error: 'Letterhead template not found' });
      return;
    }
    await db.prepare(
      `UPDATE letterhead_templates SET name=?, background_type=?, background_data=?,
        background_name=?, page_width=?, page_height=?, background_page=?, elements=?,
        updated_at=datetime('now') WHERE id=? AND company_id=?`
    ).run(
      body.name || 'Untitled letterhead', body.backgroundType || 'blank',
      body.backgroundData || null, body.backgroundName || null,
      body.pageWidth || 595, body.pageHeight || 842, body.backgroundPage || 0,
      JSON.stringify(body.elements || []), req.params.id, result.row.company_id
    );
    res.json({ id: req.params.id });
});

publicLetterheadsRouter.delete('/drafts/:token/templates/:id', async (req, res) => {
  const result = await getDraft(req.params.token);
  if ('error' in result) {
    res.status(result.status ?? 500).json({ error: result.error });
    return;
  }
  const deleted = await db.prepare(
    `DELETE FROM letterhead_templates WHERE id=? AND company_id=?`
  ).run(req.params.id, result.row.company_id);
  if (!deleted.changes) {
    res.status(404).json({ error: 'Letterhead template not found' });
    return;
  }
  res.status(204).end();
});
