import { env } from './config/env.js';
import { createApp } from './app.js';
import { prisma } from './lib/prisma.js';
const server = createApp().listen(env.PORT, '0.0.0.0', () => {
    console.log(`BGE API listening on port ${env.PORT}`);
});
async function shutdown(signal) {
    console.log(`${signal} received; closing API server.`);
    server.close(async (error) => {
        if (error) {
            console.error('Unable to close the HTTP server cleanly.', error);
            process.exitCode = 1;
        }
        await prisma.$disconnect();
    });
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
//# sourceMappingURL=server.js.map