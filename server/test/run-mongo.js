/* Runs a test file with the server using the pretend MongoDB: node server/test/run-mongo.js path/to/test.js */
'use strict';
const path = require('node:path');
process.env.MONGODB_URI = 'mongodb://fake-host/test';
process.env.MONGODB_DB = 'ledgerflow_test';
process.env.MONGODB_DRIVER = path.join(__dirname, 'fake-mongo.js');
require(path.resolve(process.argv[2]));
