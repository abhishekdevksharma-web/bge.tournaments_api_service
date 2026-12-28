import 'dotenv/config';
import { z } from 'zod';
const environmentSchema = z.object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    ALLOWED_ORIGINS: z.string().optional(),
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    ADMIN_EMAIL: z.string().email().optional(),
    ADMIN_PASSWORD: z
        .string()
        .min(12)
        .max(72)
        .refine((value) => Buffer.byteLength(value, 'utf8') <= 72)
        .optional(),
    ADMIN_DISPLAY_NAME: z.string().min(2).default('BGE Admin'),
});
export const env = environmentSchema.parse(process.env);
//# sourceMappingURL=env.js.map