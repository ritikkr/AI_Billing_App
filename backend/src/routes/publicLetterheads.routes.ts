import { Router } from 'express';
import { db } from '../db/connection.js';

export const publicLetterheadsRouter = Router();

publicLetterheadsRouter.get('/drafts/:token', async (req, res) => {
  const row = await db.prepare(
    `SELECT * FROM letterhead_drafts WHERE token=?`
  ).get(req.params.token) as any;
  if (!row) {
    res.status(404).json({ error: 'Letterhead draft not found' });
    return;
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.prepare(`DELETE FROM letterhead_drafts WHERE id=?`).run(row.id);
    res.status(410).json({ error: 'Letterhead draft has expired' });
    return;
  }

  let elements = [];
  try { elements = JSON.parse(row.elements || '[]'); } catch { elements = []; }
  res.json({
    name: row.name,
    headerHeight: 170,
    backgroundType: row.background_type,
    backgroundData: row.background_data,
    backgroundName: row.background_name,
    pageWidth: row.page_width,
    pageHeight: row.page_height,
    backgroundPage: row.background_page,
    elements,
  });
});
