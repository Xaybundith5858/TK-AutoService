const env = require('./config/env');
const app = require('./app');
const { sequelize } = require('./models');

sequelize.authenticate()
  .then(() => {
    app.listen(env.PORT, () => console.log(`TK AutoService API on http://localhost:${env.PORT} (db: ${env.DB_NAME})`));
  })
  .catch((e) => { console.error('Database connection failed:', e.message); process.exit(1); });
