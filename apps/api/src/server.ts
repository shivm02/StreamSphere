import { app } from './app';
import { config } from './config';
import { pool } from './db/pool';
import { redis } from './services/integrations';

const server = app.listen(config.port, () => {
  console.log(`StreamSphere API listening on http://localhost:${config.port}`);
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}. Gracefully shutting down StreamSphere API...`);
  server.close(async () => {
    await pool.end();
    try {
      await redis.quit();
    } catch {
      // ignore
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
