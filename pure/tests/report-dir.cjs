'use strict';
const path = require('node:path');
module.exports = path.resolve(__dirname, '../../reports/pure', 'v' + require('../package.json').version);
