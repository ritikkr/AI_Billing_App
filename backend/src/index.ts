import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec, buildSwaggerSpec } from './swagger.js';
import { runMigrations } from './db/connection.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requireAuth, requireCompany } from './middleware/auth.js';
import { authRouter } from './routes/auth.routes.js';
import { companiesRouter } from './routes/companies.routes.js';
import { customersRouter } from './routes/customers.routes.js';
import { itemsRouter } from './routes/items.routes.js';
import { invoicesRouter } from './routes/invoices.routes.js';
import { paymentsRouter } from './routes/payments.routes.js';
import { creditNotesRouter } from './routes/creditNotes.routes.js';
import { reportsRouter } from './routes/reports.routes.js';
import { pdfImportRouter } from './routes/pdfImport.routes.js';
import { preferencesRouter } from './routes/preferences.routes.js';
import { certificateTemplatesRouter } from './routes/certificateTemplates.routes.js';
import { certificatesRouter } from './routes/certificates.routes.js';
import { quotationsRouter } from './routes/quotations.routes.js';
import { monthlyBillsRouter } from './routes/monthlyBills.routes.js';
import { mcpRouter } from './routes/mcp.routes.js';
import { oauthRouter } from './routes/oauth.routes.js';
import { letterheadsRouter } from './routes/letterheads.routes.js';
import { publicLetterheadsRouter } from './routes/publicLetterheads.routes.js';
import { INDIAN_STATES, GST_RATE_SLABS, UNITS, PAYMENT_MODES } from './services/gst.constants.js';

await runMigrations();

const app = express();
app.set('trust proxy', true); // honour X-Forwarded-Proto/Host from Render/nginx
app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: false }));

app.use(oauthRouter);
app.use('/oauth', oauthRouter);
app.use('/api/public/letterheads', publicLetterheadsRouter);

// Swagger UI — serve the spec with a server URL derived from the request host
// so "Try it out" targets the deployed origin, not localhost.
function resolveServerUrl(req: express.Request): string {
  const override = process.env.PUBLIC_API_URL;
  if (override) return override;
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  return `${proto}://${host}`;
}

app.use(
  '/api-docs',
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    (req as express.Request & { swaggerDoc?: unknown }).swaggerDoc = buildSwaggerSpec(resolveServerUrl(req));
    res.set('Cache-Control', 'no-store'); // don't serve stale specs after redeploys
    next();
  },
  ...swaggerUi.serveFiles(swaggerSpec, {}),
  swaggerUi.setup(swaggerSpec)
);

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get('/api/meta', (req, res) => {
  res.json({ states: INDIAN_STATES, gstRateSlabs: GST_RATE_SLABS, units: UNITS, paymentModes: PAYMENT_MODES });
});

app.use('/api/auth', authRouter);
app.use('/api/companies', companiesRouter);

// Company-scoped resources: every route below requires auth + company membership.
app.use('/api/companies/:companyId/customers', requireAuth, requireCompany, customersRouter);
app.use('/api/companies/:companyId/items', requireAuth, requireCompany, itemsRouter);
app.use('/api/companies/:companyId/invoices', requireAuth, requireCompany, invoicesRouter);
app.use('/api/companies/:companyId/payments', requireAuth, requireCompany, paymentsRouter);
app.use('/api/companies/:companyId/credit-notes', requireAuth, requireCompany, creditNotesRouter);
app.use('/api/companies/:companyId/reports', requireAuth, requireCompany, reportsRouter);
app.use('/api/companies/:companyId/pdf-import', requireAuth, requireCompany, pdfImportRouter);
app.use('/api/companies/:companyId/preferences', requireAuth, requireCompany, preferencesRouter);
app.use('/api/companies/:companyId/certificate-templates', requireAuth, requireCompany, certificateTemplatesRouter);
app.use('/api/companies/:companyId/certificates', requireAuth, requireCompany, certificatesRouter);
app.use('/api/companies/:companyId/quotations', requireAuth, requireCompany, quotationsRouter);
app.use('/api/companies/:companyId/monthly-bills', requireAuth, requireCompany, monthlyBillsRouter);
app.use('/api/companies/:companyId/letterheads', requireAuth, requireCompany, letterheadsRouter);
app.use('/mcp', mcpRouter);

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use(errorHandler);

const PORT = Number(process.env.PORT) || 4000;
app.listen(PORT, () => {
  console.log(`Billing API listening on http://localhost:${PORT}`);
});
