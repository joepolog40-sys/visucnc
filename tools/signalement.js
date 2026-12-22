/* Récupère le fichier CNC joint à un signalement.  Usage : node tools/signalement.js texte-du-signalement.txt [sortie] */
'use strict';
const fs = require('fs'), zlib = require('zlib');
const extract = t => { const m = t.match(/\*\*Fichier (.+?)\*\* \((\d+) octets[^\n]*\n```visucnc\r?\n([\w-]+)\r?\n```/); if (!m) return null; const data = zlib.inflateRawSync(Buffer.from(m[3], 'base64url'), { maxOutputLength: 50e6 }); if (data.length !== +m[2]) throw new Error('fichier incomplet'); return { name: m[1].replace(/[^\p{L}\p{M}\p{N}._ -]/gu, '_'), data }; };
module.exports = { extract };
if (require.main === module) { const f = extract(fs.readFileSync(process.argv[2], 'utf8')); if (!f) { console.error('Aucun fichier joint'); process.exit(1); } const out = process.argv[3] || f.name; fs.writeFileSync(out, f.data); console.log(out + ' : ' + f.data.length + ' octets'); }
