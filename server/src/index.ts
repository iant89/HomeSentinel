import { buildApp } from './app.js';

async function main() {
  const { app, config } = await buildApp();
  await app.listen({ port: config.PORT, host: config.HOST });
  console.log(`HomeSentinel server listening on http://${config.HOST}:${config.PORT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
