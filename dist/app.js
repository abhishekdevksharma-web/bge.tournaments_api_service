import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { authRouter } from './routes/auth.js';
import { playerRouter } from './routes/player.js';
import { adminRouter } from './routes/admin.js';
import { errorHandler } from './middleware/error-handler.js';
import { HttpError } from './lib/http-error.js';
export function createApp() {
    const app = express();
    const authLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 20,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Too many sign-in attempts. Try again later.' },
    });
    app.disable('x-powered-by');
    app.use(helmet());
    app.use(cors({
        origin: (origin, callback) => {
            if (!origin) {
                callback(null, true);
                return;
            }
            const allowedOrigins = (env.ALLOWED_ORIGINS ?? '')
                .split(',')
                .map((value) => value.trim())
                .filter(Boolean);
            if (env.NODE_ENV !== 'production' || allowedOrigins.includes(origin)) {
                callback(null, true);
                return;
            }
            callback(null, false);
        },
        methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
    }));
    app.use(express.json({ limit: '32kb' }));
    app.get('/health', (_request, response) => response.json({ status: 'ok' }));
    app.use('/api/auth', authLimiter, authRouter);
    app.use('/api/player', playerRouter);
    app.use('/api/admin', adminRouter);
    app.use((_request, _response, next) => next(new HttpError(404, 'Route not found.')));
    app.use(errorHandler);
    return app;
}
//# sourceMappingURL=app.js.map