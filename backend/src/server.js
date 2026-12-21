const path = require('path');
try { require('fs').readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }); } catch (e) {}
const express = require('express');
const app = require('./app');
const root = express();
root.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));
root.use(app);
const port = process.env.PORT || 4000;
root.listen(port, () => console.log('SkarduRide API on :' + port));
