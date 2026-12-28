import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { HttpError } from '../lib/http-error.js';
export const errorHandler = (error, _request, response, _next) => {
    if (error instanceof HttpError) {
        response.status(error.status).json({ error: error.message });
        return;
    }
    if (error instanceof ZodError) {
        response.status(400).json({
            error: 'Please check the submitted information.',
            details: error.issues.map((issue) => ({
                field: issue.path.join('.'),
                message: issue.message,
            })),
        });
        return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2034') {
            response.status(409).json({ error: 'This data changed at the same time. Refresh and try again.' });
            return;
        }
        if (error.code === 'P2002') {
            response.status(409).json({ error: 'A record with that information already exists.' });
            return;
        }
        if (error.code === 'P2025') {
            response.status(404).json({ error: 'The requested record was not found.' });
            return;
        }
        if (error.code === 'P2028') {
            response.status(503).json({ error: 'The database transaction was interrupted. Please try again.' });
            return;
        }
    }
    console.error(error);
    response.status(500).json({ error: 'The server could not complete this request.' });
};
//# sourceMappingURL=error-handler.js.map