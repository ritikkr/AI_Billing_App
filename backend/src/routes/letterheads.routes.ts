import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { newId } from '../utils/id.js';
import { asyncHandler, ApiError } from '../utils/asyncHandler.js';
import { requireRole } from '../middleware/auth.js';

export const letterheadsRouter = Router({ mergeParams: true });

const elementSchema = z.object({
  id: z.string(),
  kind: z.enum(['text', 'image']).optional(),
  text: z.string().optional().default(''),
  src: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive().optional(),
  fontSize: z.number().positive().max(72).optional(),
  color: z.string().optional(),
  bold: z.boolean().optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  page: z.number().int().min(0).optional(),
});

const templateSchema = z.object({
  name: z.string().min(1),
  backgroundType: z.enum(['blank', 'pdf', 'image']),
  backgroundData: z.string().nullable().optional(),
  backgroundName: z.string().nullable().optional(),
  pageWidth: z.number().positive().optional(),
  pageHeight: z.number().positive().optional(),
  backgroundPage: z.number().int().min(0).optional(),
  elements: z.array(elementSchema).optional(),
});

function rowToTemplate(row: any) {
  let elements = [];
  try { elements = JSON.parse(row.elements || '[]'); } catch { elements = []; }
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    backgroundType: row.background_type,
    backgroundData: row.background_data,
    backgroundName: row.background_name,
    pageWidth: row.page_width,
    pageHeight: row.page_height,
    backgroundPage: row.background_page,
    elements,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

letterheadsRouter.get('/', asyncHandler(async (req, res) => {
  const rows = await db.prepare(
    `SELECT * FROM letterhead_templates WHERE company_id = ? ORDER BY updated_at DESC`
  ).all(req.companyId);
  res.json(rows.map(rowToTemplate));
}));

letterheadsRouter.get('/:id', asyncHandler(async (req, res) => {
  const row = await db.prepare(
    `SELECT * FROM letterhead_templates WHERE id = ? AND company_id = ?`
  ).get(req.params.id, req.companyId);
  if (!row) throw new ApiError(404, 'Letterhead template not found');
  res.json(rowToTemplate(row));
}));

letterheadsRouter.post('/', requireRole('admin', 'accountant'), asyncHandler(async (req, res) => {
  const body = templateSchema.parse(req.body);
  const id = newId();
  await db.prepare(
    `INSERT INTO letterhead_templates (
      id, company_id, name, background_type, background_data, background_name,
      page_width, page_height, background_page, elements, created_by
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id, req.companyId, body.name, body.backgroundType, body.backgroundData || null,
    body.backgroundName || null, body.pageWidth || 595, body.pageHeight || 842,
    body.backgroundPage || 0, JSON.stringify(body.elements || []), req.user!.id
  );
  const row = await db.prepare(`SELECT * FROM letterhead_templates WHERE id = ?`).get(id);
  res.status(201).json(rowToTemplate(row));
}));

letterheadsRouter.put('/:id', requireRole('admin', 'accountant'), asyncHandler(async (req, res) => {
  const body = templateSchema.parse(req.body);
  const current = await db.prepare(
    `SELECT id FROM letterhead_templates WHERE id = ? AND company_id = ?`
  ).get(req.params.id, req.companyId);
  if (!current) throw new ApiError(404, 'Letterhead template not found');
  await db.prepare(
    `UPDATE letterhead_templates SET name=?, background_type=?, background_data=?,
      background_name=?, page_width=?, page_height=?, background_page=?, elements=?,
      updated_at=datetime('now') WHERE id=? AND company_id=?`
  ).run(
    body.name, body.backgroundType, body.backgroundData || null, body.backgroundName || null,
    body.pageWidth || 595, body.pageHeight || 842, body.backgroundPage || 0,
    JSON.stringify(body.elements || []), req.params.id, req.companyId
  );
  const row = await db.prepare(`SELECT * FROM letterhead_templates WHERE id = ?`).get(req.params.id);
  res.json(rowToTemplate(row));
}));

letterheadsRouter.delete('/:id', requireRole('admin', 'accountant'), asyncHandler(async (req, res) => {
  const result = await db.prepare(
    `DELETE FROM letterhead_templates WHERE id=? AND company_id=?`
  ).run(req.params.id, req.companyId);
  if (!result.changes) throw new ApiError(404, 'Letterhead template not found');
  res.status(204).end();
}));
