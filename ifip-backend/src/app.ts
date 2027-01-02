import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'path';

import { env } from './config/env.js';
import applicantRoutes from './routes/applicantRoutes.js';
import marketingRoutes from './routes/marketingRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import authRoutes from './routes/authRoutes.js';
import applicationRoutes from './routes/applicationRoutes.js';
import waitlistRoutes from './routes/waitlistRoutes.js';
import cohortRoutes from './routes/cohortRoutes.js';
import lmsRoutes from './routes/lmsRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import placementRoutes from './routes/placementRoutes.js';
import partnerRoutes from './routes/partnerRoutes.js';
import formOptionRoutes from './routes/formOptionRoutes.js';
import activeOpeningRoutes from './routes/activeOpeningRoutes.js';
import placementOpportunityRoutes from './routes/placementOpportunityRoutes.js';
import contentVersionRoutes from './routes/contentVersionRoutes.js';
import resourceRoutes from './routes/resourceRoutes.js';
import jobOpeningRoutes from './routes/jobOpeningRoutes.js';
import { otpEmailLimiter, otpVerifyEmailLimiter } from './middleware/otpEmailLimiter.js';
import { errorHandler } from './middleware/errorHandler.js';
import { handleOutboxWebhook } from './controllers/outboxWebhookController.js';

const app = express();

// Trust the first proxy hop so req.ip resolves to the real client IP
// rather than the reverse proxy's internal address. Without this every
// user shares the same IP counter and the rate limiter fires for everyone.
app.set('trust proxy', 1);

app.use(helmet());
app.use((req, res, next) => {
    if (req.path === '/api/v1/applicants/start' || req.path.startsWith('/api/v1/admin/pending-applicants/reminder-jobs')) {
        const requestId = randomUUID();
        const started = Date.now();
        res.setHeader('X-Request-Id', requestId);
        res.once('close', () => console.info(JSON.stringify({
            event: 'request_result', requestId, route: req.path, method: req.method,
            ...(req.path === '/api/v1/applicants/start' ? { origin: req.headers.origin ?? null } : {}),
            status: res.statusCode, completed: res.writableFinished, durationMs: Date.now() - started,
        })));
    }
    next();
});

const normalizeOrigin = (value: string) => {
    const trimmed = value.trim().replace(/\/+$/, '');
    if (!trimmed) return '';

    try {
        return new URL(trimmed).origin;
    } catch {
        return trimmed;
    }
};

const allowedOrigins = Array.from(
    new Set(
        [
            env.CLIENT_URL,
            'https://ifip.nextif.org',
            'https://www.ifip.nextif.org',
            'https://www.nextif.org',
            'https://nextif.org',
            'http://localhost:3000',
            'http://localhost:3001',
            'http://localhost:3002',
            'http://127.0.0.1:3000',
            'http://127.0.0.1:3001',
            'http://127.0.0.1:3002',
            ...(env.CORS_ALLOWED_ORIGINS ? env.CORS_ALLOWED_ORIGINS.split(',') : []),
        ]
            .map(normalizeOrigin)
            .filter(Boolean)
    )
);

const isPrivateLocalOrigin = (hostname: string) => {
    const lowerHost = hostname.toLowerCase();

    if (['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(lowerHost)) return true;
    if (lowerHost.endsWith('.localhost')) return true;
    if (lowerHost.endsWith('.local')) return true;
    if (lowerHost.endsWith('.internal')) return true;

    const ipv4Parts = lowerHost.split('.');
    if (ipv4Parts.length !== 4) return false;

    const octets = ipv4Parts.map((part) => Number.parseInt(part, 10));
    if (octets.some((octet) => Number.isNaN(octet))) return false;

    const [a, b] = octets;
    const isPrivateIPv4 =
        (a === 10) ||
        (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 169 && b === 254);

    return isPrivateIPv4;
};

app.use(
    cors({
        origin: (origin, callback) => {
            if (!origin) return callback(null, true);

            const normalizedOrigin = normalizeOrigin(origin);
            if (allowedOrigins.includes(normalizedOrigin)) {
                return callback(null, true);
            }

            try {
                const { hostname, protocol } = new URL(origin);
                if (protocol === 'http:' || protocol === 'https:') {
                    const allowedLocalOrigin = isPrivateLocalOrigin(hostname);
                    if (allowedLocalOrigin) {
                        return callback(null, true);
                    }
                }
            } catch {
                // ignore invalid origin URLs and reject below
            }

            return callback(Object.assign(new Error('Not allowed by CORS'), {
                statusCode: 403, code: 'CORS_ORIGIN_DENIED',
            }));
        },
        credentials: true,
        exposedHeaders: ['X-Request-Id', 'Retry-After'],
    })
);

// Signature verification needs the exact bytes, before the JSON body parser.
app.post('/api/v1/webhooks/outbox', express.raw({ type: 'application/json', limit: '64kb' }), handleOutboxWebhook);

app.use(
    express.json({
        verify: (req, _res, buf) => {
            (req as express.Request).rawBody = buf;
        },
    })
);

app.use(cookieParser());
app.use(morgan('dev'));
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

// max: 10 gives headroom for shared networks (university campuses, corporate
// NAT, mobile carriers) without opening the door to abuse.
const otpIpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false });
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => ['/refresh', '/me', '/logout'].includes(req.path),
    keyGenerator: (req) => {
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        return email ? `auth:${email}` : (req.ip || 'unknown');
    },
});
const paymentLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });

app.use('/api/v1/applicants/start', otpIpLimiter, otpEmailLimiter);
app.use('/api/v1/applicants/verify-otp',
    rateLimit({ windowMs: 15 * 60 * 1000, max: 30, message: { message: 'Too many code attempts. Please wait before trying again.' } }),
    otpVerifyEmailLimiter);
app.use('/api/v1/applicants', applicantRoutes);
app.use('/api/v1/marketing', marketingRoutes);
app.use('/api/v1/uploads', uploadRoutes);
app.use('/api/v1/payments/initiate', paymentLimiter);
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/auth', authLimiter, authRoutes);
app.use('/api/v1/applications', applicationRoutes);
app.use('/api/v1/waitlist', waitlistRoutes);
app.use('/api/v1/cohort', cohortRoutes);
app.use('/api/v1/lms', lmsRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/placements', placementRoutes);
app.use('/api/v1/partners', partnerRoutes);
app.use('/api/v1/partner', partnerRoutes);
app.use('/api/v1/form-options', formOptionRoutes);
app.use('/api/v1/active-openings', activeOpeningRoutes);
app.use('/api/v1/placement-opportunities', placementOpportunityRoutes);
app.use('/api/v1/content-versions', contentVersionRoutes);
app.use('/api/v1/resources', resourceRoutes);
app.use('/api/v1/job-openings', jobOpeningRoutes);

app.get('/', (_req, res) => {
    res.json({ message: 'IFIP Backend API is running. Check /api/v1/health for status.' });
});

app.get('/api/v1/health', (_req, res) => res.json({ status: 'ok' }));

app.use(errorHandler);

export default app;
