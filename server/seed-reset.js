import fs from 'fs'
fs.rmSync(new URL('./data/db.json', import.meta.url), { force: true })
console.log('Database cleared — it will be re-seeded on next start.')
