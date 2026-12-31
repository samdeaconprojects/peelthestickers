const dynalite = require('dynalite');
// SIM_DDB_PATH keeps the data on disk, which a million-solve import needs.
const server = dynalite({ createTableMs: 0, deleteTableMs: 0, updateTableMs: 0, path: process.env.SIM_DDB_PATH || undefined });
const port = Number(process.env.SIM_DDB_PORT || 4567);
server.listen(port, (err) => { if (err) throw err; console.log(`dynalite on ${port}`); });
