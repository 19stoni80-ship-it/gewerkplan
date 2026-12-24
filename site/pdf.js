/* Kleiner PDF-Schreiber für Angebote: A4, Helvetica, Text, Linien, Flächen und ein JPEG-Logo.
   Ohne fremde Bibliotheken, damit die App schlank und offline-fähig bleibt. */
(function () {
  // Zeichenbreiten (1/1000 pt) für Windows-1252, Zeichen 32 bis 255
  const W = { F1: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,761,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500], F2: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,761,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556] };
  const CP = { 0x20ac: 128, 0x201a: 130, 0x201e: 132, 0x2026: 133, 0x2018: 145, 0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x2122: 153, 0x202f: 32, 0xa0: 32 };
  const code = ch => { const c = ch.codePointAt(0); if (CP[c] !== undefined) return CP[c]; if ((c >= 32 && c < 127) || (c >= 160 && c < 256)) return c; return 63; };
  const width = (s, font, size) => { let w = 0; for (const ch of String(s)) { const c = code(ch); w += W[font][c - 32] || 556; } return w * size / 1000; };
  const pdfStr = s => '(' + Array.from(String(s), ch => { const c = code(ch); return c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : String.fromCharCode(c); }).join('') + ')';
  const n = v => (Math.round(v * 100) / 100).toString();
  const rgb = hex => { const h = hex.replace('#', ''); return [0, 2, 4].map(i => n(parseInt(h.slice(i, i + 2), 16) / 255)).join(' '); };

  class Doc {
    constructor() { this.pages = []; this.cur = null; this.imgs = []; this.addPage(); }
    get W() { return 595.28; } get H() { return 841.89; }
    addPage() { this.cur = []; this.pages.push(this.cur); }
    // y wird von oben gemessen, das rechnet der Schreiber um
    text(x, y, s, { font = 'F1', size = 10, color = '#1b1f24', align = 'left', spacing = 0 } = {}) {
      if (s === '' || s == null) return;
      let tx = x; const w = width(s, font, size) + spacing * (Array.from(String(s)).length - 1);
      if (align === 'right') tx = x - w; else if (align === 'center') tx = x - w / 2;
      this.cur.push(`BT ${rgb(color)} rg /${font} ${n(size)} Tf ${n(spacing)} Tc ${n(tx)} ${n(this.H - y)} Td ${pdfStr(s)} Tj ET`);
    }
    rect(x, y, w, h, color) { this.cur.push(`${rgb(color)} rg ${n(x)} ${n(this.H - y - h)} ${n(w)} ${n(h)} re f`); }
    line(x1, y1, x2, y2, color = '#cfd6de', lw = 0.6) { this.cur.push(`${rgb(color)} RG ${n(lw)} w ${n(x1)} ${n(this.H - y1)} m ${n(x2)} ${n(this.H - y2)} l S`); }
    image(jpeg, pxW, pxH, x, y, w, h) { this.imgs.push({ jpeg, pxW, pxH }); this.cur.push(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(this.H - y - h)} cm /Im${this.imgs.length} Do Q`); }
    // Zeilenumbruch nach Breite; leere Zeilen im Text bleiben erhalten
    wrap(s, maxW, font = 'F1', size = 10) {
      const out = [];
      for (const para of String(s || '').split('\n')) {
        let line = '';
        for (const word of para.split(/ +/)) {
          const t = line ? line + ' ' + word : word;
          if (width(t, font, size) <= maxW || !line) line = t; else { out.push(line); line = word; }
        }
        out.push(line);
      }
      return out;
    }
    width(s, font, size) { return width(s, font, size); }
    bytes() {
      const enc = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
      const parts = [], offs = []; let len = 0;
      const push = b => { if (typeof b === 'string') b = enc(b); parts.push(b); len += b.length; };
      const objs = []; // [nr, inhalt (string oder [kopf, bytes, fuß])]
      const nPages = this.pages.length;
      const fontF1 = 3, fontF2 = 4, imgNr = 5, first = imgNr + Math.max(1, this.imgs.length);
      const kids = this.pages.map((_, i) => `${first + i * 2} 0 R`).join(' ');
      objs.push([1, '<< /Type /Catalog /Pages 2 0 R >>']);
      objs.push([2, `<< /Type /Pages /Kids [${kids}] /Count ${nPages} >>`]);
      objs.push([fontF1, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']);
      objs.push([fontF2, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']);
      this.imgs.forEach((im, i) => objs.push([imgNr + i, [`<< /Type /XObject /Subtype /Image /Width ${im.pxW} /Height ${im.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpeg.length} >>\nstream\n`, im.jpeg, '\nendstream']]));
      if (!this.imgs.length) objs.push([imgNr, '<< >>']);
      const xobj = this.imgs.length ? ` /XObject << ${this.imgs.map((_, i) => `/Im${i + 1} ${imgNr + i} 0 R`).join(' ')} >>` : '';
      this.pages.forEach((ops, i) => {
        const res = `<< /Font << /F1 ${fontF1} 0 R /F2 ${fontF2} 0 R >>${xobj} >>`;
        objs.push([first + i * 2, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(this.W)} ${n(this.H)}] /Resources ${res} /Contents ${first + i * 2 + 1} 0 R >>`]);
        const body = enc(ops.join('\n'));
        objs.push([first + i * 2 + 1, [`<< /Length ${body.length} >>\nstream\n`, body, '\nendstream']]);
      });
      push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
      objs.sort((a, b) => a[0] - b[0]);
      for (const [nr, c] of objs) {
        offs[nr] = len; push(`${nr} 0 obj\n`);
        if (Array.isArray(c)) c.forEach(push); else push(c);
        push('\nendobj\n');
      }
      const xref = len, count = objs.length + 1;
      let x = `xref\n0 ${count}\n0000000000 65535 f \n`;
      for (let i = 1; i < count; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
      push(x + `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
      const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
      return out;
    }
  }
  window.SimplePdf = Doc;
})();
