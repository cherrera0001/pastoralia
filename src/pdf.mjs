// PDF mínimo (Helvetica, WinAnsi) sin dependencias. Para informes de texto; no pretende maquetación compleja.
export function makePdf(title, lines) {
  const esc = (t) => Buffer.from(t, 'latin1').toString('latin1').replace(/[\\()]/g, '\\$&').replace(/[^\x20-\xff]/g, '?');
  const perPage = 44, pages = []; for (let i = 0; i < Math.max(lines.length, 1); i += perPage) pages.push(lines.slice(i, i + perPage));
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  pages.forEach((pl, n) => {
    let c = `BT /F1 16 Tf 50 800 Td (${esc(title)}) Tj ET\n`; pl.forEach((l, i) => { c += `BT /F1 10 Tf 50 ${770 - i * 16} Td (${esc(l)}) Tj ET\n`; });
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + n * 2} 0 R >>`, `<< /Length ${Buffer.byteLength(c, 'latin1')} >>\nstream\n${c}endstream`);
  });
  let out = '%PDF-1.4\n', xref = [];
  objs.forEach((o, i) => { xref.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + xref.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
