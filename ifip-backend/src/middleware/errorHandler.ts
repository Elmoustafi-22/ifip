import type { Request, Response, NextFunction } from 'express';

interface AppError extends Error {
    statusCode?: number;
    code?: string;
}

export const errorHandler = (err: AppError, req: Request, res: Response, next: NextFunction) => {
    if (err.code === 'CORS_ORIGIN_DENIED') {
        console.warn(JSON.stringify({ event: 'cors_origin_denied', route: req.path, method: req.method,
            origin: req.headers.origin ?? null, requestId: res.getHeader('X-Request-Id') }));
    } else {
        console.error(err);
    }

    if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ message: 'File size exceeds the 10MB limit. Please upload a smaller file.' });
        return;
    }

    const status = err.statusCode ?? 500;
    res.status(status).json({ message: err.message || 'Server error' });
};
