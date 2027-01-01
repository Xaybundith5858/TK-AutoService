const env = require('./config/env');
const app = require('./app');
const { sequelize } = require('./models');

sequelize.authenticate()
  .then(async () => {
    const missing = await require('./models').missingTables().catch(() => []);
    if (missing.length) console.error(`!! ${env.DB_NAME} is missing ${missing.length} table(s): ${missing.join(', ')} — restore the backup or run db:migrate`);
    app.listen(env.PORT, env.HOST, () => console.log(`TK AutoService API on http://${env.HOST || 'localhost'}:${env.PORT} (db: ${env.DB_NAME})`));
  })
  .catch((e) => { console.error('Database connection failed:', e.message); process.exit(1); });
